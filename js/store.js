// App state + every action that changes it. Components read straight from
// `state.db` and re-render whenever `commit()` is called.
import { useEffect, useReducer } from './lib.js';
import * as storage from './storage.js';
import { uid, extractMentions, extractTags, normalizeTag, slugify, HANDLE_RE, MIN, HOUR, DAY, hashString, mulberry32, shuffle, debounce } from './utils.js';
import { buildSeed, SEED_VERSION, SEED_IMAGES, DEMO_ROLES, addSeedBadges } from './seed.js';
import { TITLES, titleById } from './titles.js';
import { DEFAULT_APPEARANCE } from './themes.js';
import { randomAvatar } from './avatar.js';
import * as R from './remote.js';

// true when the site talks to Supabase; false for the offline demo.
export const REMOTE = R.enabled;

export const DEFAULT_CATEGORIES = ['SFW', 'NSFW', 'Game', 'Meme', 'Fanart', 'Chatting', 'Question'];
export const CATEGORY_COLORS = ['#7cc4a8', '#ef6f8e', '#7f8cf0', '#f2a33c', '#c784e0', '#55b6e6', '#e0b33a', '#e57fb0', '#f08a5d', '#5fbf7f'];
const DEFAULT_CAT_COLORS = { SFW: '#5fbf7f', NSFW: '#ef5f7e', Game: '#7f8cf0', Meme: '#f2a33c', Fanart: '#c784e0', Chatting: '#55b6e6', Question: '#e0a92e' };

export const POST_LIMIT = 300;
export const THREAD_TITLE_LIMIT = 100;
export const THREAD_BODY_LIMIT = 10000;
export const COMMENT_LIMIT = 1000;
export const MAX_COMMENT_DEPTH = 8;

export const state = { db: null, media: new Map(), uid: null, ready: false, error: null, email: null, recovery: false };

const SESSION_KEY = 'anarchytext:session';
let version = 0;
const listeners = new Set();
const channel = 'BroadcastChannel' in window ? new BroadcastChannel('anarchytext') : null;
const tabId = uid('tab');

export const getVersion = () => version;
export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }

export function useStore() {
  const [, force] = useReducer((x) => x + 1, 0);
  const seen = version;
  useEffect(() => {
    const off = subscribe(force);
    // Something changed between this render and subscribing (e.g. loading
    // finished before the first paint): catch up, or we'd wait forever.
    if (version !== seen) force();
    return off;
  }, []);
  return state.db;
}

let index = null;
let indexVersion = -1;

const persist = debounce(async () => {
  try {
    await storage.saveDb(state.db);
    channel && channel.postMessage({ type: 'saved', from: tabId });
  } catch (e) {
    console.error(e);
    emitError('Could not save. Your browser storage may be full.');
  }
}, 250);

function emit() { version++; listeners.forEach((fn) => fn()); }
export function commit() { emit(); if (!REMOTE) persist(); }
export function flushSave() { if (!REMOTE) persist.flush(); }

// ------------------------------------------------------- remote writes ---
// Writes go out one at a time, in order, so e.g. a like never reaches the
// server before the post it belongs to. The UI has already updated locally;
// if the server says no, we show why and re-sync from the database.
let writeChain = Promise.resolve();
let pendingWrites = 0;
function setSaving() {
  const root = document.documentElement;
  if (pendingWrites > 0) root.dataset.saving = 'true'; else delete root.dataset.saving;
}
function push(fn, { silent = false } = {}) {
  if (!REMOTE) return Promise.resolve();
  pendingWrites++;
  setSaving();
  const p = writeChain.then(fn);
  writeChain = p.catch(() => {});
  p.finally(() => { pendingWrites--; setSaving(); }).catch(() => {});
  p.catch((e) => {
    console.warn('[sync]', e);
    if (!silent) { emitError(R.friendly(e)); resync(); }
  });
  return p;
}
// Don't lose a like or a comment that's still on its way to the server.
window.addEventListener('beforeunload', (e) => {
  if (REMOTE && pendingWrites > 0) { e.preventDefault(); e.returnValue = ''; }
});

const resync = debounce(() => { refreshRemote().catch(() => {}); }, 400);

