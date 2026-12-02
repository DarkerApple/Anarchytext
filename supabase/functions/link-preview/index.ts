// Link previews for posts: fetches a web page server-side (browsers can't,
// because of CORS), reads its title / description / picture, keeps the
// picture in our own `media` bucket, and caches the result in
// public.link_previews so each link is only fetched once.
//
// POST { url }  (signed-in users only; 60 new pages per hour each)
// -> { url, title, description, site_name, image: {src,w,h}|null, ok }
//
// Safety: only http(s) on the usual ports, never private / local addresses
// (checked again on every redirect), small size limits and short timeouts.
import { createClient } from 'npm:@supabase/supabase-js@2';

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

const FRESH_MS = 7 * 24 * 3600 * 1000;
const MAX_HTML = 768 * 1024;
const MAX_IMAGE = 4 * 1024 * 1024;
const TIMEOUT_MS = 7000;
const PER_HOUR = 60;
const UA = 'Mozilla/5.0 (compatible; AnarchytextBot/1.0; +https://anarchytext.com) facebookexternalhit/1.1';
const IMAGE_TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };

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
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Only web links');
  if (url.port && url.port !== '80' && url.port !== '443') throw new Error('Unusual port');
  if (url.username || url.password) throw new Error('No credentials in links');
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || !host.includes('.') && !isV6(host)) throw new Error('Private address');
  if (isV4(host)) { if (privateV4(host)) throw new Error('Private address'); return url; }
  if (isV6(host)) { if (privateV6(host)) throw new Error('Private address'); return url; }
  // Resolve the name and refuse anything that points inside a private network.
  let addrs: string[] = [];
  try {
    const [a, aaaa] = await Promise.all([
      Deno.resolveDns(host, 'A').catch(() => [] as string[]),
      Deno.resolveDns(host, 'AAAA').catch(() => [] as string[]),
    ]);
    addrs = [...a, ...aaaa];
  } catch { /* resolver unavailable: the host name checks above still apply */ return url; }
  if (!addrs.length) throw new Error('Unknown host');
  if (addrs.some((ip) => (isV4(ip) ? privateV4(ip) : privateV6(ip)))) throw new Error('Private address');
  return url;
}

// Fetches with manual redirects (each hop re-checked) and a byte limit.
async function fetchLimited(start: string, accept: string, maxBytes: number) {
  let url = await checkUrl(start);
  for (let hop = 0; hop < 5; hop++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(url, { redirect: 'manual', signal: ctrl.signal, headers: { 'User-Agent': UA, Accept: accept, 'Accept-Language': 'ko,en;q=0.8,*;q=0.5' } });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        await res.body?.cancel();
        if (!loc) throw new Error('Bad redirect');
        url = await checkUrl(new URL(loc, url).href);
        continue;
      }
      if (!res.ok || !res.body) throw new Error('HTTP ' + res.status);
      const declared = Number(res.headers.get('content-length') || 0);
      if (declared > maxBytes * 4) throw new Error('Too big');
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
      return { url, bytes, type: (res.headers.get('content-type') || '').toLowerCase(), complete: size <= maxBytes };
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error('Too many redirects');
}

