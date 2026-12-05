// Chess rules. Seat 0 plays white and moves first.
//
// Squares are 0–63: a1 = 0, h1 = 7, a8 = 56. White pieces are capital
// letters (PNBRQK), black lowercase. A move is written like "e2e4", with the
// promotion piece after it for a pawn reaching the end ("e7e8q").
//
// The game ends on checkmate, stalemate, three repeats of the same position,
// 50 moves each without a capture or pawn move, or when neither side has
// enough pieces left to checkmate.

const FILES = 'abcdefgh';
export const sqName = (s) => FILES[s & 7] + ((s >> 3) + 1);
export const sqOf = (name) => {
  const f = FILES.indexOf(name[0]);
  const r = Number(name[1]) - 1;
  return f >= 0 && r >= 0 && r < 8 ? r * 8 + f : -1;
};
const isWhite = (p) => p && p === p.toUpperCase();
const colorOf = (p) => (p ? (isWhite(p) ? 'w' : 'b') : null);
const fileOf = (s) => s & 7;
const rankOf = (s) => s >> 3;
const on = (f, r) => f >= 0 && f < 8 && r >= 0 && r < 8;

const KNIGHT = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const STRAIGHT = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const ALL = [...DIAG, ...STRAIGHT];

export function init() {
  const back = 'RNBQKBNR';
  const board = Array(64).fill(null);
  for (let f = 0; f < 8; f++) {
    board[f] = back[f];
    board[8 + f] = 'P';
    board[48 + f] = 'p';
    board[56 + f] = back[f].toLowerCase();
  }
  const s = { board, turn: 'w', castle: 'KQkq', ep: -1, half: 0, full: 1, last: null, seen: {} };
  s.seen[key(s)] = 1;
  return s;
}

export const seatToMove = (s) => (s.turn === 'w' ? 0 : 1);

// Is square `sq` attacked by side `by` ('w' or 'b')?
export function attacked(board, sq, by) {
  const f = fileOf(sq), r = rankOf(sq);
  const white = by === 'w';
  // Pawns attack diagonally forward, so look backward from the square.
  const pr = white ? r - 1 : r + 1;
  for (const df of [-1, 1]) {
    if (on(f + df, pr) && board[pr * 8 + f + df] === (white ? 'P' : 'p')) return true;
  }
  for (const [df, dr] of KNIGHT) {
    if (on(f + df, r + dr) && board[(r + dr) * 8 + f + df] === (white ? 'N' : 'n')) return true;
  }
  for (const [df, dr] of ALL) {
    if (on(f + df, r + dr) && board[(r + dr) * 8 + f + df] === (white ? 'K' : 'k')) return true;
  }
  const slide = (dirs, pieces) => {
    for (const [df, dr] of dirs) {
      let nf = f + df, nr = r + dr;
      while (on(nf, nr)) {
        const p = board[nr * 8 + nf];
        if (p) { if (colorOf(p) === by && pieces.includes(p.toLowerCase())) return true; break; }
        nf += df; nr += dr;
      }
    }
    return false;
  };
  return slide(DIAG, 'bq') || slide(STRAIGHT, 'rq');
}

const kingSquare = (board, color) => board.indexOf(color === 'w' ? 'K' : 'k');
export const inCheck = (s, color = s.turn) => attacked(s.board, kingSquare(s.board, color), color === 'w' ? 'b' : 'w');