function newId(prefix) {
  if (!REMOTE) return uid(prefix);
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const iso = (t = Date.now()) => new Date(t).toISOString();
const settingsSave = (patch) => push(() => R.saveSettings(state.uid, patch));
const profileSave = (patch) => push(() => R.saveProfile(state.uid, patch));

const errorListeners = new Set();
export function onError(fn) { errorListeners.add(fn); return () => errorListeners.delete(fn); }
function emitError(msg) { errorListeners.forEach((fn) => fn(msg)); }

// ---------------------------------------------------------------- boot ---
function readSession() {
  try { return JSON.parse(localStorage.getItem(SESSION_KEY) || '{}'); } catch { return {}; }
}
function writeSession(s) {
  try { localStorage.setItem(SESSION_KEY, JSON.stringify(s)); } catch { /* ignore */ }
}
export function getSession() {
  const s = readSession();
  return { uid: s.uid || null, accounts: Array.isArray(s.accounts) ? s.accounts : [] };
}

export async function init() {
  if (REMOTE) return initRemote();
  const { db, media } = await storage.loadAll();
  state.media = media;
  if (!db || !db.users || db.seedVersion !== SEED_VERSION && !db.userCreated) {
    state.db = buildSeed(Date.now());
    seedMedia();
    await storage.saveDb(state.db).catch(() => {});
  } else {
    state.db = migrate(db);
  }
  const s = getSession();
  state.uid = s.uid && state.db.users[s.uid] && !state.db.users[s.uid].demo ? s.uid : null;
  if (!state.uid && s.uid) writeSession({ ...s, uid: null });
  state.ready = true;
  processDemoQueue();
  setInterval(processDemoQueue, 4000);
  if (channel) {
    channel.onmessage = (e) => { if (e.data?.from !== tabId && e.data?.type === 'saved') reloadFromStorage(); };
  }
  // Another tab logged in/out or switched accounts: follow it. A brand-new
  // account may not be in our copy of the data yet, so load it first.
  window.addEventListener('storage', (e) => {
    if (e.key !== SESSION_KEY) return;
    const ns = getSession();
    if (ns.uid === state.uid) return;
    if (!ns.uid || state.db.users[ns.uid]) { state.uid = ns.uid; pendingSessionUid = null; emit(); }
    else { pendingSessionUid = ns.uid; reloadFromStorage(); }
  });
  emit();
}

// ------------------------------------------------------------ remote boot ---
let loadToken = 0;
async function loadRemote(uid) {
  const token = ++loadToken;
  // Keep what's on screen: re-fetch the boards/threads opened most recently.
  const keep = [...loaded.keys()].slice(-6);
  const db = await R.loadEverything(uid, defaultPrefs);
  const parts = await Promise.all(keep.map((k) => fetchPart(k).catch(() => null)));
  if (token !== loadToken) return; // a newer load won
  loaded.clear();
  keep.forEach((k, i) => { if (parts[i]) { mergePart(db, parts[i], uid); loaded.set(k, true); } });
  state.db = db;
  state.uid = uid && db.users[uid] ? uid : null;
  R.listen(state.uid, { change: onRealtime });
  if (state.uid) checkTitles();
  emit();
}

export async function refreshRemote() {
  if (!REMOTE || !R.sb) return;
  await loadRemote(state.uid);
}

async function initRemote() {
  await R.connect();
  const qs = new URLSearchParams(location.search);
  const hs = new URLSearchParams(location.hash.slice(1)); // some links answer in the #part
  const arg = (k) => qs.get(k) || hs.get(k);
  const fromLink = qs.has('code') || !!arg('error') || !!arg('error_description') || !!arg('error_code') || hs.has('access_token');
  if (hs.has('access_token') && hs.has('refresh_token')) await R.adoptSession(hs.get('access_token'), hs.get('refresh_token')).catch(() => {});
  const user = await R.currentUser(); // also finishes email-link sign-ins (?code=…)
  if (fromLink) {
    const desc = (arg('error_description') || '').replace(/\+/g, ' ');
    const expired = arg('error_code') === 'otp_expired' || /expired|invalid|not found/i.test(desc);
    // Drop the one-time sign-in code from the address, keep the page.
    history.replaceState(history.state, '', location.pathname);
    if (expired && !user) {
      // The link ran out (or was already used): the log-in page offers a new one.
      import('./router.js').then((r) => r.navigate('login?expired=1', { replace: true }));
    } else {
      setTimeout(() => {
        if (desc) emitError(desc);
        else if (!user) emitError('Your email is confirmed. Log in to continue.');
      }, 600);
    }
  }
  state.email = user?.email || null;
  await loadRemote(user?.id || null);
  if (user && !state.uid) { await R.signOut(); state.email = null; }
  state.ready = true;
  R.onAuthChange((event, session) => {
    const id = session?.user?.id || null;
    state.email = session?.user?.email || null;
    if (event === 'PASSWORD_RECOVERY') {
      state.recovery = true;
      import('./router.js').then((r) => r.navigate('settings/account?recovery=1'));
    }
    if (id !== state.uid) loadRemote(id).catch((e) => emitError(R.friendly(e)));
  });
  emit();
}

function onRealtime(table, payload) {
  const db = state.db;
  if (!db) return;
  const uid = state.uid;
  const row = payload.new;
  const gone = payload.eventType === 'DELETE' ? payload.old?.id : null;
  // Something new references a person/board/thread we haven't loaded yet
  // (e.g. a brand-new account or board): pull a fresh copy instead.
  if (!gone && row) {
    // Comments only matter for threads whose comments are on screen; the
    // thread's own update carries the new comment count.
    if (table === 'comments' && !loaded.has('t:' + row.thread_id) && row.author_id !== uid) return;
    const unknown = (table !== 'notifications' && row.author_id && !db.users[row.author_id])
      || (table === 'threads' && !db.boards[row.board_id])
      || (table === 'notifications' && row.actor && !db.users[row.actor]);
    if (unknown) { resync(); return; }
  }
  if (table === 'posts') {
    if (gone) delete db.posts[gone];
    else {
      const prev = db.posts[row.id];
      const myOpt = prev?.poll ? prev.poll.options.findIndex((o) => o.votes.includes(uid)) : -1;
      const p = R.toPost(row, uid, myOpt >= 0 ? myOpt : undefined);
      if (prev) { p.likes = prev.likes; p.reposts = prev.reposts; }
      db.posts[row.id] = p;
    }
  } else if (table === 'threads') {
    if (gone) delete db.threads[gone];
    else {
      const prev = db.threads[row.id];
      db.threads[row.id] = R.toThread(row, uid, prev?.votes?.[uid]);
      const b = db.boards[row.board_id];
      if (b && row.no >= (b.nextNo || 1)) b.nextNo = row.no + 1;
    }
  } else if (table === 'comments') {
    if (gone) delete db.comments[gone];
    else db.comments[row.id] = R.toComment(row, uid, db.comments[row.id]?.votes?.[uid]);
  } else if (table === 'badges') {
    if (payload.eventType === 'DELETE') dropBadgeLocally(payload.old?.id);
    else if (row) db.badges[row.id] = R.toBadge(row);
  } else if (table === 'user_badges') {
    const r = payload.eventType === 'DELETE' ? payload.old : row;
    const u = r && db.users[r.user_id];
    if (!u) return;
    u.badges = (u.badges || []).filter((a) => a.id !== r.badge_id);
    if (payload.eventType !== 'DELETE') {
      u.badges.push(R.toAward(r));
      if (!db.badges[r.badge_id]) { resync(); return; }
    }
  } else if (table === 'notifications') {
    if (row && row.recipient === uid && !db.notifications.some((n) => n.id === row.id)) {
      const n = R.toNotif(row);
      // a re-like replaces the older copy of the same notification
      db.notifications = db.notifications.filter((x) => !(x.type === n.type && x.from && x.from === n.from && x.target === n.target));
      db.notifications.unshift(n);
      // An older thread (or a comment on one) we haven't loaded: fetch it so the notification can show it.
      if (n.kind === 'thread' && (!db.threads[n.target] || (n.extra && !db.comments[n.extra]))) {
        ensure(`ref:${db.threads[n.target] ? '' : n.target}/${n.extra && !db.comments[n.extra] ? n.extra : ''}`);
      }
    }
  }
  emit();
}

function seedMedia() {
  for (const [id, m] of Object.entries(state.db.seedMedia || {})) state.media.set(id, m);
}

function migrate(db) {
  db.notifications = db.notifications || [];
  db.demoQueue = db.demoQueue || [];
  db.boards = db.boards || {};
  // Older demo data predates the admin team.
  for (const [id, role] of Object.entries(DEMO_ROLES)) if (db.users[id] && db.users[id].role === undefined) db.users[id].role = role;
  if (!Object.values(db.users).some((u) => u.role === 'owner')) {
    const first = Object.values(db.users).filter((u) => !u.demo).sort((a, b) => a.createdAt - b.createdAt)[0];
    if (first) first.role = 'owner';
  }
  db.modLog = db.modLog || [];
  // Older demo data predates badges.
  if (!db.badges) addSeedBadges(db, Date.now());
  // Older demo data predates board artwork.
  for (const [id, img] of Object.entries(SEED_IMAGES)) { const x = db.boards[id]; if (x && !x.image) x.image = img; }
  db.threads = db.threads || {};
  db.comments = db.comments || {};
  for (const u of Object.values(db.users)) {
    u.following = u.following || {};
    u.bookmarks = u.bookmarks || [];
    u.muted = u.muted || [];
    u.blocked = u.blocked || [];
    u.mutedWords = u.mutedWords || [];
    u.hidden = u.hidden || [];
    u.unlocked = u.unlocked || { newbie: u.createdAt };
    u.badges = u.badges || [];
    u.prefs = { ...defaultPrefs(), ...(u.prefs || {}) };
  }
  state.db = db;
  seedMedia();
  return db;
}

let pendingSessionUid = null;

export async function reloadFromStorage() {
  if (REMOTE) { try { await refreshRemote(); } catch (e) { emitError(R.friendly(e)); } return; }
  try {
    const db = await storage.readDbOnly();
    if (!db) return;
    const extra = await storage.readMissingMedia(state.media);
    extra.forEach((v, k) => state.media.set(k, v));
    state.db = migrate(db);
    if (pendingSessionUid && state.db.users[pendingSessionUid] && getSession().uid === pendingSessionUid) {
      state.uid = pendingSessionUid;
      pendingSessionUid = null;
    }
    if (state.uid && !state.db.users[state.uid]) state.uid = null;
    emit();
  } catch (e) { console.warn('reload failed', e); }
}

// ---------------------------------------------------- on-demand loading ---
// With Supabase, the first load holds recent threads only (see remote.js).
// Keys name what else to fetch: 'b:<board>' a board's threads, 't:<thread>'
// its comments, 'u:<user>' someone's threads, 's:<text>' a thread search,
// 'top' the best threads of all time. The offline demo has everything.
const loaded = new Map(); // key -> true, oldest first
const loading = new Map(); // key -> Promise
const failedAt = new Map(); // key -> time of the last failure

export const isLoaded = (key) => !REMOTE || !key || loaded.has(key);

async function fetchPart(key) {
  const i = key.indexOf(':');
  const kind = i < 0 ? key : key.slice(0, i);
  const id = i < 0 ? '' : key.slice(i + 1);
  if (kind === 'b') return { threads: await R.fetchBoardThreads(id) };
  if (kind === 'u') return { threads: await R.fetchUserThreads(id) };
  if (kind === 's') return { threads: await R.searchThreads(id) };
  if (kind === 'top') return { threads: await R.fetchTopThreads() };
  if (kind === 't') return { comments: await R.fetchThreadComments(id) };
  if (kind === 'ref') { const [t, c] = id.split('/'); return { threads: t ? await R.fetchThreadsById([t]) : [], comments: c ? await R.fetchCommentsById([c]) : [] }; }
  return {};
}

function mergePart(db, part, uid = state.uid) {
  for (const r of part.threads || []) {
    if (!db.boards[r.board_id]) continue;
    const prev = db.threads[r.id];
    db.threads[r.id] = R.toThread(r, uid, prev ? prev.votes?.[uid] : R.myVotes.thread.get(r.id));
  }
  for (const r of part.comments || []) {
    const prev = db.comments[r.id];
    db.comments[r.id] = R.toComment(r, uid, prev ? prev.votes?.[uid] : R.myVotes.comment.get(r.id));
  }
}

export function ensure(key) {
  if (isLoaded(key)) return Promise.resolve();
  if (loading.has(key)) return loading.get(key);
  if (Date.now() - (failedAt.get(key) || 0) < 15000) return Promise.resolve();
  const db = state.db;
  const p = fetchPart(key)
    .then((part) => {
      if (state.db !== db) return; // everything was reloaded meanwhile; the next render asks again
      mergePart(db, part);
      loaded.delete(key);
      loaded.set(key, true);
      emit();
    })
    .catch((e) => { failedAt.set(key, Date.now()); emitError(R.friendly(e)); })
    .finally(() => loading.delete(key));
  loading.set(key, p);
  return p;
}

// Ask for data a screen needs; true once it's here.
export function useEnsure(...keys) {
  const want = keys.filter(Boolean);
  useEffect(() => { want.forEach((k) => ensure(k)); });
  return want.every(isLoaded);
}

// ------------------------------------------------------------- selectors ---
export const me = () => (state.uid ? state.db.users[state.uid] : null);
export const getUser = (id) => state.db.users[id] || null;
export const userByHandle = (h) => Object.values(state.db.users).find((u) => u.handle === String(h).toLowerCase()) || null;
export const getPost = (id) => state.db.posts[id] || null;
export const getThread = (id) => state.db.threads[id] || null;
export const getBoard = (id) => state.db.boards[id] || null;
export const boardBySlug = (slug) => Object.values(state.db.boards).find((b) => b.slug === slug) || null;
export const threadByNo = (boardId, no) => Object.values(state.db.threads).find((t) => t.boardId === boardId && t.no === Number(no)) || null;
// Media entries are ids into the local image store (demo) or {src,w,h} objects (Supabase).
export const mediaSrc = (id) => (id && typeof id === 'object' ? id : state.media.get(id) || null);

export function getIndex() {
  if (indexVersion === version && index) return index;
  const db = state.db;
  const replies = {}, quotes = {}, followers = {}, comments = {}, boardThreads = {};
  for (const p of Object.values(db.posts)) {
    if (p.replyTo) (replies[p.replyTo] = replies[p.replyTo] || []).push(p.id);
    if (p.quoteOf && !p.deleted) (quotes[p.quoteOf] = quotes[p.quoteOf] || []).push(p.id);
  }
  for (const u of Object.values(db.users)) {
    for (const f of Object.keys(u.following || {})) (followers[f] = followers[f] || new Set()).add(u.id);
  }
  for (const c of Object.values(db.comments)) {
    (comments[c.threadId] = comments[c.threadId] || []).push(c.id);
  }
  for (const t of Object.values(db.threads)) {
    if (!t.deleted && db.boards[t.boardId]) (boardThreads[t.boardId] = boardThreads[t.boardId] || []).push(t.id);
  }
  index = { replies, quotes, followers, comments, boardThreads };
  indexVersion = version;
  return index;
}

export const likeCount = (p) => (p.baseLikes || 0) + Object.keys(p.likes || {}).length;
export const repostCount = (p) => (p.baseReposts || 0) + Object.keys(p.reposts || {}).length;
export const replyCount = (p) => (getIndex().replies[p.id] || []).filter((id) => !state.db.posts[id]?.deleted).length + (p.baseReplies || 0);
export const quoteCount = (p) => (getIndex().quotes[p.id] || []).length;
export const followerCount = (uid) => (getIndex().followers[uid]?.size || 0) + (state.db.users[uid]?.baseFollowers || 0);
export const followingCount = (uid) => Object.keys(state.db.users[uid]?.following || {}).length;
export const followersOf = (uid) => [...(getIndex().followers[uid] || [])];
export const isFollowing = (a, b) => !!(a && state.db.users[a]?.following?.[b]);
export const hasLiked = (p) => !!(state.uid && p.likes?.[state.uid]);
export const hasReposted = (p) => !!(state.uid && p.reposts?.[state.uid]);
export const isBookmarked = (k, id) => !!me()?.bookmarks.some((b) => b.k === k && b.id === id);

export function voteTally(item) {
  let up = item.baseUp || 0, down = item.baseDown || 0;
  for (const v of Object.values(item.votes || {})) { if (v > 0) up++; else if (v < 0) down++; }
  return { up, down, score: up - down };
}
export const myVote = (item) => (state.uid ? item.votes?.[state.uid] || 0 : 0);
export const threadComments = (tid) => (getIndex().comments[tid] || []).map((id) => state.db.comments[id]).filter(Boolean);
export function commentCount(tid) {
  const t = state.db.threads[tid];
  // Until a thread's comments are loaded, trust the server's count.
  if (REMOTE && t && !loaded.has('t:' + tid)) return t.commentTotal || 0;
  return threadComments(tid).filter((c) => !c.deleted).length;
}
export const boardThreadList = (bid) => (getIndex().boardThreads[bid] || []).map((id) => state.db.threads[id]);
export function boardThreadCount(b) {
  if (REMOTE && !loaded.has('b:' + b.id)) return Math.max(b.threadTotal || 0, boardThreadList(b.id).length);
  return boardThreadList(b.id).length;
}
export function isBest(t) {
  const b = state.db.boards[t.boardId];
  const { up, down } = voteTally(t);
  return up >= (b?.bestThreshold || 10) && up > down * 2;
}
export const subscriberCount = (b) => Object.keys(b.subscribers || {}).length + (b.baseSubscribers || 0);
export const categoryOf = (board, catId) => board?.categories.find((c) => c.id === catId) || null;
// ---- admin team: Owner > Elder Moderator > Moderator ----
export const ROLES = {
  owner: { label: 'Owner', rank: 3, icon: 'crown' },
  elder: { label: 'Elder Moderator', rank: 2, icon: 'shield' },
  moderator: { label: 'Moderator', rank: 1, icon: 'shield' },
};
export const roleRank = (u) => ROLES[u?.role]?.rank || 0;
export const myRank = () => roleRank(me());
export const isStaff = () => myRank() >= 1;
// Owner and Elder Moderators manage every board.
export const isAdmin = () => myRank() >= 2;
export const isBanned = (u) => !!u && (u.bannedUntil || 0) > Date.now();
// The team can act on people ranked below them, never on themselves.
export const canModerate = (target) => !!(target && state.uid && target.id !== state.uid && isStaff() && roleRank(target) < myRank());
// Roles the signed-in person may hand out: always below their own rank.
export const assignableRoles = () => Object.keys(ROLES).filter((r) => r !== 'owner' && ROLES[r].rank < myRank());
export const teamMembers = () => Object.values(state.db.users).filter((u) => ROLES[u.role]).sort((a, b) => roleRank(b) - roleRank(a) || a.createdAt - b.createdAt);

export const isBoardManager = (b) => !!(b && state.uid && (b.ownerId === state.uid || isAdmin()));
// Who may start threads: everyone, the board's managers, or only the admin team (Announcements).
export function canStartThread(b) {
  if (!b || !state.uid || isBanned(me())) return false;
  const policy = b.postPolicy || 'everyone';
  if (policy === 'staff') return isStaff();
  if (policy === 'managers') return isBoardManager(b);
  return true;
}

export function prefs() {
  return me()?.prefs || defaultPrefs();
}
export function defaultPrefs() {
  return {
    nsfw: 'blur', // blur | show | hide
    notif: { like: true, repost: true, reply: true, mention: true, follow: true, quote: true, comment: true, vote: true, club: true },
    demo: true,
    startPage: 'home',
    pageSize: 20,
  };
}

// Content filters: blocked/muted users and muted words.
export function isHiddenFor(item, text) {
  const u = me();
  if (!u) return false;
  if (u.blocked.includes(item.authorId) || u.muted.includes(item.authorId)) return true;
  const author = state.db.users[item.authorId];
  if (author && author.blocked?.includes(u.id)) return true;
  if (u.mutedWords.length && text) {
    const low = text.toLowerCase();
    if (u.mutedWords.some((w) => w && low.includes(w.toLowerCase()))) return true;
  }
  return false;
}

// -------------------------------------------------------------- guards ---
export class ActionError extends Error {}
function requireMe() {
  const u = me();
  if (!u) throw new ActionError('Log in to do that');
  return u;
}
// Signed in and not banned: needed for anything that posts or changes public data.
function requireActive() {
  const u = requireMe();
  if (isBanned(u)) throw new ActionError('Your account is suspended');
  return u;
}

// ---------------------------------------------------------------- auth ---
async function hashPassword(password, salt) {
  if (window.crypto?.subtle) {
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: enc.encode(salt), iterations: 120000, hash: 'SHA-256' }, key, 256);
    return { algo: 'pbkdf2', hash: Array.from(new Uint8Array(bits), (b) => b.toString(16).padStart(2, '0')).join('') };
  }
  let h = password + salt;
  for (let i = 0; i < 5000; i++) h = hashString(h + i).toString(36) + h.slice(0, 64);
  return { algo: 'fallback', hash: h.slice(0, 64) };
}

