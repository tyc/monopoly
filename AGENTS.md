# AGENTS.md

Notes for an agent picking up this codebase. For what the app *is*, see README.md.

## Architecture

Single Durable Object (`app.js`'s `App` class) hosts any number of independent
game **rooms**, each one JSON blob (covering both its pre-game lobby and its
live game) under its own `"room:<CODE>"` storage key, loaded lazily into
`this.rooms` (a `Map`) as rooms are touched. Visiting `/` mints a fresh 4-char
code (`engine.generateRoomCode()`) and redirects to `/r/<CODE>`; every other
request (the page, `/ws`, `/api/*`) is served under that prefix, which
`fetch()` strips back off before matching the same route table a single-room
version would use — `engine.js` and the route handlers never see the room
code, only the one room's `game` object. The one exception is `GET
/api/rooms` (`App.listRooms()`), which has no room code and scans every
`"room:<CODE>"` storage entry to list other joinable/watchable rooms for the
lobby's "OTHER ROOMS" panel — it's checked before the `/r/<CODE>` match, not
after. This keeps the single-class Applet
model (no extra Durable Object instances, no wrangler changes); if rooms ever
need to scale past one object's storage/CPU budget, splitting one DO instance
per room (`idFromName(roomCode)`) is the seam to cut along, but that's a
bigger migration away from the single-class model, not attempted here.
`engine.js` is the only thing allowed to mutate a room's `game` — all rules,
state transitions, and validation live there as plain exported functions
taking `(game, sessionId, ...)` and returning `{ error }` or `{}` (success
results are read back off the mutated `game` object, not returned directly).
`ai.js` is pure decision functions (no mutation) consumed by `engine.js`'s
bot-turn logic. `ui.js` exports one function, `renderPage()`, that returns the
entire HTML document (inline CSS + a single `<script>` with the whole client)
as a template string — there's no separate client bundle/build step. Because
that template string is itself backtick-delimited, a `\/` written in the
client-side script source is unescaped by the *outer* literal before the page
ever reaches a browser (becomes a bare `/`, silently breaking any regex that
relied on it) — avoid backslash escapes in client code; use `.split()`/string
methods instead of a regex literal where one would need `\/`.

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
- Auction (`auction`): an open, ascending auction per the official rules, not a
  single reveal-and-beat-it exchange. `pa.botMaxes` holds each bot's hidden
  ceiling (computed once in `startAuction`, never recomputed) and is stripped
  out in `sanitizeForClient` before it ever reaches a browser — don't add a
  field to this pendingAction without checking whether it needs the same
  treatment. `botsCounterBid()` lets bots raise incrementally in response to a
  bid instead of jumping to their max. `pa.passedPlayerIds` tracks per-player
  passes (passing drops you out, it doesn't end the auction for anyone still
  in); `maybeFinalizeAuction()` resolves it once no remaining human can or will
  outbid the current bidder — critical for bot-only games, where nobody is
  around to click Bid/Pass.
- **Whenever code is about to hand the stage back to `currentPlayer(game)`**
  after a roll/landing/debt resolves (`postRollStage()` or a fixed string),
  check whether that player just went bankrupt as part of the same resolution
  first — a bankrupt player can never roll or end their own turn, and nothing
  else was advancing it (only bots self-skip, via a bankruptcy check at the top
  of `botTurnStep`). Use `settleStage(game, fallbackStage)` for this everywhere
  it's needed (`doRoll`, jail-escape paths, `resumeAfterDebt`,
  `declareBankruptcy`) rather than setting `game.stage` directly — it calls
  `nextPlayer()` instead when the current player is bankrupt. Forgetting this
  for a new payment/resolution path freezes the game on that player forever;
  this exact bug shipped once already (a player going bankrupt right after
  rolling doubles got stuck re-granted "roll again" forever).
- Bots run **one step per call** in `runBotLoop()` (not a full cascade), paced
  by the client polling `/api/continue` on a fixed interval whenever the
  current player is a bot and nothing is pending — this is what makes a bot's
  turn visibly play out turn-by-turn instead of resolving instantly, and keeps
  any single request cheap. Each bot also has a random `aggressiveness` (0-1,
  set once per game in `mkPlayer`) that `ai.js` uses to scale its cash buffer,
  auction ceiling, and trade terms — so bots don't all play identically.
  Building is the one exception: it's always the strategy, for every bot
  regardless of personality, since houses/hotels are almost always the right
  use of cash once a monopoly is formed. `botTurnStep` loops
  `botWantsToBuild()`/build in the same turn until no more affordable target
  remains (not just one house per turn), gated only by a flat $100 safety
  buffer — don't reintroduce a personality-scaled reserve here, that's what
  previously left bots sitting on hundreds of dollars instead of developing.
- If a game somehow runs 300 turns with no winner (two bots that can always
  cover each other's worst-case rent could otherwise go forever — the official
  rulebook has no stalemate-breaker for ordinary play), `maybeEndStalemate()`
  ends it by net worth, the same way Hasbro's own tournament rules do.

## Multiplayer

- Identity is a random id the browser generates and stores in `localStorage`
  (`SESSION_ID` in ui.js), sent as `x-session-id` on every POST/GET and as
  `?sid=` on the WebSocket handshake (browsers can't set custom WS headers).
- A visit to the bare app URL (`/`) always mints a brand-new room and redirects
  to `/r/<CODE>` — it does not resume any previous game. The lobby's existing
  "Copy Link" button shares `location.href`, which is already the room-specific
  URL, so that's still the one thing people need to share to play together.
- `engine.sanitizeForClient(game, sessionId)` strips every player's raw
  `sessionId` before a payload leaves the server, and computes a personalized
  `you: { playerId }` (in-game) or `you: { seatIndex, isHost }` (lobby) — never
  trust a client-supplied player/seat index, always resolve from `sessionId`.
- Every mutating `app.js` route ends with `await this.saveRoom(roomCode);
  this.broadcastRoom(roomCode);` — `broadcastRoom()` sends a freshly-sanitized
  payload only to that room's open sockets (`ctx.getWebSockets(roomCode)`,
  since every socket is tagged `[roomCode, sessionId]`), so don't add a new
  mutating route without that pattern, and don't broadcast to all sockets —
  that would leak one room's state to another room's players.
- The lobby auto-starts off a Durable Object alarm (`ctx.storage.setAlarm`), not
  a client timer — the countdown shown in the UI is cosmetic and recomputed from
  `game.lobbyDeadline`. A DO has exactly one alarm for every room it hosts, so
  it's always set to whichever room's deadline is soonest: `recomputeAlarm()`
  rescans every room after any lobby mutation and re-derives that single
  deadline (or clears the alarm if no room is waiting), and `alarm()` itself
  walks every room, starting any whose deadline has passed and rescheduling
  for whatever's next. Don't shortcut this back to a direct
  `setAlarm`/`deleteAlarm` call from a single-room code path — that was correct
  only when there was one room, and would now stomp another room's timer.

## UI conventions (ui.js)

- The Actions panel (`#actions-panel`) blinks its border (`.idle-blink`, CSS
  `step-start` animation) when it's been 30s since the human in front of this
  browser last had something change while it's their move (`ACTION_PENDING_FOR_ME`
  set in `renderActions()` for every branch that renders real buttons for
  `human`, not the "waiting on..." / spectating ones). The 30s clock
  (`actionSignature`/`actionSignatureSince`) resets whenever `currentPlayerIndex`,
  `stage`, `pendingAction.type`, or `log.length` changes — i.e. whenever
  anything actually happened — not on every poll/broadcast. A 1s interval does
  the toggling so it isn't tied to `render()`'s own cadence.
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
- Each `BOARD` space (board.js) carries a 3-letter `abbr` alongside `name`, used
  for compact display (e.g. each player's current position in the Players
  panel). Keep it in sync if a space's name ever changes.
