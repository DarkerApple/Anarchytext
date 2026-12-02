// Crop, zoom and rotate a picture before it's uploaded. The crop frame stays
// put; you drag the picture behind it, and pinch / scroll / use the slider to
// zoom. Everything is measured in the picture's own pixels, so resizing the
// window never moves your crop.
import { html, t, useState, useRef, useEffect, useLayoutEffect } from '../lib.js';
import { Icon } from '../icons.js';
import { cx, Spinner } from './common.js';
import { openModal, closeLayer, errorToast } from '../ui.js';
import { loadImage } from '../utils.js';

// Shapes people can pick for post and thread images (width / height).
const SHAPES = [['original', 'Original', null], ['square', 'Square', 1], ['portrait', 'Portrait', 4 / 5], ['wide', 'Wide', 16 / 9]];
// Longest side of the saved picture. "Large" matches what plain uploads get.
const SIZES = [['full', 'Full', 2560], ['large', 'Large', 1600], ['medium', 'Medium', 1080], ['small', 'Small', 640]];

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const MIN_CROP = 48; // smallest crop, in picture pixels

function geometry(img, s, box, fixedAspect) {
  const IW = img.naturalWidth, IH = img.naturalHeight;
  const turned = s.rot % 180 !== 0;
  const RW = turned ? IH : IW, RH = turned ? IW : IH;
  const A = fixedAspect || SHAPES.find(([k]) => k === s.shape)?.[2] || RW / RH;
  // The biggest A-shaped crop that fits the picture is zoom 1.
  const cw1 = RW / RH > A ? RH * A : RW;
  const ch1 = cw1 / A;
  const zmax = Math.max(1, Math.min(10, Math.min(cw1, ch1) / MIN_CROP));
  const zoom = clamp(s.zoom, 1, zmax);
  const cw = cw1 / zoom, ch = ch1 / zoom;
  // The frame on screen: A-shaped, as big as the stage allows.
  const pad = box.w < 500 ? 16 : 28;
  const bw = Math.max(40, box.w - pad * 2), bh = Math.max(40, box.h - pad * 2);
  const fw = bw / bh > A ? bh * A : bw;
  const fh = fw / A;
  return { IW, IH, RW, RH, A, cw, ch, zoom, zmax, fw, fh, scale: fw / cw };
}

// Keep the crop inside the picture.
function settle(img, s, box, fixedAspect) {
  const g = geometry(img, s, box, fixedAspect);
  return { ...s, zoom: g.zoom, cx: clamp(s.cx, g.cw / 2, g.RW - g.cw / 2), cy: clamp(s.cy, g.ch / 2, g.RH - g.ch / 2) };
}

function outputSize(g, opts, size) {
  if (opts.output) return { w: opts.output.w, h: opts.output.h };
  const max = SIZES.find(([k]) => k === size)?.[2] || 1600;
  const k = Math.min(1, max / Math.max(g.cw, g.ch)); // never blow a picture up
  return { w: Math.max(1, Math.round(g.cw * k)), h: Math.max(1, Math.round(g.ch * k)) };
}

function render(img, s, g, out, mime) {
  const c = document.createElement('canvas');
  c.width = out.w; c.height = out.h;
  const ctx = c.getContext('2d');
  const png = mime === 'image/png' && out.w * out.h <= 1.5e6;
  if (!png) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, out.w, out.h); }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(out.w / 2, out.h / 2);
  ctx.scale(out.w / g.cw, out.h / g.ch);
  ctx.translate(-(s.cx - g.RW / 2), -(s.cy - g.RH / 2));
  ctx.rotate((s.rot * Math.PI) / 180);
  ctx.drawImage(img, -g.IW / 2, -g.IH / 2);
  return c.toDataURL(png ? 'image/png' : 'image/jpeg', 0.86);
}

