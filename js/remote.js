// Supabase backend. The UI keeps working from an in-memory copy of the data
// (same shape as the offline demo); this module fills that copy from the
// database, writes changes back, and listens for live updates.
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

// `?demo` in the address switches to the offline demo (handy for previews and
// tests). In-app navigation only changes the #hash, so it stays put.
const forcedDemo = new URLSearchParams(location.search).has('demo');

export const enabled = !!(SUPABASE_URL && SUPABASE_KEY) && !forcedDemo;
export let sb = null;

const MEDIA_PREFIX = `${SUPABASE_URL}/storage/v1/object/public/media/`;
const PAGE = 1000;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (window.supabase) return resolve();
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error('Could not load the Supabase client'));
    document.head.appendChild(s);
  });
}

export async function connect() {
  if (sb) return sb;
  await loadScript('js/vendor/supabase.js');
  sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'anarchytext-auth' },
    realtime: { params: { eventsPerSecond: 5 } },
  });
  return sb;
}

// ---------------------------------------------------------------- errors ---
export class RemoteError extends Error {}

const FRIENDLY = [
  [/duplicate key.*handle|profiles_handle_key/i, 'That handle is taken'],
  [/duplicate key.*slug/i, 'That address is taken'],
  [/categories_board_name_key/i, 'That category already exists'],
  [/Invalid login credentials/i, 'Wrong email or password'],
  [/Email not confirmed/i, 'Your email isn’t confirmed yet'],
  [/only request this after|security purposes/i, 'Wait a minute before asking for another email'],
  [/email rate limit|over_email_send_rate_limit/i, 'Too many emails were sent just now. Try again a bit later.'],
  [/User already registered/i, 'An account with that email already exists'],
  [/Password should be at least/i, 'Password needs 6+ characters'],
  [/rate limit|too many requests/i, 'Too many tries — wait a minute and try again'],
  [/row-level security|permission denied/i, 'You don’t have permission to do that'],
  [/Failed to fetch|NetworkError|Load failed/i, 'Can’t reach the server. Check your connection.'],
  [/JWT expired/i, 'Your session expired. Please log in again.'],
];

export function friendly(err) {
  const msg = (err && (err.message || err.error_description || err.msg)) || String(err || 'Something went wrong');
  for (const [re, nice] of FRIENDLY) if (re.test(msg)) return nice;
  return msg;
}

function check({ data, error }) {
  if (error) throw new RemoteError(friendly(error));
  return data;
}

