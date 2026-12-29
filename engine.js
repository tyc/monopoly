import { BOARD, RAILROAD_INDEXES, UTILITY_INDEXES, RAILROAD_RENT, groupIndexes, isPurchasable, mortgageValue, unmortgageCost } from "./board.js";
import { CHANCE_CARDS, CHEST_CARDS, shuffledIndexes } from "./cards.js";
import { botShouldBuy, botAuctionMax, botJailDecision, botWantsToBuild, botWantsToTrade, botTradeResponse } from "./ai.js";

const BOT_NAMES = ["Botwright", "Lady Vandelay", "Mr. Monopolis", "Dame Fortune"];
const SEAT_COUNT = 4;
const LOBBY_SECONDS = 5 * 60;

// --- Lobby (pre-game) ---

// Room codes are shown and typed by people, so they skip visually ambiguous characters
// (0/O, 1/I/L) rather than using the full base36 alphabet.
const ROOM_CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export function generateRoomCode() {
  let code = "";
  for (let i = 0; i < 4; i++) code += ROOM_CODE_CHARS[Math.floor(Math.random() * ROOM_CODE_CHARS.length)];
  return code;
}

export function newLobby() {
  return {
    phase: "lobby",
    seats: Array.from({ length: SEAT_COUNT }, () => ({ sessionId: null, name: null })),
    hostSessionId: null,
    lobbyDeadline: null,
    chat: [],
  };
}

// Posting a chat message works the same in the lobby and mid-game; only seated/playing
// participants may post (matches the restriction on trade/auction actions elsewhere).
export function postChat(game, sessionId, text) {
  text = (text || "").toString().trim().slice(0, 300);
  if (!text) return { error: "Empty message." };
  const name =
    game.phase === "lobby"
      ? (game.seats.find((s) => s.sessionId === sessionId) || {}).name
      : (game.players.find((p) => p.sessionId === sessionId) || {}).name;
  if (!name) return { error: "You must join to chat." };
  game.chat = game.chat || [];
  game.chat.push({ name, text, ts: Date.now() });
  if (game.chat.length > 200) game.chat.splice(0, game.chat.length - 200);
  return {};
}

export function joinLobby(game, sessionId, name) {
  if (game.phase !== "lobby") return { error: "The game has already started." };
  if (!sessionId) return { error: "Missing session." };
  name = (name || "").toString().trim().slice(0, 20) || "Player";
  const existing = game.seats.find((s) => s.sessionId === sessionId);
  if (existing) {
    existing.name = name;
    return {};
  }
  const seat = game.seats.find((s) => s.sessionId === null);
  if (!seat) return { error: "The lobby is full." };
  seat.sessionId = sessionId;
  seat.name = name;
  if (!game.hostSessionId) game.hostSessionId = sessionId;
  if (!game.lobbyDeadline) game.lobbyDeadline = Date.now() + LOBBY_SECONDS * 1000;
  return {};
}

export function leaveLobby(game, sessionId) {
  if (game.phase !== "lobby") return { error: "The game has already started." };
  const seat = game.seats.find((s) => s.sessionId === sessionId);
  if (seat) {
    seat.sessionId = null;
    seat.name = null;
  }
  if (game.hostSessionId === sessionId) {
    const next = game.seats.find((s) => s.sessionId !== null);
    game.hostSessionId = next ? next.sessionId : null;
  }
  return {};
}

function mkPlayer(id, name, isHuman, sessionId) {
  return {
    id, name, isHuman, sessionId,
    cash: 1500, position: 0, inJail: false, jailTurns: 0,
    jailCards: { chance: false, chest: false }, bankrupt: false, consecutiveDoubles: 0,
    // Only read by ai.js, for bots: 0 plays it safe (big cash buffer, slow to build or deal),
    // 1 plays it loose (thin buffer, builds and trades readily). Randomized once per game so
    // bots don't all play identically; irrelevant for human players.
    aggressiveness: Math.random(),
  };
}

export function beginGameFromLobby(lobby) {
  const players = lobby.seats.map((seat, i) =>
    seat.sessionId
      ? mkPlayer("p" + i, seat.name || "Player " + (i + 1), true, seat.sessionId)
      : mkPlayer("p" + i, BOT_NAMES[i % BOT_NAMES.length], false, null)
  );
  return newGame(players, lobby.chat);
}

export function startLobby(game, sessionId) {
  if (game.phase !== "lobby") return { error: "The game has already started." };
  if (!sessionId || game.hostSessionId !== sessionId) return { error: "Only the host can start the game." };
  return { game: beginGameFromLobby(game) };
}

// Strip session ids before sending state to any client, and tell that particular client
// which seat (if any) belongs to it, since that depends on who's asking.
export function sanitizeForClient(game, sessionId) {
  if (game.phase === "lobby") {
    const mySeatIndex = game.seats.findIndex((s) => s.sessionId === sessionId);
    return {
      game: {
        phase: "lobby",
        seats: game.seats.map((s) => ({ name: s.name, taken: !!s.sessionId })),
        lobbyDeadline: game.lobbyDeadline,
        chat: game.chat || [],
      },
      you: { seatIndex: mySeatIndex >= 0 ? mySeatIndex : null, isHost: !!sessionId && game.hostSessionId === sessionId },
    };
  }
  const players = game.players.map(({ sessionId: _sid, ...rest }) => rest);
  const myPlayer = game.players.find((p) => p.sessionId === sessionId);
  // Never leak bots' hidden auction ceilings to any client.
  let pendingAction = game.pendingAction;
  if (pendingAction && pendingAction.type === "auction") {
    const { botMaxes: _botMaxes, ...rest } = pendingAction;
    pendingAction = rest;
  }
  return {
    game: { ...game, players, pendingAction },
    you: { playerId: myPlayer ? myPlayer.id : null },
  };
}

// --- Game setup ---

export function newGame(players, chat) {
  const properties = {};
  for (let i = 0; i < BOARD.length; i++) {
    if (isPurchasable(i)) properties[i] = { owner: null, houses: 0, hotel: false, mortgaged: false };
  }
  const game = {
    phase: "playing",
    players,
    properties,
    currentPlayerIndex: 0,
    stage: "awaiting-roll",
    pendingAction: null,
    lastDice: [0, 0],
    log: [],
    chat: chat || [],
    cashHistory: [],
    housesLeft: 32,
    hotelsLeft: 12,
    chanceDeck: shuffledIndexes(CHANCE_CARDS.length),
    chanceDiscard: [],
    chestDeck: shuffledIndexes(CHEST_CARDS.length),
    chestDiscard: [],
    winnerId: null,
    tradeRejections: {},
  };
  recordCashSnapshot(game);
  addLog(game, "The game has started. Good luck!");
  return game;
}

