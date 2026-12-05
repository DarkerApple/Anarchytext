// Jump Dash: a dash through a course of spikes, blocks and portals. Both
// players run the same course (it comes from the room's seed and the chosen
// difficulty) side by side, at the same speed, so while both are alive
// they're level. Portals switch between modes:
//
//   cube   tap (or hold) to jump; land on blocks, not into them
//   ship   hold to fly up, let go to fall
//   ball   tap to flip gravity
//   ufo    tap to flap
//   wave   hold to go up at an angle, let go to go down
//
// Pads launch you, orbs give a jump in mid-air (tap while you touch one),
// gravity portals turn the cube upside down, speed portals change the pace.
// The course has a finish line; your score is how far you got.
//
// World units: a block is 30; the screen shows VIEW across and HEIGHT up.
export const STEP = 1 / 240;
export const U = 30;
export const VIEW = 600;
export const HEIGHT = 240;
export const CEIL = 210;          // the roof in flying sections (and for an upside-down cube)
export const RUNNER_X = 150;      // where the player is drawn, from the left edge
export const SIZE = 30;           // the player
export const MODES = ['cube', 'ship', 'ball', 'ufo', 'wave'];

const G = 2860, JUMP_V = 600, PAD_V = 870, ORB_V = 610;       // cube
const SHIP_UP = 1900, SHIP_DOWN = 1600, SHIP_MAX = 380;       // ship
const BALL_G = 2700, BALL_MAX = 760;                          // ball
const UFO_G = 2300, UFO_V = 470, UFO_MAX = 640;               // ufo
const WAVE = 0.95;                                            // wave: up/down speed, as a share of forward speed
const BUFFER = 0.12;                                          // a tap just before landing still jumps

export const LEVELS = {
  easy: { speed: 300, secs: 42, modes: { cube: 62, ship: 22, ball: 16 }, gap: 4.2, pillarGap: 4.6, spikes: 2, flips: false, speeds: [] },
  normal: { speed: 345, secs: 52, modes: { cube: 46, ship: 20, ball: 16, ufo: 18 }, gap: 3.6, pillarGap: 4.0, spikes: 3, flips: false, speeds: [1.15] },
  hard: { speed: 385, secs: 62, modes: { cube: 38, ship: 16, ball: 15, ufo: 15, wave: 16 }, gap: 3.1, pillarGap: 3.5, spikes: 3, flips: true, speeds: [0.9, 1.2, 1.35] },
  insane: { speed: 425, secs: 72, modes: { cube: 34, ship: 15, ball: 15, ufo: 15, wave: 21 }, gap: 2.7, pillarGap: 3.1, spikes: 3, flips: true, speeds: [0.9, 1.25, 1.45] },
};
export const LEVEL_NAMES = { easy: 'Easy', normal: 'Normal', hard: 'Hard', insane: 'Insane' };
export const levelOf = (v) => (LEVELS[v] ? v : 'normal');

