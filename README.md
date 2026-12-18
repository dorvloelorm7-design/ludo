# Ludo Online

Ludo for 2 to 4 players, in 3D (three.js): wooden board, glossy pawns, a camera fly-in and confetti for the winner. Play against the computer, share one screen, or play with friends online in a room.

Drag to rotate the board, pinch or scroll to zoom, and use the "Top view" button for a flat view. Tap the die to pick it up, tap again to throw it, then move a glowing pawn yourself: drag it onto its gold square, or tap the pawn and then tap the gold square. Nothing moves until you do (computers and absent players still move automatically).

- **Online:** the host creates a room and shares the 4-letter code or invite link.
- **Computer players:** the host adds them in the lobby, or use "Play vs computer" on the home screen.
- **Same-screen players:** the host adds extra seats and takes their turns on one device.
- Dropped connections are handled: a computer plays for the missing player until they come back (reload the page to rejoin).
- A connected player who sits idle for 60 seconds is auto-played.

## Rules implemented

- Roll a 6 to bring a token out of the yard.
- A 6, a capture, or getting a token home gives another roll. Three 6s in a row loses the turn.
- Landing on an opponent captures them and sends them back to the yard, except on a start square or a star square (safe).
- You need the exact roll to reach home. First player with all four tokens home wins.

## Run locally

```
npm install
npm start        # http://localhost:3000
npm test         # rule tests + full WebSocket game test
node tools/build-offline.js ludo-offline.html   # optional: server-free preview file
```

## Deploy on Render

1. Push this folder to a GitHub repository.
2. In Render: **New > Blueprint**, pick the repo. `render.yaml` sets everything up.
   (Or **New > Web Service** with build command `npm install` and start command `npm start`.)
3. Open the `onrender.com` URL. Share it with friends.

Notes:

- Rooms live in server memory. A restart or a free-plan sleep (after ~15 minutes idle) ends active games.
- Keep a single instance. Do not scale to more than one, because rooms are not shared between instances.
- The free plan takes about a minute to wake up on the first visit after sleeping.

## Layout

```
game.js          rules + computer player (no networking)
server.js        Express + WebSocket rooms
public/          index.html, style.css, app.js (three.js board)
tools/           build-offline.js: single-file version for quick previews (loads three.js from a CDN)
test/            rule tests, WebSocket integration test
render.yaml      Render blueprint
```