export function addLog(game, text) {
  game.log.push({ text, ts: Date.now() });
  if (game.log.length > 600) game.log.splice(0, game.log.length - 600);
}

function currentPlayer(game) {
  return game.players[game.currentPlayerIndex];
}

function activePlayers(game) {
  return game.players.filter((p) => !p.bankrupt);
}

// Who may manage properties (build/sell/mortgage) right now: normally whoever's turn it is,
// or, while someone owes a debt they're raising cash for, that debtor specifically (they may
// not be the current player, e.g. a card that makes every other player pay the roller).
function resolveActingPlayer(game, sessionId) {
  const cur = currentPlayer(game);
  if (cur.sessionId === sessionId) return cur;
  const pa = game.pendingAction;
  if (pa && pa.type === "owe-debt") {
    const debtor = game.players.find((p) => p.id === pa.playerId);
    if (debtor && debtor.sessionId === sessionId) return debtor;
  }
  return null;
}

function postRollStage(game) {
  const player = currentPlayer(game);
  return player.consecutiveDoubles > 0 && player.consecutiveDoubles < 3 ? "awaiting-roll" : "awaiting-post-roll";
}

// Settles the stage once a roll/landing/debt has fully resolved (pendingAction clear). If the
// still-current player just went bankrupt as part of that resolution — e.g. they rolled doubles,
// landed on unpayable rent, and couldn't cover it — they can never take the "roll again" or
// "end turn" action postRollStage would normally hand them, which would freeze the game on them
// forever. So a bankrupt current player is skipped via nextPlayer() instead of given a stage.
function settleStage(game, fallbackStage) {
  if (game.pendingAction) return;
  if (currentPlayer(game).bankrupt) {
    nextPlayer(game);
  } else {
    game.stage = typeof fallbackStage === "function" ? fallbackStage(game) : fallbackStage;
  }
}

function rollTwo() {
  return [1 + Math.floor(Math.random() * 6), 1 + Math.floor(Math.random() * 6)];
}

function groupFullyOwned(game, group, ownerId) {
  const idxs = groupIndexes(group);
  return idxs.every((i) => game.properties[i].owner === ownerId);
}

function computeRent(game, spaceIndex, diceSum) {
  const space = BOARD[spaceIndex];
  const prop = game.properties[spaceIndex];
  if (prop.mortgaged) return 0;
  if (space.type === "railroad") {
    const ownerId = prop.owner;
    const count = RAILROAD_INDEXES.filter((i) => game.properties[i].owner === ownerId).length;
    return RAILROAD_RENT[count - 1];
  }
  if (space.type === "utility") {
    const ownerId = prop.owner;
    const count = UTILITY_INDEXES.filter((i) => game.properties[i].owner === ownerId).length;
    return diceSum * (count === 2 ? 10 : 4);
  }
  if (space.type === "property") {
    if (prop.hotel) return space.rent[5];
    if (prop.houses > 0) return space.rent[prop.houses];
    const full = groupFullyOwned(game, space.group, prop.owner);
    return space.rent[0] * (full ? 2 : 1);
  }
  return 0;
}

function movePlayer(game, player, steps, { collectGo = true } = {}) {
  const old = player.position;
  let next = (old + steps) % BOARD.length;
  if (next < 0) next += BOARD.length;
  if (collectGo && steps > 0 && next < old) {
    player.cash += 200;
    addLog(game, `${player.name} passed GO and collected $200.`);
  }
  player.position = next;
  return next;
}

function moveTo(game, player, target, { collectGo = true } = {}) {
  const old = player.position;
  if (collectGo && target < old) {
    player.cash += 200;
    addLog(game, `${player.name} passed GO and collected $200.`);
  }
  player.position = target;
}

function sendToJail(game, player) {
  player.position = 10;
  player.inJail = true;
  player.jailTurns = 0;
  player.consecutiveDoubles = 0;
  addLog(game, `${player.name} was sent to Jail.`);
}

// Pay amount from player to either another player (ownerId) or the bank ("bank"). If the player
// can't cover it, `resume` (optional) describes what to continue once the shortfall is settled:
// { type: "jail-release", diceTotal } or { type: "payment-chain", payments, index }.
function payFrom(game, player, amount, toId, resume) {
  if (player.cash >= amount) {
    player.cash -= amount;
    if (toId !== "bank") {
      const owner = game.players.find((p) => p.id === toId);
      owner.cash += amount;
    }
    return true;
  }
  handleShortfall(game, player, amount, toId, resume);
  return false;
}

// The most cash a player could possibly raise: selling every building at half price, plus
// mortgaging every unmortgaged property. Used only to tell whether paying is possible at all.
function raisableFromProperties(game, player) {
  const owned = Object.keys(game.properties).map(Number).filter((i) => game.properties[i].owner === player.id);
  let total = 0;
  for (const i of owned) {
    const prop = game.properties[i];
    const space = BOARD[i];
    if (prop.hotel) total += Math.round((space.houseCost * 5) / 2);
    else if (prop.houses > 0) total += Math.round((prop.houses * space.houseCost) / 2);
    if (!prop.mortgaged) total += mortgageValue(i);
  }
  return total;
}

// Sells buildings (half price) then mortgages properties, highest-value first, stopping as soon
// as the player has raised enough — never more than is needed. Used for bots and for any debtor
// who isn't given a choice (see handleShortfall); a human player chooses for themselves instead,
// via the ordinary build/sellBuilding/mortgage actions, while the debt is pending.
function liquidateUpTo(game, player, amountNeeded) {
  const owned = Object.keys(game.properties).map(Number).filter((i) => game.properties[i].owner === player.id);
  for (const i of owned.sort((a, b) => BOARD[b].houseCost - BOARD[a].houseCost)) {
    if (player.cash >= amountNeeded) return;
    const prop = game.properties[i];
    const space = BOARD[i];
    while ((prop.hotel || prop.houses > 0) && player.cash < amountNeeded) {
      if (prop.hotel) {
        prop.hotel = false;
        prop.houses = 0;
        game.hotelsLeft += 1;
        player.cash += Math.round((space.houseCost * 5) / 2);
        addLog(game, `${player.name} sold the hotel on ${space.name} back to 4 houses.`);
      } else {
        prop.houses -= 1;
        game.housesLeft += 1;
        player.cash += Math.round(space.houseCost / 2);
        addLog(game, `${player.name} sold a house on ${space.name}.`);
      }
    }
  }
  if (player.cash >= amountNeeded) return;
  for (const i of owned) {
    if (player.cash >= amountNeeded) return;
    const prop = game.properties[i];
    if (!prop.mortgaged) {
      prop.mortgaged = true;
      player.cash += mortgageValue(i);
      addLog(game, `${player.name} mortgaged ${BOARD[i].name} for $${mortgageValue(i)}.`);
    }
  }
}

