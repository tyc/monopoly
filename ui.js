// Escapes an attribute value for the server-rendered <head>, built in app.js's own JS context —
// distinct from the client-side esc() defined further down inside the generated <script> string.
function escAttr(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export function renderPage(BOARD, GROUP_COLORS, meta) {
  const boardJson = JSON.stringify(BOARD);
  const colorsJson = JSON.stringify(GROUP_COLORS);
  const origin = (meta && meta.origin) || "";
  const pageUrl = meta && meta.roomCode ? origin + "/r/" + meta.roomCode : origin;
  const description = "Play live, standard-rules Monopoly in your browser. Share a room link with friends, or let AI bots fill the empty seats.";
  // Link-preview cards (Twitter/X, Slack, iMessage, ...) only read these tags from the static
  // HTML a crawler fetches — they never run the client script, so this can't rely on STATE.
  const metaTags = `<meta property="og:title" content="MONOPOLY :: TERMINAL">
<meta property="og:description" content="${description}">
<meta property="og:type" content="website">
<meta property="og:url" content="${escAttr(pageUrl)}">
<meta property="og:image" content="${escAttr(origin)}/og-image.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="MONOPOLY :: TERMINAL">
<meta name="twitter:description" content="${description}">
<meta name="twitter:image" content="${escAttr(origin)}/og-image.png">`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>MONOPOLY // tty</title>
${metaTags}
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body {
    background: #0b0f0b; color: #33ff66; font-family: "SF Mono", "Fira Code", Menlo, Consolas, monospace;
    margin: 0; padding: 1rem; font-size: 13px; line-height: 1.35;
  }
  .screen { max-width: none; width: 100%; margin: 0; }
  .title { font-size: 1.3rem; letter-spacing: .3em; text-align: center; color: #7CFC9A; text-shadow: 0 0 6px #33ff6688; margin-bottom: .75rem; }
  .columns {
    display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 1rem; align-items: start;
    grid-template-areas: "left mid right" "left chat chat";
  }
  .col-left { grid-area: left; } .col-mid { grid-area: mid; } .col-right { grid-area: right; } .col-chat { grid-area: chat; }
  @media (max-width: 1000px) {
    .columns { grid-template-columns: 1fr; grid-template-areas: "left" "mid" "right" "chat"; }
  }
  .panel { border: 1px solid #1f6b35; background: #0e140e; padding: .6rem .75rem; margin-bottom: 1rem; border-radius: 4px; }
  .panel.idle-blink { animation: idle-blink 1s step-start infinite; }
  @keyframes idle-blink { 50% { border-color: #ffcc33; box-shadow: 0 0 6px #ffcc33; } }
  .panel h2 { margin: 0 0 .5rem 0; font-size: .85rem; letter-spacing: .15em; color: #7CFC9A; border-bottom: 1px dashed #1f6b35; padding-bottom: .3rem; }
  .board-list { display: grid; grid-template-columns: repeat(4, 1fr); grid-template-rows: repeat(10, auto); grid-auto-flow: column; gap: 0 1rem; }
  @media (max-width: 1100px) { .board-list { grid-template-columns: repeat(2, 1fr); grid-template-rows: repeat(20, auto); } }
  @media (max-width: 600px) { .board-list { grid-template-columns: 1fr; grid-template-rows: none; grid-auto-flow: row; } }
  .board-row { display: flex; justify-content: space-between; align-items: center; padding: 1px .3rem; border-bottom: 1px solid #10220f; border-left: 3px solid transparent; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .board-row.occupied { border-left-color: #7CFC9A; }
  .tok-slot { display: inline-flex; gap: 2px; width: 1.8em; vertical-align: middle; }
  .tok {
    width: 10px; height: 10px; border-radius: 50%; display: inline-block;
    border: 1px solid rgba(0,0,0,.5); box-shadow: 0 0 4px rgba(0,0,0,.6);
    flex: none;
  }
  .p0 { color: #7CFC9A; } .p1 { color: #ff6666; } .p2 { color: #66b3ff; } .p3 { color: #ffd966; }
  .own0 { color: #7CFC9A; } .own1 { color: #ff6666; } .own2 { color: #66b3ff; } .own3 { color: #ffd966; }
  .mortgaged { text-decoration: line-through; opacity: .6; }
  .log { max-height: 220px; overflow-y: auto; white-space: pre-wrap; }
  #log { max-height: 320px; }
  .log div { border-bottom: 1px dotted #10220f; padding: 1px 0; }
  button, input, select {
    font-family: inherit; font-size: .8rem; background: #0b1c0e; color: #33ff66; border: 1px solid #2a7a44;
    padding: .35rem .6rem; border-radius: 3px; cursor: pointer; margin: .15rem .25rem .15rem 0;
  }
  button:hover { background: #163a1e; }
  #rooms-list a { color: #7CFC9A; }
  button:disabled { opacity: .35; cursor: not-allowed; }
  input, select { cursor: text; }
  .players table { width: 100%; border-collapse: collapse; font-size: .78rem; }
  .players td, .players th { padding: 2px 4px; text-align: left; border-bottom: 1px solid #10220f; }
  .current { outline: 1px solid #7CFC9A; }
  .err { color: #ff6666; margin: .3rem 0; min-height: 1.2em; }
  .muted { color: #5fa876; }
  .actions-row { display: flex; flex-wrap: wrap; gap: .25rem; align-items: center; }
  .trade-partner-row { display: flex; align-items: center; gap: .5rem; margin-bottom: .6rem; }
  .trade-partner-row select { flex: 1; margin: 0; }
  .trade-grid { display: grid; grid-template-columns: auto 1fr 1fr; gap: .4rem .6rem; align-items: center; margin-bottom: .6rem; }
  .trade-grid .th { color: #5fa876; font-size: .68rem; letter-spacing: .05em; text-transform: uppercase; }
  .trade-grid .rowlabel { white-space: nowrap; }
  .trade-grid input, .trade-grid select { width: 100%; max-width: none; margin: 0; }
  .swatch { display: inline-block; width: .7em; height: .7em; margin-right: .3em; border-radius: 1px; vertical-align: middle; }
  select, input[type=number] { max-width: 8rem; }
  .cursor { display: inline-block; width: 7px; height: 1em; background: #33ff66; animation: blink 1s steps(1) infinite; vertical-align: middle; }
  @keyframes blink { 50% { opacity: 0; } }
  #share-link { width: 24rem; max-width: 60vw; }
  .footer { text-align: center; color: #3a7a4f; font-size: .72rem; margin-top: 1.2rem; opacity: .8; }
</style>
</head>
<body>
<div class="screen">
  <div class="title">M O N O P O L Y :: TERMINAL</div>
  <div class="err" id="err"></div>

  <div id="lobby-view" style="display:none"></div>

  <div id="game-view">
    <div class="panel" id="status-panel"></div>

    <div class="panel">
      <h2>BOARD</h2>
      <div class="board-list" id="board-list"></div>
    </div>

    <div class="columns">
      <div class="col-left">
        <div class="panel players">
          <h2>PLAYERS</h2>
          <table id="players-table"></table>
          <div id="cash-chart"></div>
        </div>
        <div class="panel">
          <h2>MANAGE PROPERTIES</h2>
          <div id="manage"></div>
        </div>
      </div>
      <div class="col-mid">
        <div class="panel">
          <h2>LOG</h2>
          <div class="log" id="log"></div>
        </div>
      </div>
      <div class="col-right">
        <div class="panel" id="actions-panel">
          <h2>ACTIONS</h2>
          <div id="actions"></div>
        </div>
        <div class="panel">
          <h2>TRADE</h2>
          <div id="trade"></div>
        </div>
      </div>
      <div class="col-chat">
        <div class="panel">
          <h2>CHAT</h2>
          <div class="log" id="chat-log"></div>
          <div class="actions-row"><input type="text" id="chat-input" placeholder="Say something..." maxlength="300" style="width:75%;max-width:none" onkeydown="if(event.key==='Enter')sendChat()"> <button onclick="sendChat()">Send</button></div>
        </div>
      </div>
    </div>
  </div>
  <div class="footer">Made in Cologne by Tehn Yit Chin &middot; v1.2</div>
</div>

<script>
const BOARD = ${boardJson};
const GROUP_COLORS = ${colorsJson};
let STATE = null;
let YOU = null;
const errEl = () => document.getElementById("err");

function esc(s){ return String(s).replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c])); }

function getSessionId() {
  let sid = null;
  try { sid = localStorage.getItem("monopolySessionId"); } catch (e) {}
  if (!sid) {
    sid = (crypto && crypto.randomUUID) ? crypto.randomUUID() : (Date.now() + "-" + Math.random().toString(36).slice(2));
    try { localStorage.setItem("monopolySessionId", sid); } catch (e) {}
  }
  return sid;
}
const SESSION_ID = getSessionId();
// Every room's API/WS traffic is routed through its "/r/<CODE>" prefix so one Durable Object
// can host many simultaneous games; see app.js. location.pathname is always "/r/<CODE>" here —
// "/" redirects to it before this script ever runs.
const ROOM_PREFIX = location.pathname.split("/").slice(0, 3).join("/");
const ROOM_CODE = ROOM_PREFIX.split("/")[2];

async function call(url, body) {
  errEl().textContent = "";
  try {
    const res = await fetch(ROOM_PREFIX + url, { method: "POST", headers: { "content-type": "application/json", "x-session-id": SESSION_ID }, body: JSON.stringify(body || {}) });
    const text = await res.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch (e) {
      errEl().textContent = "Server error (" + res.status + "): " + text.slice(0, 200);
      return;
    }
    if (data.error) { errEl().textContent = data.error; }
    if (data.game) { STATE = data.game; YOU = data.you; render(); }
  } catch (e) {
    errEl().textContent = "Request failed: " + e.message;
  }
}

async function loadState() {
  const res = await fetch(ROOM_PREFIX + "/api/state", { headers: { "x-session-id": SESSION_ID } });
  const data = await res.json();
  STATE = data.game; YOU = data.you;
  render();
  connectWS();
}

let ws = null;
function connectWS() {
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  ws = new WebSocket(proto + "//" + location.host + ROOM_PREFIX + "/ws?sid=" + encodeURIComponent(SESSION_ID));
  ws.onmessage = (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      if (msg.type === "state") { STATE = msg.game; YOU = msg.you; render(); }
    } catch (e) {}
  };
  ws.onclose = () => { setTimeout(connectWS, 1000 + Math.random() * 1500); };
  ws.onerror = () => { try { ws.close(); } catch (e) {} };
}

function me() {
  if (!STATE || !YOU || !YOU.playerId || !STATE.players) return null;
  return STATE.players.find(p => p.id === YOU.playerId) || null;
}

function isMyTurn() {
  const m = me();
  return !!m && STATE.players[STATE.currentPlayerIndex].id === m.id;
}

function currentIsBot() {
  return STATE && STATE.players && !STATE.players[STATE.currentPlayerIndex].isHuman;
}

function ownerClass(ownerId) {
  if (!STATE) return "";
  const idx = STATE.players.findIndex(p => p.id === ownerId);
  return idx >= 0 ? "own" + idx : "";
}

const PLAYER_COLORS = ["#7CFC9A", "#ff6666", "#66b3ff", "#ffd966"];

function renderBoard() {
  const el = document.getElementById("board-list");
  el.innerHTML = BOARD.map((space, i) => {
    const prop = STATE.properties[i];
    const occupants = [];
    STATE.players.forEach((p, pi) => { if (p.position === i && !p.bankrupt) occupants.push(pi); });
    const tokens = occupants.map(pi =>
      '<span class="tok" style="background:' + PLAYER_COLORS[pi] + '" title="' + esc(STATE.players[pi].name) + '"></span>'
    ).join("");
    let right = "";
    if (prop) {
      const ownerName = prop.owner ? (STATE.players.find(p=>p.id===prop.owner)||{}).name : null;
      const bldg = prop.hotel ? " [HOTEL]" : prop.houses > 0 ? " [" + prop.houses + "h]" : "";
      right = ownerName
        ? '<span class="' + ownerClass(prop.owner) + (prop.mortgaged ? ' mortgaged' : '') + '">' + esc(ownerName) + bldg + '</span>'
        : '<span class="muted">$' + (space.price||'') + '</span>';
    }
    const swatch = space.group ? '<span class="swatch" style="background:' + GROUP_COLORS[space.group] + '"></span>' : "";
    let rowAttrs = '';
    if (occupants.length) {
      const n = occupants.length;
      const stops = occupants.map((pi, idx) =>
        PLAYER_COLORS[pi] + '33 ' + Math.round(idx * 100 / n) + '%, ' + PLAYER_COLORS[pi] + '33 ' + Math.round((idx + 1) * 100 / n) + '%'
      ).join(', ');
      rowAttrs = ' class="board-row occupied" style="background: linear-gradient(90deg, ' + stops + '); border-left-color:' + PLAYER_COLORS[occupants[0]] + '"';
    } else {
      rowAttrs = ' class="board-row"';
    }
    return '<div' + rowAttrs + '><span>' + String(i).padStart(2,'0') + ' ' + '<span class="tok-slot">' + tokens + '</span>' + swatch + esc(space.name) + '</span><span>' + right + '</span></div>';
  }).join("");
}

function renderPlayers() {
  const t = document.getElementById("players-table");
  const myId = YOU && YOU.playerId;
  const rows = STATE.players.map((p, i) => {
    const cur = i === STATE.currentPlayerIndex ? "current" : "";
    const ownedCount = Object.values(STATE.properties).filter(pr => pr.owner === p.id).length;
    const jail = p.inJail ? " (JAIL)" : "";
    const youTag = p.id === myId ? " (you)" : "";
    const loc = p.bankrupt ? "-" : esc(BOARD[p.position].abbr);
    const style = p.isHuman || p.aggressiveness == null ? "" :
      " (" + (p.aggressiveness > 0.66 ? "aggressive" : p.aggressiveness < 0.33 ? "cautious" : "balanced") + ")";
    return '<tr class="' + cur + '"><td class="p' + i + '">' + esc(p.name) + youTag + style + jail + (p.bankrupt?" [OUT]":"") + '</td><td>$' + p.cash + '</td><td>' + ownedCount + ' props</td><td>' + loc + '</td></tr>';
  }).join("");
  t.innerHTML = "<tr><th>Player</th><th>Cash</th><th>Owns</th><th>Loc</th></tr>" + rows;
}

function renderCashChart() {
  const el = document.getElementById("cash-chart");
  const hist = STATE.cashHistory || [];
  if (hist.length < 2) { el.innerHTML = ""; return; }
  const w = 400, h = 110, pad = 4;
  const n = STATE.players.length;
  let min = 0, max = 1;
  for (const snap of hist) for (const v of snap) { if (v < min) min = v; if (v > max) max = v; }
  const stepX = (w - pad * 2) / (hist.length - 1);
  const scaleY = (v) => h - pad - ((v - min) / (max - min || 1)) * (h - pad * 2);
  let svg = '<svg viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none" style="width:100%;height:110px;display:block;margin-top:.5rem;">';
  for (let pi = 0; pi < n; pi++) {
    const pts = hist.map((snap, i) => (pad + i * stepX).toFixed(1) + ',' + scaleY(snap[pi]).toFixed(1)).join(' ');
    svg += '<polyline points="' + pts + '" fill="none" stroke="' + PLAYER_COLORS[pi] + '" stroke-width="1.5" />';
  }
  svg += '</svg>';
  el.innerHTML = svg;
}

function renderLog() {
  const el = document.getElementById("log");
  const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 10;
  el.innerHTML = STATE.log.slice(-80).map(l => "<div>&gt; " + esc(l.text) + "</div>").join("");
  if (atBottom) el.scrollTop = el.scrollHeight;
}

function renderStatus() {
  const el = document.getElementById("status-panel");
  if (STATE.phase === "gameover") {
    const w = STATE.players.find(p => p.id === STATE.winnerId);
    el.innerHTML = '<b>GAME OVER</b> — ' + esc(w ? w.name : "?") + ' wins! <button onclick="call(\\'/api/new-game\\',{})">New Game</button>';
    return;
  }
  const cur = STATE.players[STATE.currentPlayerIndex];
  const mine = isMyTurn();
  const dice = STATE.lastDice && STATE.lastDice[0] ? (" | last roll: " + STATE.lastDice[0] + "+" + STATE.lastDice[1]) : "";
  el.innerHTML = 'Turn: <b class="p' + STATE.currentPlayerIndex + '">' + esc(cur.name) + (mine ? ' (you)' : '') + '</b>' + dice + ' <span class="cursor"></span> <button style="float:right" onclick="call(\\'/api/new-game\\',{})">Restart</button>';
}

let ACTION_PENDING_FOR_ME = false;
let actionSignature = null;
let actionSignatureSince = Date.now();

function renderActions() {
  const el = document.getElementById("actions");
  if (STATE.phase === "gameover") { el.innerHTML = ""; ACTION_PENDING_FOR_ME = false; return; }
  const human = me();
  const pa = STATE.pendingAction;
  let html = "";
  let actionPendingForMe = false;

  if (!human) {
    html = '<div class="muted">You are spectating this game.</div>';
  } else if (pa && pa.type === "await-buy" && pa.playerId === human.id) {
    actionPendingForMe = true;
    const space = BOARD[pa.spaceIndex];
    html += '<div class="actions-row"><span>Buy ' + esc(space.name) + ' for $' + space.price + '?</span> ' +
      '<button onclick="call(\\'/api/buy\\',{})">Buy</button>' +
      '<button onclick="call(\\'/api/decline\\',{})">Decline (Auction)</button></div>';
  } else if (pa && pa.type === "trade-offer" && pa.toPlayerId === human.id) {
    actionPendingForMe = true;
    const proposer = STATE.players.find(p => p.id === pa.fromPlayerId);
    const gives = [];
    if (pa.offerCash) gives.push('$' + pa.offerCash);
    pa.offerProperties.forEach(i => gives.push(esc(BOARD[i].name)));
    html += '<div class="actions-row"><span>' + esc(proposer.name) + ' offers you ' + (gives.join(" + ") || "nothing") +
      ' for ' + pa.requestProperties.map(i => esc(BOARD[i].name)).join(", ") + '.</span></div>' +
      '<div class="actions-row">' +
      '<button onclick="call(\\'/api/trade/respond\\',{accept:true})">Accept</button>' +
      '<button onclick="call(\\'/api/trade/respond\\',{accept:false})">Reject</button></div>';
  } else if (pa && pa.type === "auction") {
    const space = BOARD[pa.spaceIndex];
    const passed = (pa.passedPlayerIds || []).includes(human.id);
    const bidderName = pa.currentBidderId ? esc((STATE.players.find(p => p.id === pa.currentBidderId) || {}).name) : "no one yet";
    const current = pa.currentBid ? '$' + pa.currentBid + ' by ' + bidderName : "no bids yet";
    if (passed) {
      html += '<div class="muted">AUCTION: ' + esc(space.name) + ' — current bid ' + current + '. You passed.</div>';
    } else {
      actionPendingForMe = true;
      html += '<div class="actions-row"><span>AUCTION: ' + esc(space.name) + ' — current bid ' + current + '</span></div>' +
        '<div class="actions-row"><input type="number" id="bid-amt" min="' + (pa.currentBid+1) + '" placeholder="your bid"> ' +
        '<button onclick="call(\\'/api/auction/bid\\',{amount:Number(document.getElementById(\\'bid-amt\\').value)})">Bid</button>' +
        '<button onclick="call(\\'/api/auction/pass\\',{})">Pass</button></div>';
    }
  } else if (pa && pa.type === "trade-offer") {
    const proposer = STATE.players.find(p => p.id === pa.fromPlayerId);
    const responder = STATE.players.find(p => p.id === pa.toPlayerId);
    html = '<div class="muted">Waiting on ' + esc(responder.name) + ' to respond to a trade offer from ' + esc(proposer.name) + '...</div>';
  } else if (pa && pa.type === "owe-debt" && pa.playerId === human.id) {
    actionPendingForMe = true;
    const creditorName = pa.creditorId === "bank" ? "the Bank" : esc((STATE.players.find(p => p.id === pa.creditorId) || {}).name);
    const short = Math.max(0, pa.amount - human.cash);
    html += '<div class="actions-row"><span>You owe $' + pa.amount + ' to ' + creditorName +
      '. Mortgage properties or sell buildings below to raise cash' + (short > 0 ? ' (need $' + short + ' more)' : '') + '.</span></div>' +
      '<div class="actions-row">' +
      '<button' + (human.cash < pa.amount ? ' disabled' : '') + ' onclick="call(\\'/api/debt/settle\\',{})">Pay $' + pa.amount + '</button>' +
      '<button onclick="call(\\'/api/debt/bankrupt\\',{})">Declare Bankruptcy</button></div>';
  } else if (pa && pa.type === "owe-debt") {
    const debtor = STATE.players.find(p => p.id === pa.playerId);
    html = '<div class="muted">Waiting on ' + esc(debtor.name) + ' to raise $' + pa.amount + '...</div>';
  } else if (isMyTurn()) {
    actionPendingForMe = true;
    if (human.inJail) {
      html += '<div class="actions-row"><span>You are in Jail.</span> ' +
        '<button onclick="call(\\'/api/jail/pay\\',{})">Pay $50</button>' +
        (human.jailCards.chance || human.jailCards.chest ? '<button onclick="call(\\'/api/jail/card\\',{})">Use Card</button>' : '') +
        '<button onclick="call(\\'/api/jail/roll\\',{})">Roll for Doubles</button></div>';
    } else if (STATE.stage === "awaiting-roll") {
      const label = human.consecutiveDoubles > 0 ? "Roll Again (doubles)" : "Roll Dice";
      html += '<div class="actions-row"><button onclick="call(\\'/api/roll\\',{})">' + label + '</button></div>';
    } else if (STATE.stage === "awaiting-post-roll") {
      html += '<div class="actions-row">' +
        '<button onclick="call(\\'/api/end-turn\\',{})">End Turn</button></div>';
    }
  } else {
    html += '<div class="muted">Waiting for ' + esc(STATE.players[STATE.currentPlayerIndex].name) + '...</div>';
  }
  el.innerHTML = html;

  // Idle-nudge: blink the Actions panel border if it's been waiting on this human for 30s
  // with nothing having happened meanwhile (a new roll, a new pendingAction, a log entry, ...).
  ACTION_PENDING_FOR_ME = actionPendingForMe;
  const sig = STATE.currentPlayerIndex + "|" + STATE.stage + "|" + (pa ? pa.type : "") + "|" + (STATE.log ? STATE.log.length : 0);
  if (sig !== actionSignature) {
    actionSignature = sig;
    actionSignatureSince = Date.now();
  }
}

function renderManage() {
  const el = document.getElementById("manage");
  if (STATE.phase === "gameover") { el.innerHTML = ""; return; }
  const human = me();
  if (!human) { el.innerHTML = '<span class="muted">You are spectating.</span>'; return; }
  const owned = Object.keys(STATE.properties).map(Number).filter(i => STATE.properties[i].owner === human.id);
  if (!owned.length) { el.innerHTML = '<span class="muted">You own no properties yet.</span>'; return; }
  // Group by color group (or "railroad"/"utility"), ordered by each group's first appearance on the board.
  const groupKey = (i) => BOARD[i].group || BOARD[i].type;
  const groupOrder = {};
  BOARD.forEach((s, i) => { const k = groupKey(i); if (!(k in groupOrder)) groupOrder[k] = i; });
  owned.sort((a, b) => groupOrder[groupKey(a)] - groupOrder[groupKey(b)] || a - b);
  el.innerHTML = owned.map(i => {
    const space = BOARD[i];
    const prop = STATE.properties[i];
    const tag = prop.mortgaged ? " (mortgaged)" : prop.hotel ? " [HOTEL]" : prop.houses ? " [" + prop.houses + "h]" : "";
    const swatch = space.group ? '<span class="swatch" style="background:' + GROUP_COLORS[space.group] + '"></span>' : "";
    return '<div class="actions-row"><span>' + swatch + esc(space.name) + tag + '</span>' +
      (space.type === "property" && !prop.mortgaged ? '<button onclick="call(\\'/api/build\\',{spaceIndex:' + i + '})">Build</button><button onclick="call(\\'/api/sell-building\\',{spaceIndex:' + i + '})">Sell Bldg</button>' : '') +
      (!prop.mortgaged ? '<button onclick="call(\\'/api/mortgage\\',{spaceIndex:' + i + '})">Mortgage</button>' : '<button onclick="call(\\'/api/unmortgage\\',{spaceIndex:' + i + '})">Unmortgage</button>') +
      '</div>';
  }).join("");
}

function renderTrade() {
  const el = document.getElementById("trade");
  if (STATE.phase === "gameover") { el.innerHTML = ""; return; }
  const human = me();
  if (!human) { el.innerHTML = '<span class="muted">You are spectating.</span>'; return; }
  const others = STATE.players.filter(p => p.id !== human.id && !p.bankrupt);
  const myProps = Object.keys(STATE.properties).map(Number).filter(i => STATE.properties[i].owner === human.id);
  el.innerHTML =
    '<div class="trade-partner-row"><span class="rowlabel">With:</span><select id="trade-partner">' +
      others.map(p => '<option value="' + p.id + '">' + esc(p.name) + '</option>').join("") + '</select></div>' +
    '<div class="trade-grid">' +
      '<div></div><div class="th">Cash</div><div class="th">Property</div>' +
      '<div class="rowlabel">You give</div>' +
      '<input type="number" id="give-cash" value="0" min="0">' +
      '<select id="give-prop"><option value="">(none)</option>' +
        myProps.map(i => '<option value="' + i + '">' + esc(BOARD[i].name) + '</option>').join("") + '</select>' +
      '<div class="rowlabel">You want</div>' +
      '<input type="number" id="want-cash" value="0" min="0">' +
      '<select id="want-prop"><option value="">(none)</option>' +
        BOARD.map((s,i) => STATE.properties[i] && STATE.properties[i].owner && STATE.properties[i].owner !== human.id ? '<option value="' + i + '">' + esc(s.name) + ' (' + esc((STATE.players.find(p=>p.id===STATE.properties[i].owner)||{}).name) + ')</option>' : "").join("") +
        '</select>' +
    '</div>' +
    '<div class="actions-row"><button onclick="proposeTrade()">Propose Trade</button></div>';
}

function proposeTrade() {
  const toPlayerId = document.getElementById("trade-partner").value;
  const offerCash = Number(document.getElementById("give-cash").value) || 0;
  const giveProp = document.getElementById("give-prop").value;
  const requestCash = Number(document.getElementById("want-cash").value) || 0;
  const wantProp = document.getElementById("want-prop").value;
  call("/api/trade/propose", {
    toPlayerId,
    offerCash,
    offerProperties: giveProp ? [Number(giveProp)] : [],
    requestCash,
    requestProperties: wantProp ? [Number(wantProp)] : [],
  });
}

function copyLink() {
  navigator.clipboard && navigator.clipboard.writeText(location.href).catch(() => {});
}

function joinLobby() {
  const name = document.getElementById("join-name").value;
  call("/api/lobby/join", { name });
}

function lobbyCountdownText() {
  const remainMs = STATE.lobbyDeadline ? Math.max(0, STATE.lobbyDeadline - Date.now()) : null;
  if (remainMs === null) return "waiting for the first player to join";
  const mm = Math.floor(remainMs / 60000);
  const ss = Math.floor((remainMs % 60000) / 1000);
  return "auto-starts in <b>" + String(mm).padStart(2,'0') + ":" + String(ss).padStart(2,'0') + "</b> — open seats become AI players";
}

function tickLobbyCountdown() {
  const el = document.getElementById("lobby-countdown");
  if (el) el.innerHTML = lobbyCountdownText() + ".";
}

async function loadRunningGames() {
  if (!document.getElementById("rooms-list")) return;
  try {
    const res = await fetch("/api/rooms");
    const data = await res.json();
    renderRunningGames(data.rooms || []);
  } catch (e) {
    // Transient fetch failure; the next poll will retry.
  }
}

function renderRunningGames(rooms) {
  const el = document.getElementById("rooms-list");
  if (!el) return;
  const others = rooms.filter((r) => r.code !== ROOM_CODE);
  if (others.length === 0) {
    el.innerHTML = '<p class="muted">No other rooms right now.</p>';
    return;
  }
  el.innerHTML = '<table><tr><th>Room</th><th>Status</th><th></th></tr>' +
    others.map((r) =>
      '<tr><td>' + esc(r.code) + '</td><td>' +
      (r.phase === "lobby" ? "Waiting (" + r.playerCount + "/" + r.seatCount + ")" : "Playing (" + r.humanCount + " human, " + (r.playerCount - r.humanCount) + " bot)") +
      '</td><td><a href="/r/' + esc(r.code) + '">Join</a></td></tr>'
    ).join("") +
    '</table>';
}

function renderLobbyView() {
  const mySeat = YOU ? YOU.seatIndex : null;
  const joined = mySeat !== null && mySeat !== undefined && mySeat >= 0;
  const prevInput = document.getElementById("join-name");
  const hadFocus = prevInput && document.activeElement === prevInput;
  const prevValue = prevInput ? prevInput.value : "";

  let html = '<div class="panel">' +
    '<h2>LOBBY</h2>' +
    '<p>Share this link with up to 3 friends so they can join:</p>' +
    '<div class="actions-row"><input type="text" readonly id="share-link" value="' + esc(location.href) + '" onclick="this.select()"> <button onclick="copyLink()">Copy Link</button></div>' +
    '<p class="muted" id="lobby-countdown">' + lobbyCountdownText() + '.</p>' +
    '<table><tr><th>Seat</th><th>Player</th></tr>' +
    STATE.seats.map((s, i) => '<tr' + (i === mySeat ? ' class="current"' : '') + '><td>' + (i + 1) + '</td><td>' +
      (s.taken ? '<span class="p' + i + '">' + esc(s.name) + (i === mySeat ? ' (you)' : '') + '</span>' : '<span class="muted">Open</span>') +
      '</td></tr>').join("") +
    '</table>';

  const full = STATE.seats.every((s) => s.taken);
  if (!joined && full) {
    html += '<div class="muted">All 4 seats are taken. You can watch once the game starts.</div>';
  } else if (!joined) {
    html += '<div class="actions-row"><input type="text" id="join-name" placeholder="Your name" maxlength="20"> <button onclick="joinLobby()">Join Game</button></div>';
  } else if (YOU.isHost) {
    html += '<div class="actions-row"><button onclick="call(\\'/api/lobby/start\\',{})">Start Game Now</button> <button onclick="call(\\'/api/lobby/leave\\',{})">Leave Seat</button></div>';
  } else {
    html += '<div class="actions-row"><span class="muted">Waiting for the host to start...</span> <button onclick="call(\\'/api/lobby/leave\\',{})">Leave Seat</button></div>';
  }
  html += '</div><div class="panel"><h2>OTHER ROOMS</h2><div id="rooms-list"><p class="muted">Loading&hellip;</p></div></div>';
  document.getElementById("lobby-view").innerHTML = html;
  if (!joined && prevValue) {
    const input = document.getElementById("join-name");
    if (input) {
      input.value = prevValue;
      if (hadFocus) { input.focus(); input.setSelectionRange(prevValue.length, prevValue.length); }
    }
  }
  loadRunningGames();
}

function renderChat() {
  const el = document.getElementById("chat-log");
  const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 10;
  el.innerHTML = (STATE.chat || []).map(m => "<div><b>" + esc(m.name) + ":</b> " + esc(m.text) + "</div>").join("");
  if (atBottom) el.scrollTop = el.scrollHeight;
}

function sendChat() {
  const input = document.getElementById("chat-input");
  const text = input.value.trim();
  if (!text) return;
  input.value = "";
  call("/api/chat/send", { text });
}

function render() {
  if (!STATE) return;
  renderChat();
  if (STATE.phase === "lobby") {
    document.getElementById("game-view").style.display = "none";
    document.getElementById("lobby-view").style.display = "";
    renderLobbyView();
    return;
  }
  document.getElementById("lobby-view").style.display = "none";
  document.getElementById("game-view").style.display = "";
  renderStatus();
  renderBoard();
  renderPlayers();
  renderCashChart();
  renderLog();
  renderActions();
  renderManage();
  renderTrade();
}

// Bots advance one step at a time server-side (see runBotLoop in engine.js), so this interval
// is what actually paces how fast a bot's turn visibly plays out.
setInterval(() => {
  if (STATE && STATE.phase === "playing" && !STATE.pendingAction && currentIsBot()) {
    call("/api/continue", {});
  }
}, 300);

setInterval(() => {
  if (STATE && STATE.phase === "lobby") tickLobbyCountdown();
}, 1000);

setInterval(() => {
  if (STATE && STATE.phase === "lobby") loadRunningGames();
}, 5000);

setInterval(() => {
  const panel = document.getElementById("actions-panel");
  if (!panel) return;
  const idle = ACTION_PENDING_FOR_ME && (Date.now() - actionSignatureSince > 30000);
  panel.classList.toggle("idle-blink", idle);
}, 1000);

loadState();
</script>
</body>
</html>`;
}
