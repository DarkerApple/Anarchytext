// Jump Race: run, jump over blocks and duck under bars. The course comes
// from the room's seed, so both players run the same one, side by side, and
// speed only depends on time — while both are running they're level. The
// one who runs farther wins.
//
// Distances are in world units; the screen shows VIEW units across. The
// runner's left edge is at its distance `d`; obstacles have a world `x`.
export const STEP = 1 / 120;
export const VIEW = 600;
export const HEIGHT = 200; // world units from the ground to the top of the screen
export const RUNNER_X = 70; // where the runner is drawn, from the left edge
export const WIDTH = 28;
export const STAND = 34;
export const DUCK = 20;
export const BAR_BOTTOM = 24;
const GRAVITY = 2600;
const JUMP_V = 820;
const FAST_FALL = 3;
const START_SPEED = 330;
const ACCEL = 12;
const TOP_SPEED = 900;
const BARS_FROM = 1500;
const JUMP_BUFFER = 0.12;
const FIRST = 700;

export const speed = (t) => Math.min(TOP_SPEED, START_SPEED + ACCEL * t);
// Speed at a distance (both start together, so this is the same for everyone).
const speedAt = (d) => Math.min(TOP_SPEED, Math.sqrt(START_SPEED * START_SPEED + 2 * ACCEL * d));
export const score = (r) => Math.floor(r.d / 10);

// A small seeded random number generator (mulberry32).
function next(c) {
  c.rng = (c.rng + 0x6d2b79f5) | 0;
  let x = c.rng;
  x = Math.imul(x ^ (x >>> 15), x | 1);
  x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
  return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
}

export function course(seed) {
  return { rng: (seed | 0) || 1, obs: [], end: FIRST };
}

// Lay down obstacles until the course reaches x.
export function extend(c, x) {
  while (c.end < x) {
    const at = c.end;
    const v = speedAt(at);
    const r = next(c);
    let o;
    if (at >= BARS_FROM && r < 0.22) o = { kind: 'bar', w: 36, h: HEIGHT - BAR_BOTTOM, y: BAR_BOTTOM };
    else if (r < 0.5) o = { kind: 'block', w: 22, h: 36, y: 0 };
    else if (r < 0.75) o = { kind: 'tall', w: 18, h: 52, y: 0 };
    else o = { kind: 'wide', w: 54, h: 26, y: 0 };
    o.x = at;
    c.obs.push(o);
    // Room to land and take off again, plus a bit of breathing space.
    const gap = v * 0.66 + 30 + next(c) * v * (at < 4000 ? 1.4 : 1);
    c.end = at + o.w + gap;
  }
}

export function runner() {
  return { t: 0, d: 0, y: 0, vy: 0, duck: false, duckHeld: false, buffer: 0, alive: true, i: 0 };
}

// A tap or key press: jump now, or as soon as you land.
export function press(r) { r.buffer = JUMP_BUFFER; }

// The runner's box: [left, right, bottom, top], a little forgiving.
function box(r) {
  return [r.d + 3, r.d + WIDTH - 3, r.y + 2, r.y + (r.duck ? DUCK : STAND) - 3];
}

export function step(c, r) {
  if (!r.alive) return;
  r.t += STEP;
  r.d += speed(r.t) * STEP;
  if (r.y <= 0 && r.vy <= 0 && r.buffer > 0) { r.vy = JUMP_V; r.buffer = 0; }
  r.buffer = Math.max(0, r.buffer - STEP);
  if (r.y > 0 || r.vy > 0) {
    r.vy -= GRAVITY * (r.duckHeld ? FAST_FALL : 1) * STEP;
    r.y += r.vy * STEP;
    if (r.y <= 0) { r.y = 0; r.vy = 0; }
  }
  r.duck = r.duckHeld && r.y <= 0;
  extend(c, r.d + VIEW + 400);
  while (r.i < c.obs.length && c.obs[r.i].x + c.obs[r.i].w < r.d) r.i++;
  const [l, rt, b, tp] = box(r);
  for (let k = r.i; k < c.obs.length; k++) {
    const o = c.obs[k];
    if (o.x > rt) break;
    if (o.x + o.w > l && o.y < tp && o.y + o.h > b) { r.alive = false; return; }
  }
}

// Steps the runner up to `t` seconds since the start.
export function runTo(c, r, t, each) {
  let n = 0;
  while (r.alive && r.t + STEP <= t && n < 120 * 30) { if (each) each(r); step(c, r); n++; }
}

// The computer: reads what's coming and reacts, a little less reliably as
// the race speeds up, so it can be beaten.
export function bot(c, r, rand = Math.random) {
  if (!r.alive) return;
  const v = speed(r.t);
  let o = null;
  for (let k = r.i; k < c.obs.length; k++) if (c.obs[k].x + c.obs[k].w > r.d) { o = c.obs[k]; break; }
  if (!o) { r.duckHeld = false; return; }
  if (r.plan?.o !== o) {
    const hard = (v - START_SPEED) / (TOP_SPEED - START_SPEED);
    r.plan = { o, miss: rand() < 0.008 + 0.11 * hard * hard, lead: 0.09 + rand() * 0.08 };
  }
  const ahead = o.x - (r.d + WIDTH);
  if (o.kind === 'bar') {
    r.duckHeld = !r.plan.miss && ahead < v * 0.2 + 12;
    return;
  }
  r.duckHeld = false;
  const lead = r.plan.miss ? 0.01 : r.plan.lead;
  if (r.y <= 0 && ahead > 0 && ahead <= v * lead) press(r);
}
