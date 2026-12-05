// Wall Rush: get your pawn to the far side of a 9×9 board first. On your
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

// ------------------------------------------------------------ computer ---
// A shortest way home for a seat: the squares in order (null: no way).
function route(s, seat) {
  const goal = GOAL[seat];
  const [sr, sc] = s.pawns[seat];
  const prev = new Int16Array(SIZE * SIZE).fill(-2);
  prev[sr * SIZE + sc] = -1;
  let frontier = [[sr, sc]];
  while (frontier.length) {
    const next = [];
    for (const [r, c] of frontier) {
      if (r === goal) {
        const out = [];
        for (let k = r * SIZE + c; k !== -1; k = prev[k]) out.push([Math.floor(k / SIZE), k % SIZE]);
        return out.reverse();
      }
      for (const [dr, dc] of DIRS) {
        if (!open(s, r, c, dr, dc)) continue;
        const k = (r + dr) * SIZE + c + dc;
        if (prev[k] === -2) { prev[k] = r * SIZE + c; next.push([r + dr, c + dc]); }
      }
    }
    frontier = next;
  }
  return null;
}
// Walls that would cut a step of someone's shortest way home (and a few next to them).
function wallsAcross(s, seat) {
  const path = route(s, seat);
  const out = new Set();
  if (!path) return [];
  for (let i = 0; i + 1 < path.length; i++) {
    const [r1, c1] = path[i], [r2, c2] = path[i + 1];
    if (r1 !== r2) { const r = Math.min(r1, r2); for (const c of [c1 - 1, c1]) out.add('h' + r + c); }
    else { const c = Math.min(c1, c2); for (const r of [r1 - 1, r1]) out.add('v' + r + c); }
  }
  return [...out].filter((w) => { const r = +w[1], c = +w[2]; return r >= 0 && c >= 0 && r < SIZE - 1 && c < SIZE - 1; });
}
// Every move worth thinking about: the steps, and walls across the other player's way.
function candidates(s) {
  const me = s.turn;
  const out = steps(s).map(([r, c]) => 'm' + r + c);
  if (s.left[me] > 0) for (const w of wallsAcross(s, 1 - me)) if (canWall(s, w[0], +w[1], +w[2])) out.push(w);
  return out;
}
// How good a position is for `seat`: being closer to home than the other
// player (whoever's turn it is is half a step ahead), and walls kept in hand.
function score(s, seat) {
  const o = outcome(s);
  if (o) return o.winner === seat ? 1000 : -1000;
  const mine = distance(s, seat), theirs = distance(s, 1 - seat);
  const tempo = s.turn === seat ? 0.5 : -0.5;
  return (theirs - mine) * 10 + tempo * 10 + (s.left[seat] - s.left[1 - seat]) * 1.5;
}
// The computer: looks at its move and the best reply (walls included, both
// ways), so it builds walls across your shortest way when that hurts you
// more than it costs, saves them otherwise, and heads home by the shortest way.
export function bot(s, rand = Math.random) {
  const me = s.turn;
  const mine = candidates(s);
  if (!mine.length) return null;
  // One step from home: go.
  for (const m of mine) if (m[0] === 'm' && outcome(apply(s, m))?.winner === me) return m;
  let best = null;
  for (const m of mine) {
    const t = apply(s, m);
    let worst = Infinity;
    if (outcome(t)) worst = score(t, me);
    else for (const r of candidates(t)) {
      const v = score(apply(t, r), me);
      if (v < worst) worst = v;
      if (best && worst < best.v) break; // can't beat what we already have
    }
    const v = worst + rand() * 2; // a little variety between equally good moves
    if (!best || v > best.v) best = { m, v };
  }
  return best.m;
}
