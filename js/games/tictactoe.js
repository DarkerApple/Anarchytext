// Triple Tap (tic-tac-toe). Seat 0 is X and goes first. A move is a square, 0–8, read
// left to right, top to bottom.
const LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];

export function init() {
  return { board: Array(9).fill(null), turn: 0, last: null };
}

export function legal(s, move) {
  return Number.isInteger(move) && move >= 0 && move < 9 && s.board[move] === null && !outcome(s);
}

export function apply(s, move) {
  const board = s.board.slice();
  board[move] = s.turn;
  return { board, turn: 1 - s.turn, last: move };
}

export function winLine(s) {
  return LINES.find(([a, b, c]) => s.board[a] !== null && s.board[a] === s.board[b] && s.board[a] === s.board[c]) || null;
}

export function outcome(s) {
  const line = winLine(s);
  if (line) return { winner: s.board[line[0]], reason: 'line' };
  if (s.board.every((v) => v !== null)) return { winner: null, reason: 'full' };
  return null;
}

export const moves = (s) => (outcome(s) ? [] : s.board.map((v, i) => (v === null ? i : -1)).filter((i) => i >= 0));

// Best play for the side to move, as a score: +1 win, 0 draw, -1 loss.
function negamax(s) {
  const o = outcome(s);
  if (o) return o.winner === null ? 0 : -1; // the player who just moved won
  let best = -2;
  for (const m of moves(s)) best = Math.max(best, -negamax(apply(s, m)));
  return best;
}

// The computer: plays perfectly almost always. It never misses a win or a
// block, and only now and then picks a different (still safe) move.
export function bot(s, rand = Math.random) {
  const ms = moves(s);
  if (!ms.length) return null;
  const scored = ms.map((m) => ({ m, v: -negamax(apply(s, m)) }));
  const best = Math.max(...scored.map((x) => x.v));
  // Now and then: any move that doesn't lose (when not winning outright).
  const ok = rand() < 0.15 && best <= 0 ? scored.filter((x) => x.v >= 0) : scored.filter((x) => x.v === best);
  const win = ms.find((m) => outcome(apply(s, m))?.winner === s.turn);
  if (win != null) return win;
  return ok[Math.floor(rand() * ok.length)].m;
}
