// Search for Watch Party: find something to play together.
//
//   POST { kind: 'youtube', q, music? } -> { ok: true, results: [{ url, title, by, thumb, duration, music }] }
//   POST { kind: 'web', q, music?, video? } -> { ok: true, results: [{ url, title, by, thumb, duration, music }] }
//   POST { kind: 'meta', url }          -> { ok: true, title, by, thumb, duration, music }   (a pasted YouTube link)
//
// `music` says whether a YouTube video is music: true / false when YouTube
// says (its Music category), true for auto-generated "Artist - Topic" and
// VEVO channels, otherwise null (can't tell). With `music: true`, YouTube
// search only looks in the Music category.
//
// Web search is free and needs no key: Dailymotion videos (played in
// Dailymotion's own player) and the Internet Archive's films and music
// (their .mp4 / .mp3 files, so everyone hears them in sync). `music: true`
// looks for music only (Internet Archive audio); `video: true` for videos only.
//
// YouTube search needs YOUTUBE_API_KEY, a YouTube Data API v3 key, as an
// Edge Function secret (Supabase dashboard → Edge Functions → Secrets).
// Without it: { ok: false, reason: 'not_configured' } (the app then offers to
// search on YouTube in a new tab instead). The free key allows about 100
// searches a day; once they're used up, YouTube search answers with the free
// web results instead, marked { fallback: 'quota' }, and doesn't ask YouTube
// again for a while.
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

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const FRESH_MS = 24 * 3600 * 1000;
const QUOTA_KEY = '__youtube_quota_out__'; // a search_cache row: when YouTube last said "out of searches"
const QUOTA_PAUSE_MS = 30 * 60 * 1000;     // then don't ask it again for this long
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
// YouTube's daily searches are used up (or it's limiting us for now).
class QuotaError extends Error {}
const isQuota = (e: unknown) => /googleapis\.com (403|429)\b/.test(String(e)) && /quota|dailyLimit|rateLimit/i.test(String(e));
async function quotaOut(): Promise<boolean> {
  const { data } = await admin.from('search_cache').select('fetched_at').eq('kind', 'youtube').eq('q', QUOTA_KEY).maybeSingle();
  return !!data && Date.now() - Date.parse(data.fetched_at) < QUOTA_PAUSE_MS;
}
async function markQuotaOut() {
  await admin.from('search_cache').upsert({ kind: 'youtube', q: QUOTA_KEY, results: [], fetched_at: new Date().toISOString() });
}

// Auto-generated "Artist - Topic" channels and VEVO only post music.
const musicChannel = (by: string) => (/\s-\sTopic$/i.test(by) || /vevo/i.test(by) ? true : null);

