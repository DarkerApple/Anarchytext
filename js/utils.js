// Small, dependency-free helpers shared across the app.
import { t, locale, getLang } from './i18n.js';

export const MIN = 60 * 1000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;

export function uid(prefix = '') {
  const rand = crypto.getRandomValues
    ? Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 9)
    : Math.random().toString(36).slice(2, 11);
  return prefix + Date.now().toString(36).slice(-5) + rand;
}

export const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

export function debounce(fn, ms) {
  let t;
  const d = (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
  d.flush = (...args) => { clearTimeout(t); fn(...args); };
  d.cancel = () => clearTimeout(t);
  return d;
}

export function throttle(fn, ms) {
  let last = 0, t;
  return (...args) => {
    const now = Date.now();
    const run = () => { last = Date.now(); fn(...args); };
    if (now - last >= ms) run();
    else { clearTimeout(t); t = setTimeout(run, ms - (now - last)); }
  };
}

// Deterministic PRNG so seeded content and generated avatars are stable.
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

export const pick = (arr, rnd = Math.random) => arr[Math.floor(rnd() * arr.length)];

export function shuffle(arr, rnd = Math.random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// ---------- time & numbers ----------
// Formatting follows the selected language (Intl); English keeps the short
// "5m" / "Mar 3" style.
const fmtCache = new Map();
function fmt(kind, opts) {
  const key = locale() + '|' + kind;
  let f = fmtCache.get(key);
  if (!f) {
    try { f = kind === 'num' || kind === 'compact' || kind.startsWith('unit:') ? new Intl.NumberFormat(locale(), opts) : new Intl.DateTimeFormat(locale(), opts); }
    catch { f = kind === 'num' || kind === 'compact' || kind.startsWith('unit:') ? new Intl.NumberFormat('en-US', opts) : new Intl.DateTimeFormat('en-US', opts); }
    fmtCache.set(key, f);
  }
  return f;
}
const JA_UNITS = { minute: '分', hour: '時間', day: '日' };
const unit = (u, n) => (getLang() === 'ja' ? n + JA_UNITS[u] : fmt('unit:' + u, { style: 'unit', unit: u, unitDisplay: 'narrow' }).format(n));

export function timeAgo(ts, now = Date.now()) {
  const d = now - ts;
  if (d < 45 * 1000) return t('now');
  if (d < HOUR) return unit('minute', Math.max(1, Math.round(d / MIN)));
  if (d < DAY) return unit('hour', Math.floor(d / HOUR));
  if (d < 7 * DAY) return unit('day', Math.floor(d / DAY));
  const sameYear = new Date(ts).getFullYear() === new Date(now).getFullYear();
  return fmt(sameYear ? 'md' : 'ymd', sameYear ? { month: 'short', day: 'numeric' } : { year: 'numeric', month: 'short', day: 'numeric' }).format(ts);
}

export function fullDate(ts) {
  return fmt('time', { hour: 'numeric', minute: '2-digit' }).format(ts) + ' · ' + fmt('ymd', { year: 'numeric', month: 'short', day: 'numeric' }).format(ts);
}

// DC-style list date: time if today, MM.DD this year, YY.MM.DD otherwise.
export function boardDate(ts, now = Date.now()) {
  const d = new Date(ts), n = new Date(now);
  const p = (x) => String(x).padStart(2, '0');
  if (d.toDateString() === n.toDateString()) return `${p(d.getHours())}:${p(d.getMinutes())}`;
  if (d.getFullYear() === n.getFullYear()) return `${p(d.getMonth() + 1)}.${p(d.getDate())}`;
  return `${String(d.getFullYear()).slice(2)}.${p(d.getMonth() + 1)}.${p(d.getDate())}`;
}

export function monthYear(ts) {
  return fmt('my', { month: 'long', year: 'numeric' }).format(ts);
}

export function compact(n) {
  n = n || 0;
  if (n < 1000) return String(n);
  if (getLang() !== 'en') return fmt('compact', { notation: 'compact', maximumFractionDigits: 1, roundingMode: 'floor' }).format(n);
  if (n < 10000) return (Math.floor(n / 100) / 10).toFixed(1).replace(/\.0$/, '') + 'K';
  if (n < 1e6) return Math.floor(n / 1000) + 'K';
  return (Math.floor(n / 1e5) / 10).toFixed(1).replace(/\.0$/, '') + 'M';
}

export const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

// ---------- text ----------
export function slugify(s) {
  return s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);
}

export const HANDLE_RE = /^[a-z0-9_]{3,20}$/;

const TOKEN_RE = /(https?:\/\/[^\s<]+[^\s<.,:;"')\]!?])|(@[a-z0-9_]{3,20})|(#[\p{L}\p{N}_]{1,40})/giu;

// Splits text into typed segments; rendering is done by the RichText component
// so user content is never injected as HTML.
export function tokenize(text) {
  const out = [];
  let last = 0;
  text.replace(TOKEN_RE, (m, url, mention, tag, idx) => {
    if (idx > last) out.push({ t: 'text', v: text.slice(last, idx) });
    if (url) out.push({ t: 'url', v: url });
    else if (mention) out.push({ t: 'mention', v: mention.slice(1).toLowerCase() });
    else if (tag) out.push({ t: 'tag', v: tag.slice(1) });
    last = idx + m.length;
    return m;
  });
  if (last < text.length) out.push({ t: 'text', v: text.slice(last) });
  return out;
}

export function extractTags(text) {
  return [...new Set(tokenize(text).filter((s) => s.t === 'tag').map((s) => s.v.toLowerCase()))];
}

export function extractMentions(text) {
  return [...new Set(tokenize(text).filter((s) => s.t === 'mention').map((s) => s.v))];
}

export function normalizeTag(t) {
  return t.replace(/^#+/, '').trim().replace(/\s+/g, '_').replace(/[^\p{L}\p{N}_]/gu, '').slice(0, 30).toLowerCase();
}

export function prettyUrl(u) {
  return u.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '').slice(0, 40);
}

export function safeUrl(u) {
  if (!u) return '';
  const v = u.trim();
  if (/^https?:\/\//i.test(v)) return v;
  if (/^[\w-]+(\.[\w-]+)+/.test(v)) return 'https://' + v;
  return '';
}

export function graphemeLength(s) {
  if (typeof Intl !== 'undefined' && Intl.Segmenter) {
    let n = 0;
    for (const _ of new Intl.Segmenter().segment(s)) n++;
    return n;
  }
  return Array.from(s).length;
}

// ---------- colour ----------
export function hexToRgb(hex) {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export const rgbToHex = (r, g, b) => '#' + [r, g, b].map((x) => clamp(Math.round(x), 0, 255).toString(16).padStart(2, '0')).join('');

export function mix(a, b, t) {
  const A = hexToRgb(a), B = hexToRgb(b);
  return rgbToHex(A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t);
}

export function luminance(hex) {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a, b) {
  const la = luminance(a), lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

// Darken/lighten `fg` toward black/white until it reaches `target` contrast on `bg`.
export function ensureContrast(fg, bg, target = 4.5) {
  if (contrast(fg, bg) >= target) return fg;
  const toward = luminance(bg) > 0.4 ? '#000000' : '#ffffff';
  for (let t = 0.05; t <= 1; t += 0.05) {
    const c = mix(fg, toward, t);
    if (contrast(c, bg) >= target) return c;
  }
  return toward;
}

export const isHex = (s) => /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(s || '');

// ---------- files & images ----------
export function readFileAsDataURL(file) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = () => rej(r.error);
    r.readAsDataURL(file);
  });
}

export function loadImage(src) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error('Could not read that image'));
    img.src = src;
  });
}

