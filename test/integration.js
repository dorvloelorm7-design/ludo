'use strict';
process.env.LUDO_FAST = '1';
const assert = require('assert');
const WebSocket = require('ws');
const { start, stop } = require('../server');

function client(port, sid, name) {
  const ws = new WebSocket(`ws://localhost:${port}`);
  const c = { ws, sid, name, state: null, errors: [], waiters: [] };
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.t === 'state') {
      c.state = m;
      c.waiters = c.waiters.filter((w) => !w(m));
    } else if (m.t === 'error') c.errors.push(m.msg);
  });
  c.open = new Promise((r) => ws.on('open', r));
  c.send = (o) => ws.send(JSON.stringify({ sid, name, ...o }));
  c.until = (pred, ms = 8000) =>
    new Promise((resolve, reject) => {
      if (c.state && pred(c.state)) return resolve(c.state);
      const t = setTimeout(() => reject(new Error('timeout waiting for state')), ms);
      c.waiters.push((s) => (pred(s) ? (clearTimeout(t), resolve(s), true) : false));
    });
  return c;
}

(async () => {
  const server = await start(0);
  const port = server.address().port;

  const a = client(port, 'sid-aaaaaaaa', 'Ama');
  const b = client(port, 'sid-bbbbbbbb', 'Kofi');
  await Promise.all([a.open, b.open]);

  a.send({ t: 'create' });
  const lobby = await a.until((s) => s.status === 'lobby');
  assert.strictEqual(lobby.code.length, 4);
  assert.strictEqual(lobby.players.length, 1);

  // bad code, then good code
  b.send({ t: 'join', code: 'ZZZZ' });
  await new Promise((r) => setTimeout(r, 100));
  assert.ok(b.errors.includes('Room not found'));
  b.send({ t: 'join', code: lobby.code.toLowerCase() });
  await a.until((s) => s.players.length === 2);

  // non-host cannot start or add bots
  b.send({ t: 'start' });
  b.send({ t: 'addBot' });
  await new Promise((r) => setTimeout(r, 100));
  assert.strictEqual(a.state.players.length, 2);
  assert.strictEqual(a.state.status, 'lobby');

  a.send({ t: 'addBot' });
  a.send({ t: 'addLocal' });
  await a.until((s) => s.players.length === 4);
  // room is full now
  const c = client(port, 'sid-cccccccc', 'Late');
  await c.open;
  c.send({ t: 'join', code: lobby.code });
  await new Promise((r) => setTimeout(r, 100));
  assert.ok(c.errors.includes('Room is full'));

  a.send({ t: 'start' });
  await a.until((s) => s.status === 'playing');
  assert.deepStrictEqual(a.state.players.map((p) => p.color), [0, 1, 2, 3]);
  assert.deepStrictEqual(a.state.controls, [0, 3]); // own seat + same-screen seat
  assert.deepStrictEqual(b.state.controls, [1]);

  // Humans play by always rolling / taking the first legal move; bots auto-play on the server.
  const drive = (cl) =>
    cl.ws.on('message', (raw) => {
      const s = JSON.parse(raw);
      if (s.t !== 'state' || s.status !== 'playing') return;
      if (!s.controls.includes(s.turn)) return;
      if (s.phase === 'roll') cl.send({ t: 'roll' });
      else if (s.phase === 'move') cl.send({ t: 'move', token: s.moves[0] });
    });
  drive(a);
  drive(b);
  // kick things off if it's already a human's turn
  for (const cl of [a, b]) {
    const s = cl.state;
    if (s.controls.includes(s.turn) && s.phase === 'roll') cl.send({ t: 'roll' });
  }

  // Mid-game: Kofi drops, a computer should take over, then he rejoins.
  await a.until((s) => s.rollSeq > 20);
  b.ws.close();
  await a.until((s) => s.players[1].connected === false);
  const b2 = client(port, 'sid-bbbbbbbb', 'Kofi');
  await b2.open;
  b2.send({ t: 'join', code: lobby.code });
  await b2.until((s) => s.you === 1 && s.status !== 'lobby');
  assert.deepStrictEqual(b2.state.controls, [1]);
  drive(b2);

  const end = await a.until((s) => s.status === 'finished', 60000);
  assert.ok(end.winner >= 0 && end.winner < 4);
  assert.ok(end.tokens[end.winner].every((p) => p === 56));

  // host sends everyone back to the lobby
  a.send({ t: 'restart' });
  await a.until((s) => s.status === 'lobby');

  console.log(`integration ok (winner: ${end.players[end.winner].name}, rolls: ${end.rollSeq})`);
  for (const cl of [a, b, b2, c]) cl.ws.terminate();
  await stop();
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
