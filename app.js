import { DurableObject } from "cloudflare:workers";
import { BOARD, GROUP_COLORS } from "./board.js";
import { renderPage } from "./ui.js";
import * as engine from "./engine.js";

// monopoly: standard-rules Monopoly, played live in a browser. Up to 4 people share a link and
// join a lobby; whichever seats aren't claimed when the host starts (or a 5-minute timer runs
// out) are filled by AI opponents. State pushes to every connected browser over WebSocket.
export class App extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx = ctx;
    this.ready = ctx.blockConcurrencyWhile(async () => {
      this.game = (await ctx.storage.get("game")) || engine.newLobby();
    });
  }

  async save() {
    await this.ctx.storage.put("game", this.game);
  }

  broadcast() {
    for (const ws of this.ctx.getWebSockets()) {
      const tags = this.ctx.getTags(ws);
      const sessionId = tags[0] || null;
      try {
        ws.send(JSON.stringify({ type: "state", ...engine.sanitizeForClient(this.game, sessionId) }));
      } catch {
        // Ignore sockets that can't be written to right now; they'll resync on reconnect.
      }
    }
  }

  async maybeScheduleLobbyAlarm(hadDeadline) {
    if (!hadDeadline && this.game.phase === "lobby" && this.game.lobbyDeadline) {
      await this.ctx.storage.setAlarm(this.game.lobbyDeadline);
    }
  }

  async alarm() {
    await this.ready;
    if (this.game.phase === "lobby" && this.game.lobbyDeadline && Date.now() >= this.game.lobbyDeadline) {
      this.game = engine.beginGameFromLobby(this.game);
      await this.save();
      this.broadcast();
    }
  }

  webSocketMessage(_ws, _message) {
    // Push-only channel; the client never needs to send anything over it.
  }

  webSocketClose(ws, _code, _reason, _wasClean) {
    try { ws.close(); } catch {}
  }

  webSocketError(_ws, _error) {}

  async fetch(request) {
    await this.ready;
    const url = new URL(request.url);
    const path = url.pathname;

    if (path === "/") {
      return new Response(renderPage(BOARD, GROUP_COLORS), { headers: { "content-type": "text/html; charset=utf-8" } });
    }

    if (path === "/ws") {
      const sessionId = url.searchParams.get("sid") || "";
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1], [sessionId]);
      pair[1].send(JSON.stringify({ type: "state", ...engine.sanitizeForClient(this.game, sessionId) }));
      return new Response(null, { status: 101, webSocket: pair[0] });
    }

    const sessionId = request.headers.get("x-session-id") || "";

    if (path === "/api/state" && request.method === "GET") {
      return Response.json(engine.sanitizeForClient(this.game, sessionId));
    }

    if (path === "/api/new-game" && request.method === "POST") {
      this.game = engine.newLobby();
      await this.save();
      this.broadcast();
      return Response.json(engine.sanitizeForClient(this.game, sessionId));
    }

    let body = {};
    if (request.method === "POST") {
      try { body = await request.json(); } catch { body = {}; }
    }

    const lobbyHandlers = {
      "/api/lobby/join": async () => {
        const hadDeadline = this.game.lobbyDeadline;
        const result = engine.joinLobby(this.game, sessionId, body.name);
        await this.maybeScheduleLobbyAlarm(hadDeadline);
        return result;
      },
      "/api/lobby/leave": () => engine.leaveLobby(this.game, sessionId),
      "/api/lobby/start": async () => {
        const result = engine.startLobby(this.game, sessionId);
        if (result.error) return result;
        this.game = result.game;
        await this.ctx.storage.deleteAlarm();
        return {};
      },
    };

    const gameHandlers = {
      "/api/roll": () => engine.roll(this.game, sessionId),
      "/api/buy": () => engine.buy(this.game, sessionId),
      "/api/decline": () => engine.decline(this.game, sessionId),
      "/api/auction/bid": () => engine.auctionBid(this.game, sessionId, body.amount),
      "/api/auction/pass": () => engine.auctionPass(this.game, sessionId),
      "/api/build": () => engine.build(this.game, sessionId, body.spaceIndex),
      "/api/sell-building": () => engine.sellBuilding(this.game, sessionId, body.spaceIndex),
      "/api/mortgage": () => engine.mortgage(this.game, sessionId, body.spaceIndex),
      "/api/unmortgage": () => engine.unmortgage(this.game, sessionId, body.spaceIndex),
      "/api/trade/propose": () => engine.proposeTrade(this.game, sessionId, body),
      "/api/trade/respond": () => engine.respondTrade(this.game, sessionId, body.accept),
      "/api/end-turn": () => engine.endTurn(this.game, sessionId),
      "/api/jail/pay": () => engine.jailPay(this.game, sessionId),
      "/api/jail/card": () => engine.jailCard(this.game, sessionId),
      "/api/jail/roll": () => engine.jailRoll(this.game, sessionId),
      "/api/debt/settle": () => engine.settleDebt(this.game, sessionId),
      "/api/debt/bankrupt": () => engine.declareBankruptcy(this.game, sessionId),
      "/api/chat/send": () => engine.postChat(this.game, sessionId, body.text),
      "/api/continue": () => engine.runBotLoop(this.game),
    };

    const handler = lobbyHandlers[path] || gameHandlers[path];
    if (!handler) return new Response("Not found", { status: 404 });

    try {
      const result = await handler();
      await this.save();
      this.broadcast();
      return Response.json({ ...result, ...engine.sanitizeForClient(this.game, sessionId) });
    } catch (err) {
      // Discard the possibly-corrupt in-memory mutation; fall back to last saved state.
      this.game = (await this.ctx.storage.get("game")) || this.game;
      const message = err && err.message ? err.message : String(err);
      return Response.json({ error: "Internal error: " + message, ...engine.sanitizeForClient(this.game, sessionId) }, { status: 500 });
    }
  }
}
