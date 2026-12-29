import { BOARD, groupIndexes } from "./board.js";

// How much cash a bot insists on keeping untouched, scaled by its personality: a cautious bot
// (aggressiveness near 0) hoards up to $300, a loose one (near 1) is comfortable down to $50.
// Randomized once per bot per game (see mkPlayer in engine.js) so bots don't all play identically.
function cashReserve(player) {
  const aggressiveness = player.aggressiveness ?? 0.5;
  return Math.round(300 - aggressiveness * 250);
}

export function botShouldBuy(game, player, spaceIndex) {
  const space = BOARD[spaceIndex];
  const reserve = cashReserve(player);
  if (player.cash - space.price < reserve) return player.cash >= space.price && Math.random() < 0.15;
  return true;
}

// Bots' private maximum bid for an auctioned property.
export function botAuctionMax(game, bot, spaceIndex) {
  const space = BOARD[spaceIndex];
  const base = space.price || 100;
  const aggressiveness = bot.aggressiveness ?? 0.5;
  let value = base * (0.4 + aggressiveness * 0.4 + Math.random() * 0.4);
  // Bots value a property more if it would complete (or nearly complete) a color group they own.
  if (space.group) {
    const idxs = groupIndexes(space.group);
    const ownedByBot = idxs.filter((i) => game.properties[i] && game.properties[i].owner === bot.id).length;
    if (ownedByBot === idxs.length - 1) value = base * (1.1 + Math.random() * 0.4);
  }
  const affordable = bot.cash - cashReserve(bot);
  return Math.max(0, Math.min(Math.round(value), affordable));
}

export function botJailDecision(bot) {
  if (bot.jailCards.chance || bot.jailCards.chest) return "card";
  if (bot.cash - 50 >= cashReserve(bot)) return "pay";
  return "roll";
}

// Houses/hotels compound rent income dramatically, so building is almost always the right move
// once a monopoly is formed — unlike buying/auctions/trades, this isn't scaled by personality,
// just a small flat safety buffer against an imminent rent payment. engine.js calls this
// repeatedly in a loop each turn (not just once) so a bot keeps building, across every complete
// group it owns, for as long as it can still afford to.
const BUILD_SAFETY_BUFFER = 100;

export function botWantsToBuild(game, bot) {
  if (bot.cash < BUILD_SAFETY_BUFFER) return null;
  const groups = new Set(Object.values(BOARD).map((s) => s.group).filter(Boolean));
  for (const group of groups) {
    const idxs = groupIndexes(group);
    const ownsAll = idxs.every((i) => game.properties[i] && game.properties[i].owner === bot.id && !game.properties[i].mortgaged);
    if (!ownsAll) continue;
    // find the property in this group with the fewest houses that isn't already a hotel
    let target = null;
    for (const i of idxs) {
      const p = game.properties[i];
      if (p.hotel) continue;
      if (target === null || p.houses < game.properties[target].houses) target = i;
    }
    if (target !== null) return target;
  }
  return null;
}

// Looks for a color group where this bot owns all but one property, and proposes
// buying out the missing piece from whoever holds it (human or another bot).
export function botWantsToTrade(game, bot) {
  const groups = new Set(Object.values(BOARD).map((s) => s.group).filter(Boolean));
  for (const group of groups) {
    const idxs = groupIndexes(group);
    const ownedByBot = idxs.filter((i) => game.properties[i] && game.properties[i].owner === bot.id);
    if (ownedByBot.length !== idxs.length - 1) continue;
    const target = idxs.find((i) => !ownedByBot.includes(i));
    const prop = game.properties[target];
    if (!prop || prop.owner === null || prop.owner === bot.id || prop.mortgaged) continue;
    const owner = game.players.find((p) => p.id === prop.owner);
    if (!owner || owner.bankrupt) continue;

    // Sweeten the offer each time it's turned down, instead of repeating the same one forever.
    // After enough rejections, give up on this particular property.
    const rejections = (game.tradeRejections && game.tradeRejections[bot.id + ":" + target]) || 0;
    if (rejections >= 5) continue;

    const basePrice = BOARD[target].price || 100;
    const aggressiveness = bot.aggressiveness ?? 0.5;
    const maxCash = Math.max(0, bot.cash - cashReserve(bot));
    const multiplier = 1.2 + aggressiveness * 0.6 + rejections * 0.4;
    const offerCash = Math.min(maxCash, Math.round(basePrice * multiplier));
    if (offerCash < Math.round(basePrice * 0.75)) continue;

    // Sweeten with a spare property the bot holds alone in its group (no value to the bot yet).
    // Never offer away a property from the very group being completed by this trade.
    let spare = null;
    for (const key of Object.keys(game.properties)) {
      const i = Number(key);
      if (i === target || game.properties[i].owner !== bot.id) continue;
      const s = BOARD[i];
      if (!s.group || s.group === group) continue;
      const mates = groupIndexes(s.group).filter((gi) => gi !== i);
      const ownsMate = mates.some((gi) => game.properties[gi] && game.properties[gi].owner === bot.id);
      if (!ownsMate) { spare = i; break; }
    }

    return {
      toPlayerId: owner.id,
      offerCash,
      offerProperties: spare !== null ? [spare] : [],
      requestCash: 0,
      requestProperties: [target],
    };
  }
  return null;
}

export function botTradeResponse(game, bot, trade) {
  // Rough value estimate: cash + property price, weighted up if it completes a monopoly.
  function side(cash, propIdxs) {
    let v = cash;
    for (const i of propIdxs) {
      const space = BOARD[i];
      let pv = space.price || 100;
      if (space.group) {
        const idxs = groupIndexes(space.group);
        const ownedAfter = idxs.filter((gi) => (propIdxs.includes(gi) ? true : game.properties[gi] && game.properties[gi].owner === bot.id)).length;
        if (ownedAfter === idxs.length) pv *= 1.5;
      }
      v += pv;
    }
    return v;
  }
  const bgetsValue = side(trade.offerCash, trade.offerProperties);
  const bgivesValue = side(trade.requestCash, trade.requestProperties);
  // An aggressive bot will accept a deal down to 15% under fair value to close it; a cautious one
  // holds out for a 5% premium.
  const aggressiveness = bot.aggressiveness ?? 0.5;
  const threshold = 1.05 - aggressiveness * 0.2;
  return bgetsValue >= bgivesValue * threshold;
}
