# Monopoly

Standard-rules Monopoly (UK/International board), playable live in a browser at
**https://happyturquoise-lemur.applet.works**

Share the link with up to 3 friends, or play solo against AI opponents — any seat
nobody claims gets filled by a bot.

## How it plays

- **Lobby**: the first visitor becomes host. Up to 4 people join by name. The game
  auto-starts 5 minutes after the first join (or whenever the host starts it early),
  and any empty seats are filled with AI players.
- **Live**: every roll, trade, auction, and purchase pushes instantly to everyone's
  screen over a WebSocket — no refreshing, no polling.
- **Turns**: standard Monopoly rules — rolling, buying, rent, jail, building houses
  and hotels, mortgaging, auctions when a purchase is declined, and trading
  properties and cash with any other player at any time.
- **AI opponents**: bots buy, build, and manage jail decisions on their own, and
  will actively propose trades to complete a color-group monopoly, sweetening
  the offer if it's turned down (and eventually giving up after repeated rejections).

## Project layout

This is a single-class [Applet](https://applet.one) app: `app.js` exports
`class App extends DurableObject`, one object per game holding all state
(lobby + board + players) and handling both HTTP requests and WebSocket
connections. Applet supplies the Worker configuration; there's no `wrangler.jsonc`.

- `app.js` — request/WebSocket routing, broadcast, lobby auto-start alarm
- `engine.js` — game rules and state transitions (the core logic)
- `ai.js` — bot decision-making (buying, building, jail, trading)
- `board.js` — the 40 board spaces, groups, prices, rents
- `cards.js` — Chance and Community Chest decks
- `ui.js` — the entire client: HTML/CSS plus the browser-side script (session id,
  WebSocket client, rendering)

## Run locally

```sh
pnpm install
pnpm dev
```

## Put it live

```sh
applet push      # saves a hosted draft so an agent can continue in chat; does not publish
applet deploy    # builds and publishes from here; no editable source upload
applet deploy --sync-source # explicitly syncs source, checks and publishes
applet pull      # fetches the files an agent changed in chat
```

## Access

The app is **public**: anyone with the link can open and play, no sign-in required.
Hosting settings live in `applet.jsonc`. Run `applet access private --yes` to require
sign-in again.

## Delete

```sh
applet delete
```

This permanently deletes the app on Applet; it does not delete your local project.
