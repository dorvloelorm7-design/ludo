'use strict';
// Pure Ludo rules. No networking in here, so it is easy to test.
//
// Board model (matches the client):
//   - 52 shared track cells, indexed 0..51 clockwise.
//   - Colors: 0 red, 1 green, 2 yellow, 3 blue. Each starts on START[color].
//   - A token's progress p: -1 = in the yard, 0..50 = on the shared track
//     (relative to its own start), 51..55 = home column, 56 = home.

const START = [0, 13, 26, 39];
const STARS = [8, 21, 34, 47];
const SAFE = new Set([...START, ...STARS]);
const FINAL = 56;
const LAST_TRACK = 50;

const absIndex = (color, p) => (START[color] + p) % 52;

function legalMoves(tokens, roll) {
  const moves = [];
  tokens.forEach((p, i) => {
    if (p === -1) {
      if (roll === 6) moves.push(i);
    } else if (p < FINAL && p + roll <= FINAL) {
      moves.push(i);
    }
  });
  return moves;
}

class Game {
  /** colors: array of color indexes, one per player, in turn order */
  constructor(colors, rng = Math.random) {
    this.colors = colors.slice();
    this.n = colors.length;
    this.tokens = colors.map(() => [-1, -1, -1, -1]);
    this.turn = 0;
    this.phase = 'roll'; // 'roll' | 'move' | 'pass' | 'over'
    this.dice = null;
    this.diceBy = null;
    this.sixes = 0;
    this.moves = [];
    this.winner = null;
    this.rng = rng;
  }

  roll() {
    if (this.phase !== 'roll') return null;
    const d = 1 + Math.floor(this.rng() * 6);
    this.dice = d;
    this.diceBy = this.turn;
    this.sixes = d === 6 ? this.sixes + 1 : 0;
    if (this.sixes === 3) {
      // three sixes in a row: turn is lost
      this.moves = [];
      this.phase = 'pass';
      return { dice: d, moves: [], forfeit: true };
    }
    this.moves = legalMoves(this.tokens[this.turn], d);
    this.phase = this.moves.length ? 'move' : 'pass';
    return { dice: d, moves: this.moves.slice(), forfeit: false };
  }

  pass() {
    if (this.phase !== 'pass') return false;
    this._next();
    return true;
  }

  _next() {
    this.turn = (this.turn + 1) % this.n;
    this.phase = 'roll';
    this.sixes = 0;
    this.moves = [];
  }

  move(token) {
    if (this.phase !== 'move' || !this.moves.includes(token)) return null;
    const mine = this.tokens[this.turn];
    const from = mine[token];
    const to = from === -1 ? 0 : from + this.dice;
    mine[token] = to;

    const captured = [];
    if (to <= LAST_TRACK) {
      const abs = absIndex(this.colors[this.turn], to);
      if (!SAFE.has(abs)) {
        this.tokens.forEach((theirs, pi) => {
          if (pi === this.turn) return;
          theirs.forEach((tp, ti) => {
            if (tp >= 0 && tp <= LAST_TRACK && absIndex(this.colors[pi], tp) === abs) {
              theirs[ti] = -1;
              captured.push({ player: pi, token: ti });
            }
          });
        });
      }
    }

    const reachedHome = to === FINAL;
    if (mine.every((p) => p === FINAL)) {
      this.winner = this.turn;
      this.phase = 'over';
      this.moves = [];
      return { from, to, captured, reachedHome, extra: false, won: true };
    }

    // Extra roll for a six, a capture, or getting a token home.
    const extra = this.dice === 6 || captured.length > 0 || reachedHome;
    if (extra) {
      this.phase = 'roll';
      this.moves = [];
    } else {
      this._next();
    }
    return { from, to, captured, reachedHome, extra, won: false };
  }
}

// Simple heuristic bot: finish > capture > leave yard > safety > advance.
function botPick(game, rng = Math.random) {
  const pi = game.turn;
  const color = game.colors[pi];
  const d = game.dice;
  let best = game.moves[0];
  let bestScore = -Infinity;

  const threatenedAt = (abs) => {
    // is any opponent token 1..6 cells behind this absolute cell?
    for (let o = 0; o < game.n; o++) {
      if (o === pi) continue;
      for (const op of game.tokens[o]) {
        if (op < 0 || op > LAST_TRACK) continue;
        const gap = (abs - absIndex(game.colors[o], op) + 52) % 52;
        if (gap >= 1 && gap <= 6) return true;
      }
    }
    return false;
  };

  for (const i of game.moves) {
    const p = game.tokens[pi][i];
    const to = p === -1 ? 0 : p + d;
    let s = rng() * 0.5;

    if (to === FINAL) s += 60;
    if (p === -1) s += 35;

    if (to <= LAST_TRACK) {
      const abs = absIndex(color, to);
      if (!SAFE.has(abs)) {
        for (let o = 0; o < game.n; o++) {
          if (o === pi) continue;
          for (const op of game.tokens[o]) {
            if (op >= 0 && op <= LAST_TRACK && absIndex(game.colors[o], op) === abs) s += 100;
          }
        }
        if (threatenedAt(abs)) s -= 12;
      } else {
        s += 14;
      }
    } else if (to < FINAL) {
      s += 22; // home column is safe
    }

    if (p >= 0 && p <= LAST_TRACK) {
      const here = absIndex(color, p);
      if (!SAFE.has(here) && threatenedAt(here)) s += 12; // run away
    }
    s += to * 0.3;

    if (s > bestScore) {
      bestScore = s;
      best = i;
    }
  }
  return best;
}

module.exports = { Game, botPick, legalMoves, absIndex, START, STARS, SAFE, FINAL };