function ImageEditor({ src, opts, onDone }) {
  const fixedAspect = opts.aspect || null;
  const [img, setImg] = useState(null);
  const [s, setS] = useState(null); // { shape, zoom, cx, cy, rot, size }
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [moving, setMoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const stageRef = useRef();
  const live = useRef({}); // latest img/box/state for pointer handlers
  live.current = { img, box, s };

  useEffect(() => {
    let on = true;
    loadImage(src).then((im) => {
      if (!on) return;
      const turned = (opts.initial?.rot || 0) % 180 !== 0;
      const RW = turned ? im.naturalHeight : im.naturalWidth, RH = turned ? im.naturalWidth : im.naturalHeight;
      setImg(im);
      setS({ shape: 'original', zoom: 1, cx: RW / 2, cy: RH / 2, rot: 0, size: 'large', ...(opts.initial || {}) });
    }).catch((e) => { errorToast(e); onDone(null); });
    return () => { on = false; };
  }, []);

  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const update = (fn) => setS((cur) => {
    const { img: im, box: b } = live.current;
    return cur && im ? settle(im, fn(cur, geometry(im, cur, b, fixedAspect)), b, fixedAspect) : cur;
  });
  // Zoom by `f` around a point (px, py) measured from the middle of the frame.
  const zoomBy = (f, px = 0, py = 0) => update((cur, g) => {
    const z = clamp(g.zoom * f, 1, g.zmax);
    const scale2 = g.scale * (z / g.zoom);
    const sx = cur.cx + px / g.scale, sy = cur.cy + py / g.scale;
    return { ...cur, zoom: z, cx: sx - px / scale2, cy: sy - py / scale2 };
  });
  const panBy = (dx, dy) => update((cur, g) => ({ ...cur, cx: cur.cx - dx / g.scale, cy: cur.cy - dy / g.scale }));

  // Drag to move, two fingers to pinch, wheel to zoom.
  const ptrs = useRef(new Map());
  const local = (e) => {
    const r = stageRef.current.getBoundingClientRect();
    return { x: e.clientX - r.left - r.width / 2, y: e.clientY - r.top - r.height / 2 };
  };
  const onDown = (e) => {
    if (!img) return;
    stageRef.current.setPointerCapture?.(e.pointerId);
    ptrs.current.set(e.pointerId, local(e));
    setMoving(true);
  };
  const onMove = (e) => {
    const prev = ptrs.current.get(e.pointerId);
    if (!prev) return;
    const p = local(e);
    if (ptrs.current.size === 1) {
      ptrs.current.set(e.pointerId, p);
      panBy(p.x - prev.x, p.y - prev.y);
      return;
    }
    const other = [...ptrs.current.entries()].find(([id]) => id !== e.pointerId)?.[1];
    ptrs.current.set(e.pointerId, p);
    if (!other) return;
    const d0 = Math.hypot(prev.x - other.x, prev.y - other.y), d1 = Math.hypot(p.x - other.x, p.y - other.y);
    const m0 = { x: (prev.x + other.x) / 2, y: (prev.y + other.y) / 2 }, m1 = { x: (p.x + other.x) / 2, y: (p.y + other.y) / 2 };
    if (d0 > 4) zoomBy(d1 / d0, m1.x, m1.y);
    panBy(m1.x - m0.x, m1.y - m0.y);
  };
  const onUp = (e) => {
    ptrs.current.delete(e.pointerId);
    if (!ptrs.current.size) setMoving(false);
  };
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const wheel = (e) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomBy(Math.exp(-e.deltaY * 0.0018), e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);
  const onKey = (e) => {
    const step = e.shiftKey ? 40 : 10;
    const moves = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    if (moves[e.key]) { e.preventDefault(); panBy(...moves[e.key]); }
    else if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomBy(1.15); }
    else if (e.key === '-' || e.key === '_') { e.preventDefault(); zoomBy(1 / 1.15); }
  };

  const ready = img && s && box.w > 0;
  const g = ready ? geometry(img, s, box, fixedAspect) : null;
  const out = g ? outputSize(g, opts, s.size) : null;

  const rotate = () => update((cur) => {
    const rot = (cur.rot + 90) % 360;
    const turned = rot % 180 !== 0;
    return { ...cur, rot, zoom: 1, cx: (turned ? img.naturalHeight : img.naturalWidth) / 2, cy: (turned ? img.naturalWidth : img.naturalHeight) / 2 };
  });
  const reset = () => setS((cur) => ({ ...cur, shape: 'original', zoom: 1, rot: 0, cx: img.naturalWidth / 2, cy: img.naturalHeight / 2 }));
  const apply = () => {
    if (!g || busy) return;
    setBusy(true);
    // Let the button show it's working before the (sometimes slow) redraw.
    setTimeout(() => {
      try {
        onDone({ src: render(img, s, g, out, opts.mime), w: out.w, h: out.h, edit: { shape: s.shape, zoom: g.zoom, cx: s.cx, cy: s.cy, rot: s.rot, size: s.size } });
      } catch (e) { errorToast(e); setBusy(false); }
    }, 30);
  };

  return html`<div class="imged">
    <div class="modal-top imged-top">
      <button type="button" class="btn btn-ghost btn-sm" onClick=${() => onDone(null)}>Cancel</button>
      <strong>${opts.title || 'Edit image'}</strong>
      <button type="button" class="btn btn-primary btn-sm" disabled=${!ready || busy} onClick=${apply}>${busy ? 'Saving…' : 'Apply'}</button>
    </div>
    <div class=${cx('imged-stage', moving && 'moving')} ref=${stageRef} tabindex="0" role="application"
      aria-label="Drag to move the picture. Pinch, scroll or use + and − to zoom."
      onPointerDown=${onDown} onPointerMove=${onMove} onPointerUp=${onUp} onPointerCancel=${onUp} onKeyDown=${onKey}>
      ${g ? html`
        <img class="imged-img" src=${src} alt="" draggable="false"
          style=${{ width: g.IW + 'px', height: g.IH + 'px', transform: `translate(-50%, -50%) translate(${(g.RW / 2 - s.cx) * g.scale}px, ${(g.RH / 2 - s.cy) * g.scale}px) rotate(${s.rot}deg) scale(${g.scale})` }}/>
        <div class=${cx('imged-frame', opts.shape === 'circle' && 'circle')} style=${{ width: g.fw + 'px', height: g.fh + 'px' }} aria-hidden="true"><span class="imged-grid"></span></div>`
        : html`<div class="imged-loading"><${Spinner}/></div>`}
    </div>
    <div class="imged-tools">
      <div class="imged-zoom">
        <button type="button" class="icon-btn" aria-label="Zoom out" disabled=${!g || g.zoom <= 1} onClick=${() => zoomBy(1 / 1.25)}><${Icon} name="minus" size=${18}/></button>
        <input type="range" class="imged-range" min="1" max=${g ? g.zmax : 1} step="0.01" value=${g ? g.zoom : 1} aria-label="Zoom"
          disabled=${!g} onInput=${(e) => { const z = Number(e.currentTarget.value); update((cur) => ({ ...cur, zoom: z })); }}/>
        <button type="button" class="icon-btn" aria-label="Zoom in" disabled=${!g || g.zoom >= g.zmax} onClick=${() => zoomBy(1.25)}><${Icon} name="plus" size=${18}/></button>
      </div>
      ${!fixedAspect ? html`<div class="imged-row" role="radiogroup" aria-label="Shape">
        ${SHAPES.map(([k, label]) => html`<button type="button" role="radio" aria-checked=${s?.shape === k} class=${cx('chip', s?.shape === k && 'on')}
          onClick=${() => update((cur) => ({ ...cur, shape: k }))}>${label}</button>`)}
      </div>` : null}
      ${opts.sizes ? html`<div class="imged-row" role="radiogroup" aria-label="Size">
        ${SIZES.map(([k, label]) => html`<button type="button" role="radio" aria-checked=${s?.size === k} class=${cx('chip', s?.size === k && 'on')}
          onClick=${() => setS((cur) => ({ ...cur, size: k }))}>${label}</button>`)}
      </div>` : null}
      <div class="imged-row imged-foot">
        <button type="button" class="btn btn-soft btn-sm" disabled=${!g} onClick=${rotate}><${Icon} name="rotate" size=${16}/> Rotate</button>
        <button type="button" class="btn btn-ghost btn-sm" disabled=${!g} onClick=${reset}>Reset</button>
        <span class="muted small-text imged-dims">${out ? t('{w} × {h} px', { w: out.w, h: out.h }) : ''}</span>
      </div>
    </div>
  </div>`;
}

