// The boards: Triple Tap (tic-tac-toe), Knight Fight (chess), Wall Rush, and the Jump Dash track.
// Plain and flat on purpose: squares, lines and a couple of colors.
import { html, t, useState, useEffect, useRef } from '../lib.js';
import { Icon } from '../icons.js';
import { cx, Segmented } from './common.js';
import { errorToast } from '../ui.js';
import * as TicTacToe from '../games/tictactoe.js';
import * as Chess from '../games/chess.js';
import * as Walls from '../games/walls.js';
import * as Runner from '../games/runner.js';
import { serverNow, seeded } from '../games.js';

const play = (p) => Promise.resolve(p).catch(errorToast);

// ------------------------------------------------------------ tic-tac-toe ---
const MARK = ['X', 'O'];

export function TicTacToeBoard({ s, canMove, onMove }) {
  const line = TicTacToe.winLine(s);
  return html`<div class="ttt" role="grid" aria-label="Tic-tac-toe board">
    ${s.board.map((v, i) => html`<button key=${i} type="button" role="gridcell"
      class=${cx('ttt-cell', v != null && 'seat-' + v, line?.includes(i) && 'win', s.last === i && 'last')}
      disabled=${!canMove || v != null} onClick=${() => play(onMove(i))}
      aria-label=${v == null ? t('Empty square {n}', { n: i + 1 }) : MARK[v]}>${v == null ? '' : MARK[v]}</button>`)}
  </div>`;
}

// ------------------------------------------------------------------ chess ---
// The pieces: chunky and round. Drawn on a 48×48 grid;
// colours come from CSS (.piece.w / .piece.b).
const base = '<rect x="10.5" y="37" width="27" height="6.5" rx="3.25"/>';
const PIECES = {
  p: `${base}<path d="M16.5 37.5C16.5 31 19.5 27.5 24 27.5S31.5 31 31.5 37.5Z"/><rect x="17.5" y="24" width="13" height="4.6" rx="2.3"/><circle cx="24" cy="16" r="8.2"/>`,
  r: `${base}<path d="M15.6 37.5 16.6 22h14.8l1 15.5Z"/><path d="M13.5 10.6q0-1.6 1.6-1.6h2.8q1.6 0 1.6 1.6V13h2.4v-2.4q0-1.6 1.6-1.6h1q1.6 0 1.6 1.6V13h2.4v-2.4q0-1.6 1.6-1.6h2.8q1.6 0 1.6 1.6v8.8q0 2.6-2.6 2.6H16.1q-2.6 0-2.6-2.6Z"/>`,
  b: `${base}<path d="M16.5 37.5C16.5 32 19.5 29 24 29S31.5 32 31.5 37.5Z"/><path d="M24 8c5.6 3.4 8.6 7.8 8.6 11.8 0 4.4-3.8 7.4-8.6 7.4s-8.6-3-8.6-7.4C15.4 15.8 18.4 11.4 24 8Z"/><circle cx="24" cy="6.2" r="2.7"/><path class="line" d="m27.4 11.9-4.1 4.5"/>`,
  n: `${base}<path d="M14.2 37.5c0-5.4 2-9 5.4-11.4-4 .1-8.1-1.6-8.1-5.6 0-3.4 2.6-6 5.6-8 1.6-1 2.5-2.6 2.5-4.6l3 1.6 2.6-3.2C31.6 7.5 35.6 13 35.6 21c0 7-2.5 11-1.5 16.5Z"/><path class="line" d="M26.6 9.8c4.5 2.4 6.6 7.2 6.1 13"/>`,
  q: `${base}<path d="M15.2 37.5c1-6 2-10.5 3-14.5h11.6c1 4 2 8.5 3 14.5Z"/><path d="m17 23.6-2.5-11 5.5 5 4-7 4 7 5.5-5-2.5 11Z"/><circle cx="14.4" cy="11" r="2.4"/><circle cx="24" cy="8.6" r="2.4"/><circle cx="33.6" cy="11" r="2.4"/>`,
  k: `${base}<path d="M15.2 37.5c1-6 2-10.5 3-14.5h11.6c1 4 2 8.5 3 14.5Z"/><path d="M16.6 23.6c0-6 3.4-8.6 7.4-8.6s7.4 2.6 7.4 8.6Z"/><path class="line cross" d="M24 4.6v9.2M20.4 8.4h7.2"/>`,
};
const Piece = ({ p }) => html`<svg class=${cx('piece', p === p.toUpperCase() ? 'w' : 'b')} viewBox="0 0 48 48" aria-hidden="true" dangerouslySetInnerHTML=${{ __html: PIECES[p.toLowerCase()] }}></svg>`;
const PROMOS = ['q', 'r', 'b', 'n'];

