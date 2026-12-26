// Standard UK/International Monopoly board: 40 spaces, index 0-39.
export const BOARD = [
  { type: "go", name: "GO" },
  { type: "property", name: "Old Kent Road", group: "brown", price: 60, houseCost: 50, rent: [2, 10, 30, 90, 160, 250] },
  { type: "chest", name: "Community Chest" },
  { type: "property", name: "Whitechapel Road", group: "brown", price: 60, houseCost: 50, rent: [4, 20, 60, 180, 320, 450] },
  { type: "tax", name: "Income Tax", amount: 200 },
  { type: "railroad", name: "King's Cross Station", price: 200 },
  { type: "property", name: "The Angel, Islington", group: "lightblue", price: 100, houseCost: 50, rent: [6, 30, 90, 270, 400, 550] },
  { type: "chance", name: "Chance" },
  { type: "property", name: "Euston Road", group: "lightblue", price: 100, houseCost: 50, rent: [6, 30, 90, 270, 400, 550] },
  { type: "property", name: "Pentonville Road", group: "lightblue", price: 120, houseCost: 50, rent: [8, 40, 100, 300, 450, 600] },
  { type: "jail", name: "Jail / Just Visiting" },
  { type: "property", name: "Pall Mall", group: "pink", price: 140, houseCost: 100, rent: [10, 50, 150, 450, 625, 750] },
  { type: "utility", name: "Electric Company", price: 150 },
  { type: "property", name: "Whitehall", group: "pink", price: 140, houseCost: 100, rent: [10, 50, 150, 450, 625, 750] },
  { type: "property", name: "Northumberland Avenue", group: "pink", price: 160, houseCost: 100, rent: [12, 60, 180, 500, 700, 900] },
  { type: "railroad", name: "Marylebone Station", price: 200 },
  { type: "property", name: "Bow Street", group: "orange", price: 180, houseCost: 100, rent: [14, 70, 200, 550, 750, 950] },
  { type: "chest", name: "Community Chest" },
  { type: "property", name: "Marlborough Street", group: "orange", price: 180, houseCost: 100, rent: [14, 70, 200, 550, 750, 950] },
  { type: "property", name: "Vine Street", group: "orange", price: 200, houseCost: 100, rent: [16, 80, 220, 600, 800, 1000] },
  { type: "free", name: "Free Parking" },
  { type: "property", name: "Strand", group: "red", price: 220, houseCost: 150, rent: [18, 90, 250, 700, 875, 1050] },
  { type: "chance", name: "Chance" },
  { type: "property", name: "Fleet Street", group: "red", price: 220, houseCost: 150, rent: [18, 90, 250, 700, 875, 1050] },
  { type: "property", name: "Trafalgar Square", group: "red", price: 240, houseCost: 150, rent: [20, 100, 300, 750, 925, 1100] },
  { type: "railroad", name: "Fenchurch Street Station", price: 200 },
  { type: "property", name: "Leicester Square", group: "yellow", price: 260, houseCost: 150, rent: [22, 110, 330, 800, 975, 1150] },
  { type: "property", name: "Coventry Street", group: "yellow", price: 260, houseCost: 150, rent: [22, 110, 330, 800, 975, 1150] },
  { type: "utility", name: "Water Works", price: 150 },
  { type: "property", name: "Piccadilly", group: "yellow", price: 280, houseCost: 150, rent: [24, 120, 360, 850, 1025, 1200] },
  { type: "gotojail", name: "Go To Jail" },
  { type: "property", name: "Regent Street", group: "green", price: 300, houseCost: 200, rent: [26, 130, 390, 900, 1100, 1275] },
  { type: "property", name: "Oxford Street", group: "green", price: 300, houseCost: 200, rent: [26, 130, 390, 900, 1100, 1275] },
  { type: "chest", name: "Community Chest" },
  { type: "property", name: "Bond Street", group: "green", price: 320, houseCost: 200, rent: [28, 150, 450, 1000, 1200, 1400] },
  { type: "railroad", name: "Liverpool Street Station", price: 200 },
  { type: "chance", name: "Chance" },
  { type: "property", name: "Park Lane", group: "darkblue", price: 350, houseCost: 200, rent: [35, 175, 500, 1100, 1300, 1500] },
  { type: "tax", name: "Super Tax", amount: 100 },
  { type: "property", name: "Mayfair", group: "darkblue", price: 400, houseCost: 200, rent: [50, 200, 600, 1400, 1700, 2000] },
];

export const RAILROAD_INDEXES = [5, 15, 25, 35];
export const UTILITY_INDEXES = [12, 28];
export const RAILROAD_RENT = [25, 50, 100, 200];

export const GROUP_COLORS = {
  brown: "#8B4513",
  lightblue: "#87CEEB",
  pink: "#FF69B4",
  orange: "#FFA500",
  red: "#FF0000",
  yellow: "#FFD700",
  green: "#2E8B57",
  darkblue: "#1E3A8A",
};

export function groupIndexes(group) {
  const out = [];
  for (let i = 0; i < BOARD.length; i++) if (BOARD[i].group === group) out.push(i);
  return out;
}

export function isPurchasable(index) {
  const t = BOARD[index].type;
  return t === "property" || t === "railroad" || t === "utility";
}

export function mortgageValue(index) {
  return Math.round(BOARD[index].price / 2);
}

export function unmortgageCost(index) {
  // Standard rule: pay back mortgage value plus 10% interest.
  return Math.round(mortgageValue(index) * 1.1);
}
