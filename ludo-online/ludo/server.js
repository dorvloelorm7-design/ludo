'use strict';
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { WebSocketServer } = require('ws');
const { Game, botPick } = require('./game');

// LUDO_FAST=1 shrinks all delays (used by the tests).
const T = process.env.LUDO_FAST ? 0.005 : 1;
const TURN_MS = 60000; // a connected human who sits idle is auto-played after this
const MAX_ROOMS = 500;
const MAX_PLAYERS = 4;
const EMPTY_ROOM_TTL = 10 * 60 * 1000;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

const rooms = new Map();

/* ---------- helpers ---------- */

const cleanName = (n) =>
  String(n || '')
    .replace(/[^\p{L}\p{N} _.'-]/gu, '')
    .trim()
    .slice(0, 14) || 'Player';
const cleanSid = (s) => (/^[\w-]{8,64}$/.test(String(s || '')) ? String(s) : null);

function makeCode() {
  for (;;) {
    let c = '';
    for (let i = 0; i < 4; i++) c += CODE_CHARS[crypto.randomInt(CODE_CHARS.length)];
    if (!rooms.has(c)) return c;
  }
}

const isHuman = (p) => !p.bot && !p.local;
const humanIdx = (room, sid) => room.players.findIndex((p) => isHuman(p) && p.sid === sid);
const hostPlayer = (room) => room.players.find((p) => isHuman(p) && p.sid === room.hostSid);
const hostConnected = (room) => !!hostPlayer(room)?.connected;

// Seats a given client may act for: their own, plus same-screen seats if they are the host.
function controlledBy(room, sid) {
  const me = humanIdx(room, sid);
  const out = [];
  room.players.forEach((p, i) => {
    if (i === me || (p.local && sid === room.hostSid)) out.push(i);
  });
  return out;
}

function isAuto(room, p) {
  if (p.bot) return true;
  if (p.local) return !hostConnected(room);
  return !p.connected;
}

function addLog(room, msg) {
  room.log.push(msg);
  if (room.log.length > 30) room.log.shift();
}

function viewFor(room, sid) {
  const g = room.game;
  const now = Date.now();
  return {
    t: 'state',
    code: room.code,
    status: room.status,
    host: room.players.findIndex((p) => isHuman(p) && p.sid === room.hostSid),
    you: humanIdx(room, sid),
    controls: controlledBy(room, sid),
    players: room.players.map((p) => ({
      name: p.name,
      color: p.color,
      bot: p.bot,
      local: p.local,
      connected: p.bot || p.local ? true : p.connected,
    })),
    tokens: g ? g.tokens : null,
    turn: g ? g.turn : null,
    phase: g ? g.phase : null,
    dice: g ? g.dice : null,
    diceBy: g ? g.diceBy : null,
    moves: g ? g.moves : [],
    winner: g ? g.winner : null,
    rollSeq: room.rollSeq,
    remainingMs: room.deadline ? Math.max(0, room.deadline - now) : null,
    log: room.log.slice(-6),
  };
}

function send(ws, obj) {
  if (ws.readyState === 1) ws.send(JSON.stringify(obj));
}
function broadcast(room) {
  for (const ws of room.clients) send(ws, viewFor(room, ws.sid));
}
const fail = (ws, msg) => send(ws, { t: 'error', msg });

/* ---------- game flow ---------- */

function doRoll(room) {
  const g = room.game;
  const p = room.players[g.turn];
  const r = g.roll();
  if (!r) return;
  room.rollSeq++;
  if (r.forfeit) addLog(room, `${p.name} rolled a third 6 in a row and loses the turn`);
  else if (!r.moves.length) addLog(room, `${p.name} rolled ${r.dice}, no moves`);
  else addLog(room, `${p.name} rolled ${r.dice}`);
}

function doMove(room, token) {
  const g = room.game;
  const p = room.players[g.turn];
  const res = g.move(token);
  if (!res) return;
  for (const c of res.captured) {
    addLog(room, `${p.name} sent ${room.players[c.player].name}'s token back to the yard`);
  }
  if (res.reachedHome && !res.won) addLog(room, `${p.name} brought a token home`);
  if (res.won) {
    room.status = 'finished';
    addLog(room, `${p.name} wins!`);
  }
}

function schedule(room) {
  clearTimeout(room.timer);
  room.timer = null;
  room.deadline = null;
  if (room.status !== 'playing' || !room.game) return;

  const g = room.game;
  const p = room.players[g.turn];
  const auto = isAuto(room, p);
  let delay;
  if (g.phase === 'pass') delay = 1300;
  else if (g.phase === 'move' && g.moves.length === 1 && auto) delay = 900; // only one choice
  else if (auto) delay = g.phase === 'roll' ? 1000 : 1200;
  else {
    delay = TURN_MS;
    room.deadline = Date.now() + TURN_MS;
  }
  room.timer = setTimeout(() => step(room), delay * T);
}

// Advance the game by whatever the current phase calls for (bot move, forced move, idle timeout).
function step(room) {
  const g = room.game;
  if (!g || room.status !== 'playing') return;
  if (g.phase === 'pass') g.pass();
  else if (g.phase === 'roll') doRoll(room);
  else if (g.phase === 'move') doMove(room, g.moves.length === 1 ? g.moves[0] : botPick(g));
  broadcast(room);
  schedule(room);
}

/* ---------- room membership ---------- */

function attach(ws, room) {
  ws.room = room;
  room.clients.add(ws);
  room.emptySince = null;
}

function deleteRoom(room) {
  clearTimeout(room.timer);
  for (const ws of room.clients) ws.room = null;
  rooms.delete(room.code);
}

function noHumansConnected(room) {
  return !room.players.some((p) => isHuman(p) && p.connected);
}

function pickNewHost(room) {
  const next = room.players.find((p) => isHuman(p) && p.connected);
  room.hostSid = next ? next.sid : null;
  return next;
}

// Remove a seat in the lobby.
function removeSeat(room, idx) {
  const [gone] = room.players.splice(idx, 1);
  if (isHuman(gone) && gone.sid === room.hostSid) {
    room.players = room.players.filter((p) => !p.local); // same-screen seats belong to the host
    if (!pickNewHost(room)) return deleteRoom(room);
  }
  broadcast(room);
}

function leaveRoom(ws) {
  const room = ws.room;
  if (!room) return;
  room.clients.delete(ws);
  ws.room = null;
  const idx = humanIdx(room, ws.sid);
  if (idx < 0) return;
  const p = room.players[idx];

  if (room.status === 'lobby') {
    removeSeat(room, idx);
    return;
  }
  // Mid-game: a computer takes over the seat.
  const wasHost = p.sid === room.hostSid;
  p.bot = true;
  p.sid = null;
  p.connected = false;
  addLog(room, `${p.name} left, a computer takes over`);
  if (wasHost) {
    for (const q of room.players) if (q.local) { q.local = false; q.bot = true; }
    pickNewHost(room);
  }
  if (noHumansConnected(room)) return deleteRoom(room);
  broadcast(room);
  schedule(room);
}

function onClose(ws) {
  const room = ws.room;
  if (!room) return;
  room.clients.delete(ws);
  ws.room = null;
  // The same person may already have reconnected on a new socket.
  for (const other of room.clients) if (other.sid === ws.sid) return;
  const idx = humanIdx(room, ws.sid);
  if (idx < 0) return;
  const p = room.players[idx];
  p.connected = false;
  if (room.status === 'lobby') {
    removeSeat(room, idx);
    return;
  }
  addLog(room, `${p.name} disconnected, a computer plays until they return`);
  if (noHumansConnected(room)) room.emptySince = Date.now();
  broadcast(room);
  schedule(room);
}

/* ---------- message handling ---------- */

function handle(ws, m) {
  switch (m.t) {
    case 'create': {
      const sid = cleanSid(m.sid);
      if (!sid) return fail(ws, 'Bad session');
      if (ws.room) leaveRoom(ws);
      if (rooms.size >= MAX_ROOMS) return fail(ws, 'Server is busy, try again soon');
      ws.sid = sid;
      const room = {
        code: makeCode(),
        players: [],
        hostSid: sid,
        status: 'lobby',
        game: null,
        log: [],
        timer: null,
        deadline: null,
        rollSeq: 0,
        clients: new Set(),
        emptySince: null,
      };
      room.players.push({ name: cleanName(m.name), sid, bot: false, local: false, connected: true, color: null });
      rooms.set(room.code, room);
      attach(ws, room);
      return broadcast(room);
    }

    case 'join': {
      const sid = cleanSid(m.sid);
      if (!sid) return fail(ws, 'Bad session');
      const room = rooms.get(String(m.code || '').toUpperCase().trim());
      if (!room) return fail(ws, 'Room not found');
      if (ws.room && ws.room !== room) leaveRoom(ws);
      ws.sid = sid;

      const idx = humanIdx(room, sid);
      if (idx >= 0) {
        // Reconnecting to an existing seat. Drop any older socket for the same seat.
        for (const other of [...room.clients]) {
          if (other !== ws && other.sid === sid) {
            room.clients.delete(other);
            other.room = null;
            send(other, { t: 'left', replaced: true });
          }
        }
        room.players[idx].connected = true;
        if (room.status !== 'lobby') addLog(room, `${room.players[idx].name} is back`);
        attach(ws, room);
        broadcast(room);
        return schedule(room);
      }
      if (room.status !== 'lobby') return fail(ws, 'That game has already started');
      if (room.players.length >= MAX_PLAYERS) return fail(ws, 'Room is full');
      room.players.push({ name: cleanName(m.name), sid, bot: false, local: false, connected: true, color: null });
      attach(ws, room);
      return broadcast(room);
    }

    case 'leave': {
      leaveRoom(ws);
      return send(ws, { t: 'left' });
    }
  }

  // Everything below needs a room.
  const room = ws.room;
  if (!room) return fail(ws, 'Not in a room');
  const isHost = ws.sid === room.hostSid;

  switch (m.t) {
    case 'addBot':
    case 'addLocal': {
      if (!isHost || room.status !== 'lobby') return;
      if (room.players.length >= MAX_PLAYERS) return fail(ws, 'Room is full');
      const bot = m.t === 'addBot';
      const count = room.players.filter((p) => (bot ? p.bot : p.local)).length + 1;
      room.players.push({
        name: bot ? `Computer ${count}` : `Player ${count + 1}`,
        sid: null,
        bot,
        local: !bot,
        connected: true,
        color: null,
      });
      return broadcast(room);
    }

    case 'kick': {
      if (!isHost || room.status !== 'lobby') return;
      const i = Number(m.seat);
      if (!Number.isInteger(i) || !room.players[i]) return;
      const p = room.players[i];
      if (isHuman(p) && p.sid === room.hostSid) return;
      if (isHuman(p)) {
        for (const other of [...room.clients]) {
          if (other.sid === p.sid) {
            room.clients.delete(other);
            other.room = null;
            send(other, { t: 'left' });
          }
        }
      }
      return removeSeat(room, i);
    }

    case 'start': {
      if (!isHost || room.status !== 'lobby') return;
      const n = room.players.length;
      if (n < 2) return fail(ws, 'Need at least 2 players');
      const colors = n === 2 ? [0, 2] : n === 3 ? [0, 1, 2] : [0, 1, 2, 3];
      room.players.forEach((p, i) => (p.color = colors[i]));
      room.game = new Game(colors);
      room.status = 'playing';
      room.log = ['Game started'];
      room.rollSeq = 0;
      broadcast(room);
      return schedule(room);
    }

    case 'roll': {
      const g = room.game;
      if (room.status !== 'playing' || !g || g.phase !== 'roll') return;
      if (!controlledBy(room, ws.sid).includes(g.turn)) return;
      doRoll(room);
      broadcast(room);
      return schedule(room);
    }

    case 'move': {
      const g = room.game;
      if (room.status !== 'playing' || !g || g.phase !== 'move') return;
      if (!controlledBy(room, ws.sid).includes(g.turn)) return;
      doMove(room, Number(m.token));
      broadcast(room);
      return schedule(room);
    }

    case 'restart': {
      if (!isHost || room.status !== 'finished') return;
      room.players = room.players.filter((p) => p.bot || p.local || p.connected);
      room.players.forEach((p) => (p.color = null));
      room.status = 'lobby';
      room.game = null;
      room.log = [];
      room.deadline = null;
      return broadcast(room);
    }
  }
}

/* ---------- server ---------- */

const app = express();
app.disable('x-powered-by');
app.get('/health', (_req, res) => res.type('text').send('ok'));
// three.js is served from node_modules so the page does not depend on a CDN.
app.use('/vendor/three', express.static(path.join(__dirname, 'node_modules', 'three'), { maxAge: '7d' }));
app.use(express.static(path.join(__dirname, 'public'), { maxAge: '5m' }));

const server = http.createServer(app);
const wss = new WebSocketServer({ server, maxPayload: 4096 });

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.sid = null;
  ws.room = null;
  ws.budget = 20;
  ws.on('pong', () => (ws.isAlive = true));
  ws.on('message', (raw) => {
    if (--ws.budget < 0) return; // crude flood protection, refilled every second
    let m;
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    if (!m || typeof m.t !== 'string') return;
    try {
      handle(ws, m);
    } catch (e) {
      console.error('handler error', e);
    }
  });
  ws.on('close', () => onClose(ws));
  ws.on('error', () => {});
});

const housekeeping = setInterval(() => {
  for (const ws of wss.clients) {
    ws.budget = 20;
  }
}, 1000);
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
  const now = Date.now();
  for (const room of rooms.values()) {
    if (room.emptySince && now - room.emptySince > EMPTY_ROOM_TTL) deleteRoom(room);
  }
}, 30000);

function start(port = process.env.PORT || 3000) {
  return new Promise((resolve) => server.listen(port, () => resolve(server)));
}
function stop() {
  clearInterval(housekeeping);
  clearInterval(heartbeat);
  for (const room of rooms.values()) clearTimeout(room.timer);
  for (const ws of wss.clients) ws.terminate();
  return new Promise((resolve) => server.close(resolve));
}

if (require.main === module) {
  start().then(() => console.log(`Ludo listening on port ${server.address().port}`));
}

module.exports = { start, stop, server };