export function ChessBoard({ s, seat, canMove, onMove }) {
  const [sel, setSel] = useState(null);
  const [promo, setPromo] = useState(null); // { from, to }
  const flip = seat === 1;
  const mine = (p) => p && (p === p.toUpperCase() ? 'w' : 'b') === s.turn;
  const moves = canMove ? Chess.legalMoves(s) : [];
  const targets = sel == null ? [] : moves.filter((m) => m.from === sel);
  useEffect(() => { setSel(null); setPromo(null); }, [s]);
  const check = Chess.inCheck(s) ? s.board.findIndex((p) => p === (s.turn === 'w' ? 'K' : 'k')) : -1;

  const tap = (sq) => {
    if (!canMove) return;
    const hits = targets.filter((m) => m.to === sq);
    if (hits.length > 1) { setPromo({ from: sel, to: sq }); return; }
    if (hits.length === 1) { setSel(null); play(onMove(Chess.uci(hits[0]))); return; }
    setSel(mine(s.board[sq]) && sq !== sel ? sq : null);
  };

  const rows = [];
  for (let r = 7; r >= 0; r--) {
    const rank = flip ? 7 - r : r;
    for (let c = 0; c < 8; c++) {
      const file = flip ? 7 - c : c;
      const sq = rank * 8 + file;
      const p = s.board[sq];
      const target = targets.find((m) => m.to === sq);
      rows.push(html`<button key=${sq} type="button"
        class=${cx('chess-sq', (rank + file) % 2 ? 'light' : 'dark', sel === sq && 'sel', s.last && (s.last.from === sq || s.last.to === sq) && 'last', check === sq && 'check', target && (p || target.enPassant ? 'capture' : 'dot'))}
        onClick=${() => tap(sq)} aria-label=${Chess.sqName(sq) + (p ? ' ' + p : '')}>
        ${p ? html`<${Piece} p=${p}/>` : null}
        ${c === 0 ? html`<span class="coord rank">${rank + 1}</span>` : null}
        ${r === 0 ? html`<span class="coord file">${'abcdefgh'[file]}</span>` : null}
      </button>`);
    }
  }
  return html`<div class="chess-wrap">
    <div class="chess" role="grid" aria-label="Chess board">${rows}</div>
    ${promo ? html`<div class="chess-promo" role="dialog" aria-label="Promote to">
      <span class="small-text">Promote to</span>
      <div class="row-gap">${PROMOS.map((k) => html`<button type="button" class="btn btn-outline chess-promo-btn" aria-label=${{ q: t('Queen'), r: t('Rook'), b: t('Bishop'), n: t('Knight') }[k]}
        onClick=${() => { const m = Chess.sqName(promo.from) + Chess.sqName(promo.to) + k; setPromo(null); setSel(null); play(onMove(m)); }}>
        <${Piece} p=${s.turn === 'w' ? k.toUpperCase() : k}/></button>`)}
        <button type="button" class="btn btn-ghost" onClick=${() => setPromo(null)}>Cancel</button></div>
    </div>` : null}
  </div>`;
}

// The moves so far, in the usual notation, two to a line.
export function ChessMoves({ moves }) {
  const list = [];
  let s = Chess.init();
  for (const m of moves) {
    if (!Chess.legal(s, m)) break;
    list.push(Chess.san(s, m));
    s = Chess.apply(s, m);
  }
  if (!list.length) return null;
  const pairs = [];
  for (let i = 0; i < list.length; i += 2) pairs.push([i / 2 + 1, list[i], list[i + 1]]);
  return html`<ol class="chess-moves">${pairs.map(([n, a, b]) => html`<li key=${n}><span class="muted">${n}.</span><span>${a}</span><span>${b || ''}</span></li>`)}</ol>`;
}

// -------------------------------------------------------------- Wall Rush ---
const CELL = 40;
const GAP = 8;
const PITCH = CELL + GAP;
const SIZE = Walls.SIZE * PITCH - GAP;