// Opens the editor and resolves with { src, w, h, edit } — or null if the
// person cancels. `source` is a File/Blob or an image URL.
// opts: aspect (fixed width/height, e.g. 1 or 3), shape ('circle' frame),
// output ({ w, h } exact size), sizes (offer Full/Large/Medium/Small),
// initial (the `edit` from a previous round, to pick up where they left off),
// mime (source type, so PNGs keep transparency), title.
export async function editImage(source, opts = {}) {
  const isFile = typeof Blob !== 'undefined' && source instanceof Blob;
  if (isFile && !/^image\//.test(source.type)) throw new Error('That file is not an image');
  const src = isFile ? URL.createObjectURL(source) : source;
  const options = { mime: isFile ? source.type : undefined, ...opts };
  try {
    return await new Promise((resolve) => {
      let done = false;
      const finish = (v) => { if (!done) { done = true; resolve(v); } };
      const id = openModal(ImageEditor, { src, opts: options, onDone: (v) => { finish(v); closeLayer(id); } },
        { size: 'lg', full: true, sheet: false, label: options.title || 'Edit image', onClose: () => finish(null) });
    });
  } finally {
    if (isFile) setTimeout(() => URL.revokeObjectURL(src), 1500);
  }
}

// GIFs would lose their animation, so they're posted as they are.
export const canEdit = (item) => !!item?.file && item.file.type !== 'image/gif';

// For pickers that keep the original file around: edit it again from the
// original, so repeated edits never lose quality.
export async function editPicked(item) {
  const r = await editImage(item.file, { sizes: true, initial: item.edit, title: 'Edit image' });
  return r ? { ...item, ...r, id: undefined } : item;
}