function goBankrupt(game, player, amountNeeded, creditorId) {
  addLog(game, `${player.name} could not pay $${amountNeeded} and has gone BANKRUPT!`);
  const owned = Object.keys(game.properties).map(Number).filter((i) => game.properties[i].owner === player.id);
  if (creditorId !== "bank") {
    const creditor = game.players.find((p) => p.id === creditorId);
    creditor.cash += player.cash;
    player.cash = 0;
    for (const i of owned) game.properties[i].owner = creditor.id;
    addLog(game, `All of ${player.name}'s properties and cash transferred to ${creditor.name}.`);
  } else {
    for (const i of owned) {
      game.properties[i].owner = null;
      game.properties[i].mortgaged = false;
      game.properties[i].houses = 0;
      game.properties[i].hotel = false;
    }
    player.cash = 0;
    addLog(game, `${player.name}'s properties return to the Bank.`);
  }
  player.bankrupt = true;
  const remaining = activePlayers(game);
  if (remaining.length === 1) {
    game.phase = "gameover";
    game.winnerId = remaining[0].id;
    addLog(game, `${remaining[0].name} wins the game!`);
  }
}

// A real player only has to raise as much as they owe, and chooses what to mortgage or sell —
// never forced to liquidate everything. So a human who can possibly cover the debt gets a pause
// (an "owe-debt" pendingAction) to manage their own properties and pay once ready, or declare
// bankruptcy voluntarily. A bot (or anyone with no real choice to make) raises exactly what's
// needed automatically and continues at once.
function handleShortfall(game, player, amountNeeded, creditorId, resume) {
  const maxRaisable = player.cash + raisableFromProperties(game, player);
  if (maxRaisable < amountNeeded) {
    goBankrupt(game, player, amountNeeded, creditorId);
    if (game.phase === "playing" && resume && resume.type === "payment-chain") {
      chainPayments(game, resume.payments, resume.index);
    }
    return;
  }
  if (player.isHuman) {
    const creditorName = creditorId === "bank" ? "the Bank" : (game.players.find((p) => p.id === creditorId) || {}).name;
    addLog(game, `${player.name} owes $${amountNeeded} to ${creditorName} and must raise cash to pay it.`);
    game.pendingAction = { type: "owe-debt", playerId: player.id, amount: amountNeeded, creditorId, resume: resume || null };
    return;
  }
  liquidateUpTo(game, player, amountNeeded);
  player.cash -= amountNeeded;
  if (creditorId !== "bank") {
    const owner = game.players.find((p) => p.id === creditorId);
    owner.cash += amountNeeded;
  }
}

// Pays a queued list of { payerId, toId, amount } in order (used for "pay/collect from every
// player" cards), pausing on the first one that can't be covered immediately and resuming the
// rest, in order, once that debt is resolved.
function chainPayments(game, payments, index) {
  for (; index < payments.length; index++) {
    const { payerId, toId, amount } = payments[index];
    const payer = game.players.find((p) => p.id === payerId);
    if (!payer || payer.bankrupt) continue;
    const toName = toId === "bank" ? "the Bank" : (game.players.find((p) => p.id === toId) || {}).name;
    addLog(game, `${payer.name} pays $${amount} to ${toName}.`);
    payFrom(game, payer, amount, toId, { type: "payment-chain", payments, index: index + 1 });
    if (game.pendingAction) return;
  }
}

function releaseFromJailAndMove(game, player, diceTotal) {
  player.inJail = false;
  player.jailTurns = 0;
  // The $50 bail itself can bankrupt a player with no other assets; don't move or charge rent to
  // someone who's already out of the game.
  if (!player.bankrupt) {
    movePlayer(game, player, diceTotal);
    resolveLanding(game, player);
  }
  settleStage(game, "awaiting-post-roll");
}

// Continues whatever a resolved debt was blocking (a jail release, or the rest of a payment
// chain), then restores the normal stage once nothing is pending. A jail release already settles
// its own stage (jail-escape doubles don't grant a reroll), so don't also apply postRollStage on
// top of it — that would incorrectly reconsider doubles rolled earlier in the same turn.
function resumeAfterDebt(game, player, resume) {
  if (resume && resume.type === "jail-release") {
    releaseFromJailAndMove(game, player, resume.diceTotal);
    return;
  }
  if (resume && resume.type === "payment-chain") {
    chainPayments(game, resume.payments, resume.index);
  }
  if (game.phase === "playing") settleStage(game, postRollStage);
}

export function settleDebt(game, sessionId) {
  const pa = game.pendingAction;
  if (!pa || pa.type !== "owe-debt") return { error: "No debt pending." };
  const player = game.players.find((p) => p.id === pa.playerId);
  if (player.sessionId !== sessionId) return { error: "Not your debt to settle." };
  if (player.cash < pa.amount) return { error: `You still need $${pa.amount - player.cash} more.` };
  player.cash -= pa.amount;
  if (pa.creditorId !== "bank") {
    const owner = game.players.find((p) => p.id === pa.creditorId);
    owner.cash += pa.amount;
  }
  const creditorName = pa.creditorId === "bank" ? "the Bank" : (game.players.find((p) => p.id === pa.creditorId) || {}).name;
  addLog(game, `${player.name} paid $${pa.amount} to ${creditorName}.`);
  game.pendingAction = null;
  resumeAfterDebt(game, player, pa.resume);
  runBotLoop(game);
  return {};
}

export function declareBankruptcy(game, sessionId) {
  const pa = game.pendingAction;
  if (!pa || pa.type !== "owe-debt") return { error: "No debt pending." };
  const player = game.players.find((p) => p.id === pa.playerId);
  if (player.sessionId !== sessionId) return { error: "Not your decision." };
  const resume = pa.resume;
  goBankrupt(game, player, pa.amount, pa.creditorId);
  game.pendingAction = null;
  if (game.phase === "playing" && resume && resume.type === "payment-chain") {
    chainPayments(game, resume.payments, resume.index);
  }
  if (game.phase === "playing") settleStage(game, postRollStage);
  runBotLoop(game);
  return {};
}

