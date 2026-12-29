import { DurableObject } from "cloudflare:workers";
import { BOARD, GROUP_COLORS } from "./board.js";
import { renderPage } from "./ui.js";
import * as engine from "./engine.js";
import { OG_IMAGE_PNG_BASE64 } from "./og-image.js";

function base64ToBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
// Decoded once per Worker instance, not per request.
const OG_IMAGE_BYTES = base64ToBytes(OG_IMAGE_PNG_BASE64);

// monopoly: standard-rules Monopoly, played live in a browser. Up to 4 people share a link and
// join a lobby; whichever seats aren't claimed when the host starts (or a 5-minute timer runs
// out) are filled by AI opponents. State pushes to every connected browser over WebSocket.
//
// Multiple independent games ("rooms") share this one Durable Object: visiting "/" mints a
// fresh room code and redirects to "/r/<CODE>", and every room's state lives under its own
// "room:<CODE>" storage key (loaded lazily into `this.rooms`, a Map, as rooms are touched).
// This keeps everything inside the single-class Applet model rather than one DO per room; if
// this ever needs to scale past what one object's storage/CPU can handle, that's the seam to
// cut along.
const STORAGE_PREFIX = "room:";

export class App extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx = ctx;
    this.rooms = new Map();
  }

  async getRoom(code) {
    if (this.rooms.has(code)) return this.rooms.get(code);
    const game = (await this.ctx.storage.get(STORAGE_PREFIX + code)) || engine.newLobby();
    this.rooms.set(code, game);
    return game;
  }

  async saveRoom(code) {
    await this.ctx.storage.put(STORAGE_PREFIX + code, this.rooms.get(code));
  }

  broadcastRoom(code) {
    const game = this.rooms.get(code);
    if (!game) return;
    for (const ws of this.ctx.getWebSockets(code)) {
      const tags = this.ctx.getTags(ws);
      const sessionId = tags[1] || null;
      try {
        ws.send(JSON.stringify({ type: "state", ...engine.sanitizeForClient(game, sessionId) }));
      } catch {
        // Ignore sockets that can't be written to right now; they'll resync on reconnect.
      }
    }
  }

  // Only lobby mutations ever touch lobbyDeadline, so only those need to re-derive the single
  // DO-wide alarm from whichever room's deadline is now soonest (or clear it if none remain).
  async recomputeAlarm() {
    const entries = await this.ctx.storage.list({ prefix: STORAGE_PREFIX });
    let nextDeadline = null;
    for (const [key, stored] of entries) {
      const code = key.slice(STORAGE_PREFIX.length);
      const game = this.rooms.has(code) ? this.rooms.get(code) : stored;
      if (game.phase === "lobby" && game.lobbyDeadline) {
        if (nextDeadline === null || game.lobbyDeadline < nextDeadline) nextDeadline = game.lobbyDeadline;
      }
    }
    if (nextDeadline !== null) await this.ctx.storage.setAlarm(nextDeadline);
    else await this.ctx.storage.deleteAlarm();
  }

  async alarm() {
    const entries = await this.ctx.storage.list({ prefix: STORAGE_PREFIX });
    let nextDeadline = null;
    for (const [key, stored] of entries) {
      const code = key.slice(STORAGE_PREFIX.length);
      const game = this.rooms.has(code) ? this.rooms.get(code) : stored;
      if (game.phase !== "lobby" || !game.lobbyDeadline) continue;
      if (Date.now() >= game.lobbyDeadline) {
        const started = engine.beginGameFromLobby(game);
        this.rooms.set(code, started);
        await this.ctx.storage.put(key, started);
        this.broadcastRoom(code);
      } else if (nextDeadline === null || game.lobbyDeadline < nextDeadline) {
        nextDeadline = game.lobbyDeadline;
      }
    }
    if (nextDeadline !== null) await this.ctx.storage.setAlarm(nextDeadline);
    else await this.ctx.storage.deleteAlarm();
  }

  webSocketMessage(_ws, _message) {
    // Push-only channel; the client never needs to send anything over it.
  }

  webSocketClose(ws, _code, _reason, _wasClean) {
    try { ws.close(); } catch {}
  }

  webSocketError(_ws, _error) {}

  // A short summary of every room worth showing someone browsing the lobby: skip empty lobbies
  // (nobody to join) and finished games (nothing left to watch or join).
  async listRooms() {
    const entries = await this.ctx.storage.list({ prefix: STORAGE_PREFIX });
    const rooms = [];
    for (const [key, stored] of entries) {
      const code = key.slice(STORAGE_PREFIX.length);
      const game = this.rooms.has(code) ? this.rooms.get(code) : stored;
      if (game.phase === "lobby") {
        const playerCount = game.seats.filter((s) => s.sessionId).length;
        if (playerCount === 0) continue;
        rooms.push({ code, phase: "lobby", playerCount, seatCount: game.seats.length });
      } else if (game.phase === "playing") {
        const humanCount = game.players.filter((p) => p.isHuman).length;
        rooms.push({ code, phase: "playing", playerCount: game.players.length, humanCount });
      }
    }
    return rooms;
  }

  async fetch(request) {
    const url = new URL(request.url);
    let path = url.pathname;

    if (path === "/api/rooms" && request.method === "GET") {
      return Response.json({ rooms: await this.listRooms() });
    }

    // Static, room-independent asset for link-preview cards (Twitter/X, Slack, iMessage, ...).
    if (path === "/og-image.png") {
      return new Response(OG_IMAGE_BYTES, { headers: { "content-type": "image/png", "cache-control": "public, max-age=86400" } });
    }

    const roomMatch = path.match(/^\/r\/([A-Za-z0-9]{4,8})(\/.*)?$/);
    let roomCode;
    if (roomMatch) {
      roomCode = roomMatch[1].toUpperCase();
      path = roomMatch[2] || "/";
    } else if (path === "/") {
      const code = engine.generateRoomCode();
      return Response.redirect(new URL(`/r/${code}`, request.url).toString(), 302);
    } else {
      return new Response("Not found", { status: 404 });
    }

    const game = await this.getRoom(roomCode);

    if (path === "/") {
      const html = renderPage(BOARD, GROUP_COLORS, { origin: url.origin, roomCode });
      return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
    }

    if (path === "/ws") {
      const sessionId = url.searchParams.get("sid") || "";
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1], [roomCode, sessionId]);
      pair[1].send(JSON.stringify({ type: "state", ...engine.sanitizeForClient(game, sessionId) }));
      return new Response(null, { status: 101, webSocket: pair[0] });
    }

    const sessionId = request.headers.get("x-session-id") || "";

    if (path === "/api/state" && request.method === "GET") {
      return Response.json(engine.sanitizeForClient(game, sessionId));
    }

    if (path === "/api/new-game" && request.method === "POST") {
      const fresh = engine.newLobby();
      this.rooms.set(roomCode, fresh);
      await this.saveRoom(roomCode);
      await this.recomputeAlarm();
      this.broadcastRoom(roomCode);
      return Response.json(engine.sanitizeForClient(fresh, sessionId));
    }

    let body = {};
    if (request.method === "POST") {
      try { body = await request.json(); } catch { body = {}; }
    }

    const lobbyHandlers = {
      "/api/lobby/join": () => engine.joinLobby(game, sessionId, body.name),
      "/api/lobby/leave": () => engine.leaveLobby(game, sessionId),
      "/api/lobby/start": () => {
        const result = engine.startLobby(game, sessionId);
        if (result.error) return result;
        this.rooms.set(roomCode, result.game);
        return {};
      },
    };

    const gameHandlers = {
      "/api/roll": () => engine.roll(game, sessionId),
      "/api/buy": () => engine.buy(game, sessionId),
      "/api/decline": () => engine.decline(game, sessionId),
      "/api/auction/bid": () => engine.auctionBid(game, sessionId, body.amount),
      "/api/auction/pass": () => engine.auctionPass(game, sessionId),
      "/api/build": () => engine.build(game, sessionId, body.spaceIndex),
      "/api/sell-building": () => engine.sellBuilding(game, sessionId, body.spaceIndex),
      "/api/mortgage": () => engine.mortgage(game, sessionId, body.spaceIndex),
      "/api/unmortgage": () => engine.unmortgage(game, sessionId, body.spaceIndex),
      "/api/trade/propose": () => engine.proposeTrade(game, sessionId, body),
      "/api/trade/respond": () => engine.respondTrade(game, sessionId, body.accept),
      "/api/end-turn": () => engine.endTurn(game, sessionId),
      "/api/jail/pay": () => engine.jailPay(game, sessionId),
      "/api/jail/card": () => engine.jailCard(game, sessionId),
      "/api/jail/roll": () => engine.jailRoll(game, sessionId),
      "/api/debt/settle": () => engine.settleDebt(game, sessionId),
      "/api/debt/bankrupt": () => engine.declareBankruptcy(game, sessionId),
      "/api/chat/send": () => engine.postChat(game, sessionId, body.text),
      "/api/continue": () => engine.runBotLoop(game),
    };

    const isLobbyPath = path in lobbyHandlers;
    const handler = lobbyHandlers[path] || gameHandlers[path];
    if (!handler) return new Response("Not found", { status: 404 });

    try {
      const result = await handler();
      await this.saveRoom(roomCode);
      if (isLobbyPath) await this.recomputeAlarm();
      this.broadcastRoom(roomCode);
      return Response.json({ ...result, ...engine.sanitizeForClient(this.rooms.get(roomCode), sessionId) });
    } catch (err) {
      // Discard the possibly-corrupt in-memory mutation; fall back to last saved state.
      this.rooms.delete(roomCode);
      const reloaded = await this.getRoom(roomCode);
      const message = err && err.message ? err.message : String(err);
      return Response.json({ error: "Internal error: " + message, ...engine.sanitizeForClient(reloaded, sessionId) }, { status: 500 });
    }
  }
}