async function searchYouTube(q: string, music: boolean): Promise<Result[] | null> {
  if (YT_KEY) {
    const u = new URL('https://www.googleapis.com/youtube/v3/search');
    for (const [k, v] of Object.entries({ part: 'snippet', type: 'video', videoEmbeddable: 'true', maxResults: '15', safeSearch: 'moderate', q, key: YT_KEY })) u.searchParams.set(k, v);
    if (music) u.searchParams.set('videoCategoryId', '10');
    let data: any;
    try { data = await getJson(u.href); } catch (e) { if (isQuota(e)) throw new QuotaError(String(e)); throw e; }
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
  return null;
}

// --------------------------------------------------------------------- web
// Free, no key: Dailymotion and the Internet Archive.
async function searchDailymotion(q: string): Promise<Result[]> {
  const u = new URL('https://api.dailymotion.com/videos');
  for (const [k, v] of Object.entries({ search: q, fields: 'id,title,thumbnail_360_url,duration,owner.screenname', limit: '10', family_filter: 'true', sort: 'relevance' })) u.searchParams.set(k, v);
  const data = await getJson(u.href);
  return (data?.list || [])
    .filter((v: any) => /^[a-z0-9]{5,12}$/i.test(v?.id || '') && !adult(v.title))
    .map((v: any) => ({
      url: `https://www.dailymotion.com/video/${v.id}`,
      title: clip(decode(v.title), 200),
      by: clip(decode(v['owner.screenname'] || 'Dailymotion'), 80),
      thumb: https(v.thumbnail_360_url),
      duration: Number(v.duration) > 0 ? Math.round(Number(v.duration)) : null,
      music: null,
    }));
}

const IA = 'https://archive.org';
// The Archive has no safe search, so leave out the obviously adult.
const ADULT = /\b(nsfw|porn\w*|xxx|nudes?|nudity|naked|sex|sexy|hentai|onlyfans|fetish\w*|erotic\w*|thongs?|lingerie|leggings|feet|strip(tease|per)?s?|camgirl|18\+)\b/i;
const adult = (...parts: unknown[]) => ADULT.test(parts.flat().map((x) => String(x ?? '')).join(' '));
// Words only: the Archive's search treats : ( ) " and friends as syntax.
const iaWords = (q: string) => q.toLowerCase().replace(/[^\p{L}\p{N}\s'.-]+/gu, ' ').replace(/(^|\s)[-.']+/g, '$1').replace(/\s+/g, ' ').trim();
// "95:17" or "5731.83" -> seconds
function iaLength(v: unknown): number | null {
  const s = String(v ?? '');
  const n = s.includes(':') ? clockDuration(s) : parseFloat(s);
  return n && Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}
const iaFile = (id: string, name: string) => `${IA}/download/${encodeURIComponent(id)}/${name.split('/').map(encodeURIComponent).join('/')}`;
const VIDEO_PREF = ['h.264', '512Kb MPEG4', 'MPEG4', 'h.264 IA'];
const AUDIO_PREF = ['VBR MP3', 'MP3', '128Kbps MP3', '64Kbps MP3'];

// The things in one Archive item worth playing: its main video, or up to
// three of its tracks.
async function iaPlayable(doc: any): Promise<Result[]> {
  const id = String(doc.identifier || '');
  if (!/^[\w.-]{1,100}$/.test(id)) return [];
  const meta = await getJson(`${IA}/metadata/${encodeURIComponent(id)}`);
  if (!meta || meta.is_dark || String(meta.metadata?.['access-restricted-item']) === 'true') return [];
  if (adult(meta.metadata?.title, meta.metadata?.subject, meta.metadata?.description?.toString?.().slice(0, 500), doc.title)) return [];
  const files = (meta.files || []).filter((f: any) => f?.name && !f.private);
  const title = clip(decode(Array.isArray(meta.metadata?.title) ? meta.metadata.title[0] : meta.metadata?.title || doc.title || id), 200);
  const creator = meta.metadata?.creator ?? doc.creator;
  const by = clip(decode(Array.isArray(creator) ? creator[0] : creator || 'Internet Archive'), 80);
  const thumb = `${IA}/services/img/${encodeURIComponent(id)}`;
  if (doc.mediatype === 'movies') {
    const vids = files.filter((f: any) => /\.(mp4|webm|ogv)$/i.test(f.name));
    if (!vids.length) return [];
    const rank = (f: any) => { const i = VIDEO_PREF.indexOf(f.format); return /\.mp4$/i.test(f.name) ? (i < 0 ? 4 : i) : 9; };
    // The main feature: the longest one, in the best format.
    vids.sort((a: any, b: any) => (iaLength(b.length) || 0) - (iaLength(a.length) || 0) || rank(a) - rank(b));
    const best = vids.filter((f: any) => (iaLength(f.length) || 0) === (iaLength(vids[0].length) || 0)).sort((a: any, b: any) => rank(a) - rank(b))[0];
    return [{ url: iaFile(id, best.name), title, by, thumb, duration: iaLength(best.length), music: false }];
  }
  // Audio: one file per track, preferring the original MP3.
  const tracks = new Map<string, any>();
  const prefOf = (f: any) => { const i = AUDIO_PREF.indexOf(f.format); return /\.mp3$/i.test(f.name) ? (i < 0 ? 4 : i) : /\.(ogg|m4a)$/i.test(f.name) ? 8 : 99; };
  for (const f of files) {
    if (prefOf(f) === 99) continue;
    const key = f.name.replace(/(_64kb|_vbr|_128kb)?\.(mp3|ogg|m4a)$/i, '');
    const cur = tracks.get(key);
    if (!cur || prefOf(f) < prefOf(cur)) tracks.set(key, f);
  }
  const list = [...tracks.values()].sort((a: any, b: any) => (parseInt(a.track) || 0) - (parseInt(b.track) || 0) || String(a.name).localeCompare(String(b.name)));
  return list.slice(0, 3).map((f: any) => ({
    url: iaFile(id, f.name),
    title: list.length > 1 ? clip(decode(f.title || f.name.replace(/\.[a-z0-9]+$/i, '').replace(/[_]+/g, ' ')) + ' · ' + title, 200) : title,
    by: clip(decode(f.artist || f.creator || by), 80),
    thumb,
    duration: iaLength(f.length),
    music: true,
  }));
}

async function searchArchive(q: string, kinds: string): Promise<Result[]> {
  const words = iaWords(q);
  if (!words) return [];
  const find = async (query: string, popular: boolean) => {
    const u = new URL(`${IA}/advancedsearch.php`);
    u.searchParams.set('q', `${query} AND mediatype:(${kinds})`);
    for (const f of ['identifier', 'title', 'creator', 'mediatype']) u.searchParams.append('fl[]', f);
    if (popular) u.searchParams.append('sort[]', 'downloads desc');
    u.searchParams.set('rows', '8');
    u.searchParams.set('output', 'json');
    return (await getJson(u.href))?.response?.docs || [];
  };
  // Titles first (most downloaded on top); everything else if that finds little.
  let docs = await find(`title:(${words})`, true);
  if (docs.length < 3) docs = [...docs, ...(await find(`(${words})`, false))];
  const seen = new Set<string>();
  docs = docs.filter((d: any) => d.identifier && !seen.has(d.identifier) && seen.add(d.identifier)).slice(0, 8);
  const lists = await Promise.all(docs.map((d: any) => iaPlayable(d).catch((e) => { console.log('archive item failed', d.identifier, String(e)); return []; })));
  return lists.flat();
}

// Web results, from the cache when someone searched the same thing today.
function webCacheKey(q: string, music: boolean, video: boolean) {
  return 'free1:' + (music ? 'music:' : video ? 'video:' : '') + q.toLowerCase();
}
async function searchWebCached(q: string, music: boolean): Promise<Result[]> {
  const k = webCacheKey(q, music, false);
  const { data: hit } = await admin.from('search_cache').select('results, fetched_at').eq('kind', 'web').eq('q', k).maybeSingle();
  if (hit && Date.now() - Date.parse(hit.fetched_at) < FRESH_MS) return hit.results as Result[];
  const results = await searchWeb(q, music, false);
  await admin.from('search_cache').upsert({ kind: 'web', q: k, results, fetched_at: new Date().toISOString() });
  return results;
}

async function searchWeb(q: string, music: boolean, video: boolean): Promise<Result[]> {
  const [dm, ia] = await Promise.all([
    music ? [] : searchDailymotion(q).catch((e) => { console.log('dailymotion failed', String(e)); return [] as Result[]; }),
    searchArchive(q, music ? 'audio' : video ? 'movies' : 'movies OR audio').catch((e) => { console.log('archive failed', String(e)); return [] as Result[]; }),
  ]);
  // Take turns, so both show near the top.
  const out: Result[] = [];
  for (let i = 0; out.length < 20 && (i < dm.length || i < ia.length); i++) {
    if (ia[i]) out.push(ia[i]);
    if (dm[i] && out.length < 20) out.push(dm[i]);
  }
  return out;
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

  const music = body?.music === true;
  const video = kind === 'web' && !music && body?.video === true;
  let key: string;
  if (kind === 'meta') {
    const id = youtubeId(String(body?.url || ''));
    if (!id) return json({ error: 'That isn’t a YouTube link' }, 400);
    key = id;
  } else {
    key = String(body?.q || '').replace(/\s+/g, ' ').trim().slice(0, 100);
    if (!key) return json({ error: 'Type something to search for' }, 400);
    if (kind === 'youtube' && !YT_KEY) return json({ ok: false, reason: 'not_configured' });
  }
  const cacheKey = kind === 'meta' ? 'v2:' + key
    : kind === 'web' ? webCacheKey(key, music, video)
      : (music ? 'music:' : '') + key.toLowerCase();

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
    let results: Result[] | null = null;
    if (kind === 'youtube') {
      // Out of YouTube searches for today: the free web results instead.
      if (await quotaOut()) return json({ ok: true, results: await searchWebCached(key, music), fallback: 'quota' });
      try { results = await searchYouTube(key, music); } catch (e) {
        if (!(e instanceof QuotaError)) throw e;
        console.log('youtube quota used up', String(e).slice(0, 200));
        await markQuotaOut();
        return json({ ok: true, results: await searchWebCached(key, music), fallback: 'quota' });
      }
    } else results = await searchWeb(key, music, video);
    if (!results) return json({ ok: false, reason: 'not_configured' });
    await admin.from('search_cache').upsert({ kind, q: cacheKey, results, fetched_at: new Date().toISOString() });
    return json({ ok: true, results });
  } catch (e) {
    console.log('search failed', kind, String(e));
    return json({ error: 'Search isn’t working right now — try again later' }, 502);
  }
});
