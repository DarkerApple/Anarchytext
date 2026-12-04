// Wall Race: get your pawn to the far side of a 9×9 board first. On your
// turn, either move one step or put down a wall (two squares long) to slow
// the other player down. Walls can't cross or overlap, and can never shut
// anyone off from their goal completely. Each player has 10 walls.
//
// Seat 0 starts at the bottom middle and heads for the top row; seat 1
// starts at the top and heads for the bottom. Rows count from the top.
//
// Moves are short strings: "m47" moves to row 4, column 7. "h34" / "v34"
// put a wall at the corner below and to the right of square (3, 4):
// "h" lies flat under squares (3,4) and (3,5); "v" stands to the right of
// squares (3,4) and (4,4).
export const SIZE = 9;
export const WALLS_EACH = 10;
const GOAL = [0, SIZE - 1];

export function init() {
  return { pawns: [[SIZE - 1, 4], [0, 4]], walls: [], left: [WALLS_EACH, WALLS_EACH], turn: 0, last: null };
}

const hasWall = (s, o, r, c) => s.walls.some((w) => w.o === o && w.r === r && w.c === c);

// Can you step from (r, c) to the next square in direction (dr, dc)?
export function open(s, r, c, dr, dc) {
  const nr = r + dr, nc = c + dc;
  if (nr < 0 || nr >= SIZE || nc < 0 || nc >= SIZE) return false;
  if (dr === 1) return !hasWall(s, 'h', r, c) && !hasWall(s, 'h', r, c - 1);
  if (dr === -1) return !hasWall(s, 'h', r - 1, c) && !hasWall(s, 'h', r - 1, c - 1);
  if (dc === 1) return !hasWall(s, 'v', r, c) && !hasWall(s, 'v', r - 1, c);
  return !hasWall(s, 'v', r, c - 1) && !hasWall(s, 'v', r - 1, c - 1);
}

const DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1]];

// Squares the side to move can step to, including jumps over the other pawn.
export function steps(s, seat = s.turn) {
  const [r, c] = s.pawns[seat];
  const [or, oc] = s.pawns[1 - seat];
  const out = [];
  for (const [dr, dc] of DIRS) {
    if (!open(s, r, c, dr, dc)) continue;
    const nr = r + dr, nc = c + dc;
    if (nr !== or || nc !== oc) { out.push([nr, nc]); continue; }
    // The other pawn is in the way: jump over it, or to its side if there's a wall behind it.
    if (open(s, or, oc, dr, dc)) { out.push([or + dr, oc + dc]); continue; }
    for (const [sr, sc] of dr ? [[0, -1], [0, 1]] : [[-1, 0], [1, 0]]) {
      if (open(s, or, oc, sr, sc)) out.push([or + sr, oc + sc]);
    }
  }
  return out;
}

// Fewest steps from a square to a goal row, ignoring the other pawn (-1: no way through).
export function distance(s, seat, from = s.pawns[seat]) {
  const goal = GOAL[seat];
  const seen = new Uint8Array(SIZE * SIZE);
  let frontier = [from];
  seen[from[0] * SIZE + from[1]] = 1;
  for (let d = 0; frontier.length; d++) {
    const next = [];
    for (const [r, c] of frontier) {
      if (r === goal) return d;
      for (const [dr, dc] of DIRS) {
        if (!open(s, r, c, dr, dc)) continue;
        const k = (r + dr) * SIZE + c + dc;
        if (!seen[k]) { seen[k] = 1; next.push([r + dr, c + dc]); }
      }
    }
    frontier = next;
  }
  return -1;
}

// Does a wall fit here (ignoring whether it blocks someone in)?
function fits(s, o, r, c) {
  if (r < 0 || r >= SIZE - 1 || c < 0 || c >= SIZE - 1) return false;
  for (const w of s.walls) {
    if (w.r === r && w.c === c) return false; // same spot, either way round
    if (o === 'h' && w.o === 'h' && w.r === r && Math.abs(w.c - c) === 1) return false;
    if (o === 'v' && w.o === 'v' && w.c === c && Math.abs(w.r - r) === 1) return false;
  }
  return true;
}

export function canWall(s, o, r, c, seat = s.turn) {
  if (s.left[seat] <= 0 || !fits(s, o, r, c)) return false;
  const t = { ...s, walls: [...s.walls, { o, r, c }] };
  return distance(t, 0) >= 0 && distance(t, 1) >= 0;
}

function parse(move) {
  if (typeof move !== 'string') return null;
  const m = /^([mhv])([0-8])([0-8])$/.exec(move);
  return m ? { t: m[1], r: Number(m[2]), c: Number(m[3]) } : null;
}

export function legal(s, move) {
  const m = parse(move);
  if (!m || outcome(s)) return false;
  if (m.t === 'm') return steps(s).some(([r, c]) => r === m.r && c === m.c);
  return canWall(s, m.t, m.r, m.c);
}

export function apply(s, move) {
  const m = parse(move);
  const next = { ...s, turn: 1 - s.turn, last: { seat: s.turn, ...m } };
  if (m.t === 'm') {
    next.pawns = s.pawns.map((p, i) => (i === s.turn ? [m.r, m.c] : p));
  } else {
    next.walls = [...s.walls, { o: m.t, r: m.r, c: m.c }];
    next.left = s.left.map((n, i) => (i === s.turn ? n - 1 : n));
  }
  return next;
}

export function outcome(s) {
  if (s.pawns[0][0] === GOAL[0]) return { winner: 0, reason: 'goal' };
  if (s.pawns[1][0] === GOAL[1]) return { winner: 1, reason: 'goal' };
  return null;
}

// The computer: walks its shortest way home, and puts down a wall when it
// slows the other player down more than it slows itself.
export function bot(s, rand = Math.random) {
  const me = s.turn, them = 1 - me;
  const mine = distance(s, me), theirs = distance(s, them);
  let best = null;
  if (s.left[me] > 0 && (theirs <= mine + 1 || rand() < 0.3)) {
    for (const o of ['h', 'v']) {
      for (let r = 0; r < SIZE - 1; r++) {
        for (let c = 0; c < SIZE - 1; c++) {
          if (!fits(s, o, r, c)) continue;
          const t = { ...s, walls: [...s.walls, { o, r, c }] };
          const a = distance(t, me), b = distance(t, them);
          if (a < 0 || b < 0) continue;
          const gain = (b - theirs) - (a - mine) + rand() * 0.5;
          if (gain >= 1.5 && (!best || gain > best.gain)) best = { gain, move: o + r + c };
        }
      }
    }
  }
  if (best && (theirs <= 3 || rand() < 0.7)) return best.move;
  // Step to whichever square is closest to home.
  const options = steps(s).map(([r, c]) => ({ r, c, d: distance(s, me, [r, c]) + rand() * 0.3 })).filter((x) => x.d >= 0);
  options.sort((a, b) => a.d - b.d);
  const pick = options[0];
  return pick ? 'm' + pick.r + pick.c : best ? best.move : null;
}