function drawCard(game, player, deckName) {
  const deckKey = deckName === "chance" ? "chanceDeck" : "chestDeck";
  const discardKey = deckName === "chance" ? "chanceDiscard" : "chestDiscard";
  const cards = deckName === "chance" ? CHANCE_CARDS : CHEST_CARDS;
  if (game[deckKey].length === 0) {
    game[deckKey] = shuffledIndexes(cards.length).filter((i) => !game[discardKey].includes(i) || true);
    game[discardKey] = [];
  }
  const cardIdx = game[deckKey].shift();
  const card = cards[cardIdx];
  addLog(game, `${player.name} drew ${deckName === "chance" ? "Chance" : "Community Chest"}: "${card.text}"`);
  applyCard(game, player, card, deckName, cardIdx);
}

function applyCard(game, player, card, deckName, cardIdx) {
  const discardKey = deckName === "chance" ? "chanceDiscard" : "chestDiscard";
  let keepOut = false;
  switch (card.type) {
    case "advance-to": {
      moveTo(game, player, card.target);
      resolveLanding(game, player);
      return finishCardKeep();
    }
    case "advance-nearest-railroad": {
      const pos = player.position;
      const target = RAILROAD_INDEXES.find((i) => i > pos) ?? RAILROAD_INDEXES[0];
      moveTo(game, player, target);
      const prop = game.properties[target];
      if (prop.owner === null) {
        startBuyDecision(game, player, target);
      } else if (prop.owner !== player.id) {
        const rent = computeRent(game, target, 0) * 2;
        const owner = game.players.find((p) => p.id === prop.owner);
        addLog(game, `${player.name} owes ${owner.name} double rent: $${rent}.`);
        payFrom(game, player, rent, prop.owner);
      }
      return finishCardKeep();
    }
    case "advance-nearest-utility": {
      const pos = player.position;
      const target = UTILITY_INDEXES.find((i) => i > pos) ?? UTILITY_INDEXES[0];
      moveTo(game, player, target);
      const prop = game.properties[target];
      if (prop.owner === null) {
        startBuyDecision(game, player, target);
      } else if (prop.owner !== player.id) {
        const dice = rollTwo();
        const rent = (dice[0] + dice[1]) * 10;
        const owner = game.players.find((p) => p.id === prop.owner);
        addLog(game, `${player.name} rolled ${dice[0]}+${dice[1]} and owes ${owner.name} $${rent}.`);
        payFrom(game, player, rent, prop.owner);
      }
      return finishCardKeep();
    }
    case "collect":
      player.cash += card.amount;
      return finishCardKeep();
    case "pay":
      payFrom(game, player, card.amount, "bank");
      return finishCardKeep();
    case "pay-each-player": {
      const payments = activePlayers(game).filter((p) => p.id !== player.id).map((p) => ({ payerId: player.id, toId: p.id, amount: card.amount }));
      chainPayments(game, payments, 0);
      return finishCardKeep();
    }
    case "collect-from-each-player": {
      const payments = activePlayers(game).filter((p) => p.id !== player.id).map((p) => ({ payerId: p.id, toId: player.id, amount: card.amount }));
      chainPayments(game, payments, 0);
      return finishCardKeep();
    }
    case "move-relative":
      movePlayer(game, player, card.amount, { collectGo: false });
      resolveLanding(game, player);
      return finishCardKeep();
    case "goto-jail":
      sendToJail(game, player);
      return finishCardKeep();
    case "repairs": {
      let total = 0;
      for (const i of Object.keys(game.properties).map(Number)) {
        if (game.properties[i].owner !== player.id) continue;
        total += game.properties[i].hotel ? card.perHotel : game.properties[i].houses * card.perHouse;
      }
      if (total > 0) {
        addLog(game, `${player.name} owes the Bank $${total} for repairs.`);
        payFrom(game, player, total, "bank");
      }
      return finishCardKeep();
    }
    case "get-out-of-jail-free":
      player.jailCards[deckName] = true;
      keepOut = true;
      return finishCardKeep();
    default:
      return finishCardKeep();
  }
  function finishCardKeep() {
    if (!keepOut) game[discardKey].push(cardIdx);
  }
}

function startBuyDecision(game, player, spaceIndex) {
  game.pendingAction = { type: "await-buy", playerId: player.id, spaceIndex };
}

// Open, ascending (English-style) auction per the official rules: bidding stays open to anyone
// (any player, even one who declined to buy) until nobody will go higher. Bots never reveal their
// true ceiling up front — each one only raises incrementally, so a human bidder has to guess how
// far they'll go rather than simply topping a published maximum by $1. `botMaxes` (each bot's
// hidden willingness-to-pay) is stripped out before the pendingAction reaches any client — see
// sanitizeForClient.
export function startAuction(game, spaceIndex) {
  const bots = game.players.filter((p) => !p.bankrupt && !p.isHuman);
  const botMaxes = {};
  for (const bot of bots) botMaxes[bot.id] = botAuctionMax(game, bot, spaceIndex);
  game.pendingAction = { type: "auction", spaceIndex, currentBid: 0, currentBidderId: null, botMaxes, passedPlayerIds: [] };
  addLog(game, `Auction started for ${BOARD[spaceIndex].name}.`);
  botsCounterBid(game);
  maybeFinalizeAuction(game);
}

// Lets bots react to the current price, each raising by a modest increment (never straight to
// their max) as long as they're still willing and able to beat the current bid. Repeats until no
// bot wants to go further, simulating the back-and-forth of a live auction floor.
function botsCounterBid(game) {
  const pa = game.pendingAction;
  const space = BOARD[pa.spaceIndex];
  for (let round = 0; round < 200; round++) {
    let bestBotId = null;
    let bestBid = pa.currentBid;
    for (const id of Object.keys(pa.botMaxes)) {
      if (id === pa.currentBidderId) continue;
      const max = pa.botMaxes[id];
      if (max <= pa.currentBid) continue;
      const step = Math.max(10, Math.round((pa.currentBid || space.price) * 0.1));
      const bid = Math.min(max, pa.currentBid + step);
      if (bid > bestBid) {
        bestBid = bid;
        bestBotId = id;
      }
    }
    if (bestBotId === null) return;
    pa.currentBid = bestBid;
    pa.currentBidderId = bestBotId;
    const bot = game.players.find((p) => p.id === bestBotId);
    addLog(game, `${bot.name} bids $${bestBid} for ${space.name}.`);
  }
}