export function handleAvailable(handle, exceptId) {
  const h = handle.toLowerCase();
  if (['home', 'settings', 'explore', 'admin', 'anarchytext', 'login', 'signup', 'threads', 'clubs'].includes(h) && !exceptId) return false;
  return !Object.values(state.db.users).some((u) => u.handle === h && u.id !== exceptId);
}

export function validateHandle(handle, exceptId) {
  const h = (handle || '').toLowerCase();
  if (h.length < 3) return 'At least 3 characters';
  if (h.length > 20) return 'At most 20 characters';
  if (!HANDLE_RE.test(h)) return 'Only letters, numbers and _';
  if (!handleAvailable(h, exceptId)) return 'That handle is taken';
  return null;
}

function addSessionAccount(id) {
  const s = getSession();
  const accounts = [id, ...s.accounts.filter((a) => a !== id)].slice(0, 5);
  writeSession({ uid: id, accounts });
}

export async function signup({ name, handle, password, avatar, email }) {
  const h = handle.trim().toLowerCase();
  const err = validateHandle(h);
  if (err) throw new ActionError(err);
  if (!name.trim()) throw new ActionError('Pick a display name');
  if (password.length < 6) throw new ActionError('Password needs 6+ characters');
  if (REMOTE) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((email || '').trim())) throw new ActionError('Enter a valid email address');
    const { user, session } = await R.signUp({ email: email.trim(), password, name: name.trim().slice(0, 40), handle: h, avatar: avatar || randomAvatar() });
    if (!session) return { needsConfirm: true, email: email.trim() };
    state.email = user.email;
    await loadRemote(user.id);
    return me();
  }
  const salt = uid('s');
  const pass = { salt, ...(await hashPassword(password, salt)) };
  const id = uid('u');
  const now = Date.now();
  state.db.users[id] = {
    id, handle: h, name: name.trim().slice(0, 40), bio: '', location: '', website: '', pronouns: '',
    avatar: avatar || randomAvatar(), banner: { type: 'grad', value: 0 }, accent: null,
    title: { kind: 'badge', id: 'newbie' }, createdAt: now, demo: false,
    following: {}, bookmarks: [], muted: [], blocked: [], mutedWords: [], hidden: [], pinnedPost: null,
    unlocked: { newbie: now }, appearance: null, prefs: defaultPrefs(), pass,
    // The first account made in the demo runs it.
    role: Object.values(state.db.users).some((x) => x.role === 'owner') ? null : 'owner',
  };
  state.db.userCreated = true;
  state.uid = id;
  addSessionAccount(id);
  pushNotif(id, { type: 'welcome' });
  commit();
  persist.flush();
  return state.db.users[id];
}

// Signed up but not confirmed yet: send the confirmation link again.
export async function resendConfirmation(email) {
  const e = (email || '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new ActionError('Enter a valid email address');
  if (!REMOTE) return;
  await R.resendConfirmation(e);
}

export async function login(handle, password) {
  if (REMOTE) {
    const user = await R.signIn(handle.trim(), password);
    state.email = user.email;
    await loadRemote(user.id);
    if (!me()) throw new ActionError('That account no longer exists');
    return me();
  }
  const u = userByHandle(handle.trim().replace(/^@/, ''));
  if (!u || u.demo || !u.pass) throw new ActionError('No account with that handle on this device');
  const { hash } = await hashPassword(password, u.pass.salt);
  if (hash !== u.pass.hash) throw new ActionError('Wrong password');
  state.uid = u.id;
  addSessionAccount(u.id);
  commit();
  return u;
}

export function switchAccount(id) {
  if (REMOTE) return;
  if (!state.db.users[id] || state.db.users[id].demo) return;
  state.uid = id;
  addSessionAccount(id);
  emit();
}

export function logout() {
  if (REMOTE) {
    state.uid = null;
    state.email = null;
    emit();
    R.signOut().finally(() => loadRemote(null).catch(() => {}));
    return;
  }
  const s = getSession();
  const accounts = s.accounts.filter((a) => a !== state.uid);
  state.uid = null;
  writeSession({ uid: null, accounts });
  emit();
}

export const sessionAccounts = () => (REMOTE ? [] : getSession().accounts.map((id) => state.db.users[id]).filter((u) => u && !u.demo));
export const deviceAccounts = () => (REMOTE ? [] : Object.values(state.db.users).filter((u) => !u.demo));

export async function sendPasswordReset(email) {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((email || '').trim())) throw new ActionError('Enter the email you signed up with');
  await R.sendPasswordReset(email.trim());
}

export async function changePassword(current, next) {
  const u = requireMe();
  if (REMOTE) {
    if (next.length < 6) throw new ActionError('New password needs 6+ characters');
    if (!state.recovery) {
      try { await R.signIn(state.email, current); } catch { throw new ActionError('Current password is wrong'); }
    }
    await R.setPassword(next);
    state.recovery = false;
    emit();
    return;
  }
  const { hash } = await hashPassword(current, u.pass.salt);
  if (hash !== u.pass.hash) throw new ActionError('Current password is wrong');
  if (next.length < 6) throw new ActionError('New password needs 6+ characters');
  const salt = uid('s');
  u.pass = { salt, ...(await hashPassword(next, salt)) };
  commit();
}

export function changeHandle(handle) {
  const u = requireMe();
  const err = validateHandle(handle, u.id);
  if (err) throw new ActionError(err);
  u.handle = handle.toLowerCase();
  commit();
  profileSave({ handle: u.handle });
}

export async function deleteAccount(password) {
  const u = requireMe();
  if (REMOTE) {
    try { await R.signIn(state.email, password); } catch { throw new ActionError('Wrong password'); }
    const mine = [
      ...Object.values(state.db.posts).filter((p) => p.authorId === u.id).flatMap((p) => p.media || []),
      ...Object.values(state.db.threads).filter((t) => t.authorId === u.id).flatMap((t) => t.media || []),
      u.avatar?.type === 'img' ? u.avatar.media : null,
      u.banner?.type === 'img' ? u.banner.media : null,
    ].filter(Boolean);
    await R.removeImages(mine);
    await R.W.rpc('delete_my_account');
    await R.signOut();
    state.uid = null;
    await loadRemote(null);
    return;
  }
  const { hash } = await hashPassword(password, u.pass.salt);
  if (hash !== u.pass.hash) throw new ActionError('Wrong password');
  const db = state.db;
  const mediaToDrop = [];
  for (const p of Object.values(db.posts)) {
    if (p.authorId === u.id) { mediaToDrop.push(...(p.media || [])); delete db.posts[p.id]; }
    else { delete p.likes?.[u.id]; delete p.reposts?.[u.id]; p.poll?.options.forEach((o) => { o.votes = o.votes.filter((v) => v !== u.id); }); }
  }
  for (const t of Object.values(db.threads)) {
    if (t.authorId === u.id) { mediaToDrop.push(...(t.media || [])); delete db.threads[t.id]; } else delete t.votes?.[u.id];
  }
  for (const c of Object.values(db.comments)) {
    if (c.authorId === u.id || !db.threads[c.threadId]) delete db.comments[c.id]; else delete c.votes?.[u.id];
  }
  for (const b of Object.values(db.boards)) { delete b.subscribers?.[u.id]; if (b.ownerId === u.id) b.ownerId = 'u_official'; }
  for (const o of Object.values(db.users)) delete o.following?.[u.id];
  db.notifications = db.notifications.filter((n) => n.to !== u.id && n.from !== u.id);
  if (u.avatar?.type === 'img') mediaToDrop.push(u.avatar.media);
  if (u.banner?.type === 'img') mediaToDrop.push(u.banner.media);
  delete db.users[u.id];
  dropMedia(mediaToDrop);
  logout();
  commit();
}