// Shrinks photos so they fit comfortably in browser storage.
export async function compressImage(file, { max = 1600, quality = 0.82 } = {}) {
  if (!file.type.startsWith('image/')) throw new Error('That file is not an image');
  const dataUrl = await readFileAsDataURL(file);
  // Keep small GIFs untouched so they stay animated.
  if (file.type === 'image/gif' && file.size < 2.5 * 1024 * 1024) {
    const img = await loadImage(dataUrl);
    return { src: dataUrl, w: img.naturalWidth, h: img.naturalHeight };
  }
  const img = await loadImage(dataUrl);
  let { naturalWidth: w, naturalHeight: h } = img;
  const scale = Math.min(1, max / Math.max(w, h));
  w = Math.round(w * scale); h = Math.round(h * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  const keepAlpha = file.type === 'image/png' && file.size < 600 * 1024;
  if (!keepAlpha) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); }
  ctx.drawImage(img, 0, 0, w, h);
  const src = canvas.toDataURL(keepAlpha ? 'image/png' : 'image/jpeg', quality);
  return { src, w, h };
}

export function downloadText(filename, text, type = 'application/json') {
  const blob = new Blob([text], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { /* ignore */ }
    ta.remove();
    return ok;
  }
}

export const isTypingTarget = (el) => !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

export const prefersReducedMotion = () => document.documentElement.dataset.motion === 'reduce';

export function haptic(ms = 8) {
  try { if (navigator.vibrate && !prefersReducedMotion()) navigator.vibrate(ms); } catch { /* not supported */ }
}

// A full, shareable link to a page of the app: siteUrl('b/lounge/12').
// Resolves against the <base> tag, so it works on a domain or under /repo/.
export function siteUrl(path = '') {
  const rel = String(path).replace(/^#?\/?/, '').replace(/^\.\//, '');
  return new URL(rel, document.baseURI).href;
}

// Where the app lives ("/" or "/<repo>/"), from the <base> tag.
export const APP_BASE = (() => { try { return new URL(document.baseURI).pathname.replace(/[^/]*$/, '') || '/'; } catch { return '/'; } })();

// "https://anarchytext.com/b/lounge/12" -> "/b/lounge/12" when a link points
// at this site (old "#/…" links too); null for other sites and the front page.
export function internalPath(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  const host = (h) => h.replace(/^www\./, '');
  if (host(u.host) !== host(location.host)) return null;
  if (/^#\/./.test(u.hash)) return u.hash.slice(1).split('?')[0];
  if (!u.pathname.startsWith(APP_BASE)) return null;
  const p = '/' + u.pathname.slice(APP_BASE.length).replace(/\/+$/, '');
  return p === '/' || /\.[a-z0-9]{2,5}$/i.test(p) ? null : p;
}