// The auction can only progress while some human might still raise it; once every eligible human
// has either passed or can't afford to beat the current bid (and bots have already had their say
// via botsCounterBid), it resolves on its own — critical for bot-only games, where no one would
// ever click Bid/Pass to end it.
function maybeFinalizeAuction(game) {
  const pa = game.pendingAction;
  if (!pa || pa.type !== "auction") return;
  // Whoever currently holds the top bid doesn't need to act again for the auction to end in their
  // favor — only check whether anyone ELSE could still outbid them.
  const stillIn = game.players.filter(
    (p) => p.id !== pa.currentBidderId && p.isHuman && !p.bankrupt && !pa.passedPlayerIds.includes(p.id) && p.cash > pa.currentBid
  );
  if (stillIn.length > 0) return;
  const space = BOARD[pa.spaceIndex];
  if (pa.currentBidderId) {
    const bidder = game.players.find((p) => p.id === pa.currentBidderId);
    bidder.cash -= pa.currentBid;
    game.properties[pa.spaceIndex].owner = bidder.id;
    addLog(game, `${bidder.name} won the auction for ${space.name} at $${pa.currentBid}.`);
  } else {
    addLog(game, `No bids. ${space.name} remains unowned.`);
  }
  game.pendingAction = null;
  game.stage = postRollStage(game);
}

function resolveLanding(game, player) {
  const space = BOARD[player.position];
  switch (space.type) {
    case "go":
    case "jail":
    case "free":
      break;
    case "tax": {
      const paid = payFrom(game, player, space.amount, "bank");
      if (paid) addLog(game, `${player.name} paid $${space.amount} ${space.name} to the Bank.`);
      break;
    }
    case "chance":
      drawCard(game, player, "chance");
      break;
    case "chest":
      drawCard(game, player, "chest");
      break;
    case "gotojail":
      sendToJail(game, player);
      break;
    case "property":
    case "railroad":
    case "utility": {
      const prop = game.properties[player.position];
      if (prop.owner === null) {
        startBuyDecision(game, player, player.position);
      } else if (prop.owner !== player.id) {
        const dice = game.lastDice;
        const rent = computeRent(game, player.position, dice[0] + dice[1]);
        if (rent > 0) {
          const owner = game.players.find((p) => p.id === prop.owner);
          addLog(game, `${player.name} owes ${owner.name} $${rent} rent for ${space.name}.`);
          payFrom(game, player, rent, prop.owner);
        }
      }
      break;
    }
  }
}

function doRoll(game, player) {
  const dice = rollTwo();
  game.lastDice = dice;
  const isDouble = dice[0] === dice[1];
  if (isDouble) player.consecutiveDoubles += 1;
  else player.consecutiveDoubles = 0;
  addLog(game, `${player.name} rolled ${dice[0]} and ${dice[1]}.`);
  if (isDouble && player.consecutiveDoubles === 3) {
    addLog(game, `${player.name} rolled doubles three times in a row!`);
    sendToJail(game, player);
    game.stage = "awaiting-post-roll";
    return;
  }
  movePlayer(game, player, dice[0] + dice[1]);
  resolveLanding(game, player);
  settleStage(game, postRollStage);
}

export function roll(game, sessionId) {
  const player = currentPlayer(game);
  if (player.sessionId !== sessionId) return { error: "Not your turn." };
  if (game.phase !== "playing" || game.pendingAction || player.inJail || game.stage !== "awaiting-roll" || player.bankrupt) return { error: "Cannot roll now." };
  doRoll(game, player);
  runBotLoop(game);
  return {};
}

export function buy(game, sessionId) {
  const pa = game.pendingAction;
  if (!pa || pa.type !== "await-buy") return { error: "No property to buy." };
  const p = game.players.find((pl) => pl.id === pa.playerId);
  if (p.sessionId !== sessionId) return { error: "Not your decision to make." };
  const space = BOARD[pa.spaceIndex];
  if (p.cash < space.price) return { error: "Not enough cash." };
  p.cash -= space.price;
  game.properties[pa.spaceIndex].owner = p.id;
  addLog(game, `${p.name} bought ${space.name} for $${space.price}.`);
  game.pendingAction = null;
  game.stage = postRollStage(game);
  runBotLoop(game);
  return {};
}

export function decline(game, sessionId) {
  const pa = game.pendingAction;
  if (!pa || pa.type !== "await-buy") return { error: "No property pending." };
  const p = game.players.find((pl) => pl.id === pa.playerId);
  if (p.sessionId !== sessionId) return { error: "Not your decision to make." };
  startAuction(game, pa.spaceIndex);
  runBotLoop(game);
  return {};
}

export function auctionBid(game, sessionId, amount) {
  const pa = game.pendingAction;
  if (!pa || pa.type !== "auction") return { error: "No auction in progress." };
  const bidder = game.players.find((p) => p.sessionId === sessionId && !p.bankrupt);
  if (!bidder) return { error: "You are not in this game." };
  if (pa.passedPlayerIds.includes(bidder.id)) return { error: "You've already passed on this auction." };
  amount = Math.round(Number(amount));
  if (!(amount > pa.currentBid)) return { error: "Bid must exceed the current bid of $" + pa.currentBid + "." };
  if (amount > bidder.cash) return { error: "You don't have that much cash." };
  pa.currentBid = amount;
  pa.currentBidderId = bidder.id;
  addLog(game, `${bidder.name} bids $${amount} for ${BOARD[pa.spaceIndex].name}.`);
  botsCounterBid(game);
  maybeFinalizeAuction(game);
  runBotLoop(game);
  return {};
}

export function auctionPass(game, sessionId) {
  const pa = game.pendingAction;
  if (!pa || pa.type !== "auction") return { error: "No auction in progress." };
  const passer = game.players.find((p) => p.sessionId === sessionId && !p.bankrupt);
  if (!passer) return { error: "You are not in this game." };
  if (!pa.passedPlayerIds.includes(passer.id)) {
    pa.passedPlayerIds.push(passer.id);
    addLog(game, `${passer.name} passed on the auction for ${BOARD[pa.spaceIndex].name}.`);
  }
  maybeFinalizeAuction(game);
  runBotLoop(game);
  return {};
}

