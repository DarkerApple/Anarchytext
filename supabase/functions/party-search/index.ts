// Search for Watch Party: find something to play together.
//
//   POST { kind: 'youtube', q, music? } -> { ok: true, results: [{ url, title, by, thumb, duration, music }] }
//   POST { kind: 'web', q }             -> { ok: true, results: [{ url, title, by, thumb, description }] }
//   POST { kind: 'meta', url }          -> { ok: true, title, by, thumb, duration, music }   (a pasted YouTube link)
//
// `music` says whether a YouTube video is music: true / false when YouTube
// says (its Music category; needs the YouTube key), true for auto-generated
// "Artist - Topic" and VEVO channels, otherwise null (can't tell). With
// `music: true`, YouTube search only looks in the Music category.
//
// When no search service is set up for a kind: { ok: false, reason: 'not_configured' }
// (the app then offers to search on YouTube / the web in a new tab instead).
//
// Search services, as Edge Function secrets (Supabase dashboard → Edge Functions → Secrets):
//   YOUTUBE_API_KEY   YouTube Data API v3 key (Google Cloud console → APIs & Services)
//   BRAVE_SEARCH_KEY  Brave Search API key (web search; also finds YouTube videos when
//                     there's no YouTube key)
//
// Signed-in people only. Results are cached for a day; each person gets 60
// new searches an hour.
import { createClient } from 'npm:@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
function serviceKey(): string {
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (legacy) return legacy;
  const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}');
  return keys.default || Object.values(keys)[0] as string;
}
const admin = createClient(SUPABASE_URL, serviceKey(), { auth: { persistSession: false, autoRefreshToken: false } });
const YT_KEY = Deno.env.get('YOUTUBE_API_KEY') || '';
const BRAVE_KEY = Deno.env.get('BRAVE_SEARCH_KEY') || '';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const FRESH_MS = 24 * 3600 * 1000;
const PER_HOUR = 60;
const TIMEOUT_MS = 8000;

type Result = { url: string; title: string; by: string; thumb: string | null; duration?: number | null; music?: boolean | null; description?: string };