// ------------------------------------------------------------------ parsing
function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => { try { return String.fromCodePoint(parseInt(h, 16)); } catch { return ''; } })
    .replace(/&#(\d+);/g, (_, d) => { try { return String.fromCodePoint(Number(d)); } catch { return ''; } })
    .replace(/&(amp|lt|gt|quot|apos|#39|nbsp);/g, (m) => ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'", '&#39;': "'", '&nbsp;': ' ' }[m] || m));
}
const clean = (s: string | undefined, max: number) => {
  if (!s) return null;
  const t = decodeEntities(s).replace(/\s+/g, ' ').trim();
  return t ? (t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t) : null;
};

function decodeHtml(bytes: Uint8Array, type: string): string {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 4096));
  const charset = (type.match(/charset=([\w-]+)/i) || head.match(/<meta[^>]+charset=["']?([\w-]+)/i) || [])[1] || 'utf-8';
  try { return new TextDecoder(charset.toLowerCase()).decode(bytes); } catch { return new TextDecoder().decode(bytes); }
}

function parsePage(html: string, base: URL) {
  const headEnd = html.search(/<\/head>/i);
  const head = headEnd > 0 ? html.slice(0, headEnd) : html.slice(0, 200000);
  const meta: Record<string, string> = {};
  for (const tag of head.match(/<meta\b[^>]*>/gi) || []) {
    const attr = (name: string) => (tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i')) || []).slice(1).find((x) => x != null);
    const key = (attr('property') || attr('name') || attr('itemprop') || '').toLowerCase();
    const content = attr('content');
    if (key && content != null && !(key in meta)) meta[key] = content;
  }
  const titleTag = (head.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1];
  const title = clean(meta['og:title'] || meta['twitter:title'] || titleTag, 200);
  const description = clean(meta['og:description'] || meta['twitter:description'] || meta['description'], 300);
  const site = clean(meta['og:site_name'] || meta['application-name'], 80) || base.hostname.replace(/^www\./, '');
  let image: string | null = null;
  const raw = meta['og:image:secure_url'] || meta['og:image'] || meta['og:image:url'] || meta['twitter:image'] || meta['twitter:image:src'];
  if (raw) { try { image = new URL(decodeEntities(raw.trim()), base).href; } catch { image = null; } }
  return { title, description, site, image };
}

// Width/height from the first bytes of an image (JPEG, PNG, GIF, WebP).
function imageSize(b: Uint8Array): { w: number; h: number } {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  try {
    if (b[0] === 0x89 && b[1] === 0x50) return { w: dv.getUint32(16), h: dv.getUint32(20) };
    if (b[0] === 0x47 && b[1] === 0x49) return { w: dv.getUint16(6, true), h: dv.getUint16(8, true) };
    if (b[0] === 0x52 && b[8] === 0x57) { // RIFF....WEBP
      const kind = String.fromCharCode(b[12], b[13], b[14], b[15]);
      if (kind === 'VP8X') return { w: 1 + (b[24] | b[25] << 8 | b[26] << 16), h: 1 + (b[27] | b[28] << 8 | b[29] << 16) };
      if (kind === 'VP8L') { const v = dv.getUint32(21, true); return { w: (v & 0x3fff) + 1, h: ((v >> 14) & 0x3fff) + 1 }; }
      if (kind === 'VP8 ') return { w: dv.getUint16(26, true) & 0x3fff, h: dv.getUint16(28, true) & 0x3fff };
    }
    if (b[0] === 0xff && b[1] === 0xd8) {
      let i = 2;
      while (i < b.length - 9) {
        if (b[i] !== 0xff) { i++; continue; }
        const m = b[i + 1];
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { w: dv.getUint16(i + 7), h: dv.getUint16(i + 5) };
        i += 2 + dv.getUint16(i + 2);
      }
    }
  } catch { /* unknown */ }
  return { w: 0, h: 0 };
}

async function storeImage(src: string) {
  try {
    const img = await fetchLimited(src, 'image/avif,image/webp,image/png,image/jpeg,image/gif;q=0.8', MAX_IMAGE);
    const type = img.type.split(';')[0].trim();
    const ext = IMAGE_TYPES[type];
    if (!ext || !img.complete || img.bytes.length < 200) return null;
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(src)))).map((x) => x.toString(16).padStart(2, '0')).join('').slice(0, 40);
    const path = `previews/${hash}.${ext}`;
    const { error } = await admin.storage.from('media').upload(path, img.bytes, { contentType: type, upsert: true, cacheControl: '604800' });
    if (error) return null;
    const { data } = admin.storage.from('media').getPublicUrl(path);
    return { src: data.publicUrl, ...imageSize(img.bytes) };
  } catch {
    return null;
  }
}

// --------------------------------------------------------------------- serve
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Use POST' }, 405);

  let url: string;
  try {
    const body = await req.json();
    const u = new URL(String(body?.url || '').trim());
    u.hash = '';
    url = u.href;
    if (url.length > 2048) throw new Error();
  } catch {
    return json({ error: 'That isn’t a link' }, 400);
  }

  const { data: cached } = await admin.from('link_previews').select('*').eq('url', url).maybeSingle();
  if (cached && Date.now() - Date.parse(cached.fetched_at) < FRESH_MS) return json(cached);

  // New pages are fetched for signed-in people only, with a gentle limit.
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const { data: who } = token ? await admin.auth.getUser(token) : { data: { user: null } };
  const user = who?.user;
  if (!user) return cached ? json(cached) : json({ error: 'Log in to load link previews' }, 401);
  const since = new Date(Date.now() - 3600 * 1000).toISOString();
  const { count } = await admin.from('link_previews').select('url', { count: 'exact', head: true }).eq('requested_by', user.id).gte('fetched_at', since);
  if ((count || 0) >= PER_HOUR) return cached ? json(cached) : json({ error: 'Too many new links — try again in a bit' }, 429);

  let row = { url, title: null as string | null, description: null as string | null, site_name: new URL(url).hostname.replace(/^www\./, ''), image: null as unknown, ok: false, requested_by: user.id, fetched_at: new Date().toISOString() };
  try {
    const page = await fetchLimited(url, 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5', MAX_HTML);
    if (/html|xml/.test(page.type)) {
      const info = parsePage(decodeHtml(page.bytes, page.type), page.url);
      row = { ...row, title: info.title, description: info.description, site_name: info.site, ok: !!(info.title || info.description || info.image) };
      if (info.image) row.image = await storeImage(info.image);
    } else if (IMAGE_TYPES[page.type.split(';')[0].trim()]) {
      // A direct link to a picture.
      row = { ...row, image: await storeImage(url), ok: true };
    }
  } catch (e) {
    console.log('preview failed', url, String(e));
  }
  const { data: saved } = await admin.from('link_previews').upsert(row).select().single();
  return json(saved || row);
});