export function WallsBoard({ s, seat, canMove, onMove }) {
  const [mode, setMode] = useState('move');
  const [dir, setDir] = useState('h');
  const [hover, setHover] = useState(null); // { o, r, c } in board coordinates
  const [pending, setPending] = useState(null);
  const svg = useRef(null);
  const flip = seat === 1;
  useEffect(() => { setPending(null); setHover(null); }, [s, mode, dir]);
  const me = seat ?? 0;
  const goal = me === 0 ? 0 : Walls.SIZE - 1; // the row you're heading for
  const steps = canMove && mode === 'move' ? Walls.steps(s) : [];
  const sq = (r, c) => (flip ? [8 - r, 8 - c] : [r, c]); // board <-> screen (same both ways)
  const wl = (r, c) => (flip ? [7 - r, 7 - c] : [r, c]);

  const wallAt = (e) => {
    const box = svg.current.getBoundingClientRect();
    const x = ((e.clientX - box.left) / box.width) * SIZE;
    const y = ((e.clientY - box.top) / box.height) * SIZE;
    const dc = Math.max(0, Math.min(7, Math.round((x - CELL - GAP / 2) / PITCH)));
    const dr = Math.max(0, Math.min(7, Math.round((y - CELL - GAP / 2) / PITCH)));
    const [r, c] = wl(dr, dc);
    return { o: dir, r, c };
  };
  const ok = (w) => w && Walls.canWall(s, w.o, w.r, w.c);
  const place = (w) => { setPending(null); play(onMove(w.o + w.r + w.c)); };
  const onPointer = (e) => {
    if (!canMove || mode !== 'wall') return;
    const w = wallAt(e);
    if (e.type === 'pointermove') { if (e.pointerType === 'mouse') setHover(w); return; }
    if (!ok(w)) return;
    if (e.pointerType === 'mouse' || (pending && pending.o === w.o && pending.r === w.r && pending.c === w.c)) place(w);
    else setPending(w);
  };

  const wallRect = (w) => {
    const [r, c] = wl(w.r, w.c);
    return w.o === 'h'
      ? { x: c * PITCH, y: r * PITCH + CELL, width: CELL * 2 + GAP, height: GAP }
      : { x: c * PITCH + CELL, y: r * PITCH, width: GAP, height: CELL * 2 + GAP };
  };
  const preview = pending || hover;
  const cells = [];
  for (let r = 0; r < Walls.SIZE; r++) {
    for (let c = 0; c < Walls.SIZE; c++) {
      const [br, bc] = sq(r, c);
      const step = steps.some(([a, b]) => a === br && b === bc);
      cells.push(html`<rect key=${r + '-' + c} x=${c * PITCH} y=${r * PITCH} width=${CELL} height=${CELL} rx="5"
        class=${cx('walls-sq', step && 'step', br === goal && 'goal')}
        onClick=${step ? () => play(onMove('m' + br + bc)) : undefined}/>`);
    }
  }
  const pawn = (p, i) => {
    const [r, c] = sq(p[0], p[1]);
    return html`<circle key=${'p' + i} cx=${c * PITCH + CELL / 2} cy=${r * PITCH + CELL / 2} r=${CELL * 0.32} class=${cx('walls-pawn', 'seat-' + i)}/>`;
  };
  const last = s.last && s.last.t !== 'm' ? s.last : null;
  return html`<div class="walls-wrap">
    <svg ref=${svg} class=${cx('walls', canMove && mode === 'wall' && 'placing')} viewBox=${`0 0 ${SIZE} ${SIZE}`} role="img" aria-label="Wall Rush board"
      onPointerMove=${onPointer} onPointerUp=${onPointer} onPointerLeave=${() => setHover(null)}>
      ${cells}
      ${s.walls.map((w, i) => html`<rect key=${'w' + i} ...${wallRect(w)} rx="3" class=${cx('walls-wall', last && last.t === w.o && last.r === w.r && last.c === w.c && 'last')}/>`)}
      ${preview && canMove && mode === 'wall' ? html`<rect ...${wallRect(preview)} rx="3" class=${cx('walls-preview', !ok(preview) && 'bad', pending && 'pending')}/>` : null}
      ${s.pawns.map(pawn)}
    </svg>
    <div class="walls-tools">
      <span class="walls-left"><span class=${cx('walls-dot', 'seat-' + me)}></span>${t('Your walls: {n}', { n: s.left[me] })}<span class="dot">·</span>${t('Theirs: {n}', { n: s.left[1 - me] })}</span>
      ${canMove ? html`<div class="walls-controls">
        <${Segmented} small options=${[{ value: 'move', label: 'Move' }, { value: 'wall', label: 'Wall', icon: 'minus' }]} value=${mode} onChange=${setMode} label="What to do"/>
        ${mode === 'wall' ? html`<button type="button" class="btn btn-outline btn-sm" onClick=${() => setDir(dir === 'h' ? 'v' : 'h')}>
          <${Icon} name="rotate" size=${15}/> ${dir === 'h' ? t('Flat') : t('Upright')}</button>` : null}
        ${pending ? html`<button type="button" class="btn btn-primary btn-sm" onClick=${() => place(pending)}>Place wall</button>` : null}
      </div>` : null}
    </div>
    ${canMove && mode === 'wall' ? html`<p class="field-hint">${s.left[me] > 0 ? t('Tap a gap between squares to put a wall there, then tap again (or press Place wall).') : t('You have no walls left.')}</p>` : null}
  </div>`;
}