// ------------------------------------------------------------------ helpers
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function decode(s: unknown): string {
  return String(s ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
      if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m; }
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/\s+/g, ' ').trim();
}
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const https = (u: unknown) => (typeof u === 'string' && /^https:\/\//.test(u) && u.length <= 2000 ? u : null);

// "PT1H2M3S" -> 3723
function isoDuration(v: unknown): number | null {
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(String(v || ''));
  if (!m) return null;
  const s = (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0);
  return s > 0 ? s : null;
}
// "1:02:03" or "3:45" -> seconds
function clockDuration(v: unknown): number | null {
  const parts = String(v || '').split(':').map(Number);
  if (!parts.length || parts.some((n) => !Number.isFinite(n))) return null;
  const s = parts.reduce((a, n) => a * 60 + n, 0);
  return s > 0 ? s : null;
}

function youtubeId(raw: string): string | null {
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  const host = u.hostname.replace(/^(www|m|music)\./, '');
  let id: string | null = null;
  if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (u.pathname === '/watch') id = u.searchParams.get('v');
    else { const m = u.pathname.match(/^\/(?:shorts|live|embed|v)\/([^/?#]+)/); if (m) id = m[1]; }
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}
const ytThumb = (id: string) => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;

async function getJson(url: string, headers: Record<string, string> = {}) {
  const res = await fetch(url, { headers: { Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${new URL(url).hostname} ${res.status} ${JSON.stringify(body)?.slice(0, 300)}`);
  return body;
}

// ----------------------------------------------------------------- YouTube
type Details = { duration: number | null; music: boolean | null };
// Length and category of some videos (needs the YouTube key).
async function youtubeDetails(ids: string[]): Promise<Map<string, Details>> {
  const out = new Map<string, Details>();
  if (!YT_KEY || !ids.length) return out;
  const u = new URL('https://www.googleapis.com/youtube/v3/videos');
  u.searchParams.set('part', 'contentDetails,snippet');
  u.searchParams.set('id', ids.join(','));
  u.searchParams.set('key', YT_KEY);
  try {
    const data = await getJson(u.href);
    for (const v of data?.items || []) {
      const cat = v.snippet?.categoryId;
      out.set(v.id, { duration: isoDuration(v.contentDetails?.duration), music: cat ? cat === '10' : null });
    }
  } catch (e) { console.log('details failed', String(e)); }
  return out;
}
// Auto-generated "Artist - Topic" channels and VEVO only post music.
const musicChannel = (by: string) => (/\s-\sTopic$/i.test(by) || /vevo/i.test(by) ? true : null);

async function searchYouTube(q: string, music: boolean): Promise<Result[] | null> {
  if (YT_KEY) {
    const u = new URL('https://www.googleapis.com/youtube/v3/search');
    for (const [k, v] of Object.entries({ part: 'snippet', type: 'video', videoEmbeddable: 'true', maxResults: '15', safeSearch: 'moderate', q, key: YT_KEY })) u.searchParams.set(k, v);
    if (music) u.searchParams.set('videoCategoryId', '10');
    const data = await getJson(u.href);
    const items = (data?.items || []).filter((i: any) => /^[A-Za-z0-9_-]{11}$/.test(i?.id?.videoId || ''));
    const details = await youtubeDetails(items.map((i: any) => i.id.videoId));
    return items.map((i: any) => {
      const by = clip(decode(i.snippet?.channelTitle), 80);
      const d = details.get(i.id.videoId);
      return {
        url: `https://www.youtube.com/watch?v=${i.id.videoId}`,
        title: clip(decode(i.snippet?.title), 200),
        by,
        thumb: ytThumb(i.id.videoId),
        duration: d?.duration ?? null,
        music: music ? true : d?.music ?? musicChannel(by),
      };
    });
  }
  if (BRAVE_KEY) {
    const u = new URL('https://api.search.brave.com/res/v1/videos/search');
    for (const [k, v] of Object.entries({ q: q + ' site:youtube.com', count: '20', safesearch: 'moderate' })) u.searchParams.set(k, v);
    const data = await getJson(u.href, { 'X-Subscription-Token': BRAVE_KEY });
    const seen = new Set<string>();
    const out: Result[] = [];
    for (const r of data?.results || []) {
      const id = youtubeId(r?.url || '');
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const by = clip(decode(r.video?.creator || r.meta_url?.hostname || 'YouTube'), 80);
      out.push({ url: `https://www.youtube.com/watch?v=${id}`, title: clip(decode(r.title), 200), by, thumb: ytThumb(id), duration: clockDuration(r.video?.duration), music: musicChannel(by) });
    }
    return out.slice(0, 15);
  }
  return null;
}

// --------------------------------------------------------------------- web
async function searchWeb(q: string): Promise<Result[] | null> {
  if (!BRAVE_KEY) return null;
  const u = new URL('https://api.search.brave.com/res/v1/web/search');
  for (const [k, v] of Object.entries({ q, count: '15', safesearch: 'moderate' })) u.searchParams.set(k, v);
  const data = await getJson(u.href, { 'X-Subscription-Token': BRAVE_KEY });
  return (data?.web?.results || [])
    .filter((r: any) => /^https?:\/\//.test(r?.url || '') && String(r.url).length <= 2000)
    .map((r: any) => ({
      url: r.url,
      title: clip(decode(r.title), 200),
      by: clip(decode(r.profile?.name || r.meta_url?.hostname || new URL(r.url).hostname), 80),
      thumb: https(r.thumbnail?.src),
      description: clip(decode(r.description), 240),
    }));
}

// ----------------------------------------------------- a pasted video link
async function youtubeMeta(id: string) {
  const watch = `https://www.youtube.com/watch?v=${id}`;
  const out = { ok: true, url: watch, title: '', by: '', thumb: ytThumb(id), duration: null as number | null, music: null as boolean | null };
  try {
    const o = await getJson(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watch)}`);
    out.title = clip(decode(o?.title), 200);
    out.by = clip(decode(o?.author_name), 80);
  } catch (e) { console.log('oembed failed', id, String(e)); }
  const d = (await youtubeDetails([id])).get(id);
  out.duration = d?.duration ?? null;
  out.music = d?.music ?? musicChannel(out.by);
  return out;
}

// ------------------------------------------------------------------- serve
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Use POST' }, 405);

  let body: any;
  try { body = await req.json(); } catch { return json({ error: 'Bad request' }, 400); }
  const kind = String(body?.kind || '');
  if (!['youtube', 'web', 'meta'].includes(kind)) return json({ error: 'Unknown search' }, 400);

  const music = kind === 'youtube' && body?.music === true;
  let key: string;
  if (kind === 'meta') {
    const id = youtubeId(String(body?.url || ''));
    if (!id) return json({ error: 'That isn’t a YouTube link' }, 400);
    key = id;
  } else {
    key = String(body?.q || '').replace(/\s+/g, ' ').trim().slice(0, 100);
    if (!key) return json({ error: 'Type something to search for' }, 400);
    if (kind === 'youtube' && !YT_KEY && !BRAVE_KEY || kind === 'web' && !BRAVE_KEY) return json({ ok: false, reason: 'not_configured' });
  }
  const cacheKey = kind === 'meta' ? 'v2:' + key : (music ? 'music:' : '') + key.toLowerCase();

  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const { data: who } = token ? await admin.auth.getUser(token) : { data: { user: null } };
  const user = who?.user;
  if (!user) return json({ error: 'Log in to search' }, 401);

  const { data: cached } = await admin.from('search_cache').select('results, fetched_at').eq('kind', kind).eq('q', cacheKey).maybeSingle();
  if (cached && Date.now() - Date.parse(cached.fetched_at) < FRESH_MS) {
    return json(kind === 'meta' ? cached.results : { ok: true, results: cached.results, cached: true });
  }

  const since = new Date(Date.now() - 3600 * 1000).toISOString();
  const { count } = await admin.from('search_requests').select('id', { count: 'exact', head: true }).eq('user_id', user.id).gte('at', since);
  if ((count || 0) >= PER_HOUR) return json({ error: 'That’s a lot of searching — try again in a bit' }, 429);
  await admin.from('search_requests').insert({ user_id: user.id });
  if (Math.random() < 0.05) await admin.from('search_requests').delete().lt('at', new Date(Date.now() - 2 * 86400 * 1000).toISOString());

  try {
    if (kind === 'meta') {
      const meta = await youtubeMeta(key);
      if (meta.title) await admin.from('search_cache').upsert({ kind, q: cacheKey, results: meta, fetched_at: new Date().toISOString() });
      return json(meta);
    }
    const results = kind === 'youtube' ? await searchYouTube(key, music) : await searchWeb(key);
    if (!results) return json({ ok: false, reason: 'not_configured' });
    await admin.from('search_cache').upsert({ kind, q: cacheKey, results, fetched_at: new Date().toISOString() });
    return json({ ok: true, results });
  } catch (e) {
    console.log('search failed', kind, String(e));
    return json({ error: 'Search isn’t working right now — try again later' }, 502);
  }
});