// --------------------------------------------------------------- media ---
export async function addMedia(img) {
  if (REMOTE) {
    requireActive();
    try { return await R.uploadImage(state.uid, img); } catch (e) { throw new ActionError(R.friendly(e)); }
  }
  const id = uid('m');
  state.media.set(id, img);
  await storage.putMedia(id, img, state.media).catch((e) => {
    state.media.delete(id);
    throw new ActionError('Not enough storage space for that image');
  });
  return id;
}
function dropMedia(ids) {
  if (REMOTE) { R.removeImages(ids.filter((x) => x && typeof x === 'object')); return; }
  const real = ids.filter((id) => id && !String(id).startsWith('seed_'));
  real.forEach((id) => state.media.delete(id));
  storage.deleteMedia(real, state.media).catch(() => {});
}

// ------------------------------------------------------- notifications ---
const NOTIF_PREF = { like: 'like', repost: 'repost', reply: 'reply', mention: 'mention', follow: 'follow', quote: 'quote', comment: 'comment', comment_reply: 'comment', thread_vote: 'vote', board_sub: 'club' }; // 'club' = new board subscribers (kept for saved settings)

function pushNotif(to, n) {
  if (REMOTE) {
    // Everything else is created by database triggers.
    if (to !== state.uid || n.type !== 'title') return;
    const id = newId('n');
    state.db.notifications.unshift({ id, to, read: false, at: Date.now(), ...n });
    push(() => R.W.insert('notifications', { id, recipient: to, type: 'title', target: n.target }));
    return;
  }
  const target = state.db.users[to];
  if (!target || target.demo) return;
  if (n.from && n.from === to) return;
  if (n.from && (target.blocked.includes(n.from) || target.muted.includes(n.from))) return;
  const prefKey = NOTIF_PREF[n.type];
  if (prefKey && target.prefs?.notif && target.prefs.notif[prefKey] === false) return;
  // Avoid duplicate likes etc. from toggling on/off repeatedly.
  if (n.from && ['like', 'repost', 'follow', 'thread_vote'].includes(n.type)) {
    const dup = state.db.notifications.find((x) => x.to === to && x.type === n.type && x.from === n.from && x.target === n.target);
    if (dup) { dup.at = Date.now(); dup.read = false; return; }
  }
  state.db.notifications.unshift({ id: uid('n'), to, read: false, at: Date.now(), ...n });
  if (state.db.notifications.length > 600) state.db.notifications.length = 600;
}

export const myNotifications = () => (state.uid ? state.db.notifications.filter((n) => n.to === state.uid) : []);
export const unreadCount = () => myNotifications().filter((n) => !n.read).length;
export function markAllRead() {
  let changed = false;
  for (const n of myNotifications()) if (!n.read) { n.read = true; changed = true; }
  if (changed) {
    commit();
    push(() => R.W.update('notifications', { read: true }, { recipient: state.uid, read: false }));
  }
}
export function clearNotifications() {
  state.db.notifications = state.db.notifications.filter((n) => n.to !== state.uid);
  commit();
  push(() => R.W.remove('notifications', { recipient: state.uid }));
}

// --------------------------------------------------------------- posts ---
export function createPost({ text = '', media = [], poll = null, replyTo = null, quoteOf = null, sensitive = false }) {
  const u = requireActive();
  text = text.trim();
  if (!text && !media.length && !poll && !quoteOf) throw new ActionError('Write something first');
  if ([...text].length > POST_LIMIT * 1.2) throw new ActionError('That post is too long');
  const parent = replyTo ? state.db.posts[replyTo] : null;
  if (replyTo && (!parent || parent.deleted)) throw new ActionError('That post is no longer available');
  const id = newId('p');
  const now = Date.now();
  const p = {
    id, authorId: u.id, text, media, createdAt: now, editedAt: null,
    replyTo, rootId: parent ? parent.rootId || parent.id : null, quoteOf,
    sensitive: !!sensitive, likes: {}, reposts: {}, baseLikes: 0, baseReposts: 0, views: 0,
    poll: poll ? {
      options: poll.options.map((t) => ({ text: t.trim().slice(0, 40), votes: [], base: 0 })),
      endsAt: now + poll.duration,
    } : null,
  };
  state.db.posts[id] = p;
  if (parent) pushNotif(parent.authorId, { type: 'reply', from: u.id, kind: 'post', target: id });
  if (quoteOf && state.db.posts[quoteOf]) pushNotif(state.db.posts[quoteOf].authorId, { type: 'quote', from: u.id, kind: 'post', target: id });
  for (const h of extractMentions(text)) {
    const m = userByHandle(h);
    if (m && m.id !== parent?.authorId) pushNotif(m.id, { type: 'mention', from: u.id, kind: 'post', target: id });
  }
  scheduleDemo('post', id);
  push(() => R.W.insert('posts', {
    id, author_id: u.id, text, media, reply_to: replyTo, quote_of: quoteOf, sensitive: !!sensitive,
    poll: p.poll ? { options: p.poll.options.map((o) => o.text), endsAt: p.poll.endsAt } : null,
  }));
  checkTitles();
  commit();
  return p;
}

export function editPost(id, text) {
  const u = requireActive();
  const p = state.db.posts[id];
  if (!p || p.authorId !== u.id) throw new ActionError('You can only edit your own posts');
  text = text.trim();
  if (!text && !p.media.length && !p.poll) throw new ActionError('Post cannot be empty');
  p.text = text;
  p.editedAt = Date.now();
  commit();
  push(() => R.W.update('posts', { text, edited_at: iso(p.editedAt) }, { id }));
}

export function deletePost(id) {
  const u = requireMe();
  const p = state.db.posts[id];
  if (!p) return;
  const own = p.authorId === u.id;
  const asMod = !own && canModerate(getUser(p.authorId));
  if (!own && !asMod) throw new ActionError('You can only delete your own posts');
  if (asMod) logModAction(p.authorId, 'delete_post', p.text);
  dropMedia(p.media || []);
  const hasReplies = (getIndex().replies[id] || []).length > 0;
  if (hasReplies) Object.assign(p, { deleted: true, text: '', media: [], poll: null });
  else delete state.db.posts[id];
  if (u.pinnedPost === id) { u.pinnedPost = null; profileSave({ pinnedPost: null }); }
  state.db.notifications = state.db.notifications.filter((n) => !(n.kind === 'post' && n.target === id));
  commit();
  push(() => (asMod ? R.W.rpc('mod_delete', { p_kind: 'post', p_id: id })
    : hasReplies ? R.W.update('posts', { deleted: true, text: '', media: [], poll: null }, { id })
      : R.W.remove('posts', { id })));
}

export function toggleLike(id) {
  const u = requireActive();
  const p = state.db.posts[id];
  if (!p || p.deleted) return false;
  if (p.likes[u.id]) {
    delete p.likes[u.id];
    commit();
    push(() => R.W.remove('post_likes', { post_id: id, user_id: u.id }));
    return false;
  }
  p.likes[u.id] = Date.now();
  pushNotif(p.authorId, { type: 'like', from: u.id, kind: 'post', target: id });
  checkTitles(p.authorId);
  commit();
  push(() => R.W.insert('post_likes', { post_id: id, user_id: u.id }));
  return true;
}

export function toggleRepost(id) {
  const u = requireActive();
  const p = state.db.posts[id];
  if (!p || p.deleted) return false;
  if (p.reposts[u.id]) {
    delete p.reposts[u.id];
    commit();
    push(() => R.W.remove('post_reposts', { post_id: id, user_id: u.id }));
    return false;
  }
  p.reposts[u.id] = Date.now();
  pushNotif(p.authorId, { type: 'repost', from: u.id, kind: 'post', target: id });
  commit();
  push(() => R.W.insert('post_reposts', { post_id: id, user_id: u.id }));
  return true;
}

export function toggleBookmark(k, id) {
  const u = requireMe();
  const i = u.bookmarks.findIndex((b) => b.k === k && b.id === id);
  if (i >= 0) { u.bookmarks.splice(i, 1); commit(); settingsSave({ bookmarks: u.bookmarks }); return false; }
  u.bookmarks.unshift({ k, id, at: Date.now() });
  u.bookmarks.length = Math.min(u.bookmarks.length, 2000);
  checkTitles();
  commit();
  settingsSave({ bookmarks: u.bookmarks });
  return true;
}

export function votePoll(id, optionIndex) {
  const u = requireActive();
  const p = state.db.posts[id];
  if (!p?.poll) return;
  if (Date.now() > p.poll.endsAt) throw new ActionError('This poll has ended');
  if (p.poll.options.some((o) => o.votes.includes(u.id))) return;
  if (!p.poll.options[optionIndex]) return;
  p.poll.options[optionIndex].votes.push(u.id);
  commit();
  push(() => R.W.insert('poll_votes', { post_id: id, user_id: u.id, option: optionIndex }));
}

export const pollVoted = (p) => !!(state.uid && p.poll?.options.some((o) => o.votes.includes(state.uid)));

export function togglePin(id) {
  const u = requireActive();
  u.pinnedPost = u.pinnedPost === id ? null : id;
  commit();
  profileSave({ pinnedPost: u.pinnedPost });
  return u.pinnedPost === id;
}

const seen = new Set();
export function markViewed(kind, id) {
  const key = kind + id;
  if (seen.has(key)) return;
  seen.add(key);
  let ss = null;
  try { ss = sessionStorage; if (ss.getItem('v:' + key)) return; ss.setItem('v:' + key, '1'); } catch { /* ignore */ }
  const item = kind === 'post' ? state.db.posts[id] : state.db.threads[id];
  if (!item) return;
  item.views = (item.views || 0) + 1;
  commit();
  if (REMOTE) R.W.rpc('increment_views', { p_kind: kind, p_id: id }).catch(() => {});
}