// Moves that follow how pieces move, before checking the king is safe.
function pseudo(s) {
  const { board, turn } = s;
  const out = [];
  const them = turn === 'w' ? 'b' : 'w';
  for (let sq = 0; sq < 64; sq++) {
    const p = board[sq];
    if (!p || colorOf(p) !== turn) continue;
    const f = fileOf(sq), r = rankOf(sq);
    const kind = p.toLowerCase();
    const add = (to, extra) => out.push({ from: sq, to, ...extra });
    if (kind === 'p') {
      const dir = turn === 'w' ? 1 : -1;
      const start = turn === 'w' ? 1 : 6;
      const last = turn === 'w' ? 7 : 0;
      const pawnTo = (to, extra) => {
        if (rankOf(to) === last) for (const promo of 'qrbn') add(to, { ...extra, promo });
        else add(to, extra);
      };
      const one = (r + dir) * 8 + f;
      if (on(f, r + dir) && !board[one]) {
        pawnTo(one);
        const two = (r + 2 * dir) * 8 + f;
        if (r === start && !board[two]) add(two, { double: true });
      }
      for (const df of [-1, 1]) {
        if (!on(f + df, r + dir)) continue;
        const to = (r + dir) * 8 + f + df;
        if (board[to] && colorOf(board[to]) === them) pawnTo(to);
        else if (to === s.ep) add(to, { enPassant: true });
      }
    } else if (kind === 'n' || kind === 'k') {
      for (const [df, dr] of kind === 'n' ? KNIGHT : ALL) {
        if (!on(f + df, r + dr)) continue;
        const to = (r + dr) * 8 + f + df;
        if (!board[to] || colorOf(board[to]) === them) add(to);
      }
      if (kind === 'k') {
        const home = turn === 'w' ? 4 : 60;
        if (sq === home && !attacked(board, home, them)) {
          const [K, Q, rook] = turn === 'w' ? ['K', 'Q', 'R'] : ['k', 'q', 'r'];
          if (s.castle.includes(K) && board[home + 3] === rook && !board[home + 1] && !board[home + 2]
              && !attacked(board, home + 1, them) && !attacked(board, home + 2, them)) add(home + 2, { castle: 'k' });
          if (s.castle.includes(Q) && board[home - 4] === rook && !board[home - 1] && !board[home - 2] && !board[home - 3]
              && !attacked(board, home - 1, them) && !attacked(board, home - 2, them)) add(home - 2, { castle: 'q' });
        }
      }
    } else {
      const dirs = kind === 'b' ? DIAG : kind === 'r' ? STRAIGHT : ALL;
      for (const [df, dr] of dirs) {
        let nf = f + df, nr = r + dr;
        while (on(nf, nr)) {
          const to = nr * 8 + nf;
          if (board[to]) { if (colorOf(board[to]) === them) add(to); break; }
          add(to);
          nf += df; nr += dr;
        }
      }
    }
  }
  return out;
}

// The board after a move (no checks).
function play(s, m) {
  const board = s.board.slice();
  const p = board[m.from];
  const white = isWhite(p);
  const captured = m.enPassant ? board[m.to + (white ? -8 : 8)] : board[m.to];
  board[m.to] = m.promo ? (white ? m.promo.toUpperCase() : m.promo) : p;
  board[m.from] = null;
  if (m.enPassant) board[m.to + (white ? -8 : 8)] = null;
  if (m.castle === 'k') { board[m.from + 1] = board[m.from + 3]; board[m.from + 3] = null; }
  if (m.castle === 'q') { board[m.from - 1] = board[m.from - 4]; board[m.from - 4] = null; }
  let castle = s.castle;
  const drop = (chars) => { for (const c of chars) castle = castle.replace(c, ''); };
  if (p === 'K') drop('KQ');
  if (p === 'k') drop('kq');
  for (const sq of [m.from, m.to]) {
    if (sq === 0) drop('Q');
    if (sq === 7) drop('K');
    if (sq === 56) drop('q');
    if (sq === 63) drop('k');
  }
  return { board, castle, captured, pawn: p.toLowerCase() === 'p' };
}

export function legalMoves(s) {
  const out = [];
  for (const m of pseudo(s)) {
    const { board } = play(s, m);
    if (!attacked(board, kingSquare(board, s.turn), s.turn === 'w' ? 'b' : 'w')) out.push(m);
  }
  return out;
}

export const uci = (m) => sqName(m.from) + sqName(m.to) + (m.promo || '');