function canBuildOn(game, player, spaceIndex) {
  const space = BOARD[spaceIndex];
  if (space.type !== "property") return "Not a buildable property.";
  const prop = game.properties[spaceIndex];
  if (prop.owner !== player.id) return "You don't own this property.";
  if (prop.mortgaged) return "Property is mortgaged.";
  if (prop.hotel) return "Already has a hotel.";
  const idxs = groupIndexes(space.group);
  if (!idxs.every((i) => game.properties[i].owner === player.id && !game.properties[i].mortgaged)) return "You must own the entire color group.";
  const minHouses = Math.min(...idxs.map((i) => (game.properties[i].hotel ? 5 : game.properties[i].houses)));
  const thisHouses = prop.hotel ? 5 : prop.houses;
  if (thisHouses > minHouses) return "Must build evenly across the color group.";
  if (prop.houses === 4) {
    if (game.hotelsLeft <= 0) return "No hotels left in the bank.";
  } else if (game.housesLeft <= 0) {
    return "No houses left in the bank.";
  }
  return null;
}

export function build(game, sessionId, spaceIndex) {
  const player = resolveActingPlayer(game, sessionId);
  if (!player) return { error: "Not your turn." };
  const err = canBuildOn(game, player, spaceIndex);
  if (err) return { error: err };
  const space = BOARD[spaceIndex];
  const prop = game.properties[spaceIndex];
  if (player.cash < space.houseCost) return { error: "Not enough cash." };
  player.cash -= space.houseCost;
  if (prop.houses === 4) {
    prop.houses = 0;
    prop.hotel = true;
    game.hotelsLeft -= 1;
    addLog(game, `${player.name} built a hotel on ${space.name}.`);
  } else {
    prop.houses += 1;
    game.housesLeft -= 1;
    addLog(game, `${player.name} built a house on ${space.name} (${prop.houses}).`);
  }
  return {};
}

export function sellBuilding(game, sessionId, spaceIndex) {
  const player = resolveActingPlayer(game, sessionId);
  if (!player) return { error: "Not your turn." };
  const space = BOARD[spaceIndex];
  const prop = game.properties[spaceIndex];
  if (prop.owner !== player.id) return { error: "You don't own this property." };
  if (!prop.hotel && prop.houses === 0) return { error: "No buildings to sell." };
  const idxs = groupIndexes(space.group);
  const maxHouses = Math.max(...idxs.map((i) => (game.properties[i].hotel ? 5 : game.properties[i].houses)));
  const thisHouses = prop.hotel ? 5 : prop.houses;
  if (thisHouses < maxHouses) return { error: "Must sell evenly across the color group (sell from the highest first)." };
  if (prop.hotel) {
    prop.hotel = false;
    prop.houses = 4;
    game.hotelsLeft += 1;
    player.cash += Math.round(space.houseCost / 2);
    addLog(game, `${player.name} sold the hotel on ${space.name} back to 4 houses.`);
  } else {
    prop.houses -= 1;
    game.housesLeft += 1;
    player.cash += Math.round(space.houseCost / 2);
    addLog(game, `${player.name} sold a house on ${space.name} for $${Math.round(space.houseCost / 2)}.`);
  }
  return {};
}

export function mortgage(game, sessionId, spaceIndex) {
  const player = resolveActingPlayer(game, sessionId);
  if (!player) return { error: "Not your turn." };
  const prop = game.properties[spaceIndex];
  if (prop.owner !== player.id) return { error: "You don't own this property." };
  if (prop.houses > 0 || prop.hotel) return { error: "Sell buildings on this property first." };
  if (prop.mortgaged) return { error: "Already mortgaged." };
  prop.mortgaged = true;
  const value = mortgageValue(spaceIndex);
  player.cash += value;
  addLog(game, `${player.name} mortgaged ${BOARD[spaceIndex].name} for $${value}.`);
  return {};
}

export function unmortgage(game, sessionId, spaceIndex) {
  const player = resolveActingPlayer(game, sessionId);
  if (!player) return { error: "Not your turn." };
  const prop = game.properties[spaceIndex];
  if (prop.owner !== player.id) return { error: "You don't own this property." };
  if (!prop.mortgaged) return { error: "Not mortgaged." };
  const cost = unmortgageCost(spaceIndex);
  if (player.cash < cost) return { error: "Not enough cash." };
  player.cash -= cost;
  prop.mortgaged = false;
  addLog(game, `${player.name} paid $${cost} to lift the mortgage on ${BOARD[spaceIndex].name}.`);
  return {};
}

export function proposeTrade(game, sessionId, { toPlayerId, offerCash = 0, offerProperties = [], requestCash = 0, requestProperties = [] }) {
  const proposer = game.players.find((p) => p.sessionId === sessionId && !p.bankrupt);
  if (!proposer) return { error: "You are not in this game." };
  if (game.pendingAction) return { error: "Another action is already pending." };
  const other = game.players.find((p) => p.id === toPlayerId);
  if (!other || other.bankrupt || other.id === proposer.id) return { error: "Invalid trade partner." };
  if (proposer.cash < offerCash) return { error: "You don't have that much cash to offer." };
  if (other.cash < requestCash) return { error: other.name + " doesn't have that much cash." };
  for (const i of offerProperties) if (game.properties[i].owner !== proposer.id) return { error: "You don't own one of the offered properties." };
  for (const i of requestProperties) if (game.properties[i].owner !== other.id) return { error: other.name + " doesn't own one of the requested properties." };

  if (other.isHuman) {
    // Needs the other player's own confirmation; doesn't block or advance anyone's turn.
    game.pendingAction = { type: "trade-offer", fromPlayerId: proposer.id, toPlayerId: other.id, offerCash, offerProperties, requestCash, requestProperties };
    addLog(game, `${proposer.name} offers ${other.name} a trade.`);
    return { pending: true };
  }

  const accepted = botTradeResponse(game, other, { offerCash, offerProperties, requestCash, requestProperties });
  if (!accepted) {
    addLog(game, `${other.name} rejected ${proposer.name}'s trade offer.`);
    return { accepted: false };
  }
  proposer.cash += requestCash - offerCash;
  other.cash += offerCash - requestCash;
  for (const i of offerProperties) game.properties[i].owner = other.id;
  for (const i of requestProperties) game.properties[i].owner = proposer.id;
  addLog(game, `${other.name} accepted ${proposer.name}'s trade offer!`);
  return { accepted: true };
}

