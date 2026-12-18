'use strict';
const assert = require('assert');
const { Game, botPick, legalMoves, absIndex, START } = require('../game');

// ---- rule checks with scripted dice ----
function scripted(...rolls) {
  let i = 0;
  return () => (rolls[i++] - 1) / 6 + 0.01;
}

// needs a 6 to leave the yard
assert.deepStrictEqual(legalMoves([-1, -1, -1, -1], 5), []);
assert.deepStrictEqual(legalMoves([-1, -1, -1, -1], 6), [0, 1, 2, 3]);
// exact roll needed to finish
assert.deepStrictEqual(legalMoves([55, 56, -1, 50], 2), [3]);
assert.deepStrictEqual(legalMoves([55, 56, -1, 50], 1), [0, 3]);

// six gives an extra roll; leaving the yard puts token on its start
{
  const g = new Game([0, 2], scripted(6));
  g.roll();
  assert.strictEqual(g.phase, 'move');
  const r = g.move(0);
  assert.strictEqual(g.tokens[0][0], 0);
  assert.strictEqual(r.extra, true);
  assert.strictEqual(g.turn, 0);
  assert.strictEqual(g.phase, 'roll');
}

// no moves -> pass -> next player
{
  const g = new Game([0, 2], scripted(3));
  g.roll();
  assert.strictEqual(g.phase, 'pass');
  g.pass();
  assert.strictEqual(g.turn, 1);
  assert.strictEqual(g.phase, 'roll');
}

// three sixes in a row forfeits
{
  const g = new Game([0, 2], scripted(6, 6, 6));
  g.roll(); g.move(0);
  g.roll(); g.move(0); // 6 moves token 0 forward 6
  const r = g.roll();
  assert.strictEqual(r.forfeit, true);
  assert.strictEqual(g.phase, 'pass');
  g.pass();
  assert.strictEqual(g.turn, 1);
}

// capture on a normal cell, no capture on a safe cell
{
  const g = new Game([0, 2], scripted(3));
  g.tokens[0][0] = 4;                       // red abs 4
  const yAbs4 = (4 - START[2] + 52) % 52;    // yellow progress that lands on abs 4 -> 30
  g.tokens[1][0] = yAbs4 - 3;
  g.turn = 1;
  g.roll();
  const r = g.move(0);
  assert.strictEqual(absIndex(2, g.tokens[1][0]), 4);
  assert.deepStrictEqual(r.captured, [{ player: 0, token: 0 }]);
  assert.strictEqual(g.tokens[0][0], -1);
  assert.strictEqual(r.extra, true);
}
{
  const g = new Game([0, 2], scripted(3));
  g.tokens[0][0] = 8;                        // red on star (abs 8, safe)
  g.tokens[1][0] = ((8 - START[2] + 52) % 52) - 3;
  g.turn = 1;
  g.roll();
  const r = g.move(0);
  assert.strictEqual(r.captured.length, 0);
  assert.strictEqual(g.tokens[0][0], 8);
}

// reaching home gives an extra roll and winning ends the game
{
  const g = new Game([0, 2], scripted(2));
  g.tokens[0] = [56, 56, 56, 54];
  g.roll();
  const r = g.move(3);
  assert.strictEqual(r.won, true);
  assert.strictEqual(g.winner, 0);
  assert.strictEqual(g.phase, 'over');
}

// ---- random full games, all bots ----
let totalTurns = 0;
for (let n = 2; n <= 4; n++) {
  const colors = n === 2 ? [0, 2] : n === 3 ? [0, 1, 2] : [0, 1, 2, 3];
  for (let k = 0; k < 150; k++) {
    const g = new Game(colors);
    let steps = 0;
    while (g.winner === null) {
      if (++steps > 20000) throw new Error('game did not finish');
      if (g.phase === 'roll') g.roll();
      else if (g.phase === 'pass') g.pass();
      else if (g.phase === 'move') g.move(botPick(g));
      // invariants
      for (const ts of g.tokens) for (const p of ts) assert.ok(p >= -1 && p <= 56);
    }
    totalTurns += steps;
  }
}
console.log(`sim ok (avg ${(totalTurns / 450).toFixed(0)} steps per game)`);
