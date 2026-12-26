# AGENTS.md

Notes for an agent picking up this codebase. For what the app *is*, see README.md.

## Architecture

Single Durable Object (`app.js`'s `App` class) holds one JSON blob, `this.game`,
covering both the pre-game lobby and the live game. `engine.js` is the only thing
allowed to mutate `game` — all rules, state transitions, and validation live there
as plain exported functions taking `(game, sessionId, ...)` and returning
`{ error }` or `{}` (success results are read back off the mutated `game` object,
not returned directly). `ai.js` is pure decision functions (no mutation) consumed
by `engine.js`'s bot-turn logic. `ui.js` exports one function, `renderPage()`,
that returns the entire HTML document (inline CSS + a single `<script>` with the
whole client) as a template string — there's no separate client bundle/build step.

## State machine

- `game.phase`: `"lobby"` → `"playing"` → `"gameover"`.
- In `"playing"`, `game.stage`: `"awaiting-roll"` → `"awaiting-post-roll"` →
  (end turn) → back to `"awaiting-roll"` for the next player. Doubles keep a
  player at `"awaiting-roll"` for another roll instead of advancing
  (`postRollStage()` decides this from `player.consecutiveDoubles`).
- `game.pendingAction` is the one thing that can pause everything: `await-buy`,
  `auction`, `trade-offer`, `owe-debt`. While it's set, `roll()`/`endTurn()`
  refuse to proceed. Each pendingAction names exactly who must act next
  (`playerId`/`toPlayerId`), so the UI can tell "it's your decision" from "wait
  on someone else" regardless of whose *turn* it structurally is.
- Debt (`owe-debt`): a player short on cash for rent/tax/a card gets this pause
  if they're human and could possibly cover it (mortgage/sell up to the exact
  shortfall, or declare bankruptcy); bots and non-current-player debtors (e.g.
  "pay every player" cards) resolve automatically via `liquidateUpTo()`, raising
  only what's needed. A `resume` field on the pendingAction (`jail-release` or
  `payment-chain`) says what to continue once the debt is settled — see
  `handleShortfall`/`resumeAfterDebt`/`chainPayments` in engine.js.
- Bots run synchronously in `runBotLoop()`, capped at 500 steps per call (Workers
  CPU-time safety valve) and resuming via client-side polling of `/api/continue`
  whenever the current player is a bot and nothing is pending.

## Multiplayer

- Identity is a random id the browser generates and stores in `localStorage`
  (`SESSION_ID` in ui.js), sent as `x-session-id` on every POST/GET and as
  `?sid=` on the WebSocket handshake (browsers can't set custom WS headers).
- `engine.sanitizeForClient(game, sessionId)` strips every player's raw
  `sessionId` before a payload leaves the server, and computes a personalized
  `you: { playerId }` (in-game) or `you: { seatIndex, isHost }` (lobby) — never
  trust a client-supplied player/seat index, always resolve from `sessionId`.
- Every mutating `app.js` route ends with `await this.save(); this.broadcast();`
  — `broadcast()` sends a freshly-sanitized payload to each open socket
  individually (via `ctx.getTags(ws)` for that socket's session id), so don't
  add a new mutating route without that pattern.
- The lobby auto-starts off a Durable Object alarm (`ctx.storage.setAlarm`), not
  a client timer — the countdown shown in the UI is cosmetic and recomputed from
  `game.lobbyDeadline`.

## UI conventions (ui.js)

- The page has two top-level views, `#lobby-view` and `#game-view`, toggled by
  `render()` based on `STATE.phase`; only one is visible at a time.
- Anything a user might be mid-typing into (chat input, lobby name field) lives
  as **static markup outside** whatever gets replaced wholesale via `innerHTML`
  on every broadcast — e.g. the chat panel's input/button are in the page
  skeleton, not inside the string `renderLobbyView()` or `render()` rebuild.
  Only the message-list div gets its `innerHTML` replaced. Getting this wrong
  previously caused a bug where typing in the lobby name field got wiped by the
  1-second countdown re-render; don't reintroduce that pattern for new inputs.
- `me()` resolves "which player is this browser" from `YOU.playerId`; never
  assume `STATE.players[0]` is "the human" — any seat can be any real session or
  a bot, and a visitor who never claimed a seat is a legitimate spectator
  (`me()` returns `null`).

## Testing changes

No test suite; verify changes with:
1. `applet build --dry-run` after every edit.
2. A direct Node script importing `engine.js` functions for isolated logic
   checks (see git history for examples — mocking `Math.random` to control dice).
3. `applet dev --port <port>` plus a Python `http.client` script driving the
   HTTP API for multi-turn simulation (tens of thousands of turns is cheap and
   has caught real bugs, e.g. the bot-trade-offer and jail-doubles fixes).
4. For anything WebSocket/multi-session, use two Chrome tabs with different
   `localStorage.monopolySessionId` values (same browser profile shares
   localStorage across tabs, so you must override it per tab) and verify one
   tab's action pushes live to the other without a reload.

## Deploying

`applet deploy` publishes directly; there's no staging step in this project.
The app is **public** (`applet.jsonc`) — anyone with the link can play, so a bad
deploy is immediately live for real users. Build-check and test locally first.