async function fetchAll(make) {
  const out = [];
  for (let from = 0; ; from += PAGE) {
    const rows = check(await make().range(from, from + PAGE - 1));
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}

// ---------------------------------------------------------------- mapping ---
const ts = (s) => (s ? Date.parse(s) : null);

// Only show images that live in our own storage bucket (or ship with the app).
export function safeMediaItem(m) {
  if (!m || typeof m !== 'object' || typeof m.src !== 'string') return null;
  if (!m.src.startsWith(MEDIA_PREFIX)) return null;
  return { src: m.src, w: Number(m.w) || 0, h: Number(m.h) || 0 };
}
const safeMedia = (arr) => (Array.isArray(arr) ? arr.map(safeMediaItem).filter(Boolean).slice(0, 10) : []);

function safeAvatar(a) {
  if (a && a.type === 'img') { const m = safeMediaItem(a.media); return m ? { type: 'img', media: m } : {}; }
  if (a && a.type === 'gen') return a;
  return {};
}
function safeBanner(b) {
  if (b && b.type === 'img') { const m = safeMediaItem(b.media); return m ? { type: 'img', media: m } : { type: 'grad', value: 0 }; }
  if (b && b.type === 'color' && /^#[0-9a-f]{3,8}$/i.test(b.value)) return b;
  if (b && b.type === 'grad') return { type: 'grad', value: Number(b.value) || 0 };
  return { type: 'grad', value: 0 };
}

// Bans: null = not banned, 'infinity' = forever (stored as the latest representable date).
function banTime(v) {
  if (!v) return 0;
  if (v === 'infinity') return 8.64e15;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : 0;
}

export function toUser(r, defaultPrefs) {
  return {
    id: r.id, handle: r.handle, name: r.name, bio: r.bio, location: r.location, website: r.website, pronouns: r.pronouns,
    avatar: safeAvatar(r.avatar), banner: safeBanner(r.banner), accent: r.accent, title: r.title || null,
    pinnedPost: r.pinned_post, unlocked: r.unlocked || {}, createdAt: ts(r.created_at),
    demo: false, verified: r.role === 'owner', isAdmin: !!r.is_admin,
    role: ['owner', 'elder', 'moderator'].includes(r.role) ? r.role : null,
    bannedUntil: banTime(r.banned_until), banReason: r.ban_reason || '',
    following: {}, bookmarks: [], muted: [], blocked: [], mutedWords: [], hidden: [], prefs: defaultPrefs(), appearance: null, baseFollowers: 0,
    badges: [],
  };
}

const HEX = /^#[0-9a-fA-F]{6}$/;
export function toBadge(r) {
  return {
    id: r.id, name: String(r.name || ''), emoji: String(r.emoji || ''), color: HEX.test(r.color || '') ? r.color : '#f2a33c',
    description: String(r.description || ''), by: r.created_by || null, createdAt: ts(r.created_at),
  };
}
export const toAward = (r) => ({ id: r.badge_id, by: r.given_by || null, at: ts(r.created_at) || Date.now() });

export function toPost(r, uid, myPollVote) {
  let poll = null;
  if (r.poll && Array.isArray(r.poll.options)) {
    const mine = myPollVote;
    poll = {
      endsAt: Number(r.poll.endsAt) || 0,
      options: r.poll.options.map((text, i) => ({
        text: String(text),
        votes: mine === i && uid ? [uid] : [],
        base: Math.max(0, (r.poll_counts?.[i] || 0) - (mine === i ? 1 : 0)),
      })),
    };
  }
  return {
    id: r.id, authorId: r.author_id, text: r.text || '', media: safeMedia(r.media), poll,
    replyTo: r.reply_to, rootId: r.root_id, quoteOf: r.quote_of, sensitive: !!r.sensitive, deleted: !!r.deleted,
    views: r.views || 0, createdAt: ts(r.created_at), editedAt: ts(r.edited_at),
    likes: {}, reposts: {}, baseLikes: 0, baseReposts: 0,
  };
}

function tally(r, mine) {
  return { baseUp: Math.max(0, (r.up_count || 0) - (mine === 1 ? 1 : 0)), baseDown: Math.max(0, (r.down_count || 0) - (mine === -1 ? 1 : 0)) };
}

export function toThread(r, uid, mine) {
  return {
    id: r.id, boardId: r.board_id, no: r.no, authorId: r.author_id, title: r.title, body: r.body || '', media: safeMedia(r.media),
    categoryId: r.category_id, tags: r.tags || [], nsfw: !!r.nsfw, notice: !!r.notice, views: r.views || 0, commentTotal: r.comment_count || 0,
    createdAt: ts(r.created_at), editedAt: ts(r.edited_at), votes: mine && uid ? { [uid]: mine } : {}, ...tally(r, mine),
  };
}

export function toComment(r, uid, mine) {
  return {
    id: r.id, threadId: r.thread_id, parentId: r.parent_id, authorId: r.author_id, body: r.body || '', deleted: !!r.deleted,
    createdAt: ts(r.created_at), votes: mine && uid ? { [uid]: mine } : {}, ...tally(r, mine),
  };
}

export function toNotif(r) {
  return { id: r.id, to: r.recipient, from: r.actor, type: r.type, kind: r.kind, target: r.target, extra: r.extra, read: r.read, at: ts(r.created_at) };
}

// Board pictures: a preset key, or an image from our own storage bucket.
export function safeImage(v) {
  if (typeof v !== 'string') return null;
  if (/^preset:[a-z0-9-]{1,30}$/.test(v)) return v;
  return v.startsWith(MEDIA_PREFIX) ? v : null;
}

function toBoard(r) {
  return {
    id: r.id, slug: r.slug, name: r.name, description: r.description, icon: r.icon, color: r.color, ownerId: r.owner_id,
    image: safeImage(r.image), postPolicy: r.post_policy || 'everyone',
    allowUserCategories: r.allow_user_categories, bestThreshold: r.best_threshold, nextNo: r.next_no, createdAt: ts(r.created_at),
    categories: [], subscribers: {}, subscriberTotal: r.subscriber_count || 0, threadTotal: r.thread_count || 0,
  };
}

// Your own vote on every thread and comment, so threads and comments that
// load later (a board, a thread's comments) still show how you voted.
export const myVotes = { thread: new Map(), comment: new Map() };

// The first load is everything small (people, boards, posts) plus
// threads from the last few weeks, your own threads and comments, and
// whatever your bookmarks and notifications point at. A board's older threads,
// a thread's comments and someone's thread history load when opened
// (see the fetchers below), so hundreds of busy boards stay quick.
const RECENT_DAYS = 30;
const RECENT_LIMIT = 1000;
const BY_ID_CHUNK = 100;

async function byIds(table, ids) {
  const out = [];
  const list = [...new Set(ids)].filter((x) => /^[0-9a-f-]{36}$/i.test(x));
  for (let i = 0; i < list.length; i += BY_ID_CHUNK) {
    out.push(...check(await sb.from(table).select('*').in('id', list.slice(i, i + BY_ID_CHUNK))));
  }
  return out;
}

export async function loadEverything(uid, defaultPrefs) {
  const q = (t) => () => sb.from(t).select('*');
  const mine = (t, col = 'user_id') => (uid ? fetchAll(() => sb.from(t).select('*').eq(col, uid)) : Promise.resolve([]));
  const since = new Date(Date.now() - RECENT_DAYS * 864e5).toISOString();
  const [profiles, follows, posts, likes, reposts, boards, categories, subs, recent, myThreads, myComments, settings, notifs, pollVotes, threadVotes, commentVotes, badges, awards] = await Promise.all([
    fetchAll(q('profiles')),
    fetchAll(q('follows')),
    fetchAll(() => sb.from('posts').select('*').order('created_at', { ascending: false })),
    fetchAll(q('post_likes')),
    fetchAll(q('post_reposts')),
    fetchAll(q('boards')),
    fetchAll(() => sb.from('categories').select('*').order('position').order('created_at')),
    mine('board_subs'),
    sb.from('threads').select('*').gte('created_at', since).order('created_at', { ascending: false }).limit(RECENT_LIMIT).then(check),
    mine('threads', 'author_id'),
    mine('comments', 'author_id'),
    mine('user_settings'),
    uid ? fetchAll(() => sb.from('notifications').select('*').eq('recipient', uid).order('created_at', { ascending: false }).limit(300)) : Promise.resolve([]),
    mine('poll_votes'),
    mine('thread_votes'),
    mine('comment_votes'),
    fetchAll(() => sb.from('badges').select('*').order('created_at')),
    fetchAll(() => sb.from('user_badges').select('*').order('created_at')),
  ]);

  // Second pass: threads and comments your bookmarks and notifications mention.
  const haveThreads = new Set([...recent, ...myThreads].map((r) => r.id));
  const haveComments = new Set(myComments.map((r) => r.id));
  const marks = Array.isArray(settings[0]?.bookmarks) ? settings[0].bookmarks : [];
  const wantThreads = [...marks.filter((b) => b.k === 'thread').map((b) => b.id), ...notifs.filter((n) => n.kind === 'thread').map((n) => n.target)].filter((id) => id && !haveThreads.has(id));
  const wantComments = notifs.filter((n) => n.kind === 'thread' && n.extra).map((n) => n.extra).filter((id) => !haveComments.has(id));
  const [moreThreads, moreComments] = await Promise.all([byIds('threads', wantThreads), byIds('comments', wantComments)]);
  const threads = [...recent, ...myThreads, ...moreThreads];
  const comments = [...myComments, ...moreComments];

  const db = { remote: true, users: {}, posts: {}, boards: {}, threads: {}, comments: {}, notifications: [], demoQueue: [], badges: {} };
  for (const r of profiles) db.users[r.id] = toUser(r, defaultPrefs);
  for (const r of badges) db.badges[r.id] = toBadge(r);
  for (const r of awards) if (db.users[r.user_id]) db.users[r.user_id].badges.push(toAward(r));
  for (const f of follows) if (db.users[f.follower_id]) db.users[f.follower_id].following[f.followee_id] = ts(f.created_at);

  const pv = new Map(pollVotes.map((v) => [v.post_id, v.option]));
  for (const r of posts) db.posts[r.id] = toPost(r, uid, pv.get(r.id));
  for (const l of likes) if (db.posts[l.post_id]) db.posts[l.post_id].likes[l.user_id] = ts(l.created_at);
  for (const l of reposts) if (db.posts[l.post_id]) db.posts[l.post_id].reposts[l.user_id] = ts(l.created_at);

  for (const r of boards) db.boards[r.id] = toBoard(r);
  for (const c of categories) if (db.boards[c.board_id]) db.boards[c.board_id].categories.push({ id: c.id, name: c.name, color: c.color, position: c.position, by: c.created_by });
  for (const s of subs) if (db.boards[s.board_id]) db.boards[s.board_id].subscribers[s.user_id] = ts(s.created_at);
  // Counts come from the server; the subscribers map holds only you.
  for (const b of Object.values(db.boards)) b.baseSubscribers = Math.max(0, b.subscriberTotal - Object.keys(b.subscribers).length);

  const tv = new Map(threadVotes.map((v) => [v.thread_id, v.value]));
  for (const r of threads) db.threads[r.id] = toThread(r, uid, tv.get(r.id));
  const cv = new Map(commentVotes.map((v) => [v.comment_id, v.value]));
  for (const r of comments) db.comments[r.id] = toComment(r, uid, cv.get(r.id));
  myVotes.thread = tv;
  myVotes.comment = cv;


  db.notifications = notifs.map(toNotif);

  const u = uid && db.users[uid];
  const s = settings[0];
  if (u && s) {
    u.muted = s.muted || [];
    u.blocked = s.blocked || [];
    u.mutedWords = s.muted_words || [];
    u.hidden = s.hidden || [];
    u.bookmarks = Array.isArray(s.bookmarks) ? s.bookmarks : [];
    u.prefs = { ...defaultPrefs(), ...(s.prefs || {}), notif: { ...defaultPrefs().notif, ...(s.prefs?.notif || {}) } };
    u.appearance = s.appearance || null;
  }
  return db;
}

// ------------------------------------------------------ on-demand reads ---
const threadsWhere = (col, val) => fetchAll(() => sb.from('threads').select('*').eq(col, val).order('created_at', { ascending: false }));
export const fetchBoardThreads = (boardId) => threadsWhere('board_id', boardId);
export const fetchUserThreads = (userId) => threadsWhere('author_id', userId);
export const fetchThreadsById = (ids) => byIds('threads', ids);
export const fetchCommentsById = (ids) => byIds('comments', ids);
export const fetchThreadComments = (threadId) => fetchAll(() => sb.from('comments').select('*').eq('thread_id', threadId).order('created_at'));
// The best-voted threads of all time, for "Top" feeds that reach past the recent window.
export const fetchTopThreads = (limit = 200) => sb.from('threads').select('*').order('up_count', { ascending: false }).limit(limit).then(check);

// Thread search on the server, so older threads turn up too.
export async function searchThreads(term) {
  const t = String(term || '').trim();
  if (!t) return [];
  if (t.startsWith('#')) {
    const tag = t.slice(1).toLowerCase().replace(/[^\p{L}\p{N}_]/gu, '');
    return tag ? check(await sb.from('threads').select('*').contains('tags', [tag]).order('created_at', { ascending: false }).limit(100)) : [];
  }
  // Characters that mean something to the filter syntax are dropped, not escaped.
  const clean = t.replace(/[%_*,()"\\:.]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (clean.length < 2) return [];
  return check(await sb.from('threads').select('*').or(`title.ilike.*${clean}*,body.ilike.*${clean}*`).order('created_at', { ascending: false }).limit(100));
}

// --------------------------------------------------------- link previews ---
// Title / text / picture of a web page linked in a post. Cached in the
// link_previews table (anyone can read); a page nobody has linked before is
// fetched by the `link-preview` Edge Function, for signed-in people only.
const previews = new Map();
export function normalizeLink(url) {
  try { const u = new URL(url); u.hash = ''; return u.href; } catch { return null; }
}
export function linkPreview(raw) {
  const url = normalizeLink(raw);
  if (!url || !/^https?:/.test(url)) return Promise.resolve(null);
  if (!previews.has(url)) {
    previews.set(url, (async () => {
      const { data: cached } = await sb.from('link_previews').select('*').eq('url', url).maybeSingle();
      if (cached && Date.now() - Date.parse(cached.fetched_at) < 7 * 864e5) return cached;
      const { data: session } = await sb.auth.getSession();
      if (!session?.session) return cached || null;
      const { data, error } = await sb.functions.invoke('link-preview', { body: { url } });
      return error ? cached || null : data;
    })().then((r) => (r && r.ok ? { url, title: r.title || '', description: r.description || '', site: r.site_name || '', image: safeMediaItem(r.image) } : null))
      .catch(() => null));
  }
  return previews.get(url);
}

// ---------------------------------------------------------------- writes ---
const run = async (p) => check(await p);

export const W = {
  insert: (table, row) => run(sb.from(table).insert(row)),
  upsert: (table, row, onConflict) => run(sb.from(table).upsert(row, onConflict ? { onConflict } : undefined)),
  update: (table, patch, match) => run(sb.from(table).update(patch).match(match)),
  remove: (table, match) => run(sb.from(table).delete().match(match)),
  rpc: (fn, args) => run(sb.rpc(fn, args)),
  insertReturning: async (table, row) => check(await sb.from(table).insert(row).select().single()),
};

// The admin team's moderation log (the database only lets the team read it).
export async function fetchModLog() {
  const rows = check(await sb.from('mod_actions').select('*').order('created_at', { ascending: false }).limit(200)) || [];
  return rows.map((r) => ({
    id: r.id, at: ts(r.created_at), actor: r.actor, actorHandle: r.actor_handle, target: r.target,
    targetHandle: r.target_handle, action: r.action, detail: r.detail,
  }));
}

export function saveSettings(uid, patch) {
  const row = { user_id: uid };
  if ('muted' in patch) row.muted = patch.muted;
  if ('blocked' in patch) row.blocked = patch.blocked;
  if ('mutedWords' in patch) row.muted_words = patch.mutedWords;
  if ('hidden' in patch) row.hidden = patch.hidden;
  if ('bookmarks' in patch) row.bookmarks = patch.bookmarks;
  if ('prefs' in patch) row.prefs = patch.prefs;
  if ('appearance' in patch) row.appearance = patch.appearance;
  return W.upsert('user_settings', row, 'user_id');
}

const PROFILE_COLS = { name: 'name', bio: 'bio', location: 'location', website: 'website', pronouns: 'pronouns', avatar: 'avatar', banner: 'banner', accent: 'accent', title: 'title', pinnedPost: 'pinned_post', unlocked: 'unlocked', handle: 'handle' };
export function saveProfile(uid, patch) {
  const row = {};
  for (const [k, col] of Object.entries(PROFILE_COLS)) if (k in patch) row[col] = patch[k] === undefined ? null : patch[k];
  if (!Object.keys(row).length) return Promise.resolve();
  return W.update('profiles', row, { id: uid });
}

function dataUrlToBlob(dataUrl) {
  const [head, b64] = dataUrl.split(',');
  const mime = (head.match(/data:([^;]+)/) || [])[1] || 'image/jpeg';
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

export async function uploadImage(uid, img) {
  const blob = dataUrlToBlob(img.src);
  const ext = { 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp' }[blob.type] || 'jpg';
  const path = `${uid}/${crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36)}.${ext}`;
  check(await sb.storage.from('media').upload(path, blob, { contentType: blob.type, cacheControl: '31536000', upsert: false }));
  const { data } = sb.storage.from('media').getPublicUrl(path);
  return { src: data.publicUrl, w: img.w, h: img.h };
}

export function removeImages(items) {
  const paths = (items || []).map((m) => (m && typeof m.src === 'string' && m.src.startsWith(MEDIA_PREFIX) ? m.src.slice(MEDIA_PREFIX.length) : null)).filter(Boolean);
  if (!paths.length) return Promise.resolve();
  return sb.storage.from('media').remove(paths).then(() => {}, () => {});
}

// ------------------------------------------------------------------ auth ---
// Where email links send people back to: the app's front page.
export const siteUrl = () => new URL('./', document.baseURI).href;

export async function currentUser() {
  const { data } = await sb.auth.getSession();
  return data.session?.user || null;
}

export async function signUp({ email, password, name, handle, avatar }) {
  const { data, error } = await sb.auth.signUp({ email, password, options: { data: { name, handle, avatar }, emailRedirectTo: siteUrl() } });
  if (error) throw new RemoteError(friendly(error));
  // With email confirmation on, Supabase returns no session (and hides whether the email exists).
  return { user: data.user, session: data.session };
}

export async function signIn(email, password) {
  const { data, error } = await sb.auth.signInWithPassword({ email, password });
  if (error) {
    const err = new RemoteError(friendly(error));
    // Signed up but never confirmed (or the link ran out): the page offers a new link.
    if (error.code === 'email_not_confirmed' || /Email not confirmed/i.test(error.message || '')) err.unconfirmed = true;
    throw err;
  }
  return data.user;
}

// A new confirmation link for someone who signed up but hasn't confirmed
// (the first one expired, got lost, or was already used).
export async function resendConfirmation(email) {
  const { error } = await sb.auth.resend({ type: 'signup', email, options: { emailRedirectTo: siteUrl() } });
  if (error) throw new RemoteError(friendly(error));
}

// Some email links come back with the session in the address (#access_token=…).
export async function adoptSession(access_token, refresh_token) {
  const { data, error } = await sb.auth.setSession({ access_token, refresh_token });
  if (error) throw new RemoteError(friendly(error));
  return data.user;
}

// Local sign-out is instant (no network round-trip), so a quick reload can't
// bring the old session back.
export async function signOut() { await sb.auth.signOut({ scope: 'local' }); }

export async function sendPasswordReset(email) {
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: siteUrl() });
  if (error) throw new RemoteError(friendly(error));
}

export async function setPassword(password) {
  const { error } = await sb.auth.updateUser({ password });
  if (error) throw new RemoteError(friendly(error));
}

export function onAuthChange(fn) {
  return sb.auth.onAuthStateChange((event, session) => fn(event, session));
}

// ------------------------------------------------------------- realtime ---
let channel = null;
export function listen(uid, handlers) {
  if (channel) { sb.removeChannel(channel); channel = null; }
  channel = sb.channel('anarchytext-live');
  for (const table of ['posts', 'threads', 'comments', 'badges', 'user_badges']) {
    channel.on('postgres_changes', { event: '*', schema: 'public', table }, (p) => handlers.change(table, p));
  }
  if (uid) channel.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `recipient=eq.${uid}` }, (p) => handlers.change('notifications', p));
  channel.subscribe();
}
