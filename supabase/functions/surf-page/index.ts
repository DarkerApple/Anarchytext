// Web Surfing: the page a room is on, for the people in that room.
//
// POST { room } -> { ok: true, target, url, title, html } | { ok: false, error }
//
// It only ever serves the page the room is on right now (the driver opens
// pages with the surf_go database function), and only to people in the room.
// The page is fetched here (browsers can't read other sites), stripped of
// scripts, frames, forms that post, and anything else that runs code, and
// sent back as one HTML document. The app shows it in a sandboxed frame with
// scripts off, and catches clicks itself so the whole room follows the driver.
//
// "search:<lang>:<words>" pages are a list of Wikipedia articles in that
// language (Wikipedia allows this; most search engines don't).
//
// Safety: only http(s) on the usual ports, never private / local addresses
// (checked again on every redirect), size limits and short timeouts.
// Pages are cached for 10 minutes.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { parseHTML } from 'npm:linkedom@0.18.9';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
function serviceKey(): string {
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (legacy) return legacy;
  const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}');
  return keys.default || Object.values(keys)[0] as string;
}
const admin = createClient(SUPABASE_URL, serviceKey(), { auth: { persistSession: false, autoRefreshToken: false } });

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const FRESH_MS = 10 * 60 * 1000;
const MAX_HTML = 2 * 1024 * 1024;
const TIMEOUT_MS = 9000;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const BOT_UA = 'AnarchytextBot/1.0 (https://anarchytext.com; shared browsing)';
const WIKI_LANGS = new Set(['en', 'ko', 'ja', 'zh', 'es', 'fr', 'de', 'pt', 'ru', 'id', 'vi']);

// ------------------------------------------------------------- network safety
function privateV4(ip: string): boolean {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = p;
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19));
}
function privateV6(ip: string): boolean {
  const s = ip.toLowerCase().replace(/^\[|\]$/g, '');
  if (s === '::' || s === '::1') return true;
  const mapped = s.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return privateV4(mapped[1]);
  return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(s);
}
const isV4 = (h: string) => /^\d+\.\d+\.\d+\.\d+$/.test(h);
const isV6 = (h: string) => h.includes(':');

async function checkUrl(raw: string): Promise<URL> {
  const url = new URL(raw);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Only web pages');
  if (url.port && url.port !== '80' && url.port !== '443') throw new Error('Unusual port');
  if (url.username || url.password) throw new Error('No passwords in links');
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || !host.includes('.') && !isV6(host)) throw new Error('Private address');
  if (isV4(host)) { if (privateV4(host)) throw new Error('Private address'); return url; }
  if (isV6(host)) { if (privateV6(host)) throw new Error('Private address'); return url; }
  let addrs: string[] = [];
  try {
    const [a, aaaa] = await Promise.all([
      Deno.resolveDns(host, 'A').catch(() => [] as string[]),
      Deno.resolveDns(host, 'AAAA').catch(() => [] as string[]),
    ]);
    addrs = [...a, ...aaaa];
  } catch { return url; }
  if (!addrs.length) throw new Error('That site can’t be found');
  if (addrs.some((ip) => (isV4(ip) ? privateV4(ip) : privateV6(ip)))) throw new Error('Private address');
  return url;
}

async function fetchLimited(start: string, accept: string, maxBytes: number, ua = UA) {
  let url = await checkUrl(start);
  for (let hop = 0; hop < 6; hop++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(url, { redirect: 'manual', signal: ctrl.signal, headers: { 'User-Agent': ua, Accept: accept, 'Accept-Language': 'en,ko;q=0.8,*;q=0.5' } });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        await res.body?.cancel();
        if (!loc) throw new Error('Bad redirect');
        url = await checkUrl(new URL(loc, url).href);
        continue;
      }
      if (!res.body) throw new Error('Empty page');
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      while (size < maxBytes) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        size += value.length;
      }
      reader.cancel().catch(() => {});
      const bytes = new Uint8Array(Math.min(size, maxBytes));
      let off = 0;
      for (const c of chunks) { const part = c.subarray(0, bytes.length - off); bytes.set(part, off); off += part.length; if (off >= bytes.length) break; }
      return { url, status: res.status, bytes, type: (res.headers.get('content-type') || '').toLowerCase() };
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error('Too many redirects');
}

