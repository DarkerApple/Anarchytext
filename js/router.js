// Router with real addresses (anarchytext.com/b/lounge/12, no "#") and
// per-entry scroll restoration. GitHub Pages serves the app shell for any
// address (404.html is the same page), so a link opens straight away — no
// redirect page. Old "#/…" links still work: they're shown at their real
// address on arrival.
//
// Routes are written as "/u/mochi" in code (or "#/u/mochi" in old code);
// links in markup use base-relative hrefs ("u/mochi"), which the <base> tag
// in index.html points at the right place, on a domain or under /repo/.
import { useEffect, useReducer } from './lib.js';
import { closeAllLayers, layerDepth } from './ui.js';
import { APP_BASE } from './utils.js';

// Where the app lives: "/" on its own domain, "/<repo>/" on github.io.
export const BASE = APP_BASE;
// Flags that stay in the address on every page (e.g. ?demo for the offline demo).
const STICKY = ['demo'];

// "#/u/x", "/u/x", "u/x", "./" -> "/u/x"
export function appPath(to) {
  let h = String(to || '').replace(/^#/, '').replace(/^\.\//, '');
  if (!h.startsWith('/')) h = '/' + h;
  return h;
}

// App path -> address bar URL (keeps sticky flags).
export function toUrl(href) {
  const [p, q = ''] = appPath(href).split('?');
  const params = new URLSearchParams(q);
  const here = new URLSearchParams(location.search);
  const sticky = STICKY.filter((k) => here.has(k) && !params.has(k));
  const qs = [params.toString(), ...sticky].filter(Boolean).join('&');
  return BASE + p.replace(/^\/+/, '') + (qs ? '?' + qs : '');
}

// A full, shareable link to a page: siteLink('/b/lounge/12').
export const siteLink = (href) => location.origin + BASE + appPath(href).replace(/^\/+/, '');

// Arriving on an old "#/route" link: show it at its real address instead.
function upgradeHashUrl() {
  if (!/^#\/./.test(location.hash) && location.hash !== '#/') return false;
  const route = location.hash.slice(1);
  const [p, q = ''] = route.split('?');
  const params = new URLSearchParams(q);
  for (const [k, v] of new URLSearchParams(location.search)) if (!params.has(k)) params.set(k, v);
  const qs = params.toString().replace(/=(&|$)/g, '$1'); // "demo=" -> "demo"
  history.replaceState(history.state, '', BASE + p.replace(/^\/+/, '') + (qs ? '?' + qs : ''));
  return true;
}
upgradeHashUrl();

const listeners = new Set();
const scrollMap = new Map();
let current = parse();
let sidSeq = Date.now();
let restoring = false;

function parse() {
  let p = location.pathname;
  p = p.startsWith(BASE) ? p.slice(BASE.length) : p.replace(/^\/+/, '');
  const path = ('/' + p).replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(location.search);
  for (const k of STICKY) params.delete(k);
  const query = Object.fromEntries(params);
  const qs = params.toString();
  let parts;
  try { parts = path.split('/').filter(Boolean).map(decodeURIComponent); } catch { parts = path.split('/').filter(Boolean); }
  return { path, query, parts, href: path + (qs ? '?' + qs : '') };
}

export const route = () => current;

export function useRoute() {
  const [, force] = useReducer((x) => x + 1, 0);
  const seen = current;
  useEffect(() => {
    listeners.add(force);
    if (current !== seen) force(); // the page changed before we started listening
    return () => listeners.delete(force);
  }, []);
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

// Is this a link to a page of the app (not a file, not another site)?
function appLink(a) {
  if (!a || a.target === '_blank' || a.hasAttribute('download')) return null;
  const raw = a.getAttribute('href');
  if (!raw || raw.startsWith('#') && !raw.startsWith('#/')) return null; // in-page anchors
  if (raw.startsWith('#/')) return raw.slice(1);
  let url;
  try { url = new URL(a.href); } catch { return null; }
  if (url.origin !== location.origin || !url.pathname.startsWith(BASE)) return null;
  const rest = url.pathname.slice(BASE.length);
  if (/\.[a-z0-9]{2,5}$/i.test(rest)) return null; // assets, files
  const params = new URLSearchParams(url.search);
  for (const k of STICKY) params.delete(k);
  const qs = params.toString();
  return '/' + rest + (qs ? '?' + qs : '');
}

export function startRouter() {
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  const first = ensureSid();
  currentSid = first.sid;
  currentDepth = first.depth;
  window.addEventListener('popstate', () => { upgradeHashUrl(); onChange(); });
  // Something (an old link, a test, a bookmarklet) set "#/route": go there for real.
  window.addEventListener('hashchange', () => { if (upgradeHashUrl()) onChange(); });
  window.addEventListener('scroll', () => {
    if (!restoring && currentSid) scrollMap.set(currentSid, window.scrollY);
  }, { passive: true });
  // In-app links change the page without reloading (and close open sheets first).
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const href = appLink(e.target.closest && e.target.closest('a[href]'));
    if (href == null) return;
    e.preventDefault();
    navigate(href);
  });
}

let pendingNav = null;
export function navigate(to, { replace = false } = {}) {
  const href = appPath(to);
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
  if (href === current.href) {
    // Same page: scroll to top (feels like tapping a tab again).
    window.scrollTo({ top: 0, behavior: document.documentElement.dataset.motion === 'reduce' ? 'auto' : 'smooth' });
    return;
  }
  if (replace) history.replaceState({ depth: currentDepth }, '', toUrl(href));
  else history.pushState({ depth: currentDepth + 1 }, '', toUrl(href));
  onChange();
}

export function back(fallback = '/') {
  // Only step back if the previous entry belongs to this app.
  if (currentDepth > 0) history.back();
  else navigate(fallback, { replace: true });
}

export function setQuery(patch, { replace = true } = {}) {
  const q = { ...current.query, ...patch };
  for (const k of Object.keys(q)) if (q[k] === '' || q[k] == null || q[k] === false) delete q[k];
  const qs = new URLSearchParams(q).toString();
  const href = current.path + (qs ? '?' + qs : '');
  if (replace) {
    history.replaceState({ ...(history.state || {}) }, '', toUrl(href));
    current = parse();
    listeners.forEach((fn) => fn());
  } else {
    navigate(href);
  }
}

export const getScroll = (sid = currentSid) => scrollMap.get(sid);
export const currentKey = () => currentSid + ':' + current.path;