export function hidePost(id) {
  const u = requireMe();
  if (!u.hidden.includes(id)) u.hidden.push(id);
  commit();
  settingsSave({ hidden: u.hidden });
}

// -------------------------------------------------------------- people ---
export function toggleFollow(targetId) {
  const u = requireActive();
  if (targetId === u.id) return false;
  if (u.following[targetId]) {
    delete u.following[targetId];
    commit();
    push(() => R.W.remove('follows', { follower_id: u.id, followee_id: targetId }));
    return false;
  }
  u.following[targetId] = Date.now();
  if (u.blocked.includes(targetId)) { u.blocked = u.blocked.filter((b) => b !== targetId); settingsSave({ blocked: u.blocked }); }
  push(() => R.W.insert('follows', { follower_id: u.id, followee_id: targetId }));
  pushNotif(targetId, { type: 'follow', from: u.id, kind: 'user', target: targetId });
  if (state.db.users[targetId]?.demo) scheduleDemo('follow', targetId);
  checkTitles();
  checkTitles(targetId);
  commit();
  return true;
}

export function toggleMute(targetId) {
  const u = requireMe();
  const on = !u.muted.includes(targetId);
  u.muted = on ? [...u.muted, targetId] : u.muted.filter((x) => x !== targetId);
  commit();
  settingsSave({ muted: u.muted });
  return on;
}

export function toggleBlock(targetId) {
  const u = requireMe();
  const on = !u.blocked.includes(targetId);
  u.blocked = on ? [...u.blocked, targetId] : u.blocked.filter((x) => x !== targetId);
  if (on) { delete u.following[targetId]; const t = state.db.users[targetId]; if (t) delete t.following[u.id]; }
  commit();
  settingsSave({ blocked: u.blocked });
  if (on) {
    push(() => R.W.remove('follows', { follower_id: u.id, followee_id: targetId }));
    push(() => R.W.remove('follows', { follower_id: targetId, followee_id: u.id }));
  }
  return on;
}

export function updateProfile(patch) {
  const u = requireActive();
  const old = { avatar: u.avatar, banner: u.banner };
  Object.assign(u, patch);
  if (patch.avatar && old.avatar?.type === 'img' && old.avatar.media !== patch.avatar.media) dropMedia([old.avatar.media]);
  if (patch.banner && old.banner?.type === 'img' && old.banner.media !== patch.banner.media) dropMedia([old.banner.media]);
  commit();
  profileSave(patch);
}

export function updatePrefs(patch) {
  const u = requireMe();
  u.prefs = { ...u.prefs, ...patch };
  commit();
  settingsSave({ prefs: u.prefs });
}

const saveAppearanceRemote = debounce(() => { const u = me(); if (u) settingsSave({ appearance: u.appearance }); }, 800);
export function saveAppearance(app) {
  const u = me();
  if (u) { u.appearance = app; commit(); saveAppearanceRemote(); }
}

export function setMutedWords(words) {
  const u = requireMe();
  u.mutedWords = words;
  commit();
  settingsSave({ mutedWords: words });
}

export function suggestedUsers(limit = 5) {
  const u = me();
  const exclude = new Set([u?.id, ...(u ? Object.keys(u.following) : []), ...(u?.blocked || [])]);
  return Object.values(state.db.users)
    .filter((x) => !exclude.has(x.id))
    .sort((a, b) => followerCount(b.id) - followerCount(a.id))
    .slice(0, limit);
}

// -------------------------------------------------------------- titles ---
export function userStats(id) {
  const db = state.db;
  const u = db.users[id];
  const posts = Object.values(db.posts).filter((p) => p.authorId === id && !p.deleted);
  const threads = Object.values(db.threads).filter((t) => t.authorId === id && !t.deleted);
  const catName = (t) => categoryOf(db.boards[t.boardId], t.categoryId)?.name;
  return {
    posts: posts.length,
    threads: threads.length,
    likesReceived: posts.reduce((n, p) => n + Object.keys(p.likes).length, 0),
    bestThreads: threads.filter(isBest).length,
    nightPosts: posts.filter((p) => new Date(p.createdAt).getHours() < 5).length + threads.filter((t) => new Date(t.createdAt).getHours() < 5).length,
    founded: Object.values(db.boards).filter((b) => b.ownerId === id).length,
    bookmarks: u?.bookmarks.length || 0,
    following: Object.keys(u?.following || {}).length,
    polls: posts.filter((p) => p.poll).length,
    fanart: threads.filter((t) => catName(t) === 'Fanart').length,
    memes: threads.filter((t) => catName(t) === 'Meme').length,
    comments: Object.values(db.comments).filter((c) => c.authorId === id && !c.deleted).length,
    followers: followerCount(id),
  };
}

let titleToast = null;
export function onTitleUnlocked(fn) { titleToast = fn; }

export function checkTitles(id = state.uid) {
  if (REMOTE && id !== state.uid) return; // other people's titles are theirs to earn on their own device
  const u = state.db.users[id];
  if (!u || u.demo) return;
  const s = userStats(id);
  let changed = false;
  for (const t of TITLES) {
    if (!u.unlocked[t.id] && t.test(s)) {
      u.unlocked[t.id] = Date.now();
      changed = true;
      pushNotif(id, { type: 'title', target: t.id });
      if (id === state.uid && titleToast) setTimeout(() => titleToast(t), 400);
    }
  }
  if (changed && REMOTE) profileSave({ unlocked: u.unlocked });
}

export function setTitle(title) {
  const u = requireActive();
  if (title?.kind === 'badge' && !u.unlocked[title.id]) throw new ActionError('You have not unlocked that title yet');
  if (title?.kind === 'custom') title = { kind: 'custom', text: String(title.text || '').trim().slice(0, 24), color: title.color || 'accent' };
  u.title = title?.kind === 'custom' && !title.text ? null : title;
  commit();
  profileSave({ title: u.title });
}

export function displayTitle(u) {
  if (!u?.title) return null;
  if (u.title.kind === 'custom') return { text: u.title.text, color: u.title.color || 'accent' };
  const t = titleById(u.title.id);
  return t ? { text: t.name, color: u.title.color || t.color } : null;
}

// -------------------------------------------------------------- boards ---
function makeCategories(names) {
  return names.map((n, i) => ({ id: newId('c'), name: n, color: DEFAULT_CAT_COLORS[n] || CATEGORY_COLORS[i % CATEGORY_COLORS.length] }));
}

export function validateSlug(slug, kind, exceptId) {
  if (!/^[a-z0-9][a-z0-9-]{1,30}$/.test(slug)) return 'Use 2-31 lowercase letters, numbers or dashes';
  const list = Object.values(state.db.boards);
  if (list.some((x) => x.slug === slug && x.id !== exceptId)) return 'That address is taken';
  if (['new', 'write', 'manage'].includes(slug)) return 'That address is reserved';
  return null;
}

export async function createBoard({ name, slug, description, icon, color, categories, image = null }) {
  const u = requireActive();
  name = name.trim();
  if (name.length < 2) throw new ActionError('Board name is too short');
  slug = slug || slugify(name) || uid('b').slice(-6);
  const err = validateSlug(slug, 'board');
  if (err) throw new ActionError(err);
  const id = newId('b');
  const board = {
    id, slug, name: name.slice(0, 40), description: (description || '').trim().slice(0, 200), icon: icon || '💬', color: color || '#f6a5c0',
    image, postPolicy: 'everyone',
    ownerId: u.id, categories: makeCategories(categories?.length ? categories : DEFAULT_CATEGORIES),
    allowUserCategories: true, bestThreshold: 10, createdAt: Date.now(), subscribers: { [u.id]: Date.now() }, nextNo: 1,
  };
  if (REMOTE) {
    await push(async () => {
      await R.W.insert('boards', { id, slug, name: board.name, description: board.description, icon: board.icon, color: board.color, image, owner_id: u.id });
      await R.W.insert('categories', board.categories.map((c, i) => ({ id: c.id, board_id: id, name: c.name, color: c.color, position: i, created_by: u.id })));
      await R.W.insert('board_subs', { board_id: id, user_id: u.id });
    }, { silent: true }).catch((e) => { resync(); throw new ActionError(R.friendly(e)); });
  }
  state.db.boards[id] = board;
  checkTitles();
  commit();
  return board;
}

function requireBoardOwner(boardId) {
  const u = requireMe();
  const b = state.db.boards[boardId];
  if (!b) throw new ActionError('Board not found');
  if (b.ownerId !== u.id && !u.isAdmin) throw new ActionError('Only the board manager can do that');
  return b;
}

export function updateBoard(boardId, patch) {
  const b = requireBoardOwner(boardId);
  if (patch.slug && patch.slug !== b.slug) {
    const err = validateSlug(patch.slug, 'board', b.id);
    if (err) throw new ActionError(err);
  }
  if (patch.name !== undefined && patch.name.trim().length < 2) throw new ActionError('Board name is too short');
  Object.assign(b, patch);
  commit();
  const cols = { name: 'name', description: 'description', icon: 'icon', color: 'color', image: 'image', slug: 'slug', allowUserCategories: 'allow_user_categories', bestThreshold: 'best_threshold', postPolicy: 'post_policy' };
  const row = {};
  for (const [k, c] of Object.entries(cols)) if (k in patch) row[c] = patch[k];
  push(() => R.W.update('boards', row, { id: boardId }));
}

export function deleteBoard(boardId) {
  const b = requireBoardOwner(boardId);
  for (const t of Object.values(state.db.threads)) {
    if (t.boardId === b.id) {
      dropMedia(t.media || []);
      for (const c of Object.values(state.db.comments)) if (c.threadId === t.id) delete state.db.comments[c.id];
      delete state.db.threads[t.id];
    }
  }
  delete state.db.boards[b.id];
  commit();
  push(() => R.W.remove('boards', { id: b.id }));
}

export function toggleSubscribe(boardId) {
  const u = requireActive();
  const b = state.db.boards[boardId];
  if (b.subscribers[u.id]) {
    delete b.subscribers[u.id];
    commit();
    push(() => R.W.remove('board_subs', { board_id: b.id, user_id: u.id }));
    return false;
  }
  b.subscribers[u.id] = Date.now();
  pushNotif(b.ownerId, { type: 'board_sub', from: u.id, kind: 'board', target: b.id });
  commit();
  push(() => R.W.insert('board_subs', { board_id: b.id, user_id: u.id }));
  return true;
}

export function canAddCategory(b) {
  return !!state.uid && (b.ownerId === state.uid || b.allowUserCategories || isAdmin());
}