// A small seeded random number generator (mulberry32).
function rng(seed) {
  let s = (seed | 0) || 1;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let x = s;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

// ------------------------------------------------------------------ course ---
// Objects: { kind: 'spike', x, y, down }      a spike on the floor (or hanging, `down`)
//          { kind: 'block', x, y, w, h }      solid: land on top, don't run into it
//          { kind: 'pad', x, y, down }        launches you
//          { kind: 'orb', x, y }              tap while touching it to jump again
//          { kind: 'mode', x, to }            portal to another mode
//          { kind: 'grav', x, flip }          cube gravity: flip = -1 upside down, 1 back
//          { kind: 'speed', x, s }            speed portal: s × the level's speed
export function course(seed, level = 'normal') {
  const lv = levelOf(level);
  const cfg = LEVELS[lv];
  const rand = rng(seed ^ 0x5eed);
  const pick = (weights) => { let r = rand() * Object.values(weights).reduce((a, b) => a + b, 0); for (const [k, w] of Object.entries(weights)) { if ((r -= w) <= 0) return k; } return Object.keys(weights)[0]; };
  const between = (a, b) => a + rand() * (b - a);
  const obs = [];
  const sections = []; // { from, to, mode, roof } for drawing the roof
  const length = Math.round(cfg.speed * cfg.secs / U) * U;
  let x = 10 * U;
  let mode = 'cube';
  let speedMul = 1;
  let first = true;
  let lastMid = SIZE; // middle of the last gap in a flying section (you come in near the floor)
  const add = (o) => { obs.push(o); return o; };
  const v = () => cfg.speed * speedMul;
  // Gets harder along the course: room between things shrinks a little.
  const ease = () => 1.25 - 0.3 * Math.min(1, x / length);

  while (x < length - 14 * U) {
    // Next section: a mode, sometimes a new speed.
    const next = first ? 'cube' : pick(cfg.modes);
    first = false;
    if (cfg.speeds.length && rand() < 0.35 && x > 30 * U) {
      const s = rand() < 0.4 ? 1 : cfg.speeds[Math.floor(rand() * cfg.speeds.length)];
      if (s !== speedMul) { add({ kind: 'speed', x, s }); speedMul = s; x += 3 * U; }
    }
    if (next !== mode) { add({ kind: 'mode', x, to: next }); mode = next; x += 5 * U; }
    const secEnd = Math.min(length - 12 * U, x + Math.round(between(22, 40)) * U);
    const from = x;
    lastMid = SIZE;
    const flipped = mode === 'cube' && cfg.flips && rand() < 0.3 && x > 40 * U;
    // Turning over takes a moment (about a third of a second to reach the roof).
    const turnRoom = Math.ceil((v() * 0.5) / U + 2) * U;
    if (flipped) { add({ kind: 'grav', x, flip: -1 }); x += turnRoom; }
    while (x < secEnd) x = pattern(mode, x, flipped);
    if (flipped) { x += 2 * U; add({ kind: 'grav', x, flip: 1 }); x += turnRoom; }
    sections.push({ from, to: x, mode, roof: mode !== 'cube' || flipped });
    x += 3 * U;
  }
  if (mode !== 'cube') { add({ kind: 'mode', x, to: 'cube' }); x += 3 * U; }
  if (speedMul !== 1) add({ kind: 'speed', x, s: 1 });

  // One bit of a section; returns where the next one can start.
  function pattern(m, at, flipped) {
    const room = v() * 0.5 * ease() + U; // time to land and get ready again
    if (m === 'cube') return cubePattern(at, flipped, room);
    if (m === 'ball') return ballPattern(at, room);
    return pillarPattern(m, at);
  }

  function cubePattern(at, flipped, room) {
    // Upside down, everything hangs from the roof.
    const Y = (y, h = 0) => (flipped ? CEIL - y - h : y);
    const spike = (bx, by = 0) => add({ kind: 'spike', x: bx, y: flipped ? CEIL - by : by, down: flipped });
    const r = rand();
    const options = ['spikes', 'spikes', 'hop', 'slab', 'stairs', 'pad', 'orb'];
    const kind = flipped ? (r < 0.6 ? 'spikes' : 'hop') : options[Math.floor(r * options.length)];
    if (kind === 'spikes') {
      const n = 1 + Math.floor(rand() * Math.min(cfg.spikes, at < 25 * U ? 2 : 3));
      for (let i = 0; i < n; i++) spike(at + i * U);
      return at + n * U + room;
    }
    if (kind === 'hop') {
      // A block to jump on, maybe with a spike after it.
      const w = 2 + Math.floor(rand() * 3);
      add({ kind: 'block', x: at, y: Y(0, U), w: w * U, h: U });
      let end = at + w * U;
      if (rand() < 0.5) { spike(end + U); end += 2 * U; }
      return end + room;
    }
    if (kind === 'slab') {
      // A ledge over a row of spikes.
      const w = 4 + Math.floor(rand() * 3);
      add({ kind: 'block', x: at, y: 30, w: w * U, h: 15 });
      for (let i = 1; i < w - 1; i++) spike(at + i * U);
      return at + w * U + room;
    }
    if (kind === 'stairs') {
      add({ kind: 'block', x: at, y: 0, w: 3 * U, h: U });
      add({ kind: 'block', x: at + 3 * U, y: 0, w: 3 * U, h: 2 * U });
      if (rand() < 0.5) { spike(at + 6 * U + Math.round(v() * 0.3 / U) * U); return at + 7 * U + Math.round(v() * 0.3 / U) * U + room; }
      return at + 6 * U + room;
    }
    if (kind === 'pad') {
      // A pad, then a wall too tall to jump.
      add({ kind: 'pad', x: at, y: 0 });
      const wall = at + Math.round(v() * 0.16 / U + 1) * U;
      add({ kind: 'block', x: wall, y: 0, w: U, h: 3 * U });
      return wall + U + room;
    }
    // An orb over a pit of spikes: jump, then tap the orb.
    const n = 5 + Math.floor(rand() * 2);
    for (let i = 0; i < n; i++) spike(at + i * U);
    add({ kind: 'orb', x: at + Math.floor(n / 2) * U + U / 2, y: 62 });
    return at + n * U + room;
  }

  // Ball: spikes on the floor, then on the roof, so you flip in between.
  function ballPattern(at, room) {
    const n = 1 + Math.floor(rand() * 2);
    const onRoof = rand() < 0.5;
    for (let i = 0; i < n; i++) add({ kind: 'spike', x: at + i * U, y: onRoof ? CEIL : 0, down: onRoof });
    return at + n * U + v() * 0.42 * ease() + U;
  }

  // Ship, UFO, wave: walls from the floor and the roof with a gap to get through.
  function pillarPattern(m, at) {
    const gap = (m === 'wave' ? cfg.pillarGap - 0.3 : m === 'ufo' ? cfg.pillarGap + 0.6 : cfg.pillarGap) * U;
    const w = (m === 'ufo' ? 1 : 1 + Math.floor(rand() * 2)) * U;
    const mid = Math.max(gap / 2 + 15, Math.min(CEIL - gap / 2 - 15, lastMid + between(-1, 1) * (CEIL * 0.38)));
    const climb = Math.abs(mid - lastMid);
    // Room to get from the last gap to this one.
    const vy = m === 'wave' ? v() * WAVE : m === 'ship' ? SHIP_MAX * 0.85 : 330;
    const lead = Math.max(cfg.gap * U, (climb / vy) * v() * 1.25 + 2 * U) * ease();
    const px = at + lead;
    lastMid = mid;
    add({ kind: 'block', x: px, y: 0, w, h: mid - gap / 2 });
    add({ kind: 'block', x: px, y: mid + gap / 2, w, h: CEIL - (mid + gap / 2) });
    return px + w;
  }

  obs.sort((a, b) => a.x - b.x);
  return { level: lv, cfg, obs, sections, length, speedAt: speedTable(obs, cfg.speed) };
}

// Speed at each distance, from the speed portals.
function speedTable(obs, base) {
  const marks = [{ x: -Infinity, v: base }];
  for (const o of obs) if (o.kind === 'speed') marks.push({ x: o.x, v: base * o.s });
  return (x) => { let v = base; for (const m of marks) { if (m.x <= x) v = m.v; else break; } return v; };
}

// ------------------------------------------------------------------ runner ---
export function runner() {
  return { t: 0, x: 0, y: 0, vy: 0, g: 1, mode: 'cube', rot: 0, alive: true, done: false, hold: false, press: 0, i: 0, used: new Set(), ground: true };
}

// Input: the button (or key, or finger) going down or up.
export function input(r, down) {
  if (down && !r.hold) r.press = BUFFER;
  r.hold = !!down;
}

const hit = (ax, ay, aw, ah, bx, by, bw, bh) => ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;

export function step(c, r) {
  if (!r.alive || r.done) return;
  const dt = STEP;
  r.t += dt;
  const v = c.speedAt(r.x);
  const px = r.x;
  r.x += v * dt;
  const prevY = r.y;
  const top = CEIL - SIZE; // highest y for the player's bottom edge, under the roof
  const flying = r.mode !== 'cube';
  const hasRoof = flying || r.g < 0;
  const pressed = r.press > 0;

  // Moving up and down, by mode.
  if (r.mode === 'cube') {
    const grounded = r.ground;
    if (grounded && (pressed || r.hold)) { r.vy = JUMP_V * r.g; r.ground = false; r.press = 0; }
    r.vy -= G * r.g * dt;
  } else if (r.mode === 'ship') {
    r.vy += (r.hold ? SHIP_UP : -SHIP_DOWN) * dt;
    r.vy = Math.max(-SHIP_MAX, Math.min(SHIP_MAX, r.vy));
  } else if (r.mode === 'ball') {
    if (pressed && r.ground) { r.g = -r.g; r.ground = false; r.press = 0; r.vy = -160 * r.g; } // a push towards the new side
    r.vy -= BALL_G * r.g * dt;
    r.vy = Math.max(-BALL_MAX, Math.min(BALL_MAX, r.vy));
  } else if (r.mode === 'ufo') {
    if (pressed) { r.vy = UFO_V; r.press = 0; }
    r.vy -= UFO_G * dt;
    r.vy = Math.max(-UFO_MAX, r.vy);
  } else if (r.mode === 'wave') {
    r.vy = (r.hold ? 1 : -1) * v * WAVE;
  }
  r.press = Math.max(0, r.press - dt);
  r.y += r.vy * dt;

  // Floor and roof.
  // On the floor or the roof (the side gravity pulls you to counts as ground).
  r.ground = false;
  if (r.y <= 0) { r.y = 0; if (r.vy < 0) r.vy = 0; if (r.g > 0) r.ground = true; }
  if (hasRoof && r.y >= top) { r.y = top; if (r.vy > 0) r.vy = 0; if (r.g < 0) r.ground = true; }

  // Things around the player.
  while (r.i < c.obs.length && c.obs[r.i].x + (c.obs[r.i].w || U) < r.x - U) r.i++;
  const hx = r.x + 6, hy = r.y + 6, hs = SIZE - 12; // small box for spikes
  const bx = r.x + 2, by = r.y + 2, bs = SIZE - 4;  // body for blocks
  for (let k = r.i; k < c.obs.length; k++) {
    const o = c.obs[k];
    if (o.x > r.x + SIZE + U) break;
    if (o.kind === 'spike') {
      const sy = o.down ? o.y - 17 : o.y;
      if (hit(hx, hy, hs, hs, o.x + 9, sy, U - 18, 17)) { r.alive = false; return; }
    } else if (o.kind === 'block') {
      if (!hit(bx, by, bs, bs, o.x, o.y, o.w, o.h)) continue;
      // The cube can land on top (or, upside down, on the bottom).
      const topY = o.y + o.h;
      if (r.mode === 'cube' && r.g > 0 && prevY >= topY - 8 && r.vy <= 0) { r.y = topY; r.vy = 0; r.ground = true; continue; }
      if (r.mode === 'cube' && r.g < 0 && prevY + SIZE <= o.y + 8 && r.vy >= 0) { r.y = o.y - SIZE; r.vy = 0; r.ground = true; continue; }
      r.alive = false; return;
    } else if (o.kind === 'pad') {
      if (r.mode === 'cube' && hit(bx, by, bs, bs, o.x + 4, o.down ? o.y - 8 : o.y, U - 8, 8)) { r.vy = PAD_V * r.g; r.ground = false; }
    } else if (o.kind === 'orb') {
      if (!r.used.has(k) && pressed && hit(bx - 6, by - 6, bs + 12, bs + 12, o.x - 14, o.y - 14, 28, 28)) {
        r.used.add(k);
        r.press = 0;
        if (r.mode === 'cube') { r.vy = ORB_V * r.g; r.ground = false; } else if (r.mode === 'ball') { r.g = -r.g; r.vy = -200 * r.g; }
      }
    } else if (px < o.x && r.x >= o.x) {
      if (o.kind === 'mode') { r.mode = o.to; r.g = 1; if (o.to === 'ship' || o.to === 'ufo' || o.to === 'wave') r.vy = Math.min(r.vy, 0) * 0.3; }
      else if (o.kind === 'grav') { r.g = o.flip; r.ground = false; r.vy = 0; }
    }
  }
  // The cube spins in the air and lands flat.
  if (r.mode === 'cube') {
    if (!r.ground) r.rot += 400 * dt * r.g;
    else r.rot = Math.round(r.rot / 90) * 90;
  } else if (r.mode === 'ball') r.rot += (v * dt / (SIZE / 2)) * (180 / Math.PI) * r.g;
  else if (r.mode === 'ship' || r.mode === 'ufo') r.rot = Math.max(-35, Math.min(35, -r.vy * 0.07));
  else r.rot = r.hold ? -45 : 45;
  if (r.x >= c.length) { r.x = c.length; r.done = true; }
}

// Steps the runner up to `t` seconds since the start, remembering where it
// was one step before (for drawing in between steps).
export function runTo(c, r, t, each) {
  let n = 0;
  while (r.alive && !r.done && r.t + STEP <= t && n < 240 * 30) {
    if (each) each(r);
    r.px = r.x; r.py = r.y; r.prot = r.rot;
    step(c, r);
    n++;
  }
}

export const score = (r) => Math.floor(r.x / 10);
export const progress = (c, x) => Math.max(0, Math.min(1, x / c.length));

// --------------------------------------------------------------- the computer ---
// Looks ahead by trying out what to do for the next moment and picking what
// keeps it alive; now and then it slips, more on harder courses.
function clone(r) { return { ...r, used: new Set(r.used) }; }
// Depth-first: try holding (or not) for each twentieth of a second ahead, keeping
// the current choice first, and give up on a branch as soon as it crashes.
let budget = 0;        // steps the computer may still simulate for this decision
let seen = new Set();  // situations already found to be dead ends (for this decision)
const keyOf = (r) => `${Math.round(r.x)}|${Math.round(r.y / 2)}|${Math.round(r.vy / 30)}|${r.g}|${r.hold ? 1 : 0}|${r.mode}|${r.ground ? 1 : 0}`;
function plan(c, r, depth, seg, best) {
  if (depth === 0 || r.done) return true;
  if (budget <= 0) return false;
  const key = keyOf(r);
  if (seen.has(key)) return false;
  seen.add(key);
  const order = r.hold ? [true, false] : [false, true];
  for (const h of order) {
    const n = clone(r);
    input(n, h);
    let k = 0;
    for (; k < seg && n.alive && !n.done; k++) step(c, n);
    budget -= k;
    if (!n.alive) { if (n.t > best.t) { best.t = n.t; best.first = best.first ?? h; } continue; }
    if (plan(c, n, depth - 1, seg, best)) return (best.ok = best.ok ?? h, true);
  }
  return false;
}
// How often it slips (per decision, rising along the course); a slip is a
// moment of pressing (or not) without thinking.
const SLIP = { easy: 0.006, normal: 0.006, hard: 0.006, insane: 0.006 };
export function bot(c, r, rand = Math.random) {
  if (!r.alive || r.done) return;
  const seg = Math.round(0.05 / STEP);
  // Think again every `seg` steps, in step with the plan's own segments.
  r.botN = (r.botN || 0) - 1;
  if (r.botN > 0) return;
  r.botN = seg;
  if (r.slip > 0) { r.slip--; return; }
  if (rand() < (SLIP[c.level] || 0.006) * (0.5 + progress(c, r.x))) { r.slip = 2 + Math.floor(rand() * 3); input(r, rand() < 0.5); return; }
  // The first choice of a plan that survives the next 0.75 s (or, failing that, the longest-lived).
  const order = r.hold ? [true, false] : [false, true];
  let longest = -1, pickH = r.hold;
  budget = 40000;
  seen = new Set();
  for (const h of order) {
    const n = clone(r);
    input(n, h);
    for (let k = 0; k < seg && n.alive && !n.done; k++) step(c, n);
    if (n.alive && plan(c, n, r.mode === 'cube' ? 20 : 14, seg, { t: 0 })) { input(r, h); return; }
    const life = n.alive ? n.t + 0.05 : n.t;
    if (life > longest) { longest = life; pickH = h; }
  }
  input(r, pickH);
}