export function respondTrade(game, sessionId, accept) {
  const pa = game.pendingAction;
  if (!pa || pa.type !== "trade-offer") return { error: "No trade offer pending." };
  const proposer = game.players.find((p) => p.id === pa.fromPlayerId);
  const responder = game.players.find((p) => p.id === pa.toPlayerId);
  if (responder.sessionId !== sessionId) return { error: "Not your trade offer to respond to." };
  const key = pa.fromPlayerId + ":" + pa.requestProperties[0];
  game.tradeRejections = game.tradeRejections || {};
  game.pendingAction = null;
  if (accept) {
    proposer.cash -= pa.offerCash;
    responder.cash += pa.offerCash;
    for (const i of pa.offerProperties) game.properties[i].owner = responder.id;
    for (const i of pa.requestProperties) game.properties[i].owner = proposer.id;
    addLog(game, `${responder.name} accepted ${proposer.name}'s trade offer.`);
    delete game.tradeRejections[key];
  } else {
    game.tradeRejections[key] = (game.tradeRejections[key] || 0) + 1;
    addLog(game, `${responder.name} rejected ${proposer.name}'s trade offer.`);
  }
  // A bot's own trade offer stands in for its turn-ending step; a freeform human-to-human
  // offer (raised any time) must not skip or advance whoever's turn it actually is.
  if (pa.advanceTurnOnResolve) nextPlayer(game);
  runBotLoop(game);
  return { accepted: !!accept };
}

function nextPlayer(game) {
  const n = game.players.length;
  let idx = game.currentPlayerIndex;
  for (let step = 0; step < n; step++) {
    idx = (idx + 1) % n;
    if (!game.players[idx].bankrupt) break;
  }
  game.currentPlayerIndex = idx;
  game.stage = "awaiting-roll";
  game.lastDice = [0, 0];
  recordCashSnapshot(game);
  game.turnCount = (game.turnCount || 0) + 1;
  maybeEndStalemate(game);
}

// The rulebook has no stalemate-breaker for ordinary play — in principle, two well-capitalized
// players can trade rent back and forth forever if neither's cash ever dips below what they could
// owe. Hasbro's own tournament rules handle exactly this with a time limit resolved by total
// assets, so once a game runs unusually long without a winner, it's ended the same way: by net
// worth (cash, plus properties at purchase price, plus houses/hotels at build cost).
const STALEMATE_TURN_LIMIT = 300;

function netWorth(game, player) {
  let worth = player.cash;
  for (const key of Object.keys(game.properties)) {
    const i = Number(key);
    const prop = game.properties[i];
    if (prop.owner !== player.id) continue;
    const space = BOARD[i];
    worth += prop.mortgaged ? mortgageValue(i) : space.price;
    if (space.type === "property") worth += prop.hotel ? space.houseCost * 5 : prop.houses * space.houseCost;
  }
  return worth;
}

function maybeEndStalemate(game) {
  if (game.phase !== "playing" || game.turnCount < STALEMATE_TURN_LIMIT) return;
  const active = activePlayers(game);
  if (active.length <= 1) return;
  let best = active[0];
  let bestWorth = netWorth(game, best);
  for (const p of active.slice(1)) {
    const w = netWorth(game, p);
    if (w > bestWorth) {
      best = p;
      bestWorth = w;
    }
  }
  game.phase = "gameover";
  game.winnerId = best.id;
  addLog(game, `No winner after ${game.turnCount} turns — ${best.name} wins by net worth ($${bestWorth}).`);
}

// One entry per turn boundary: each player's cash, in player order, for the "ticker" chart.
function recordCashSnapshot(game) {
  game.cashHistory = game.cashHistory || [];
  game.cashHistory.push(game.players.map((p) => p.cash));
  if (game.cashHistory.length > 200) game.cashHistory.splice(0, game.cashHistory.length - 200);
}

export function endTurn(game, sessionId) {
  const player = currentPlayer(game);
  if (player.sessionId !== sessionId) return { error: "Not your turn." };
  if (game.pendingAction) return { error: "Resolve the pending action first." };
  if (game.stage === "awaiting-roll" && !player.inJail) return { error: "Roll the dice first." };
  nextPlayer(game);
  runBotLoop(game);
  return {};
}

// Jail actions (human).
export function jailPay(game, sessionId) {
  const player = currentPlayer(game);
  if (player.sessionId !== sessionId || !player.inJail) return { error: "Not applicable." };
  if (player.cash < 50) return { error: "Not enough cash." };
  player.cash -= 50;
  player.inJail = false;
  addLog(game, `${player.name} paid $50 bail.`);
  game.stage = "awaiting-roll";
  return {};
}

export function jailCard(game, sessionId) {
  const player = currentPlayer(game);
  if (player.sessionId !== sessionId || !player.inJail) return { error: "Not applicable." };
  const deck = player.jailCards.chance ? "chance" : player.jailCards.chest ? "chest" : null;
  if (!deck) return { error: "No Get Out of Jail Free card." };
  player.jailCards[deck] = false;
  (deck === "chance" ? game.chanceDiscard : game.chestDiscard).push(
    deck === "chance" ? CHANCE_CARDS.findIndex((c) => c.type === "get-out-of-jail-free") : CHEST_CARDS.findIndex((c) => c.type === "get-out-of-jail-free")
  );
  player.inJail = false;
  addLog(game, `${player.name} used a Get Out of Jail Free card.`);
  game.stage = "awaiting-roll";
  return {};
}

export function jailRoll(game, sessionId) {
  const player = currentPlayer(game);
  if (player.sessionId !== sessionId || !player.inJail) return { error: "Not applicable." };
  const dice = rollTwo();
  game.lastDice = dice;
  player.jailTurns += 1;
  addLog(game, `${player.name} rolled ${dice[0]} and ${dice[1]} trying to escape jail.`);
  if (dice[0] === dice[1]) {
    player.inJail = false;
    player.jailTurns = 0;
    addLog(game, `${player.name} rolled doubles and got out of jail!`);
    movePlayer(game, player, dice[0] + dice[1]);
    resolveLanding(game, player);
    settleStage(game, "awaiting-post-roll");
    runBotLoop(game);
    return {};
  }
  if (player.jailTurns >= 3) {
    addLog(game, `${player.name} failed 3 times and must pay $50.`);
    payFrom(game, player, 50, "bank", { type: "jail-release", diceTotal: dice[0] + dice[1] });
    if (!game.pendingAction) releaseFromJailAndMove(game, player, dice[0] + dice[1]);
    runBotLoop(game);
    return {};
  }
  game.stage = "awaiting-post-roll";
  runBotLoop(game);
  return {};
}