export function addCategory(boardId, name, color) {
  const u = requireActive();
  const b = state.db.boards[boardId];
  if (!b) throw new ActionError('Board not found');
  if (!canAddCategory(b)) throw new ActionError('Only the manager can add categories here');
  name = name.trim().replace(/\s+/g, ' ').slice(0, 16);
  if (!name) throw new ActionError('Give the category a name');
  const existing = b.categories.find((c) => c.name.toLowerCase() === name.toLowerCase());
  if (existing) return existing;
  if (b.categories.length >= 24) throw new ActionError('This board already has 24 categories');
  const cat = { id: newId('c'), name, color: color || CATEGORY_COLORS[b.categories.length % CATEGORY_COLORS.length], by: u.id };
  b.categories.push(cat);
  commit();
  const position = b.categories.length - 1;
  push(() => R.W.insert('categories', { id: cat.id, board_id: b.id, name: cat.name, color: cat.color, position, created_by: u.id }));
  return cat;
}

export function updateCategory(boardId, catId, patch) {
  const b = requireBoardOwner(boardId);
  const c = b.categories.find((x) => x.id === catId);
  if (!c) return;
  if (patch.name !== undefined) {
    patch.name = patch.name.trim().slice(0, 16);
    if (!patch.name) throw new ActionError('Category name cannot be empty');
  }
  Object.assign(c, patch);
  commit();
  const row = {};
  if ('name' in patch) row.name = patch.name;
  if ('color' in patch) row.color = patch.color;
  push(() => R.W.update('categories', row, { id: catId }));
}

export function moveCategory(boardId, catId, dir) {
  const b = requireBoardOwner(boardId);
  const i = b.categories.findIndex((c) => c.id === catId);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= b.categories.length) return;
  [b.categories[i], b.categories[j]] = [b.categories[j], b.categories[i]];
  commit();
  const [a, c] = [b.categories[i], b.categories[j]];
  push(() => R.W.update('categories', { position: i }, { id: a.id }));
  push(() => R.W.update('categories', { position: j }, { id: c.id }));
}

export function removeCategory(boardId, catId) {
  const b = requireBoardOwner(boardId);
  if (b.categories.length <= 1) throw new ActionError('A board needs at least one category');
  b.categories = b.categories.filter((c) => c.id !== catId);
  const fallback = b.categories.find((c) => c.name === 'Chatting') || b.categories[0];
  for (const t of Object.values(state.db.threads)) if (t.boardId === b.id && t.categoryId === catId) t.categoryId = fallback.id;
  commit();
  push(() => R.W.rpc('remove_category', { p_category: catId }));
}

// ----------------------------------------------------------- moderation ---
// "Forever" is stored as the latest date JavaScript can represent, so it
// survives JSON (Infinity would not).
export const BAN_FOREVER = 8.64e15;

function requireOutrank(id) {
  const t = getUser(id);
  if (!t) throw new ActionError('That account no longer exists');
  if (!isStaff()) throw new ActionError('Only the admin team can do that');
  if (!canModerate(t)) throw new ActionError('You can only moderate people ranked below you');
  return t;
}

// The demo keeps its own moderation log; on the live site the database writes it.
function logModAction(targetId, action, detail = '') {
  if (REMOTE) return;
  const u = me();
  const t = getUser(targetId);
  state.db.modLog = [{
    id: uid('m'), at: Date.now(), actor: u?.id || null, actorHandle: u?.handle || '',
    target: targetId, targetHandle: t?.handle || '', action, detail: String(detail || '').slice(0, 200),
  }, ...(state.db.modLog || [])].slice(0, 300);
}

export async function modLog() {
  if (!isStaff()) return [];
  if (REMOTE) return R.fetchModLog();
  return state.db.modLog || [];
}

// hours: how long the ban lasts; 0 means forever.
export function banUser(id, hours, reason = '') {
  const t = requireOutrank(id);
  reason = String(reason || '').trim().slice(0, 200);
  t.bannedUntil = hours > 0 ? Date.now() + hours * HOUR : BAN_FOREVER;
  t.banReason = reason;
  logModAction(id, 'ban', (hours > 0 ? hours + 'h' : 'forever') + (reason ? ' · ' + reason : ''));
  commit();
  push(() => R.W.rpc('mod_ban', { p_user: id, p_hours: hours > 0 ? hours : null, p_reason: reason }));
}

export function unbanUser(id) {
  const t = requireOutrank(id);
  t.bannedUntil = 0;
  t.banReason = '';
  logModAction(id, 'unban');
  commit();
  push(() => R.W.rpc('mod_unban', { p_user: id }));
}

// role: 'elder', 'moderator', or null to take someone off the team.
export function setTeamRole(id, role) {
  const t = requireOutrank(id);
  if (role && !assignableRoles().includes(role)) throw new ActionError('You can only give roles below your own');
  t.role = role || null;
  t.isAdmin = roleRank(t) >= 2;
  logModAction(id, 'set_role', role || 'member');
  commit();
  push(() => R.W.rpc('set_team_role', { p_user: id, p_role: role || null }));
}

// ---------------------------------------------------------------- badges ---
// The Owner and Elder Moderators design badges and hand them out; they show
// on people's profiles.
export const BADGE_COLORS = CATEGORY_COLORS;
export const BADGE_NAME_LIMIT = 24;
export const BADGE_DESC_LIMIT = 120;
export const allBadges = () => Object.values(state.db.badges || {}).sort((a, b) => a.createdAt - b.createdAt);
export const getBadge = (id) => (state.db.badges || {})[id] || null;
// A person's badges, oldest award first: [{ id, by, at, badge }].
export const badgesOf = (u) => (u?.badges || []).map((a) => ({ ...a, badge: getBadge(a.id) })).filter((a) => a.badge).sort((a, b) => a.at - b.at);
export const hasBadge = (u, badgeId) => !!u?.badges?.some((a) => a.id === badgeId);
export const badgeHolders = (badgeId) => Object.values(state.db.users).filter((u) => hasBadge(u, badgeId));
export const canGiveBadges = () => !!state.uid && isAdmin() && !isBanned(me());

function requireBadgeAdmin() {
  if (!state.uid) throw new ActionError('Log in first');
  if (!isAdmin()) throw new ActionError('Only the Owner and Elder Moderators can do that');
  if (isBanned(me())) throw new ActionError('You can’t do that while you’re banned');
}

// The emoji (or symbol) on a badge: one or two characters.
export function badgeEmoji(v) {
  const s = String(v || '').trim();
  if (!s) return '';
  const parts = typeof Intl !== 'undefined' && Intl.Segmenter ? [...new Intl.Segmenter().segment(s)].map((x) => x.segment) : [...s];
  return parts.slice(0, 2).join('').trim();
}

function cleanBadge(fields, exceptId = null) {
  const name = String(fields.name || '').replace(/\s+/g, ' ').trim().slice(0, BADGE_NAME_LIMIT);
  const emoji = badgeEmoji(fields.emoji);
  const description = String(fields.description || '').replace(/\s+/g, ' ').trim().slice(0, BADGE_DESC_LIMIT);
  const color = /^#[0-9a-f]{6}$/i.test(fields.color || '') ? fields.color.toLowerCase() : BADGE_COLORS[3];
  if (!name) throw new ActionError('Give the badge a name');
  if (!emoji || [...emoji].length > 16) throw new ActionError('Pick an emoji for the badge');
  if (allBadges().some((b) => b.id !== exceptId && b.name.toLowerCase() === name.toLowerCase())) throw new ActionError('There’s already a badge with that name');
  return { name, emoji, color, description };
}

export function createBadge(fields) {
  requireBadgeAdmin();
  const b = cleanBadge(fields);
  const id = newId('bd');
  state.db.badges = state.db.badges || {};
  state.db.badges[id] = { id, ...b, by: state.uid, createdAt: Date.now() };
  commit();
  push(() => R.W.insert('badges', { id, ...b, created_by: state.uid }));
  return state.db.badges[id];
}

export function updateBadge(id, fields) {
  requireBadgeAdmin();
  const cur = getBadge(id);
  if (!cur) throw new ActionError('That badge no longer exists');
  const b = cleanBadge({ ...cur, ...fields }, id);
  Object.assign(cur, b);
  commit();
  push(() => R.W.update('badges', b, { id }));
}

function dropBadgeLocally(id) {
  if (!id || !state.db.badges) return;
  delete state.db.badges[id];
  for (const u of Object.values(state.db.users)) if (u.badges?.length) u.badges = u.badges.filter((a) => a.id !== id);
}

// Deleting a badge takes it from everyone who has it.
export function deleteBadge(id) {
  requireBadgeAdmin();
  if (!getBadge(id)) return;
  dropBadgeLocally(id);
  commit();
  push(() => R.W.remove('badges', { id }));
}

export function giveBadge(userId, badgeId) {
  requireBadgeAdmin();
  const u = getUser(userId);
  const b = getBadge(badgeId);
  if (!u) throw new ActionError('That account no longer exists');
  if (!b) throw new ActionError('That badge no longer exists');
  if (hasBadge(u, badgeId)) return;
  u.badges = [...(u.badges || []), { id: badgeId, by: state.uid, at: Date.now() }];
  logModAction(userId, 'give_badge', b.emoji + ' ' + b.name);
  pushNotif(userId, { type: 'badge', from: state.uid, kind: 'badge', target: badgeId });
  commit();
  push(() => R.W.rpc('give_badge', { p_user: userId, p_badge: badgeId }));
}

export function takeBadge(userId, badgeId) {
  requireBadgeAdmin();
  const u = getUser(userId);
  if (!u || !hasBadge(u, badgeId)) return;
  const b = getBadge(badgeId);
  u.badges = u.badges.filter((a) => a.id !== badgeId);
  logModAction(userId, 'take_badge', b ? b.emoji + ' ' + b.name : '');
  if (!REMOTE) state.db.notifications = state.db.notifications.filter((n) => !(n.to === userId && n.type === 'badge' && n.target === badgeId));
  commit();
  push(() => R.W.rpc('take_badge', { p_user: userId, p_badge: badgeId }));
}

// Deletes the account and everything it posted. Boards it ran stay, run by the site.
export async function wipeAccount(id) {
  requireOutrank(id);
  if (REMOTE) {
    await push(() => R.W.rpc('mod_wipe', { p_user: id }), { silent: true })
      .catch((e) => { throw new ActionError(R.friendly(e)); });
  } else {
    logModAction(id, 'wipe');
  }
  purgeUserLocally(id);
  commit();
  if (REMOTE) resync();
}