- `game.cashHistory` records every player's cash at each turn boundary (capped
  at 200 entries, via `recordCashSnapshot()` in `nextPlayer()`), rendered as a
  small line chart under the Players table.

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

## Link-preview image

`scripts/og-card.svg` is the source for the Open Graph/Twitter Card preview
image; `og-image.js` is its rendered PNG (1200x630), base64-embedded, since
the deployed Worker can't read local files or depend on an npm image library
at runtime. After editing the SVG, regenerate and re-embed it:

```sh
rsvg-convert -w 1200 -h 630 scripts/og-card.svg -o /tmp/og-card.png
node -e 'const fs=require("fs"); fs.writeFileSync("og-image.js", "export const OG_IMAGE_PNG_BASE64 = \"" + fs.readFileSync("/tmp/og-card.png").toString("base64") + "\";\n");'
```

`app.js` serves it at `GET /og-image.png`; `ui.js`'s `renderPage()` points
`og:image`/`twitter:image` at it using the request's own origin (passed in
from `app.js`, since the page itself doesn't know its own URL).

## Versioning

The footer in `ui.js` (`Made in Cologne by Tehn Yit Chin · vX.Y`) is the only
version marker; bump it by hand when a change is meaningful enough to warrant
one (no fixed cadence). Each released version gets an annotated git tag of the
same name (`v1.0`, `v1.1`, ...) on the commit that introduced it, pushed to
`origin` — e.g. `git tag -a v1.1 <commit> -m "v1.1" && git push origin v1.1`.
