// Overlay manager: modals, sheets, menus, lightbox and toasts.
// Every overlay is a "layer" with its own history entry, so the browser/phone
// back button closes it instead of leaving the page.
import { useEffect, useReducer } from './lib.js';
import { uid, copyText, siteUrl } from './utils.js';

export const ui = { layers: [], toasts: [], exiting: [] };
const listeners = new Set();
const emit = () => listeners.forEach((fn) => fn());

export function useUI() {
  const [, force] = useReducer((x) => x + 1, 0);
  useEffect(() => { listeners.add(force); return () => listeners.delete(force); }, []);
  return ui;
}

export const layerDepth = () => ui.layers.length;

let popping = 0;
let afterPop = [];

window.addEventListener('popstate', (e) => {
  const depth = (e.state && e.state.layer) || 0;
  let changed = false;
  while (ui.layers.length > depth) {
    const l = ui.layers.pop();
    l.onClose && l.onClose();
    retire(l);
    changed = true;
  }
  if (popping > 0) popping = Math.max(0, popping - 1);
  if (changed) { syncBodyLock(); emit(); }
  if (popping === 0 && afterPop.length) {
    const cbs = afterPop; afterPop = [];
    cbs.forEach((cb) => cb());
  }
});

// Keep closed layers around briefly so they can animate out.
function retire(l) {
  l.closing = true;
  ui.exiting.push(l);
  setTimeout(() => { ui.exiting = ui.exiting.filter((x) => x !== l); emit(); }, 200);
}

function syncBodyLock() {
  const lock = ui.layers.some((l) => l.kind !== 'menu');
  const root = document.documentElement;
  if (lock && !root.classList.contains('scroll-locked')) {
    const sbw = window.innerWidth - root.clientWidth;
    root.style.setProperty('--sbw', sbw + 'px');
    root.classList.add('scroll-locked');
  } else if (!lock) {
    root.classList.remove('scroll-locked');
  }
}

function pushLayer(layer) {
  const id = uid('l');
  ui.layers.push({ id, ...layer });
  history.pushState({ ...(history.state || {}), layer: ui.layers.length }, '');
  syncBodyLock();
  emit();
  return id;
}

export function closeLayer(id) {
  const i = id ? ui.layers.findIndex((l) => l.id === id) : ui.layers.length - 1;
  if (i < 0 || ui.layers[i].closing) return;
  // Layers above it that are already closing have their own step back pending
  // (e.g. a confirm dialog that closes, then the sheet that opened it).
  let steps = 0;
  for (let j = i; j < ui.layers.length; j++) if (!ui.layers[j].closing) { ui.layers[j].closing = true; steps++; }
  popping++;
  history.go(-steps);
}

export function closeAllLayers(cb) {
  if (!ui.layers.length) { cb && cb(); return; }
  if (cb) afterPop.push(cb);
  if (ui.layers[0].closing) return;
  const steps = ui.layers.filter((l) => !l.closing).length;
  ui.layers.forEach((l) => { l.closing = true; });
  popping++;
  history.go(-steps);
}

// Close a layer without touching history (used when the page underneath is
// already navigating away on its own).
export function dropAllLayersSilently() {
  if (!ui.layers.length) return;
  ui.layers.forEach((l) => { l.onClose && l.onClose(); retire(l); });
  ui.layers = [];
  syncBodyLock();
  emit();
}

// ---- public helpers ----
export function openModal(Component, props = {}, opts = {}) {
  return pushLayer({ kind: 'modal', Component, props, size: opts.size || 'md', sheet: opts.sheet !== false, full: !!opts.full, label: opts.label || 'Dialog', onClose: opts.onClose });
}

export function openMenu(anchor, items, opts = {}) {
  const r = anchor.getBoundingClientRect();
  return pushLayer({ kind: 'menu', items, rect: { top: r.top, left: r.left, right: r.right, bottom: r.bottom, width: r.width }, align: opts.align || 'right', title: opts.title });
}

export function openLightbox(images, index = 0) {
  return pushLayer({ kind: 'lightbox', images, index });
}

export function openDrawer() {
  return pushLayer({ kind: 'drawer' });
}

export function confirmDialog({ title, body, confirm = 'Confirm', danger = false, cancel = 'Cancel' }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    const id = pushLayer({ kind: 'confirm', title, body, confirm, danger, cancel, onAnswer: (v) => { finish(v); closeLayer(id); }, onClose: () => finish(false) });
  });
}

let toastTimer = new Map();
export function toast(message, opts = {}) {
  const id = uid('t');
  const t = { id, message, icon: opts.icon, kind: opts.kind || 'info', action: opts.action, onAction: opts.onAction };
  // Keep at most two on screen; the oldest bows out early.
  const live = ui.toasts.filter((x) => !x.leaving);
  if (live.length >= 2) dismissToast(live[0].id);
  ui.toasts = [...ui.toasts, t];
  emit();
  const ms = opts.duration || (opts.action ? 4200 : 2400);
  toastTimer.set(id, setTimeout(() => dismissToast(id), ms));
  return id;
}

export function dismissToast(id) {
  clearTimeout(toastTimer.get(id));
  toastTimer.delete(id);
  const t = ui.toasts.find((x) => x.id === id);
  if (!t) return;
  t.leaving = true;
  emit();
  setTimeout(() => { ui.toasts = ui.toasts.filter((x) => x.id !== id); emit(); }, 220);
}

export function updateLayer(id, patch) {
  const l = ui.layers.find((x) => x.id === id);
  if (l) { Object.assign(l, patch); emit(); }
}

export function errorToast(e) {
  const msg = e && e.message ? e.message : String(e || 'Something went wrong');
  toast(msg, { kind: 'error', icon: 'alert' });
}

// Share a page to another app. On phones and tablets this opens the system
// share sheet (KakaoTalk, Messages, Discord…); elsewhere it copies the link.
// The shared address has its own preview (title, text, picture).
export async function shareLink(path, { title, text } = {}) {
  const url = siteUrl(path);
  const touch = window.matchMedia && matchMedia('(pointer: coarse)').matches;
  if (navigator.share && touch) {
    try { await navigator.share({ url, title, text }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
  }
  if (await copyText(url)) toast('Link copied', { icon: 'link' });
}