function purgeUserLocally(id) {
  const db = state.db;
  const goneComments = new Set();
  for (const p of Object.values(db.posts)) {
    if (p.authorId === id) { delete db.posts[p.id]; continue; }
    delete p.likes?.[id];
    delete p.reposts?.[id];
    p.poll?.options.forEach((o) => { o.votes = o.votes.filter((v) => v !== id); });
  }
  for (const p of Object.values(db.posts)) {
    if (p.replyTo && !db.posts[p.replyTo]) p.replyTo = null;
    if (p.quoteOf && !db.posts[p.quoteOf]) p.quoteOf = null;
  }
  for (const t of Object.values(db.threads)) {
    if (t.authorId === id) { delete db.threads[t.id]; continue; }
    delete t.votes?.[id];
  }
  for (const c of Object.values(db.comments)) {
    if (c.authorId === id || !db.threads[c.threadId]) { goneComments.add(c.id); delete db.comments[c.id]; continue; }
    delete c.votes?.[id];
  }
  // Replies under removed comments go with them, as in the database.
  let changed = true;
  while (changed) {
    changed = false;
    for (const c of Object.values(db.comments)) {
      if (c.parentId && goneComments.has(c.parentId)) { goneComments.add(c.id); delete db.comments[c.id]; changed = true; }
    }
  }
  for (const u of Object.values(db.users)) delete u.following?.[id];
  for (const b of Object.values(db.boards)) { delete b.subscribers?.[id]; if (b.ownerId === id) b.ownerId = null; }
  db.notifications = db.notifications.filter((n) => n.to !== id && n.from !== id);
  delete db.users[id];
}

// ------------------------------------------------------------- threads ---
export async function createThread({ boardId, title, body, media = [], categoryId, tags = [], nsfw = false }) {
  const u = requireActive();
  const b = state.db.boards[boardId];
  if (!b) throw new ActionError('Pick a board');
  if (!canStartThread(b)) throw new ActionError(b.postPolicy === 'staff' ? 'Only the admin team can post here' : 'Only the board managers can start threads here');
  title = title.trim();
  body = body.trim();
  if (title.length < 2) throw new ActionError('Add a title');
  if (title.length > THREAD_TITLE_LIMIT) throw new ActionError('Title is too long');
  if (body.length > THREAD_BODY_LIMIT) throw new ActionError('Body is too long');
  if (!body && !media.length) throw new ActionError('Write something in the body');
  const cat = categoryOf(b, categoryId) || b.categories[0];
  const id = newId('t');
  let no = b.nextNo || 1;
  const cleanTags = [...new Set(tags.map(normalizeTag).filter(Boolean))].slice(0, 10);
  const isNsfw = nsfw || cat.name === 'NSFW';
  if (REMOTE) {
    // The server hands out the board-local thread number.
    const row = await push(() => R.W.insertReturning('threads', {
      id, board_id: boardId, author_id: u.id, title, body, media, category_id: cat.id, tags: cleanTags, nsfw: isNsfw,
    }), { silent: true }).catch((e) => { throw new ActionError(R.friendly(e)); });
    no = row.no;
  }
  b.nextNo = Math.max(b.nextNo || 1, no + 1);
  state.db.threads[id] = {
    id, boardId, no, authorId: u.id, title, body, media, categoryId: cat.id, tags: cleanTags,
    nsfw: isNsfw, createdAt: Date.now(), editedAt: null, views: 0, votes: {}, baseUp: 0, baseDown: 0, notice: false,
  };
  for (const h of extractMentions(body)) {
    const m = userByHandle(h);
    if (m) pushNotif(m.id, { type: 'mention', from: u.id, kind: 'thread', target: id });
  }
  scheduleDemo('thread', id);
  checkTitles();
  commit();
  return state.db.threads[id];
}

export function updateThread(id, patch) {
  const u = requireActive();
  const t = state.db.threads[id];
  if (!t || t.authorId !== u.id) throw new ActionError('You can only edit your own threads');
  const b = state.db.boards[t.boardId];
  if (patch.title !== undefined) {
    patch.title = patch.title.trim();
    if (patch.title.length < 2) throw new ActionError('Add a title');
  }
  if (patch.tags) patch.tags = [...new Set(patch.tags.map(normalizeTag).filter(Boolean))].slice(0, 10);
  if (patch.media) dropMedia((t.media || []).filter((m) => !patch.media.includes(m)));
  Object.assign(t, patch, { editedAt: Date.now() });
  const cat = categoryOf(b, t.categoryId);
  if (cat?.name === 'NSFW') t.nsfw = true;
  commit();
  push(() => R.W.update('threads', {
    title: t.title, body: t.body, media: t.media, category_id: t.categoryId, tags: t.tags, nsfw: t.nsfw, edited_at: iso(t.editedAt),
  }, { id }));
}

export function deleteThread(id) {
  const u = requireMe();
  const t = state.db.threads[id];
  if (!t) return;
  const b = state.db.boards[t.boardId];
  const asMod = t.authorId !== u.id && canModerate(getUser(t.authorId));
  if (t.authorId !== u.id && !asMod && !isBoardManager(b)) throw new ActionError('You cannot delete this thread');
  if (asMod) logModAction(t.authorId, 'delete_thread', t.title);
  dropMedia(t.media || []);
  for (const c of Object.values(state.db.comments)) if (c.threadId === id) delete state.db.comments[c.id];
  delete state.db.threads[id];
  const hadBookmark = u.bookmarks.some((x) => x.k === 'thread' && x.id === id);
  u.bookmarks = u.bookmarks.filter((x) => !(x.k === 'thread' && x.id === id));
  state.db.notifications = state.db.notifications.filter((n) => !(n.kind === 'thread' && n.target === id));
  commit();
  push(() => (asMod ? R.W.rpc('mod_delete', { p_kind: 'thread', p_id: id }) : R.W.remove('threads', { id })));
  if (hadBookmark) settingsSave({ bookmarks: u.bookmarks });
}

export function toggleNotice(id) {
  const t = state.db.threads[id];
  requireBoardOwner(t.boardId);
  t.notice = !t.notice;
  commit();
  push(() => R.W.rpc('toggle_notice', { p_thread: id }));
  return t.notice;
}

function applyVote(item, u, dir) {
  const cur = item.votes[u.id] || 0;
  const next = cur === dir ? 0 : dir;
  if (next === 0) delete item.votes[u.id]; else item.votes[u.id] = next;
  return next;
}

export function voteThread(id, dir) {
  const u = requireActive();
  const t = state.db.threads[id];
  if (!t) return 0;
  const wasBest = isBest(t);
  const next = applyVote(t, u, dir);
  if (next === 1) pushNotif(t.authorId, { type: 'thread_vote', from: u.id, kind: 'thread', target: id });
  if (!wasBest && isBest(t)) checkTitles(t.authorId);
  commit();
  push(() => (next === 0
    ? R.W.remove('thread_votes', { thread_id: id, user_id: u.id })
    : R.W.upsert('thread_votes', { thread_id: id, user_id: u.id, value: next }, 'thread_id,user_id')));
  return next;
}

export function voteComment(id, dir) {
  const u = requireActive();
  const c = state.db.comments[id];
  if (!c || c.deleted) return 0;
  const next = applyVote(c, u, dir);
  commit();
  push(() => (next === 0
    ? R.W.remove('comment_votes', { comment_id: id, user_id: u.id })
    : R.W.upsert('comment_votes', { comment_id: id, user_id: u.id, value: next }, 'comment_id,user_id')));
  return next;
}

export function commentDepth(c) {
  let d = 0;
  for (let p = c; p?.parentId && d < 16; p = state.db.comments[p.parentId]) d++;
  return d;
}

export function addComment({ threadId, parentId = null, body }) {
  const u = requireActive();
  const t = state.db.threads[threadId];
  if (!t) throw new ActionError('Thread not found');
  body = body.trim();
  if (!body) throw new ActionError('Write a comment first');
  if (body.length > COMMENT_LIMIT) throw new ActionError('Comment is too long');
  let parent = parentId ? state.db.comments[parentId] : null;
  // Replies nest up to MAX_COMMENT_DEPTH levels; past that they join the parent's level (the server does the same).
  if (parent && commentDepth(parent) >= MAX_COMMENT_DEPTH - 1) parent = state.db.comments[parent.parentId] || parent;
  const id = newId('k');
  state.db.comments[id] = { id, threadId, parentId: parent ? parent.id : null, authorId: u.id, body, createdAt: Date.now(), votes: {}, baseUp: 0, baseDown: 0 };
  if (parent) pushNotif(parent.authorId, { type: 'comment_reply', from: u.id, kind: 'thread', target: threadId, extra: id });
  if (!parent || parent.authorId !== t.authorId) pushNotif(t.authorId, { type: 'comment', from: u.id, kind: 'thread', target: threadId, extra: id });
  for (const h of extractMentions(body)) {
    const m = userByHandle(h);
    if (m && m.id !== t.authorId && m.id !== parent?.authorId) pushNotif(m.id, { type: 'mention', from: u.id, kind: 'thread', target: threadId, extra: id });
  }
  push(() => R.W.insert('comments', { id, thread_id: threadId, parent_id: parent ? parent.id : null, author_id: u.id, body }));
  checkTitles();
  commit();
  return state.db.comments[id];
}

export function deleteComment(id) {
  const u = requireMe();
  const c = state.db.comments[id];
  if (!c) return;
  const t = state.db.threads[c.threadId];
  const b = t && state.db.boards[t.boardId];
  const asMod = c.authorId !== u.id && canModerate(getUser(c.authorId));
  if (c.authorId !== u.id && !asMod && !isBoardManager(b)) throw new ActionError('You cannot delete this comment');
  if (asMod) logModAction(c.authorId, 'delete_comment', c.body);
  const hasReplies = Object.values(state.db.comments).some((x) => x.parentId === id && !x.deleted);
  if (hasReplies) Object.assign(c, { deleted: true, body: '' });
  else delete state.db.comments[id];
  commit();
  push(() => (asMod ? R.W.rpc('mod_delete', { p_kind: 'comment', p_id: id }) : R.W.rpc('delete_comment', { p_comment: id })));
}

export function allTags() {
  const counts = new Map();
  const since = Date.now() - 14 * DAY;
  const add = (tag, w) => counts.set(tag, (counts.get(tag) || 0) + w);
  for (const p of Object.values(state.db.posts)) if (!p.deleted && p.createdAt > since) extractTags(p.text).forEach((t) => add(t, 1));
  for (const t of Object.values(state.db.threads)) if (!t.deleted && t.createdAt > since) t.tags.forEach((x) => add(x, 1));
  return [...counts.entries()].sort((a, b) => b[1] - a[1]);
}