function parse(move) {
  if (typeof move !== 'string' || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(move)) return null;
  return { from: sqOf(move.slice(0, 2)), to: sqOf(move.slice(2, 4)), promo: move[4] || undefined };
}

function find(s, move) {
  const want = parse(move);
  if (!want) return null;
  return legalMoves(s).find((m) => m.from === want.from && m.to === want.to && (m.promo || undefined) === want.promo) || null;
}

export const legal = (s, move) => !outcome(s) && !!find(s, move);

// A position for spotting repeats: pieces, side to move, castling, and an
// en passant square only when it could actually be taken.
function key(s) {
  let ep = '-';
  if (s.ep >= 0) {
    const pawn = s.turn === 'w' ? 'P' : 'p';
    const r = rankOf(s.ep) + (s.turn === 'w' ? -1 : 1);
    for (const df of [-1, 1]) if (on(fileOf(s.ep) + df, r) && s.board[r * 8 + fileOf(s.ep) + df] === pawn) ep = String(s.ep);
  }
  return s.board.map((p) => p || '.').join('') + s.turn + s.castle + ep;
}

export function apply(s, move) {
  const m = typeof move === 'string' ? find(s, move) : move;
  const { board, castle, captured, pawn } = play(s, m);
  const next = {
    board, castle,
    turn: s.turn === 'w' ? 'b' : 'w',
    ep: m.double ? (m.from + m.to) / 2 : -1,
    half: pawn || captured ? 0 : s.half + 1,
    full: s.turn === 'b' ? s.full + 1 : s.full,
    last: { from: m.from, to: m.to },
    seen: { ...s.seen },
  };
  const k = key(next);
  next.seen[k] = (next.seen[k] || 0) + 1;
  next.repeats = next.seen[k];
  return next;
}

function insufficient(board) {
  const pieces = [];
  for (let sq = 0; sq < 64; sq++) {
    const p = board[sq];
    if (!p || p.toLowerCase() === 'k') continue;
    if ('pqrPQR'.includes(p)) return false;
    pieces.push({ p: p.toLowerCase(), color: (fileOf(sq) + rankOf(sq)) % 2 });
  }
  if (pieces.length <= 1) return true; // K v K, K+B v K, K+N v K
  return pieces.every((x) => x.p === 'b') && pieces.every((x) => x.color === pieces[0].color); // bishops all on one color
}

export function outcome(s) {
  if (!legalMoves(s).length) {
    return inCheck(s) ? { winner: s.turn === 'w' ? 1 : 0, reason: 'checkmate' } : { winner: null, reason: 'stalemate' };
  }
  if (insufficient(s.board)) return { winner: null, reason: 'material' };
  if (s.repeats >= 3) return { winner: null, reason: 'repetition' };
  if (s.half >= 100) return { winner: null, reason: 'fifty' };
  return null;
}

// Standard notation for the move list: Nf3, exd5, O-O, e8=Q+, Qh7#.
export function san(s, move) {
  const m = typeof move === 'string' ? find(s, move) : move;
  if (!m) return '?';
  const p = s.board[m.from].toLowerCase();
  let out;
  if (m.castle) out = m.castle === 'k' ? 'O-O' : 'O-O-O';
  else {
    const capture = !!s.board[m.to] || m.enPassant;
    if (p === 'p') out = (capture ? FILES[fileOf(m.from)] + 'x' : '') + sqName(m.to) + (m.promo ? '=' + m.promo.toUpperCase() : '');
    else {
      const rivals = legalMoves(s).filter((o) => o.to === m.to && o.from !== m.from && s.board[o.from].toLowerCase() === p);
      let dis = '';
      if (rivals.length) {
        if (!rivals.some((o) => fileOf(o.from) === fileOf(m.from))) dis = FILES[fileOf(m.from)];
        else if (!rivals.some((o) => rankOf(o.from) === rankOf(m.from))) dis = String(rankOf(m.from) + 1);
        else dis = sqName(m.from);
      }
      out = p.toUpperCase() + dis + (capture ? 'x' : '') + sqName(m.to);
    }
  }
  const after = apply(s, m);
  if (inCheck(after)) out += legalMoves(after).length ? '+' : '#';
  return out;
}

