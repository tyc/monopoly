// Standard 16-card Chance and Community Chest decks.
export const CHANCE_CARDS = [
  { text: "Advance to Go (Collect $200)", type: "advance-to", target: 0 },
  { text: "Advance to Trafalgar Square. If you pass Go, collect $200", type: "advance-to", target: 24 },
  { text: "Advance to Pall Mall. If you pass Go, collect $200", type: "advance-to", target: 11 },
  { text: "Advance token to the nearest Utility. If unowned, you may buy it from the Bank. If owned, throw dice and pay owner 10 times the amount thrown.", type: "advance-nearest-utility" },
  { text: "Advance token to the nearest Railroad and pay owner twice the rent. If unowned, you may buy it from the Bank.", type: "advance-nearest-railroad" },
  { text: "Advance token to the nearest Railroad and pay owner twice the rent. If unowned, you may buy it from the Bank.", type: "advance-nearest-railroad" },
  { text: "Bank pays you dividend of $50", type: "collect", amount: 50 },
  { text: "Get Out of Jail Free. This card may be kept until needed.", type: "get-out-of-jail-free" },
  { text: "Go Back 3 Spaces", type: "move-relative", amount: -3 },
  { text: "Go to Jail. Do not pass Go, do not collect $200", type: "goto-jail" },
  { text: "Make general repairs on all your property: pay $25 per house, $100 per hotel", type: "repairs", perHouse: 25, perHotel: 100 },
  { text: "Pay poor tax of $15", type: "pay", amount: 15 },
  { text: "Take a trip to King's Cross Station. If you pass Go, collect $200", type: "advance-to", target: 5 },
  { text: "Advance to Mayfair", type: "advance-to", target: 39 },
  { text: "You have been elected Chairman of the Board. Pay each player $50", type: "pay-each-player", amount: 50 },
  { text: "Your building loan matures. Collect $150", type: "collect", amount: 150 },
];

export const CHEST_CARDS = [
  { text: "Advance to Go (Collect $200)", type: "advance-to", target: 0 },
  { text: "Bank error in your favor. Collect $200", type: "collect", amount: 200 },
  { text: "Doctor's fees. Pay $50", type: "pay", amount: 50 },
  { text: "From sale of stock you get $50", type: "collect", amount: 50 },
  { text: "Get Out of Jail Free. This card may be kept until needed.", type: "get-out-of-jail-free" },
  { text: "Go to Jail. Do not pass Go, do not collect $200", type: "goto-jail" },
  { text: "Holiday fund matures. Receive $100", type: "collect", amount: 100 },
  { text: "Income tax refund. Collect $20", type: "collect", amount: 20 },
  { text: "It is your birthday. Collect $10 from every other player", type: "collect-from-each-player", amount: 10 },
  { text: "Life insurance matures. Collect $100", type: "collect", amount: 100 },
  { text: "Pay hospital fees of $100", type: "pay", amount: 100 },
  { text: "Pay school fees of $50", type: "pay", amount: 50 },
  { text: "Receive $25 consultancy fee", type: "collect", amount: 25 },
  { text: "You are assessed for street repairs: $40 per house, $115 per hotel", type: "repairs", perHouse: 40, perHotel: 115 },
  { text: "You have won second prize in a beauty contest. Collect $10", type: "collect", amount: 10 },
  { text: "You inherit $100", type: "collect", amount: 100 },
];

export function shuffledIndexes(n) {
  const arr = Array.from({ length: n }, (_, i) => i);
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