export function hotThreads(limit = 10, since = 7 * DAY) {
  const now = Date.now();
  return Object.values(state.db.threads)
    .filter((t) => !t.deleted && state.db.boards[t.boardId] && now - t.createdAt < since && !isHiddenFor(t, t.title + ' ' + t.body))
    .map((t) => {
      const { score } = voteTally(t);
      const hrs = (now - t.createdAt) / HOUR;
      return { t, rank: (score * 2 + commentCount(t.id) * 1.5 + (t.views || 0) / 40 + 2) / Math.pow(hrs + 2, 1.2) };
    })
    .sort((a, b) => b.rank - a.rank)
    .slice(0, limit)
    .map((x) => x.t);
}

// --------------------------------------------------------------- feeds ---
export function visiblePost(p) {
  if (!p || p.deleted) return false;
  const u = me();
  if (u && u.hidden.includes(p.id)) return false;
  return !isHiddenFor(p, p.text);
}

// "For you" ranking. The seed makes the order stable until the next refresh.
export function forYouFeed(seed) {
  const u = me();
  const rnd = mulberry32(seed);
  const now = Date.now();
  return Object.values(state.db.posts)
    .filter((p) => !p.replyTo && visiblePost(p))
    .map((p) => {
      const hrs = (now - p.createdAt) / HOUR;
      let s = (likeCount(p) + repostCount(p) * 2 + replyCount(p) * 1.5 + 4) / Math.pow(hrs + 2, 1.25);
      if (u && u.following[p.authorId]) s *= 1.6;
      if (u && p.authorId === u.id) s *= 1.1;
      s *= 0.8 + rnd() * 0.4;
      return { s, item: { key: p.id, postId: p.id } };
    })
    .sort((a, b) => b.s - a.s)
    .map((x) => x.item);
}

export function followingFeed() {
  const u = me();
  if (!u) return [];
  const ids = new Set([u.id, ...Object.keys(u.following)]);
  const items = [];
  for (const p of Object.values(state.db.posts)) {
    if (!visiblePost(p)) continue;
    if (ids.has(p.authorId) && !p.replyTo) items.push({ key: p.id, postId: p.id, at: p.createdAt });
    for (const [rid, at] of Object.entries(p.reposts || {})) {
      if (ids.has(rid) && rid !== p.authorId) items.push({ key: 'r' + rid + p.id, postId: p.id, repostBy: rid, at });
    }
  }
  items.sort((a, b) => b.at - a.at);
  const seenPosts = new Set();
  return items.filter((it) => (seenPosts.has(it.postId) ? false : seenPosts.add(it.postId)));
}

export function profileItems(userId, tab) {
  const db = state.db;
  const posts = Object.values(db.posts).filter((p) => !p.deleted);
  if (tab === 'replies') return posts.filter((p) => p.authorId === userId && p.replyTo).sort((a, b) => b.createdAt - a.createdAt).map((p) => ({ key: p.id, postId: p.id }));
  if (tab === 'media') return posts.filter((p) => p.authorId === userId && p.media?.length).sort((a, b) => b.createdAt - a.createdAt).map((p) => ({ key: p.id, postId: p.id }));
  if (tab === 'likes') return posts.filter((p) => p.likes?.[userId]).sort((a, b) => b.likes[userId] - a.likes[userId]).map((p) => ({ key: p.id, postId: p.id }));
  const items = [];
  for (const p of posts) {
    if (p.authorId === userId && !p.replyTo) items.push({ key: p.id, postId: p.id, at: p.createdAt });
    if (p.reposts?.[userId] && p.authorId !== userId) items.push({ key: 'r' + p.id, postId: p.id, repostBy: userId, at: p.reposts[userId] });
  }
  items.sort((a, b) => b.at - a.at);
  const pinned = db.users[userId]?.pinnedPost;
  if (pinned && db.posts[pinned] && !db.posts[pinned].deleted) {
    return [{ key: 'pin' + pinned, postId: pinned, pinned: true }, ...items.filter((i) => !(i.postId === pinned && !i.repostBy))];
  }
  return items;
}

// --------------------------------------------------------------- search ---
export function search(q) {
  const raw = q.trim().toLowerCase();
  const db = state.db;
  if (!raw) return { posts: [], threads: [], users: [], boards: [] };
  const isTag = raw.startsWith('#');
  const term = isTag ? raw.slice(1) : raw.replace(/^@/, '');
  const hasTag = (text) => extractTags(text).includes(term);
  const posts = Object.values(db.posts).filter((p) => visiblePost(p) && (isTag ? hasTag(p.text) : p.text.toLowerCase().includes(term)))
    .sort((a, b) => b.createdAt - a.createdAt);
  const threads = Object.values(db.threads).filter((t) => !t.deleted && !isHiddenFor(t, t.title + ' ' + t.body) && (isTag
    ? t.tags.includes(term) || hasTag(t.body)
    : (t.title + ' ' + t.body + ' ' + t.tags.join(' ')).toLowerCase().includes(term)))
    .sort((a, b) => b.createdAt - a.createdAt);
  const users = isTag ? [] : Object.values(db.users).filter((u) => (u.handle + ' ' + u.name + ' ' + (u.bio || '')).toLowerCase().includes(term));
  const boards = isTag ? [] : Object.values(db.boards).filter((b) => (b.name + ' ' + b.description).toLowerCase().includes(term));
  return { posts, threads, users, boards };
}

// ------------------------------------------------------- demo community ---
// Demo accounts react to what you do so notifications and votes have life
// in a single-browser sandbox. Can be switched off in Settings.
function demoUsers() { return Object.values(state.db.users).filter((u) => u.demo && u.id !== 'u_official'); }

function scheduleDemo(kind, id) {
  if (REMOTE) return;
  const u = me();
  if (!u || !u.prefs?.demo) return;
  const pool = shuffle(demoUsers());
  const now = Date.now();
  const q = state.db.demoQueue;
  if (kind === 'post') {
    const n = 1 + Math.floor(Math.random() * 4);
    pool.slice(0, n).forEach((d, i) => q.push({ at: now + 6000 + i * (8000 + Math.random() * 30000), act: 'like', by: d.id, id, owner: u.id }));
    if (Math.random() < 0.35) q.push({ at: now + 25000 + Math.random() * 60000, act: 'repost', by: pool[n]?.id || pool[0].id, id, owner: u.id });
  } else if (kind === 'thread') {
    const n = 2 + Math.floor(Math.random() * 6);
    pool.slice(0, n).forEach((d, i) => q.push({ at: now + 8000 + i * (6000 + Math.random() * 25000), act: 'upvote', by: d.id, id, owner: u.id }));
    if (Math.random() < 0.3) q.push({ at: now + 40000, act: 'downvote', by: pool[n]?.id || pool[0].id, id, owner: u.id });
  } else if (kind === 'follow') {
    if (Math.random() < 0.6) q.push({ at: now + 5000 + Math.random() * 40000, act: 'follow', by: id, id: u.id, owner: u.id });
  }
}

export function processDemoQueue() {
  const db = state.db;
  if (!db || !db.demoQueue?.length) return;
  const now = Date.now();
  const due = db.demoQueue.filter((x) => x.at <= now);
  if (!due.length) return;
  db.demoQueue = db.demoQueue.filter((x) => x.at > now);
  for (const x of due) {
    const owner = db.users[x.owner];
    const by = db.users[x.by];
    if (!owner || !by || !owner.prefs?.demo) continue;
    if (x.act === 'like') {
      const p = db.posts[x.id];
      if (p && !p.deleted && !p.likes[by.id]) { p.likes[by.id] = now; pushNotif(p.authorId, { type: 'like', from: by.id, kind: 'post', target: p.id }); }
    } else if (x.act === 'repost') {
      const p = db.posts[x.id];
      if (p && !p.deleted && !p.reposts[by.id]) { p.reposts[by.id] = now; pushNotif(p.authorId, { type: 'repost', from: by.id, kind: 'post', target: p.id }); }
    } else if (x.act === 'upvote' || x.act === 'downvote') {
      const t = db.threads[x.id];
      if (t && !t.votes[by.id]) { t.votes[by.id] = x.act === 'upvote' ? 1 : -1; if (x.act === 'upvote') pushNotif(t.authorId, { type: 'thread_vote', from: by.id, kind: 'thread', target: t.id }); }
    } else if (x.act === 'follow') {
      if (!by.following[x.id]) { by.following[x.id] = now; pushNotif(x.id, { type: 'follow', from: by.id, kind: 'user', target: x.id }); }
    }
    checkTitles(x.owner);
  }
  commit();
}

// ----------------------------------------------------------------- data ---
export function exportData() {
  if (REMOTE) {
    const u = me();
    const db = state.db;
    const mine = (o) => Object.values(o).filter((x) => x.authorId === u?.id);
    return JSON.stringify({
      app: 'anarchytext', kind: 'my-data', exportedAt: new Date().toISOString(),
      profile: u, posts: mine(db.posts), threads: mine(db.threads), comments: mine(db.comments),
      boards: Object.values(db.boards).filter((b) => b.ownerId === u?.id),
    }, null, 2);
  }
  const media = {};
  state.media.forEach((v, k) => { if (!String(k).startsWith('seed_')) media[k] = v; });
  return JSON.stringify({ app: 'anarchytext', exportedAt: new Date().toISOString(), db: state.db, media });
}

export async function importData(text) {
  let data;
  try { data = JSON.parse(text); } catch { throw new ActionError('That file is not valid JSON'); }
  if (data?.app !== 'anarchytext' || !data.db?.users) throw new ActionError('That is not an Anarchytext backup');
  await storage.clearAll();
  state.media = new Map(Object.entries(data.media || {}));
  for (const [k, v] of state.media) await storage.putMedia(k, v, state.media);
  state.db = migrate(data.db);
  await storage.saveDb(state.db);
  const s = getSession();
  if (!state.db.users[s.uid]) { state.uid = null; writeSession({ uid: null, accounts: [] }); }
  emit();
}

export async function resetEverything() {
  await storage.clearAll();
  try { localStorage.removeItem(SESSION_KEY); sessionStorage.clear(); } catch { /* ignore */ }
  state.media = new Map();
  state.db = buildSeed(Date.now());
  seedMedia();
  state.uid = null;
  await storage.saveDb(state.db);
  channel && channel.postMessage({ type: 'saved', from: tabId });
  emit();
}

export function newestPostTime() {
  let t = 0;
  for (const p of Object.values(state.db.posts)) if (p.createdAt > t) t = p.createdAt;
  return t;
}

export { storage, DEFAULT_APPEARANCE, MIN, R as remote };

// Link preview for a web page (online only; the offline demo has none).
export const linkPreview = (url) => (REMOTE ? R.linkPreview(url) : Promise.resolve(null));