// ------------------------------------------------------------ computer ---
const VALUE = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
// Where each piece likes to stand (from white's side, rank 8 first, as on a
// printed board): pawns forward and central, knights and bishops central,
// rooks on the 7th, the king tucked away (and active once queens are off).
const PST = {
  p: [0, 0, 0, 0, 0, 0, 0, 0, 50, 50, 50, 50, 50, 50, 50, 50, 10, 10, 20, 30, 30, 20, 10, 10, 5, 5, 10, 25, 25, 10, 5, 5, 0, 0, 0, 20, 20, 0, 0, 0, 5, -5, -10, 0, 0, -10, -5, 5, 5, 10, 10, -20, -20, 10, 10, 5, 0, 0, 0, 0, 0, 0, 0, 0],
  n: [-50, -40, -30, -30, -30, -30, -40, -50, -40, -20, 0, 0, 0, 0, -20, -40, -30, 0, 10, 15, 15, 10, 0, -30, -30, 5, 15, 20, 20, 15, 5, -30, -30, 0, 15, 20, 20, 15, 0, -30, -30, 5, 10, 15, 15, 10, 5, -30, -40, -20, 0, 5, 5, 0, -20, -40, -50, -40, -30, -30, -30, -30, -40, -50],
  b: [-20, -10, -10, -10, -10, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 10, 10, 5, 0, -10, -10, 5, 5, 10, 10, 5, 5, -10, -10, 0, 10, 10, 10, 10, 0, -10, -10, 10, 10, 10, 10, 10, 10, -10, -10, 5, 0, 0, 0, 0, 5, -10, -20, -10, -10, -10, -10, -10, -10, -20],
  r: [0, 0, 0, 0, 0, 0, 0, 0, 5, 10, 10, 10, 10, 10, 10, 5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, 0, 0, 0, 5, 5, 0, 0, 0],
  q: [-20, -10, -10, -5, -5, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 5, 5, 5, 0, -10, -5, 0, 5, 5, 5, 5, 0, -5, 0, 0, 5, 5, 5, 5, 0, -5, -10, 5, 5, 5, 5, 5, 0, -10, -10, 0, 5, 0, 0, 0, 0, -10, -20, -10, -10, -5, -5, -10, -10, -20],
  k: [-30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -20, -30, -30, -40, -40, -30, -30, -20, -10, -20, -20, -20, -20, -20, -20, -10, 20, 20, 0, 0, 0, 0, 20, 20, 20, 30, 10, 0, 0, 10, 30, 20],
  kEnd: [-50, -40, -30, -20, -20, -30, -40, -50, -30, -20, -10, 0, 0, -10, -20, -30, -30, -10, 20, 30, 30, 20, -10, -30, -30, -10, 30, 40, 40, 30, -10, -30, -30, -10, 30, 40, 40, 30, -10, -30, -30, -10, 20, 30, 30, 20, -10, -30, -30, -30, 0, 0, 0, 0, -30, -30, -50, -30, -30, -30, -30, -30, -30, -50],
};
// Our squares count a1 = 0 (rank 1 first); the tables above start at rank 8.
const pst = (kind, sq, white) => PST[kind][white ? (7 - rankOf(sq)) * 8 + fileOf(sq) : rankOf(sq) * 8 + fileOf(sq)];

// From white's side.
function evaluate(board) {
  let score = 0, queens = 0, minors = 0;
  for (let sq = 0; sq < 64; sq++) {
    const p = board[sq];
    if (!p) continue;
    const k = p.toLowerCase();
    if (k === 'q') queens++;
    if (k === 'n' || k === 'b' || k === 'r') minors++;
  }
  const endgame = queens === 0 || (queens <= 2 && minors <= 2);
  for (let sq = 0; sq < 64; sq++) {
    const p = board[sq];
    if (!p) continue;
    const kind = p.toLowerCase();
    const white = isWhite(p);
    const v = VALUE[kind] + pst(kind === 'k' && endgame ? 'kEnd' : kind, sq, white);
    score += white ? v : -v;
  }
  return score;
}

