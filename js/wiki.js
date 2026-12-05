// Wikipedia, read straight from its public API (which lets any site ask).
// Articles come as clean HTML: just the article, no menus. Used by Wander,
// the Wikipedia race.
import { getLang } from './i18n.js';

// The Wikipedias you can race on, and the one that matches your language.
export const WIKIS = ['en', 'ko', 'ja', 'zh', 'es', 'fr', 'de', 'pt', 'ru', 'id', 'vi'];
export const WIKI_NAMES = { en: 'English', ko: '한국어', ja: '日本語', zh: '中文', es: 'Español', fr: 'Français', de: 'Deutsch', pt: 'Português', ru: 'Русский', id: 'Bahasa Indonesia', vi: 'Tiếng Việt' };
const BY_LANG = { ko: 'ko', ja: 'ja', 'zh-CN': 'zh', 'zh-TW': 'zh', es: 'es', fr: 'fr', de: 'de', 'pt-BR': 'pt', ru: 'ru', id: 'id', vi: 'vi' };
export const wikiLang = () => BY_LANG[getLang()] || 'en';
export const articleUrl = (wiki, title) => `https://${wiki}.wikipedia.org/wiki/${encodeURIComponent(String(title).replace(/ /g, '_'))}`;
export const sameArticle = (a, b) => String(a || '').replace(/_/g, ' ').trim().toLowerCase() === String(b || '').replace(/_/g, ' ').trim().toLowerCase();

// Chinese Wikipedia shows in simplified or traditional characters, to match you.
const variant = (wiki) => (wiki !== 'zh' ? {} : { variant: getLang() === 'zh-TW' ? 'zh-tw' : 'zh-cn' });

async function api(wiki, params) {
  const u = new URL(`https://${wiki}.wikipedia.org/w/api.php`);
  for (const [k, v] of Object.entries({ ...params, format: 'json', formatversion: 2, origin: '*' })) u.searchParams.set(k, v);
  const quiet = 'Wikipedia didn’t answer. Try again in a moment.';
  let r;
  // Wikipedia asks apps calling it from the browser to say who they are.
  try { r = await fetch(u, { headers: { 'Api-User-Agent': 'Anarchytext-Wander/1.0 (https://anarchytext.com/games/surf)' } }); } catch { throw new Error(quiet); } // offline, or blocked
  if (!r.ok) throw new Error(quiet);
  return r.json();
}

// Keep a few of each so going back and forth doesn't ask again.
function memo(limit) {
  const m = new Map();
  return (key, make) => {
    if (m.has(key)) return m.get(key);
    const p = make();
    m.set(key, p);
    p.catch(() => m.delete(key));
    if (m.size > limit) m.delete(m.keys().next().value);
    return p;
  };
}
const articles = memo(40);
const spaces = memo(12);

// An article: its real title (after any redirect) and its HTML.
export function fetchArticle(wiki, title) {
  return articles(wiki + ':' + title + ':' + (variant(wiki).variant || ''), async () => {
    const j = await api(wiki, { action: 'parse', page: title, prop: 'text|displaytitle', redirects: 1, disableeditsection: 1, disabletoc: 1, disablelimitreport: 1, ...variant(wiki) });
    if (j.error) throw new Error(j.error.code === 'missingtitle' ? 'That article doesn’t exist' : 'That article didn’t load');
    return { title: j.parse.title, displayTitle: j.parse.displaytitle || j.parse.title, html: j.parse.text || '' };
  });
}

// The names of the non-article parts of a wiki (File:, Category:, Help:…,
// in its language), so links to them don't count as article links.
export function namespaces(wiki) {
  return spaces(wiki, async () => {
    const j = await api(wiki, { action: 'query', meta: 'siteinfo', siprop: 'namespaces|namespacealiases' });
    const set = new Set();
    for (const ns of Object.values(j.query?.namespaces || {})) {
      if (ns.id === 0) continue;
      if (ns.name) set.add(ns.name.toLowerCase());
      if (ns.canonical) set.add(ns.canonical.toLowerCase());
    }
    for (const a of j.query?.namespacealiases || []) if (a.id !== 0 && a.alias) set.add(a.alias.toLowerCase());
    return set;
  });
}

// The article a link goes to (null: not a link to another article).
export function linkTitle(href, ns) {
  const m = /^\/(?:wiki|zh(?:-[a-z]+)?)\/([^?#]+)/.exec(href || '');
  if (!m) return null;
  let title;
  try { title = decodeURIComponent(m[1]).replace(/_/g, ' ').trim(); } catch { return null; }
  const i = title.indexOf(':');
  if (i > 0 && ns.has(title.slice(0, i).trim().toLowerCase())) return null;
  return title || null;
}

// The article links in some article HTML.
export function articleLinks(html, ns) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const out = new Set();
  for (const a of doc.querySelectorAll('a[href]')) {
    const t = linkTitle(a.getAttribute('href'), ns);
    if (t) out.add(t);
  }
  return [...out];
}

const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

// Two random articles for a race: a well-known goal (the most read of a
// random batch) and a start with plenty of links. Tiny stubs and lists make
// poor races.
const views = (p) => Object.values(p.pageviews || {}).reduce((a, b) => a + (b || 0), 0);
export async function randomPair(wiki) {
  const j = await api(wiki, { action: 'query', generator: 'random', grnnamespace: 0, grnlimit: 40, prop: 'info|pageprops|pageviews', ppprop: 'disambiguation', pvipdays: 14 });
  const pages = (j.query?.pages || []).filter((p) => !p.missing && !p.pageprops && !/^(List|Lists) of /.test(p.title));
  if (pages.length < 2) throw new Error('Wikipedia didn’t answer. Try again in a moment.');
  const size = (p) => p.length || 0;
  const famous = [...pages].sort((a, b) => views(b) - views(a) || size(b) - size(a));
  const goal = shuffle(famous.slice(0, 3).filter((p) => size(p) >= 5000).concat())[0] || famous[0];
  const rest = pages.filter((p) => p !== goal).sort((a, b) => size(b) - size(a));
  const big = rest.filter((p) => size(p) >= 12000);
  const start = shuffle(big.length ? big : rest.slice(0, Math.max(1, Math.ceil(rest.length / 4))))[0];
  return [start.title, goal.title];
}

// The article someone means: the exact title (following redirects), or
// the best search match.
export async function findArticle(wiki, text) {
  const s = String(text || '').trim();
  if (!s) return null;
  const j = await api(wiki, { action: 'query', titles: s, redirects: 1, ...variant(wiki) });
  const p = j.query?.pages?.[0];
  if (p && !p.missing && !p.invalid && p.ns === 0) return p.title;
  const k = await api(wiki, { action: 'query', list: 'search', srsearch: s, srnamespace: 0, srlimit: 1 });
  return k.query?.search?.[0]?.title || null;
}

// Titles that start with what someone's typing.
export async function suggest(wiki, text) {
  const s = String(text || '').trim();
  if (s.length < 2) return [];
  const j = await api(wiki, { action: 'opensearch', search: s, namespace: 0, limit: 6, ...variant(wiki) });
  return Array.isArray(j?.[1]) ? j[1] : [];
}

// A couple of sentences about an article.
export async function summary(wiki, title) {
  const j = await api(wiki, { action: 'query', titles: title, redirects: 1, prop: 'extracts', exintro: 1, explaintext: 1, exsentences: 3, ...variant(wiki) });
  return j.query?.pages?.[0]?.extract || '';
}
