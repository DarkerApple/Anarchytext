// Hash router with per-entry scroll restoration. Hash URLs keep GitHub Pages
// happy (no server rewrites needed) and work under a custom domain or /repo/.
import { useEffect, useReducer } from './lib.js';
import { closeAllLayers, layerDepth } from './ui.js';

const listeners = new Set();
const scrollMap = new Map();
let current = parse();
let sidSeq = Date.now();
let restoring = false;

function parse() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [pathPart, queryPart = ''] = raw.split('?');
  const path = ('/' + pathPart.replace(/^\/+/, '')).replace(/\/+$/, '') || '/';
  const query = Object.fromEntries(new URLSearchParams(queryPart));
  return { path, query, parts: path.split('/').filter(Boolean).map(decodeURIComponent), href: '#' + (path === '/' ? '/' : path) + (queryPart ? '?' + queryPart : '') };
}

export const route = () => current;

export function useRoute() {
  const [, force] = useReducer((x) => x + 1, 0);
  useEffect(() => { listeners.add(force); return () => listeners.delete(force); }, []);
  return current;
}

let currentDepth = -1;

function ensureSid() {
  const st = history.state || {};
  if (!st.sid) {
    const depth = st.depth != null ? st.depth : currentDepth + 1;
    history.replaceState({ ...st, sid: ++sidSeq, depth }, '');
    return { sid: history.state.sid, fresh: true, depth };
  }
  return { sid: st.sid, fresh: false, depth: st.depth || 0 };
}

let currentSid = null;

function onChange() {
  const next = parse();
  current = next;
  const { sid, fresh, depth } = ensureSid();
  currentSid = sid;
  currentDepth = depth;
  restoring = true;
  listeners.forEach((fn) => fn());
  // Let the new page render, then put the scroll where it belongs.
  requestAnimationFrame(() => {
    const saved = scrollMap.get(sid);
    if (!fresh && saved != null) window.scrollTo(0, saved);
    else window.scrollTo(0, 0);
    requestAnimationFrame(() => {
      const again = scrollMap.get(sid);
      if (!fresh && again != null && Math.abs(window.scrollY - again) > 2) window.scrollTo(0, again);
      restoring = false;
    });
  });
}

export function startRouter() {
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  const first = ensureSid();
  currentSid = first.sid;
  currentDepth = first.depth;
  window.addEventListener('hashchange', onChange);
  window.addEventListener('scroll', () => {
    if (!restoring && currentSid) scrollMap.set(currentSid, window.scrollY);
  }, { passive: true });
  // Intercept in-app links so open sheets/menus close cleanly first.
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest && e.target.closest('a[href^="#/"]');
    if (!a || a.target === '_blank') return;
    e.preventDefault();
    navigate(a.getAttribute('href'));
  });
}

let pendingNav = null;
export function navigate(to, { replace = false } = {}) {
  const href = to.startsWith('#') ? to : '#' + to;
  if (layerDepth() > 0) {
    pendingNav = { href, replace };
    closeAllLayers(() => {
      const p = pendingNav;
      pendingNav = null;
      if (p) go(p.href, p.replace);
    });
    return;
  }
  go(href, replace);
}

function go(href, replace) {
  if (href === location.hash || (href === '#/' && !location.hash)) {
    // Same page: scroll to top (feels like tapping a tab again).
    window.scrollTo({ top: 0, behavior: document.documentElement.dataset.motion === 'reduce' ? 'auto' : 'smooth' });
    return;
  }
  if (replace) {
    history.replaceState({ depth: currentDepth }, '', location.pathname + location.search + href);
    onChange();
  } else {
    location.hash = href;
  }
}

export function back(fallback = '#/') {
  // Only step back if the previous entry belongs to this app.
  if (currentDepth > 0) history.back();
  else navigate(fallback, { replace: true });
}

export function setQuery(patch, { replace = true } = {}) {
  const q = { ...current.query, ...patch };
  for (const k of Object.keys(q)) if (q[k] === '' || q[k] == null || q[k] === false) delete q[k];
  const qs = new URLSearchParams(q).toString();
  const href = '#' + current.path + (qs ? '?' + qs : '');
  if (replace) {
    history.replaceState({ ...(history.state || {}) }, '', location.pathname + location.search + href);
    current = parse();
    listeners.forEach((fn) => fn());
  } else {
    navigate(href);
  }
}

export const getScroll = (sid = currentSid) => scrollMap.get(sid);
export const currentKey = () => currentSid + ':' + current.path;
