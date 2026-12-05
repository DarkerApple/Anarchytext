// The boards: tic-tac-toe, chess, Wall Race, and the Jump Race track.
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
// The pieces: chunky and round, with little faces. Drawn on a 48×48 grid;
// colours come from CSS (.piece.w / .piece.b).
const face = (y, x1 = 21, x2 = 27) => `<circle class="blush" cx="${x1 - 2.2}" cy="${y + 2.6}" r="1.7"/><circle class="blush" cx="${x2 + 2.2}" cy="${y + 2.6}" r="1.7"/><circle class="eye" cx="${x1}" cy="${y}" r="1.45"/><circle class="eye" cx="${x2}" cy="${y}" r="1.45"/>`;
const base = '<rect x="10.5" y="37" width="27" height="6.5" rx="3.25"/>';
const PIECES = {
  p: `${base}<path d="M16.5 37.5C16.5 31 19.5 27.5 24 27.5S31.5 31 31.5 37.5Z"/><rect x="17.5" y="24" width="13" height="4.6" rx="2.3"/><circle cx="24" cy="16" r="8.2"/>${face(16)}`,
  r: `${base}<path d="M15.6 37.5 16.6 22h14.8l1 15.5Z"/><path d="M13.5 10.6q0-1.6 1.6-1.6h2.8q1.6 0 1.6 1.6V13h2.4v-2.4q0-1.6 1.6-1.6h1q1.6 0 1.6 1.6V13h2.4v-2.4q0-1.6 1.6-1.6h2.8q1.6 0 1.6 1.6v8.8q0 2.6-2.6 2.6H16.1q-2.6 0-2.6-2.6Z"/>${face(28.6)}`,
  b: `${base}<path d="M16.5 37.5C16.5 32 19.5 29 24 29S31.5 32 31.5 37.5Z"/><path d="M24 8c5.6 3.4 8.6 7.8 8.6 11.8 0 4.4-3.8 7.4-8.6 7.4s-8.6-3-8.6-7.4C15.4 15.8 18.4 11.4 24 8Z"/><circle cx="24" cy="6.2" r="2.7"/><path class="line" d="m27.4 11.9-4.1 4.5"/>${face(20.6)}`,
  n: `${base}<path d="M14.2 37.5c0-5.4 2-9 5.4-11.4-4 .1-8.1-1.6-8.1-5.6 0-3.4 2.6-6 5.6-8 1.6-1 2.5-2.6 2.5-4.6l3 1.6 2.6-3.2C31.6 7.5 35.6 13 35.6 21c0 7-2.5 11-1.5 16.5Z"/><path class="line" d="M26.6 9.8c4.5 2.4 6.6 7.2 6.1 13"/><circle class="eye" cx="21.6" cy="16.4" r="1.6"/><circle class="eye nose" cx="14.6" cy="20.3" r=".95"/><circle class="blush" cx="18.4" cy="21.4" r="1.7"/>`,
  q: `${base}<path d="M15.2 37.5c1-6 2-10.5 3-14.5h11.6c1 4 2 8.5 3 14.5Z"/><path d="m17 23.6-2.5-11 5.5 5 4-7 4 7 5.5-5-2.5 11Z"/><circle cx="14.4" cy="11" r="2.4"/><circle cx="24" cy="8.6" r="2.4"/><circle cx="33.6" cy="11" r="2.4"/>${face(29.4)}`,
  k: `${base}<path d="M15.2 37.5c1-6 2-10.5 3-14.5h11.6c1 4 2 8.5 3 14.5Z"/><path d="M16.6 23.6c0-6 3.4-8.6 7.4-8.6s7.4 2.6 7.4 8.6Z"/><path class="line cross" d="M24 4.6v9.2M20.4 8.4h7.2"/>${face(29.4)}`,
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

// -------------------------------------------------------------- Wall Race ---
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
    <svg ref=${svg} class=${cx('walls', canMove && mode === 'wall' && 'placing')} viewBox=${`0 0 ${SIZE} ${SIZE}`} role="img" aria-label="Wall Race board"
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

// ------------------------------------------------------------- Jump Race ---
const SKY = 26; // room above the screen's top for drawing
const H = Runner.HEIGHT + 30;

// The track. Runs from the room's start time; reports how far you got.
// `ghost` is the other runner: 'bot' to run the computer here, or a
// function returning their latest position.
export function RaceTrack({ seed, startedAt, ghost, active, onCrash, onPos, myScore, label }) {
  const canvas = useRef(null);
  const [view, setView] = useState({ phase: 'wait', count: 0, score: 0, them: null });
  const st = useRef(null);
  if (!st.current || st.current.seed !== seed || st.current.startedAt !== startedAt) {
    st.current = { seed, startedAt, c: Runner.course(seed), me: Runner.runner(), bot: Runner.runner(), rand: seeded(seed), crashed: false, sent: 0 };
  }

  useEffect(() => {
    const S = st.current;
    if (!active) S.me.alive = false; // watching, or already reported
    const el = canvas.current;
    const ctx = el.getContext('2d');
    const css = getComputedStyle(el);
    const col = (v, d) => css.getPropertyValue(v).trim() || d;
    const C = { fg: col('--accent', '#7c5cff'), ink: col('--text-2', '#666'), line: col('--border-strong', '#ccc'), ghost: col('--text-3', '#999') };
    let raf = 0;
    let lastView = 0;
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const now = serverNow();
      const t = (now - startedAt) / 1000;
      if (t > 0) {
        Runner.runTo(S.c, S.me, t);
        if (ghost === 'bot') Runner.runTo(S.c, S.bot, t, (r) => Runner.bot(S.c, r, S.rand));
      }
      if (active && !S.me.alive && !S.crashed) { S.crashed = true; onCrash && onCrash(Runner.score(S.me)); }
      if (active && onPos && now - S.sent > 200 && t > 0) {
        S.sent = now;
        onPos({ d: Math.round(S.me.d), y: Math.round(S.me.y), duck: S.me.duck, alive: S.me.alive, score: Runner.score(S.me) });
      }
      let them = null;
      if (ghost === 'bot') them = { d: S.bot.d, y: S.bot.y, duck: S.bot.duck, alive: S.bot.alive, score: Runner.score(S.bot) };
      else if (typeof ghost === 'function') {
        const p = ghost();
        if (p) {
          const ahead = p.alive && t > 0 ? Runner.speed(t) * Math.min(0.5, (Date.now() - p.at) / 1000) : 0;
          them = { ...p, d: p.d + ahead };
        }
      }
      draw(ctx, el, C, S, them, t);
      if (now - lastView > 120) {
        lastView = now;
        setView({ phase: t < 0 ? 'wait' : 'run', count: Math.ceil(-t), score: Runner.score(S.me), them: them ? them.score : null, themAlive: them ? them.alive : null });
      }
    };
    raf = requestAnimationFrame(frame);

    const jump = () => { if (S.me.alive) Runner.press(S.me); };
    const duck = (on) => { S.me.duckHeld = on && S.me.alive; };
    const keys = (e) => {
      if (e.target.closest?.('input, textarea, select, [contenteditable="true"]')) return; // typing in the chat
      if (e.repeat && e.type === 'keydown' && !/Arrow(Down)|KeyS/.test(e.code)) return;
      if (['Space', 'ArrowUp', 'KeyW'].includes(e.code)) { e.preventDefault(); if (e.type === 'keydown') jump(); }
      else if (['ArrowDown', 'KeyS'].includes(e.code)) { e.preventDefault(); duck(e.type === 'keydown'); }
    };
    S.jump = jump;
    S.duck = duck;
    if (active) { window.addEventListener('keydown', keys); window.addEventListener('keyup', keys); }
    return () => { cancelAnimationFrame(raf); window.removeEventListener('keydown', keys); window.removeEventListener('keyup', keys); };
  }, [seed, startedAt, active]);

  const S = st.current;
  const hold = (on) => (e) => { e.preventDefault(); S.duck && S.duck(on); };
  return html`<div class="race">
    <div class="race-score">
      <span><strong>${t('You')}</strong> ${myScore ?? view.score}</span>
      ${view.them != null ? html`<span class=${cx(view.themAlive === false && 'muted')}><strong>${label || t('Them')}</strong> ${view.them}</span>` : null}
    </div>
    <div class="race-stage">
      <canvas ref=${canvas} class="race-canvas" onPointerDown=${(e) => { if (active) { e.preventDefault(); S.jump && S.jump(); } }}></canvas>
      ${view.phase === 'wait' && view.count > 0 ? html`<div class="race-count">${view.count}</div>` : null}
    </div>
    ${active ? html`<div class="race-pad">
      <button type="button" class="btn btn-outline race-btn" onPointerDown=${hold(true)} onPointerUp=${hold(false)} onPointerLeave=${hold(false)} onPointerCancel=${hold(false)} onContextMenu=${(e) => e.preventDefault()}>
        <${Icon} name="chevronDown" size=${18}/> Duck</button>
      <button type="button" class="btn btn-primary race-btn" onPointerDown=${(e) => { e.preventDefault(); S.jump && S.jump(); }} onContextMenu=${(e) => e.preventDefault()}>
        <${Icon} name="chevronUp" size=${18}/> Jump</button>
    </div>
    <p class="field-hint center">Space or ↑ to jump, ↓ to duck. Duck in the air to drop faster.</p>` : null}
  </div>`;
}