// A light step for searching (no repeat bookkeeping).
function step(s, m) {
  const { board, castle, captured, pawn } = play(s, m);
  return { board, castle, turn: s.turn === 'w' ? 'b' : 'w', ep: m.double ? (m.from + m.to) / 2 : -1, half: pawn || captured ? 0 : s.half + 1 };
}
const victim = (s, m) => (m.enPassant ? 100 : s.board[m.to] ? VALUE[s.board[m.to].toLowerCase()] : 0);
// Captures of the biggest piece by the smallest first, then promotions.
function order(s, ms, best) {
  return ms.map((m) => ({ m, k: (best && m.from === best.from && m.to === best.to ? 1e6 : 0) + (victim(s, m) ? 10 * victim(s, m) - VALUE[s.board[m.from].toLowerCase()] / 10 : 0) + (m.promo ? 800 : 0) }))
    .sort((a, b) => b.k - a.k).map((x) => x.m);
}
const MATE = 100000;
let nodes = 0, deadline = 0, stopped = false;
// Only captures, until things are quiet (so it doesn't stop counting halfway through a trade).
function quiet(s, alpha, beta, depth) {
  const stand = (s.turn === 'w' ? 1 : -1) * evaluate(s.board);
  if (stand >= beta) return stand;
  if (stand > alpha) alpha = stand;
  if (depth <= 0) return alpha;
  const caps = order(s, legalMoves(s).filter((m) => victim(s, m) || m.promo));
  for (const m of caps) {
    const v = -quiet(step(s, m), -beta, -alpha, depth - 1);
    if (v >= beta) return v;
    if (v > alpha) alpha = v;
  }
  return alpha;
}
function search(s, depth, alpha, beta, ply) {
  if ((++nodes & 255) === 0 && performance.now() > deadline) stopped = true;
  if (stopped) return 0;
  const ms = legalMoves(s);
  if (!ms.length) return inCheck(s) ? -MATE + ply : 0;
  if (s.half >= 100) return 0;
  if (depth <= 0) return quiet(s, alpha, beta, 4);
  for (const m of order(s, ms)) {
    const v = -search(step(s, m), depth - 1, -beta, -alpha, ply + 1);
    if (stopped) return 0;
    if (v > alpha) alpha = v;
    if (alpha >= beta) break;
  }
  return alpha;
}

// The computer: looks a few moves ahead (deeper when there's time), weighs
// material and where pieces stand, and follows trades through. A little
// randomness between moves that are about as good keeps games varied.
export function bot(s, rand = Math.random, budgetMs = 400) {
  const ms = legalMoves(s);
  if (!ms.length) return null;
  if (ms.length === 1) return uci(ms[0]);
  deadline = performance.now() + budgetMs;
  stopped = false;
  nodes = 0;
  let best = null;
  let scored = [];
  for (let depth = 1; depth <= 5; depth++) {
    const round = [];
    let alpha = -Infinity;
    for (const m of order(s, ms, best)) {
      const v = -search(step(s, m), depth - 1, -Infinity, -alpha + 15, 1);
      if (stopped) break;
      round.push({ m, v });
      if (v > alpha) alpha = v;
    }
    if (stopped && round.length < ms.length) break; // keep the last full answer
    scored = round;
    best = round.reduce((a, b) => (b.v > a.v ? b : a)).m;
    if (Math.abs(round.reduce((a, b) => Math.max(a, b.v), -Infinity)) > MATE - 100) break; // found a mate
  }
  if (!scored.length) return uci(best || ms[0]);
  const top = Math.max(...scored.map((x) => x.v));
  const near = scored.filter((x) => x.v >= top - 12);
  return uci(near[Math.floor(rand() * near.length)].m);
}