// ------------------------------------------------------------- jump race ---
// The course scrolls past; you're the solid shape, the other player the
// outline. Everything is drawn from the shared course, so both screens match.
const H = Runner.HEIGHT + 30;       // world units shown, top to bottom (30 below the floor)
const MODE_COLORS = { cube: null, ship: '#f06292', ball: '#ff9f43', ufo: '#a06cff', wave: '#26b0d0' };
const MODE_NAMES = { cube: 'Cube', ship: 'Ship', ball: 'Ball', ufo: 'UFO', wave: 'Wave' };

// `runners`: the others on the course, each { label, ghost }, where ghost is
// 'bot' (the computer), { salt } (a computer run with its own slips), or a
// function returning their last reported position. `watch`: you're not
// racing, just watching (the camera follows whoever's ahead). When your own
// run ends, the camera follows someone still going.
export function RaceTrack({ seed, startedAt, level, ghost, label, runners: given, active, watch, onCrash, onPos, myScore }) {
  const runners = given || (ghost ? [{ label, ghost }] : []);
  const canvas = useRef(null);
  const [view, setView] = useState({ phase: 'wait', count: 0, me: 0, others: [], mode: 'cube', out: false, done: false, follow: null });
  const st = useRef(null);
  const key = `${seed}|${startedAt}|${level}|${runners.length}|${watch ? 1 : 0}`;
  if (!st.current || st.current.key !== key) {
    const c = Runner.course(seed, level);
    st.current = {
      key, c, roofs: roofsOf(c), hasMe: !watch, me: Runner.runner(), reported: false, sent: 0, trail: [], burst: null, modeAt: 0, follow: null,
      bots: runners.map((rn) => {
        const salt = rn.ghost === 'bot' ? 0 : rn.ghost && typeof rn.ghost === 'object' ? rn.ghost.salt || 0 : null;
        return salt == null ? null : { r: Runner.runner(), rand: seeded(salt ? (seed ^ Math.imul(salt, 0x9e3779b1)) | 0 : seed) };
      }),
      gys: runners.map(() => null),
    };
  }
  const live = useRef({});
  live.current = { runners, onCrash, onPos };

  useEffect(() => {
    const S = st.current;
    if (!active) {
      // Already over (say, after a reload): show where the run ended.
      if (!S.reported && myScore != null) { S.me.x = Math.min(S.c.length, myScore * 10); S.me.done = S.me.x >= S.c.length; S.reported = true; }
      S.me.alive = false;
    }
    const el = canvas.current;
    const ctx = el.getContext('2d');
    const css = getComputedStyle(el);
    const col = (v, d) => css.getPropertyValue(v).trim() || d;
    const C = { me: col('--accent', '#7c5cff'), onMe: col('--on-accent', '#fff'), ink: col('--text', '#222'), soft: col('--text-2', '#666'), faint: col('--text-3', '#999'), line: col('--border-strong', '#ccc'), floor: col('--sunken', '#eee'), bg: col('--surface', '#fff') };
    let raf = 0;
    let lastView = 0;
    let lastMode = 'cube';
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const { runners: rs, onCrash: crash, onPos: pos } = live.current;
      const now = serverNow();
      const t = (now - startedAt) / 1000;
      if (t > 0) {
        if (S.hasMe) Runner.runTo(S.c, S.me, t);
        S.bots.forEach((b) => { if (b) Runner.runTo(S.c, b.r, t, (r) => Runner.bot(S.c, r, b.rand)); });
      }
      const me = S.me;
      if (active && (!me.alive || me.done) && !S.reported) {
        S.reported = true;
        if (!me.alive) S.burst = { x: me.x, y: me.y, at: performance.now() };
        crash && crash(Runner.score(me), me.done);
      }
      if (me.mode !== lastMode) { lastMode = me.mode; S.modeAt = performance.now(); }
      if (active && pos && now - S.sent > 100 && t > 0) {
        S.sent = now;
        pos({ d: Math.round(me.x), y: Math.round(me.y), m: me.mode, g: me.g, rot: Math.round(me.rot), alive: me.alive, done: me.done, score: Runner.score(me) });
      }
      // Where everyone else is.
      const others = rs.map((rn, i) => {
        const b = S.bots[i];
        if (b) {
          const r = b.r;
          const a = r.px != null && r.alive && !r.done ? Math.max(0, Math.min(1, (t - r.t) / Runner.STEP)) : 1;
          return { label: rn.label, d: r.px != null ? r.px + (r.x - r.px) * a : r.x, y: r.py != null ? r.py + (r.y - r.py) * a : r.y, m: r.mode, g: r.g, rot: r.rot, alive: r.alive, done: r.done };
        }
        const p = typeof rn.ghost === 'function' ? rn.ghost() : null;
        if (!p) return null;
        // Positions come a few times a second: carry on at course speed in between.
        const ahead = p.alive && !p.done && t > 0 ? S.c.speedAt(p.d) * Math.min(0.4, (Date.now() - p.at) / 1000) : 0;
        S.gys[i] = S.gys[i] == null ? p.y : S.gys[i] + (p.y - S.gys[i]) * 0.3;
        return { ...p, label: rn.label, d: Math.min(S.c.length, p.d + ahead), y: S.gys[i] };
      });
      // Watching, or your run is over: follow someone still going (else whoever got farthest).
      let follow = null;
      if (t > 0 && (!S.hasMe || !me.alive || me.done)) {
        let best = -1;
        others.forEach((o, i) => { if (o && o.alive && !o.done && o.d > best) { best = o.d; follow = i; } });
        if (follow == null && !S.hasMe) others.forEach((o, i) => { if (o && o.d > best) { best = o.d; follow = i; } });
      }
      S.follow = follow;
      draw(ctx, el, C, S, others, t, follow);
      if (now - lastView > 120) {
        lastView = now;
        setView({ phase: t < 0 ? 'wait' : 'run', count: Math.ceil(-t), me: Math.floor(Runner.progress(S.c, me.x) * 100),
          others: others.map((o) => (o ? { label: o.label, pct: Math.floor(Runner.progress(S.c, o.d) * 100), out: !o.alive, done: o.done } : null)),
          mode: me.mode, out: !me.alive, done: me.done, follow: follow != null ? others[follow]?.label : null });
      }
    };
    raf = requestAnimationFrame(frame);

    const press = (down) => { if (S.me.alive && !S.me.done) Runner.input(S.me, down); };
    const keys = (e) => {
      if (e.target.closest?.('input, textarea, select, [contenteditable="true"]')) return; // typing in the chat
      if (!['Space', 'ArrowUp', 'KeyW', 'KeyZ', 'Enter'].includes(e.code)) return;
      e.preventDefault();
      if (e.repeat) return;
      press(e.type === 'keydown');
    };
    S.press = press;
    if (active) { window.addEventListener('keydown', keys); window.addEventListener('keyup', keys); }
    const blur = () => press(false);
    window.addEventListener('blur', blur);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('keydown', keys); window.removeEventListener('keyup', keys); window.removeEventListener('blur', blur); };
  }, [key, active]);

  const S = st.current;
  const down = (e) => { if (!active) return; e.preventDefault(); e.currentTarget.setPointerCapture?.(e.pointerId); S.press && S.press(true); };
  const up = (e) => { if (!active) return; e.preventDefault(); S.press && S.press(false); };
  const lv = Runner.levelOf(level);
  const who = (o, fallback) => (o ? html`<span class=${cx((o.out || o.done) && 'muted')}><strong>${o.label || fallback}</strong> ${o.pct}%${o.done ? html` <span class="race-tag">${t('Finished!')}</span>` : ''}</span>` : html`<span></span>`);
  return html`<div class="race">
    <div class="race-score">
      ${S.hasMe ? html`<span><strong>${t('You')}</strong> ${view.me}%${view.done ? html` <span class="race-tag">${t('Finished!')}</span>` : view.out ? html` <span class="race-tag out">${t('Crashed')}</span>` : null}</span>`
        : who(view.others[0], t('Them'))}
      <span class="race-level">${t(Runner.LEVEL_NAMES[lv])}</span>
      ${who(S.hasMe ? view.others[0] : view.others[1], t('Them'))}
    </div>
    <div class="race-stage" onPointerDown=${down} onPointerUp=${up} onPointerCancel=${up} onContextMenu=${(e) => e.preventDefault()}>
      <canvas ref=${canvas} class="race-canvas"></canvas>
      ${view.phase === 'wait' && view.count > 0 ? html`<div class="race-count">${view.count}</div>` : null}
      ${view.follow ? html`<div class="race-watching"><${Icon} name="eye" size=${14}/> ${t('Watching {name}', { name: view.follow })}</div>` : null}
    </div>
    ${active ? html`<button type="button" class="btn btn-primary race-btn" onPointerDown=${down} onPointerUp=${up} onPointerCancel=${up} onPointerLeave=${up} onContextMenu=${(e) => e.preventDefault()}>
        <${Icon} name="chevronUp" size=${18}/> ${t(view.mode === 'ship' || view.mode === 'wave' ? 'Hold to go up' : view.mode === 'ball' ? 'Tap to flip' : view.mode === 'ufo' ? 'Tap to flap' : 'Tap or hold to jump')}</button>
      <p class="field-hint center">${t('Space, ↑ or tap the course. Cube: jump (hold to keep jumping). Ship and wave: hold to go up. Ball: flip. UFO: flap. Orbs: tap while you touch one.')}</p>` : null}
  </div>`;
}