function draw(ctx, el, C, S, them, t) {
  const w = el.clientWidth || 600;
  const dpr = window.devicePixelRatio || 1;
  const scale = w / Runner.VIEW;
  const hpx = Math.round(H * scale);
  if (el.width !== Math.round(w * dpr) || el.height !== Math.round(hpx * dpr)) { el.width = Math.round(w * dpr); el.height = Math.round(hpx * dpr); }
  ctx.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0);
  ctx.clearRect(0, 0, Runner.VIEW, H);
  const ground = H - 18;
  const Y = (y) => ground - y; // world height -> screen
  const me = S.me;
  const x0 = me.d - Runner.RUNNER_X;
  // Ground, with marks that move so speed shows.
  ctx.fillStyle = C.line;
  ctx.fillRect(0, ground, Runner.VIEW, 2);
  for (let x = -(me.d % 48); x < Runner.VIEW; x += 48) ctx.fillRect(x, ground + 8, 14, 2);
  // Obstacles.
  ctx.fillStyle = C.ink;
  for (let k = Math.max(0, me.i - 1); k < S.c.obs.length; k++) {
    const o = S.c.obs[k];
    const x = o.x - x0;
    if (x > Runner.VIEW) break;
    if (x + o.w < 0) continue;
    if (o.kind === 'bar') rect(ctx, x, Y(Runner.HEIGHT + SKY), o.w, Runner.HEIGHT + SKY - o.y, 3);
    else rect(ctx, x, Y(o.h), o.w, o.h, 3);
  }
  // The other runner, as an outline.
  if (them && t > 0) {
    const x = them.d - x0;
    if (x > -40 && x < Runner.VIEW) {
      const h = them.duck ? Runner.DUCK : Runner.STAND;
      const wd = them.duck ? Runner.WIDTH + 6 : Runner.WIDTH;
      ctx.strokeStyle = C.ghost;
      ctx.lineWidth = 2;
      ctx.globalAlpha = them.alive ? 1 : 0.5;
      roundPath(ctx, x + 1, Y(them.y + h) + 1, wd - 2, h - 2, 6);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }
  // You.
  const h = me.duck ? Runner.DUCK : Runner.STAND;
  const wd = me.duck ? Runner.WIDTH + 6 : Runner.WIDTH;
  ctx.fillStyle = C.fg;
  ctx.globalAlpha = me.alive || t <= 0 ? 1 : 0.55;
  rect(ctx, Runner.RUNNER_X, Y(me.y + h), wd, h, 6);
  ctx.globalAlpha = 1;
}

function roundPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
  else ctx.rect(x, y, w, h);
}
function rect(ctx, x, y, w, h, r) { roundPath(ctx, x, y, w, h, r); ctx.fill(); }
