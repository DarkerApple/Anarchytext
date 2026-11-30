// Language support. The English text in the code is the key, and each file in
// js/locales maps it to another language. Those files load on demand, so
// English visitors download nothing extra.
//
// Fixed labels in templates are translated automatically (see lib.js).
// Sentences with values in them use t('… {name} …', { name }), or tx() in
// lib.js when a value is markup.

const KEY = 'anarchytext:lang';

// Native names, so people can find their language whatever is selected now.
export const LANGUAGES = [
  { code: 'en', name: 'English' },
  { code: 'ko', name: '한국어', en: 'Korean' },
  { code: 'ja', name: '日本語', en: 'Japanese' },
  { code: 'zh-CN', name: '简体中文', en: 'Chinese (Simplified)' },
  { code: 'zh-TW', name: '繁體中文', en: 'Chinese (Traditional)' },
  { code: 'es', name: 'Español', en: 'Spanish' },
  { code: 'fr', name: 'Français', en: 'French' },
  { code: 'de', name: 'Deutsch', en: 'German' },
  { code: 'pt-BR', name: 'Português (Brasil)', en: 'Portuguese' },
  { code: 'ru', name: 'Русский', en: 'Russian' },
  { code: 'id', name: 'Bahasa Indonesia', en: 'Indonesian' },
  { code: 'vi', name: 'Tiếng Việt', en: 'Vietnamese' },
];
const CODES = new Set(LANGUAGES.map((l) => l.code));

// Best match for a browser language tag such as "ko-KR" or "zh-Hant-HK".
export function matchLanguage(tag) {
  if (!tag) return null;
  const t = String(tag).toLowerCase();
  if (t.startsWith('zh')) return /hant|tw|hk|mo/.test(t) ? 'zh-TW' : 'zh-CN';
  if (t.startsWith('pt')) return 'pt-BR';
  const base = t.split('-')[0];
  return CODES.has(base) ? base : null;
}

export function deviceLanguage() {
  const list = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language];
  for (const tag of list) { const m = matchLanguage(tag); if (m) return m; }
  return 'en';
}

function savedPref() {
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'auto' || CODES.has(v)) return v;
  } catch { /* storage blocked */ }
  return 'auto';
}

let pref = savedPref();
let lang = 'en';
let dict = null;
const cache = { en: null };
const listeners = new Set();

export const getLangPref = () => pref;
export const getLang = () => lang;
export const hasDict = () => dict !== null;
// Locale for Intl formatters.
export const locale = () => (lang === 'en' ? 'en-US' : lang);
export function onLangChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

async function load(code) {
  if (code in cache) return cache[code];
  try {
    const mod = await import(`./locales/${code}.js`);
    cache[code] = mod.default || null;
  } catch (e) {
    console.warn('Could not load language', code, e);
    cache[code] = null;
  }
  return cache[code];
}

async function apply(code) {
  const d = await load(code);
  // If the file failed to load, stay readable in English.
  lang = d || code === 'en' ? code : 'en';
  dict = lang === 'en' ? null : d;
  document.documentElement.lang = lang;
}

// Called once before the first render.
export async function initLanguage() {
  await apply(pref === 'auto' ? deviceLanguage() : pref);
}

export async function setLanguage(next) {
  if (next !== 'auto' && !CODES.has(next)) return;
  pref = next;
  try { localStorage.setItem(KEY, next); } catch { /* ignore */ }
  const before = lang;
  await apply(next === 'auto' ? deviceLanguage() : next);
  if (lang !== before) listeners.forEach((fn) => fn(lang));
}

const fill = (s, vars) => (vars ? s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null ? String(vars[k]) : m)) : s);

export function t(s, vars) {
  const v = dict && dict[s];
  return fill(v !== undefined && v !== null ? v : s, vars);
}

// Exact-match lookup for template text. Surrounding spaces are kept, and line
// breaks inside a template are treated as single spaces.
export function tr(s) {
  if (!dict) return s;
  const hit = dict[s];
  if (hit !== undefined) return hit;
  const k = s.replace(/\s+/g, ' ').trim();
  const v = k && k !== s ? dict[k] : undefined;
  if (v === undefined) {
    // Debug aid: set window.__i18nMiss = new Set() to collect untranslated text.
    if (window.__i18nMiss && /[A-Za-z]{2}/.test(k)) window.__i18nMiss.add(k);
    return s;
  }
  const lead = /^\s/.test(s) ? ' ' : '';
  const trail = /\s$/.test(s) ? ' ' : '';
  return lead + v + trail;
}