// Where there's a roof: from a portal into a flying mode (or upside down) to the way back.
function roofsOf(c) {
  const out = [];
  let start = null, flying = false, flipped = false;
  for (const o of c.obs) {
    const was = flying || flipped;
    if (o.kind === 'mode') { flying = o.to !== 'cube'; flipped = false; }
    else if (o.kind === 'grav') flipped = o.flip < 0;
    else continue;
    const now = flying || flipped;
    if (now && !was) start = o.x;
    else if (!now && was) { out.push([start, o.x]); start = null; }
  }
  if (start != null) out.push([start, c.length]);
  return out;
}

function draw(ctx, el, C, S, others, time, follow) {
  const w = el.clientWidth || 600;
  const dpr = window.devicePixelRatio || 1;
  const scale = w / Runner.VIEW;
  const hpx = Math.round(H * scale);
  if (el.width !== Math.round(w * dpr) || el.height !== Math.round(hpx * dpr)) { el.width = Math.round(w * dpr); el.height = Math.round(hpx * dpr); }
  ctx.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0);
  ctx.clearRect(0, 0, Runner.VIEW, H);
  const c = S.c;
  const me = S.me;
  // Between two physics steps: draw where it is right now.
  const a = me.px != null && me.alive && !me.done ? Math.max(0, Math.min(1, (time - me.t) / Runner.STEP)) : 1;
  const mx = me.px != null ? me.px + (me.x - me.px) * a : me.x;
  const my = me.py != null ? me.py + (me.y - me.py) * a : me.y;
  // The camera: on you, or on whoever you're watching.
  const cam = follow != null && others[follow] ? others[follow].d : S.hasMe ? mx : 0;
  const x0 = cam - Runner.RUNNER_X;
  const GROUND = Runner.HEIGHT; // screen y of the floor
  const Y = (y) => GROUND - y;
  const U = Runner.U;
  const vis = (x, wd = U) => x + wd > x0 - U && x < x0 + Runner.VIEW + U;

  // Floor, and the roof where there is one.
  ctx.fillStyle = C.floor;
  ctx.fillRect(0, GROUND, Runner.VIEW, H - GROUND);
  ctx.fillStyle = C.line;
  ctx.fillRect(0, GROUND, Runner.VIEW, 2);
  for (let x = -((cam * 0.5) % 60); x < Runner.VIEW; x += 60) ctx.fillRect(x, GROUND + 12, 18, 2);
  for (const [from0, to0] of S.roofs) {
    if (!vis(from0, to0 - from0)) continue;
    const from = Math.max(0, from0 - x0), to = Math.min(Runner.VIEW, to0 - x0);
    ctx.fillStyle = C.floor;
    ctx.fillRect(from, 0, to - from, Y(Runner.CEIL));
    ctx.fillStyle = C.line;
    ctx.fillRect(from, Y(Runner.CEIL) - 2, to - from, 2);
  }
  // Finish line.
  if (vis(c.length, U)) {
    const fx = c.length - x0;
    for (let yy = 0; yy < GROUND; yy += 15) for (let k = 0; k < 2; k++) { ctx.fillStyle = (yy / 15 + k) % 2 ? C.ink : C.bg; ctx.fillRect(fx + k * 8, yy, 8, 15); }
  }
  // The course (from the first thing that's still on screen).
  if (S.drawI == null || (c.obs[S.drawI] && c.obs[S.drawI].x > x0)) S.drawI = 0;
  while (S.drawI < c.obs.length - 1 && c.obs[S.drawI].x + (c.obs[S.drawI].w || U) < x0 - 2 * U) S.drawI++;
  for (let k = S.drawI; k < c.obs.length; k++) {
    const o = c.obs[k];
    if (o.x > x0 + Runner.VIEW + U) break;
    if (!vis(o.x, o.w || U)) continue;
    const x = o.x - x0;
    if (o.kind === 'spike') {
      ctx.fillStyle = C.ink;
      ctx.beginPath();
      if (o.down) { ctx.moveTo(x + 2, Y(o.y)); ctx.lineTo(x + U - 2, Y(o.y)); ctx.lineTo(x + U / 2, Y(o.y - 28)); }
      else { ctx.moveTo(x + 2, Y(0 + o.y)); ctx.lineTo(x + U - 2, Y(o.y)); ctx.lineTo(x + U / 2, Y(o.y + 28)); }
      ctx.closePath();
      ctx.fill();
    } else if (o.kind === 'block') {
      ctx.fillStyle = C.bg;
      ctx.strokeStyle = C.ink;
      ctx.lineWidth = 2.5;
      roundPath(ctx, x + 1.25, Y(o.y + o.h) + 1.25, o.w - 2.5, o.h - 2.5, 3);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = C.line;
      ctx.lineWidth = 1;
      for (let gx = U; gx < o.w - 1; gx += U) { ctx.beginPath(); ctx.moveTo(x + gx, Y(o.y + o.h) + 4); ctx.lineTo(x + gx, Y(o.y) - 4); ctx.stroke(); }
      for (let gy = U; gy < o.h - 1; gy += U) { ctx.beginPath(); ctx.moveTo(x + 4, Y(o.y + gy)); ctx.lineTo(x + o.w - 4, Y(o.y + gy)); ctx.stroke(); }
    } else if (o.kind === 'pad') {
      ctx.fillStyle = '#f5c518';
      ctx.beginPath();
      ctx.ellipse(x + U / 2, Y(o.y), U / 2 - 3, 7, 0, Math.PI, 0);
      ctx.fill();
    } else if (o.kind === 'orb') {
      const used = me.used.has(k);
      ctx.strokeStyle = '#f5c518';
      ctx.fillStyle = '#f5c518';
      ctx.globalAlpha = used ? 0.35 : 1;
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(x, Y(o.y), 12, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.arc(x, Y(o.y), 5, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 1;
    } else if (o.kind === 'mode' || o.kind === 'grav') {
      const color = o.kind === 'grav' ? (o.flip < 0 ? '#3b82f6' : '#f5c518') : (MODE_COLORS[o.to] || C.me);
      ctx.strokeStyle = color;
      ctx.lineWidth = 4;
      ctx.beginPath(); ctx.ellipse(x, Y(Runner.CEIL / 2), 11, 66, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = color;
      ctx.font = '700 11px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(o.kind === 'grav' ? (o.flip < 0 ? '↑' : '↓') : t(MODE_NAMES[o.to]), x, Y(Runner.CEIL / 2 + 76));
    } else if (o.kind === 'speed') {
      ctx.fillStyle = '#2fb36b';
      ctx.font = '800 22px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(o.s > 1.3 ? '›››' : o.s > 1 ? '››' : o.s < 1 ? '‹' : '›', x, Y(Runner.CEIL / 2) + 8);
    }
  }
  // The others, as outlines (the one you're watching, filled in, with their name).
  if (time > 0) others.forEach((o, i) => {
    if (!o) return;
    const gx = o.d - x0;
    if (gx < -40 || gx > Runner.VIEW + 40) return;
    const watched = i === follow;
    ctx.globalAlpha = o.alive || o.done ? (watched ? 1 : 0.85) : 0.35;
    player(ctx, o.m || 'cube', gx, Y(o.y), o.rot || 0, o.g || 1, watched ? { stroke: C.ink, fill: C.soft } : { stroke: C.faint, fill: null });
    if (watched && o.label) {
      ctx.fillStyle = C.soft;
      ctx.font = '700 12px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(o.label, gx + Runner.SIZE / 2, Y(o.y) - Runner.SIZE - 8);
    }
    ctx.globalAlpha = 1;
  });
  // You.
  if (S.hasMe && (me.alive || time <= 0 || me.done)) {
    if (me.mode === 'wave') {
      S.trail.push([mx, my]);
      if (S.trail.length > 80) S.trail.shift();
      ctx.strokeStyle = C.me;
      ctx.lineWidth = 4;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      S.trail.forEach(([px, py], i) => { const sx = px - x0 + Runner.SIZE / 2, sy = Y(py) - Runner.SIZE / 2; if (i) ctx.lineTo(sx, sy); else ctx.moveTo(sx, sy); });
      ctx.stroke();
    } else S.trail.length = 0;
    const rot = me.prot != null && me.alive ? me.prot + (me.rot - me.prot) * a : me.rot;
    player(ctx, me.mode, mx - x0, Y(my), rot, me.g, { stroke: C.ink, fill: C.me });
  } else if (S.hasMe && S.burst) {
    // Crashed: a little burst of squares, where it happened.
    const age = (performance.now() - S.burst.at) / 1000;
    if (age < 0.8) {
      ctx.fillStyle = C.me;
      ctx.globalAlpha = 1 - age / 0.8;
      for (let i = 0; i < 10; i++) {
        const ang = (i / 10) * Math.PI * 2;
        const d = 10 + age * 160;
        const s2 = 7 * (1 - age);
        ctx.fillRect(S.burst.x - x0 + 15 + Math.cos(ang) * d - s2 / 2, Y(S.burst.y) - 15 + Math.sin(ang) * d - s2 / 2, s2, s2);
      }
      ctx.globalAlpha = 1;
    }
  }
  // A new mode: say which, for a moment.
  const since = (performance.now() - S.modeAt) / 1000;
  if (S.hasMe && S.modeAt && since < 0.9 && me.alive) {
    ctx.globalAlpha = 1 - since / 0.9;
    ctx.fillStyle = MODE_COLORS[me.mode] || C.me;
    ctx.font = '800 20px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(t(MODE_NAMES[me.mode]), Runner.VIEW / 2, 46);
    ctx.globalAlpha = 1;
  }
  // How far along: you, and the others.
  ctx.fillStyle = C.line;
  ctx.fillRect(12, 10, Runner.VIEW - 24, 4);
  if (S.hasMe) {
    ctx.fillStyle = C.me;
    ctx.fillRect(12, 10, (Runner.VIEW - 24) * Runner.progress(c, mx), 4);
  }
  others.forEach((o, i) => { if (o) { ctx.fillStyle = i === follow ? C.soft : C.faint; ctx.fillRect(12 + (Runner.VIEW - 24) * Runner.progress(c, o.d) - 2, 7, 4, 10); } });
}

// The player's shape for each mode. (x, yBottom) is the bottom-left of its box.
function player(ctx, mode, x, yb, rot, g, { stroke, fill }) {
  const s = Runner.SIZE;
  const cx = x + s / 2, cy = yb - s / 2;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = stroke;
  ctx.lineJoin = 'round';
  const paint = () => { if (fill) { ctx.fillStyle = fill; ctx.fill(); } ctx.stroke(); };
  if (mode === 'cube') {
    ctx.rotate((rot * Math.PI) / 180);
    roundPath(ctx, -s / 2 + 1, -s / 2 + 1, s - 2, s - 2, 6); paint();
  } else if (mode === 'ball') {
    ctx.beginPath(); ctx.arc(0, 0, s / 2 - 1, 0, Math.PI * 2); paint();
    ctx.rotate((rot * Math.PI) / 180);
    ctx.beginPath(); ctx.moveTo(-s / 2 + 4, 0); ctx.lineTo(s / 2 - 4, 0); ctx.stroke();
  } else if (mode === 'ship') {
    ctx.rotate((rot * Math.PI) / 180);
    ctx.beginPath();
    ctx.moveTo(-s / 2 - 4, 6); ctx.lineTo(s / 2 + 8, 6); ctx.lineTo(s / 2 - 2, 13); ctx.lineTo(-s / 2 - 2, 13); ctx.closePath(); paint();
    roundPath(ctx, -9, -10, 18, 16, 4); paint();
  } else if (mode === 'ufo') {
    ctx.rotate((rot * Math.PI) / 180);
    ctx.beginPath(); ctx.arc(0, 0, 10, Math.PI, 0); ctx.closePath(); paint();
    ctx.beginPath(); ctx.ellipse(0, 4, s / 2 + 3, 7, 0, 0, Math.PI * 2); paint();
  } else {
    // wave: an arrow pointing where it's going
    ctx.rotate((rot * Math.PI) / 180);
    ctx.beginPath(); ctx.moveTo(-10, -9); ctx.lineTo(13, 0); ctx.lineTo(-10, 9); ctx.lineTo(-5, 0); ctx.closePath(); paint();
  }
  ctx.restore();
}

function roundPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
  else ctx.rect(x, y, w, h);
}
function rect(ctx, x, y, w, h, r) { roundPath(ctx, x, y, w, h, r); ctx.fill(); }
