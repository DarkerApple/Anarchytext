// Tic-tac-toe. Seat 0 is X and goes first. A move is a square, 0–8, read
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

// The computer: plays well, but slips up now and then.
export function bot(s, rand = Math.random) {
  const ms = moves(s);
  if (!ms.length) return null;
  if (rand() < 0.25) return ms[Math.floor(rand() * ms.length)];
  let best = -2;
  let picks = [];
  for (const m of ms) {
    const v = -negamax(apply(s, m));
    if (v > best) { best = v; picks = [m]; } else if (v === best) picks.push(m);
  }
  return picks[Math.floor(rand() * picks.length)];
}