// --- Bot automation ---

// Decides a bot's own pending buy-or-auction decision immediately, the same way whether it came
// from an ordinary roll or from landing on a property right after a jail escape. Without this, a
// bot that escapes jail (doubles, or paying after 3 failed attempts) and lands on an unowned
// property would leave an unresolved "await-buy" pendingAction with no one around to ever decide
// it — runBotLoop refuses to advance while any pendingAction is set, so the game hangs for good.
function botResolveAwaitBuy(game, bot) {
  const pa = game.pendingAction;
  if (!pa || pa.type !== "await-buy" || pa.playerId !== bot.id) return;
  if (botShouldBuy(game, bot, pa.spaceIndex)) {
    const space = BOARD[pa.spaceIndex];
    bot.cash -= space.price;
    game.properties[pa.spaceIndex].owner = bot.id;
    addLog(game, `${bot.name} bought ${space.name} for $${space.price}.`);
    game.pendingAction = null;
    game.stage = postRollStage(game);
  } else {
    startAuction(game, pa.spaceIndex);
  }
}

function botTurnJailDecision(game, bot) {
  const decision = botJailDecision(bot);
  if (decision === "card") {
    const deck = bot.jailCards.chance ? "chance" : "chest";
    bot.jailCards[deck] = false;
    bot.inJail = false;
    addLog(game, `${bot.name} used a Get Out of Jail Free card.`);
  } else if (decision === "pay") {
    payFrom(game, bot, 50, "bank");
    bot.inJail = false;
    addLog(game, `${bot.name} paid $50 bail.`);
  } else {
    const dice = rollTwo();
    game.lastDice = dice;
    bot.jailTurns += 1;
    addLog(game, `${bot.name} rolled ${dice[0]} and ${dice[1]} trying to escape jail.`);
    if (dice[0] === dice[1]) {
      bot.inJail = false;
      bot.jailTurns = 0;
      movePlayer(game, bot, dice[0] + dice[1]);
      resolveLanding(game, bot);
      botResolveAwaitBuy(game, bot);
      settleStage(game, "awaiting-post-roll");
      return;
    }
    if (bot.jailTurns >= 3) {
      payFrom(game, bot, 50, "bank");
      bot.inJail = false;
      bot.jailTurns = 0;
      if (!bot.bankrupt) {
        movePlayer(game, bot, dice[0] + dice[1]);
        resolveLanding(game, bot);
        botResolveAwaitBuy(game, bot);
      }
      settleStage(game, "awaiting-post-roll");
      return;
    }
    // Stays in jail; turn ends.
    nextPlayer(game);
    return;
  }
  game.stage = "awaiting-roll";
}

function botTurnStep(game) {
  const bot = currentPlayer(game);
  if (bot.bankrupt) {
    nextPlayer(game);
    return;
  }
  if (bot.inJail && game.stage === "awaiting-roll") {
    botTurnJailDecision(game, bot);
    return;
  }
  if (game.stage === "awaiting-roll") {
    doRoll(game, bot);
    botResolveAwaitBuy(game, bot);
    return;
  }
  if (game.stage === "awaiting-post-roll") {
    if (bot.consecutiveDoubles > 0 && bot.consecutiveDoubles < 3 && !bot.inJail) {
      game.stage = "awaiting-roll";
      return;
    }
    // Keep building, across every complete group this bot owns, for as long as it can still
    // afford to — not just one house per turn. Bounded by the bank's house/hotel supply anyway,
    // but cap the loop regardless so a logic bug here can't hang a turn.
    for (let i = 0; i < 50; i++) {
      const buildTarget = botWantsToBuild(game, bot);
      if (buildTarget === null) break;
      const space = BOARD[buildTarget];
      const prop = game.properties[buildTarget];
      if (bot.cash < space.houseCost || canBuildOn(game, bot, buildTarget)) break;
      bot.cash -= space.houseCost;
      if (prop.houses === 4) {
        prop.houses = 0;
        prop.hotel = true;
        game.hotelsLeft -= 1;
        addLog(game, `${bot.name} built a hotel on ${space.name}.`);
      } else {
        prop.houses += 1;
        game.housesLeft -= 1;
        addLog(game, `${bot.name} built a house on ${space.name}.`);
      }
    }

    const tradeOffer = botWantsToTrade(game, bot);
    if (tradeOffer) {
      const target = game.players.find((p) => p.id === tradeOffer.toPlayerId);
      if (target.isHuman) {
        game.pendingAction = { type: "trade-offer", fromPlayerId: bot.id, advanceTurnOnResolve: true, ...tradeOffer };
        const space = BOARD[tradeOffer.requestProperties[0]];
        addLog(game, `${bot.name} offers ${target.name} a trade for ${space.name}.`);
        return;
      }
      const key = bot.id + ":" + tradeOffer.requestProperties[0];
      game.tradeRejections = game.tradeRejections || {};
      const accepted = botTradeResponse(game, target, tradeOffer);
      if (accepted) {
        bot.cash -= tradeOffer.offerCash;
        target.cash += tradeOffer.offerCash;
        for (const i of tradeOffer.offerProperties) game.properties[i].owner = target.id;
        for (const i of tradeOffer.requestProperties) game.properties[i].owner = bot.id;
        addLog(game, `${bot.name} traded with ${target.name} for ${BOARD[tradeOffer.requestProperties[0]].name}.`);
        delete game.tradeRejections[key];
      } else {
        game.tradeRejections[key] = (game.tradeRejections[key] || 0) + 1;
        addLog(game, `${target.name} rejected ${bot.name}'s trade offer.`);
      }
    }

    nextPlayer(game);
  }
}

// Advances at most one bot step per call, rather than resolving a whole bot cascade at once.
// This keeps any single request cheap (no Workers CPU-time risk even with all-bot games that
// never naturally stop) and, since the client re-polls /api/continue on a fixed interval
// whenever a bot is up, makes each bot's actions appear paced rather than instant — so players
// (and spectators) can actually follow what bots are doing turn by turn.
export function runBotLoop(game) {
  if (game.phase === "playing" && !game.pendingAction && !currentPlayer(game).isHuman) {
    botTurnStep(game);
  }
  return {};
}