function decodeHtml(bytes: Uint8Array, type: string): string {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 4096));
  const charset = (type.match(/charset=([\w-]+)/i) || head.match(/<meta[^>]+charset=["']?([\w-]+)/i) || [])[1] || 'utf-8';
  try { return new TextDecoder(charset.toLowerCase()).decode(bytes); } catch { return new TextDecoder().decode(bytes); }
}

// ------------------------------------------------------------------ cleaning
const esc = (s: string) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const DROP = 'script, iframe, frame, frameset, object, embed, applet, base, portal, template, meta[http-equiv], dialog, animate, set, animatemotion, animatetransform';
const URL_ATTRS = ['href', 'src', 'action', 'poster', 'background', 'cite', 'data', 'xlink:href', 'longdesc', 'manifest', 'icon'];
const HEAD = (base: string) => `<meta charset="utf-8"><base href="${esc(base)}">`
  + `<meta name="referrer" content="no-referrer">`
  + `<meta http-equiv="Content-Security-Policy" content="script-src 'none'; object-src 'none'; frame-src 'none'; child-src 'none'; worker-src 'none'; form-action 'none'">`
  + `<style>img,video,svg{max-width:100%;height:auto}</style>`;

function absolute(v: string, base: URL, img = false): string | null {
  const s = v.trim();
  if (!s) return null;
  if (img && /^data:image\/(png|jpe?g|gif|webp|svg\+xml);/i.test(s)) return s;
  if (s.startsWith('#')) return new URL(s, base).href;
  try {
    const u = new URL(s, base);
    if (u.protocol === 'http:' || u.protocol === 'https:' || (!img && u.protocol === 'mailto:')) return u.href;
  } catch { /* not a link */ }
  return null;
}
function absoluteSrcset(v: string, base: URL): string {
  return v.split(',').map((part) => {
    const [u, ...rest] = part.trim().split(/\s+/);
    const a = u ? absolute(u, base, true) : null;
    return a ? [a, ...rest].join(' ') : '';
  }).filter(Boolean).join(', ');
}

function cleanPage(raw: string, pageUrl: URL): { title: string; html: string } {
  const { document } = parseHTML(raw);
  // Content of <noscript> shows, since scripts are off (lazy pictures often live there).
  for (const ns of [...document.querySelectorAll('noscript')]) {
    const tmp = document.createElement('div');
    tmp.innerHTML = ns.textContent && !ns.children.length ? ns.textContent : ns.innerHTML;
    ns.replaceWith(...tmp.childNodes);
  }
  for (const el of [...document.querySelectorAll(DROP)]) el.remove();
  for (const el of [...document.querySelectorAll('link')]) {
    const rel = (el.getAttribute('rel') || '').toLowerCase();
    if (!/\bstylesheet\b/.test(rel) || /\balternate\b/.test(rel)) el.remove();
  }
  for (const el of [...document.querySelectorAll('*')]) {
    for (const a of [...el.attributes]) {
      const n = a.name.toLowerCase();
      if (n.startsWith('on') || n === 'srcdoc' || n === 'formaction' || n === 'ping' || n === 'nonce' || n === 'integrity' || n === 'autofocus' || n === 'http-equiv') { el.removeAttribute(a.name); continue; }
      if (/^\s*(javascript|vbscript|data:text)/i.test(a.value) && n !== 'src') { el.removeAttribute(a.name); continue; }
    }
    const tag = el.tagName.toLowerCase();
    // Pictures that only load with a script.
    if (tag === 'img' || tag === 'source') {
      const lazy = el.getAttribute('data-src') || el.getAttribute('data-lazy-src') || el.getAttribute('data-original') || el.getAttribute('data-url');
      const src = el.getAttribute('src') || '';
      if (lazy && (!src || src.startsWith('data:'))) el.setAttribute('src', lazy);
      const lazySet = el.getAttribute('data-srcset') || el.getAttribute('data-lazy-srcset');
      if (lazySet && !el.getAttribute('srcset')) el.setAttribute('srcset', lazySet);
    }
    for (const n of URL_ATTRS) {
      const v = el.getAttribute(n);
      if (v == null) continue;
      const a = absolute(v, pageUrl, n === 'src' || n === 'poster' || n === 'background');
      if (a) el.setAttribute(n, a); else el.removeAttribute(n);
    }
    const ss = el.getAttribute('srcset');
    if (ss != null) { const v = absoluteSrcset(ss, pageUrl); if (v) el.setAttribute('srcset', v); else el.removeAttribute('srcset'); }
    if (tag === 'form') { el.setAttribute('method', (el.getAttribute('method') || 'get').toLowerCase() === 'post' ? 'post' : 'get'); if (!el.getAttribute('action')) el.setAttribute('action', pageUrl.href); }
    if (tag === 'a') el.removeAttribute('target');
    if (tag === 'video' || tag === 'audio') { el.setAttribute('controls', ''); el.removeAttribute('autoplay'); }
  }
  const title = (document.title || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  let head = document.head;
  if (!head) { head = document.createElement('head'); document.documentElement.prepend(head); }
  head.insertAdjacentHTML('afterbegin', HEAD(pageUrl.href));
  return { title, html: '<!doctype html>' + document.documentElement.outerHTML };
}

// A plain page of our own (pictures, files, errors, search results).
const shell = (title: string, base: string, body: string) => `<!doctype html><html><head>${HEAD(base)}<title>${esc(title)}</title>
<style>body{font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;margin:0;padding:24px;color:#1f1f23;background:#fff}
a{color:#1a5fd0}h1{font-size:1.4rem;margin:0 0 16px}.r{margin:0 0 18px}.r a{font-size:1.08rem;font-weight:600;text-decoration:none}
.r a:hover{text-decoration:underline}.r p{margin:4px 0 0;color:#55555c;font-size:.94rem}.u{color:#2e7d32;font-size:.82rem}
.c{display:grid;place-items:center;min-height:70vh;text-align:center}.m{color:#55555c}img.full{max-width:100%;max-height:85vh;display:block;margin:auto}
.searchmatch{font-weight:700;color:#1f1f23}</style></head><body>${body}</body></html>`;

async function searchPage(lang: string, q: string): Promise<{ title: string; html: string; url: string }> {
  const wiki = WIKI_LANGS.has(lang) ? lang : 'en';
  const api = new URL(`https://${wiki}.wikipedia.org/w/api.php`);
  for (const [k, v] of Object.entries({ action: 'query', list: 'search', srsearch: q, srlimit: '20', srprop: 'snippet', format: 'json', utf8: '1' })) api.searchParams.set(k, v);
  const res = await fetchLimited(api.href, 'application/json', 512 * 1024, BOT_UA);
  const data = JSON.parse(new TextDecoder().decode(res.bytes));
  const hits = data?.query?.search || [];
  const base = `https://${wiki}.wikipedia.org/`;
  const items = hits.map((h: any) => {
    const link = `${base}wiki/${encodeURIComponent(String(h.title).replace(/ /g, '_'))}`;
    // Snippets come with <span class="searchmatch"> only; anything else is dropped.
    const snip = String(h.snippet || '').replace(/<(?!\/?span( class="searchmatch")?>)[^>]*>/g, '');
    return `<div class="r"><a href="${esc(link)}">${esc(h.title)}</a><div class="u">${esc(wiki)}.wikipedia.org</div><p>${snip}</p></div>`;
  }).join('');
  const title = `${q} – Wikipedia search`;
  const body = `<h1>${esc(q)}</h1>${items || '<p class="m">Nothing found. Try other words, or type a web address.</p>'}`;
  return { title, html: shell(title, base, body), url: `${base}w/index.php?search=${encodeURIComponent(q)}` };
}

async function webPage(raw: string): Promise<{ title: string; html: string; url: string }> {
  const res = await fetchLimited(raw, 'text/html,application/xhtml+xml,*/*;q=0.8', MAX_HTML);
  const url = res.url.href;
  const type = res.type;
  if (/^image\/(png|jpe?g|gif|webp|svg\+xml|avif)/.test(type)) {
    return { url, title: url.split('/').pop() || url, html: shell(url, url, `<img class="full" src="${esc(url)}" alt="">`) };
  }
  if (/^(video|audio)\//.test(type)) {
    const tag = type.startsWith('video') ? 'video' : 'audio';
    return { url, title: url.split('/').pop() || url, html: shell(url, url, `<div class="c"><${tag} controls src="${esc(url)}" style="max-width:100%"></${tag}></div>`) };
  }
  if (type.startsWith('text/plain')) {
    const text = decodeHtml(res.bytes, type);
    return { url, title: url.split('/').pop() || url, html: shell(url, url, `<pre style="white-space:pre-wrap;font:14px/1.5 ui-monospace,monospace">${esc(text)}</pre>`) };
  }
  if (!/html|xml/.test(type) && type) {
    const host = new URL(url).hostname;
    return { url, title: host, html: shell(host, url, `<div class="c"><div><h1>This file can’t be shown here</h1><p class="m">${esc(type.split(';')[0])}</p><p><a href="${esc(url)}">${esc(url)}</a></p></div></div>`) };
  }
  const page = cleanPage(decodeHtml(res.bytes, type), res.url);
  if (res.status >= 400 && !page.title) page.title = `Error ${res.status}`;
  return { url, ...page };
}

// --------------------------------------------------------------------- serve
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ ok: false, error: 'Use POST' }, 405);
  let body: any;
  try { body = await req.json(); } catch { return json({ ok: false, error: 'Bad request' }, 400); }
  const roomId = String(body?.room || '');
  if (!/^[0-9a-f-]{36}$/i.test(roomId)) return json({ ok: false, error: 'Bad request' }, 400);

  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const { data: who } = token ? await admin.auth.getUser(token) : { data: { user: null } };
  const user = who?.user;
  if (!user) return json({ ok: false, error: 'Log in first' }, 401);

  const { data: room } = await admin.from('surf_rooms').select('id, page_url, page_title, ended_at').eq('id', roomId).maybeSingle();
  if (!room || room.ended_at) return json({ ok: false, error: 'This room has closed' }, 404);
  const { data: member } = await admin.from('surf_members').select('user_id').eq('room_id', roomId).eq('user_id', user.id).maybeSingle();
  if (!member) return json({ ok: false, error: 'Join the room first' }, 403);
  const target = room.page_url as string | null;
  if (!target) return json({ ok: true, target: null, url: null, title: '', html: null });

  // A "random page" link lands somewhere different every time: fetch it once
  // for the room, then point the room at where it landed.
  const random = /Special:Random|\/random\b/i.test(target);
  const key = random ? `random:${roomId}:${target}` : target;
  const { data: cached } = await admin.from('surf_cache').select('final_url, title, html, fetched_at').eq('url', key).maybeSingle();
  let page: { url: string; title: string; html: string };
  if (cached && Date.now() - Date.parse(cached.fetched_at) < (random ? 30000 : FRESH_MS)) {
    page = { url: cached.final_url, title: cached.title || '', html: cached.html };
  } else {
    try {
      const m = target.match(/^search:([a-z-]{2,10}):(.+)$/);
      page = m ? await searchPage(m[1], m[2].slice(0, 200)) : await webPage(target);
    } catch (e) {
      console.log('surf fetch failed', target, String(e));
      const msg = /Private address|Unusual port|Only web pages|passwords/.test(String(e)) ? 'That address can’t be opened here' : /can’t be found/.test(String(e)) ? 'That site can’t be found' : 'That page didn’t load';
      return json({ ok: false, error: msg });
    }
    await admin.from('surf_cache').upsert({ url: key, final_url: page.url, title: page.title, html: page.html, fetched_at: new Date().toISOString() });
    if (random && page.url !== target) {
      await admin.from('surf_cache').upsert({ url: page.url, final_url: page.url, title: page.title, html: page.html, fetched_at: new Date().toISOString() });
      await admin.from('surf_rooms').update({ page_url: page.url, page_title: page.title }).eq('id', roomId).eq('page_url', target);
      const { data: v } = await admin.from('surf_visits').select('id').eq('room_id', roomId).eq('url', target).order('at', { ascending: false }).limit(1).maybeSingle();
      if (v) await admin.from('surf_visits').update({ url: page.url, title: page.title }).eq('id', v.id);
    }
    if (Math.random() < 0.05) await admin.from('surf_cache').delete().lt('fetched_at', new Date(Date.now() - 3600 * 1000).toISOString());
  }
  // The page's own title, if the driver typed an address.
  if (!room.page_title && page.title) {
    await admin.from('surf_rooms').update({ page_title: page.title }).eq('id', roomId).eq('page_url', target);
    const { data: v } = await admin.from('surf_visits').select('id').eq('room_id', roomId).eq('url', target).order('at', { ascending: false }).limit(1).maybeSingle();
    if (v) await admin.from('surf_visits').update({ title: page.title }).eq('id', v.id).or('title.is.null,title.eq.');
  }
  // `target` is the address asked for, so the app can tell if the room has moved on.
  return json({ ok: true, target: random && page.url !== target ? page.url : target, url: page.url, title: page.title, html: page.html });
});
