// App state + every action that changes it. Components read straight from
// `state.db` and re-render whenever `commit()` is called.
import { useEffect, useReducer } from './lib.js';
import * as storage from './storage.js';
import { uid, extractMentions, extractTags, normalizeTag, slugify, HANDLE_RE, MIN, HOUR, DAY, hashString, mulberry32, shuffle, debounce } from './utils.js';
import { buildSeed, SEED_VERSION } from './seed.js';
import { TITLES, titleById } from './titles.js';
import { DEFAULT_APPEARANCE } from './themes.js';
import { randomAvatar } from './avatar.js';

export const DEFAULT_CATEGORIES = ['SFW', 'NSFW', 'Game', 'Meme', 'Fanart', 'Chatting', 'Question'];
export const CATEGORY_COLORS = ['#7cc4a8', '#ef6f8e', '#7f8cf0', '#f2a33c', '#c784e0', '#55b6e6', '#e0b33a', '#e57fb0', '#f08a5d', '#5fbf7f'];
const DEFAULT_CAT_COLORS = { SFW: '#5fbf7f', NSFW: '#ef5f7e', Game: '#7f8cf0', Meme: '#f2a33c', Fanart: '#c784e0', Chatting: '#55b6e6', Question: '#e0a92e' };

export const POST_LIMIT = 300;
export const THREAD_TITLE_LIMIT = 100;
export const THREAD_BODY_LIMIT = 10000;
export const COMMENT_LIMIT = 1000;

export const state = { db: null, media: new Map(), uid: null, ready: false, error: null };

const SESSION_KEY = 'anarchytext:session';
let version = 0;
const listeners = new Set();
const channel = 'BroadcastChannel' in window ? new BroadcastChannel('anarchytext') : null;
const tabId = uid('tab');

export const getVersion = () => version;
export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }

export function useStore() {
  const [, force] = useReducer((x) => x + 1, 0);
  useEffect(() => subscribe(force), []);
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
export function commit() { emit(); persist(); }
export function flushSave() { persist.flush(); }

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

function seedMedia() {
  for (const [id, m] of Object.entries(state.db.seedMedia || {})) state.media.set(id, m);
}

function migrate(db) {
  db.notifications = db.notifications || [];
  db.demoQueue = db.demoQueue || [];
  db.clubs = db.clubs || {};
  db.boards = db.boards || {};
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
    u.prefs = { ...defaultPrefs(), ...(u.prefs || {}) };
  }
  state.db = db;
  seedMedia();
  return db;
}

let pendingSessionUid = null;

export async function reloadFromStorage() {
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

// ------------------------------------------------------------- selectors ---
export const me = () => (state.uid ? state.db.users[state.uid] : null);
export const getUser = (id) => state.db.users[id] || null;
export const userByHandle = (h) => Object.values(state.db.users).find((u) => u.handle === String(h).toLowerCase()) || null;
export const getPost = (id) => state.db.posts[id] || null;
export const getThread = (id) => state.db.threads[id] || null;
export const getBoard = (id) => state.db.boards[id] || null;
export const boardBySlug = (slug) => Object.values(state.db.boards).find((b) => b.slug === slug) || null;
export const getClub = (id) => state.db.clubs[id] || null;
export const clubBySlug = (slug) => Object.values(state.db.clubs).find((c) => c.slug === slug) || null;
export const threadByNo = (boardId, no) => Object.values(state.db.threads).find((t) => t.boardId === boardId && t.no === Number(no)) || null;
export const mediaSrc = (id) => state.media.get(id) || null;

export function getIndex() {
  if (indexVersion === version && index) return index;
  const db = state.db;
  const replies = {}, quotes = {}, followers = {}, comments = {}, boardThreads = {}, clubPosts = {};
  for (const p of Object.values(db.posts)) {
    if (p.replyTo) (replies[p.replyTo] = replies[p.replyTo] || []).push(p.id);
    if (p.quoteOf && !p.deleted) (quotes[p.quoteOf] = quotes[p.quoteOf] || []).push(p.id);
    if (p.clubId && !p.deleted && !p.replyTo) (clubPosts[p.clubId] = clubPosts[p.clubId] || []).push(p.id);
  }
  for (const u of Object.values(db.users)) {
    for (const f of Object.keys(u.following || {})) (followers[f] = followers[f] || new Set()).add(u.id);
  }
  for (const c of Object.values(db.comments)) {
    (comments[c.threadId] = comments[c.threadId] || []).push(c.id);
  }
  for (const t of Object.values(db.threads)) {
    if (!t.deleted) (boardThreads[t.boardId] = boardThreads[t.boardId] || []).push(t.id);
  }
  index = { replies, quotes, followers, comments, boardThreads, clubPosts };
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
export const commentCount = (tid) => threadComments(tid).filter((c) => !c.deleted).length;
export const boardThreadList = (bid) => (getIndex().boardThreads[bid] || []).map((id) => state.db.threads[id]);
export function isBest(t) {
  const b = state.db.boards[t.boardId];
  const { up, down } = voteTally(t);
  return up >= (b?.bestThreshold || 10) && up > down * 2;
}
export const subscriberCount = (b) => Object.keys(b.subscribers || {}).length + (b.baseSubscribers || 0);
export const memberCount = (c) => Object.keys(c.members || {}).length + (c.baseMembers || 0);
export const isMember = (c, u = state.uid) => !!(u && c.members?.[u]);
export const userClubs = (u) => Object.values(state.db.clubs).filter((c) => c.members?.[u]);
export const categoryOf = (board, catId) => board?.categories.find((c) => c.id === catId) || null;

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

export async function signup({ name, handle, password, avatar }) {
  const h = handle.trim().toLowerCase();
  const err = validateHandle(h);
  if (err) throw new ActionError(err);
  if (!name.trim()) throw new ActionError('Pick a display name');
  if (password.length < 6) throw new ActionError('Password needs 6+ characters');
  const salt = uid('s');
  const pass = { salt, ...(await hashPassword(password, salt)) };
  const id = uid('u');
  const now = Date.now();
  state.db.users[id] = {
    id, handle: h, name: name.trim().slice(0, 40), bio: '', location: '', website: '', pronouns: '',
    avatar: avatar || randomAvatar(), banner: { type: 'grad', value: 0 }, accent: null,
    title: { kind: 'badge', id: 'newbie' }, featuredClub: null, createdAt: now, demo: false,
    following: {}, bookmarks: [], muted: [], blocked: [], mutedWords: [], hidden: [], pinnedPost: null,
    unlocked: { newbie: now }, appearance: null, prefs: defaultPrefs(), pass,
  };
  state.db.userCreated = true;
  state.uid = id;
  addSessionAccount(id);
  pushNotif(id, { type: 'welcome' });
  commit();
  persist.flush();
  return state.db.users[id];
}

export async function login(handle, password) {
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
  if (!state.db.users[id] || state.db.users[id].demo) return;
  state.uid = id;
  addSessionAccount(id);
  emit();
}

export function logout() {
  const s = getSession();
  const accounts = s.accounts.filter((a) => a !== state.uid);
  state.uid = null;
  writeSession({ uid: null, accounts });
  emit();
}

export const sessionAccounts = () => getSession().accounts.map((id) => state.db.users[id]).filter((u) => u && !u.demo);
export const deviceAccounts = () => Object.values(state.db.users).filter((u) => !u.demo);

export async function changePassword(current, next) {
  const u = requireMe();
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
}

export async function deleteAccount(password) {
  const u = requireMe();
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
  for (const c of Object.values(db.clubs)) { delete c.members?.[u.id]; if (c.ownerId === u.id) c.ownerId = 'u_official'; }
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
  const id = uid('m');
  state.media.set(id, img);
  await storage.putMedia(id, img, state.media).catch((e) => {
    state.media.delete(id);
    throw new ActionError('Not enough storage space for that image');
  });
  return id;
}
function dropMedia(ids) {
  const real = ids.filter((id) => id && !String(id).startsWith('seed_'));
  real.forEach((id) => state.media.delete(id));
  storage.deleteMedia(real, state.media).catch(() => {});
}

// ------------------------------------------------------- notifications ---
const NOTIF_PREF = { like: 'like', repost: 'repost', reply: 'reply', mention: 'mention', follow: 'follow', quote: 'quote', comment: 'comment', comment_reply: 'comment', thread_vote: 'vote', club_join: 'club', board_sub: 'club' };

function pushNotif(to, n) {
  const target = state.db.users[to];
  if (!target || target.demo) return;
  if (n.from && n.from === to) return;
  if (n.from && (target.blocked.includes(n.from) || target.muted.includes(n.from))) return;
  const prefKey = NOTIF_PREF[n.type];
  if (prefKey && target.prefs?.notif && target.prefs.notif[prefKey] === false) return;
  // Avoid duplicate likes etc. from toggling on/off repeatedly.
  if (n.from && ['like', 'repost', 'follow', 'thread_vote', 'club_join'].includes(n.type)) {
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
  if (changed) commit();
}
export function clearNotifications() {
  state.db.notifications = state.db.notifications.filter((n) => n.to !== state.uid);
  commit();
}

// --------------------------------------------------------------- posts ---
export function createPost({ text = '', media = [], poll = null, replyTo = null, quoteOf = null, clubId = null, sensitive = false }) {
  const u = requireMe();
  text = text.trim();
  if (!text && !media.length && !poll && !quoteOf) throw new ActionError('Write something first');
  if ([...text].length > POST_LIMIT * 1.2) throw new ActionError('That post is too long');
  if (clubId && !isMember(state.db.clubs[clubId])) throw new ActionError('Join the club to post there');
  const parent = replyTo ? state.db.posts[replyTo] : null;
  if (replyTo && (!parent || parent.deleted)) throw new ActionError('That post is no longer available');
  const id = uid('p');
  const now = Date.now();
  const p = {
    id, authorId: u.id, text, media, createdAt: now, editedAt: null,
    replyTo, rootId: parent ? parent.rootId || parent.id : null, quoteOf, clubId: parent ? parent.clubId : clubId,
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
  checkTitles();
  commit();
  return p;
}

export function editPost(id, text) {
  const u = requireMe();
  const p = state.db.posts[id];
  if (!p || p.authorId !== u.id) throw new ActionError('You can only edit your own posts');
  text = text.trim();
  if (!text && !p.media.length && !p.poll) throw new ActionError('Post cannot be empty');
  p.text = text;
  p.editedAt = Date.now();
  commit();
}

export function deletePost(id) {
  const u = requireMe();
  const p = state.db.posts[id];
  if (!p || p.authorId !== u.id) throw new ActionError('You can only delete your own posts');
  dropMedia(p.media || []);
  const hasReplies = (getIndex().replies[id] || []).length > 0;
  if (hasReplies) Object.assign(p, { deleted: true, text: '', media: [], poll: null });
  else delete state.db.posts[id];
  if (u.pinnedPost === id) u.pinnedPost = null;
  state.db.notifications = state.db.notifications.filter((n) => !(n.kind === 'post' && n.target === id));
  commit();
}

export function toggleLike(id) {
  const u = requireMe();
  const p = state.db.posts[id];
  if (!p || p.deleted) return false;
  if (p.likes[u.id]) { delete p.likes[u.id]; commit(); return false; }
  p.likes[u.id] = Date.now();
  pushNotif(p.authorId, { type: 'like', from: u.id, kind: 'post', target: id });
  checkTitles(p.authorId);
  commit();
  return true;
}

export function toggleRepost(id) {
  const u = requireMe();
  const p = state.db.posts[id];
  if (!p || p.deleted) return false;
  if (p.reposts[u.id]) { delete p.reposts[u.id]; commit(); return false; }
  p.reposts[u.id] = Date.now();
  pushNotif(p.authorId, { type: 'repost', from: u.id, kind: 'post', target: id });
  commit();
  return true;
}

export function toggleBookmark(k, id) {
  const u = requireMe();
  const i = u.bookmarks.findIndex((b) => b.k === k && b.id === id);
  if (i >= 0) { u.bookmarks.splice(i, 1); commit(); return false; }
  u.bookmarks.unshift({ k, id, at: Date.now() });
  checkTitles();
  commit();
  return true;
}

export function votePoll(id, optionIndex) {
  const u = requireMe();
  const p = state.db.posts[id];
  if (!p?.poll) return;
  if (Date.now() > p.poll.endsAt) throw new ActionError('This poll has ended');
  if (p.poll.options.some((o) => o.votes.includes(u.id))) return;
  p.poll.options[optionIndex]?.votes.push(u.id);
  commit();
}

export const pollVoted = (p) => !!(state.uid && p.poll?.options.some((o) => o.votes.includes(state.uid)));

export function togglePin(id) {
  const u = requireMe();
  u.pinnedPost = u.pinnedPost === id ? null : id;
  commit();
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
}

export function hidePost(id) {
  const u = requireMe();
  if (!u.hidden.includes(id)) u.hidden.push(id);
  commit();
}

// -------------------------------------------------------------- people ---
export function toggleFollow(targetId) {
  const u = requireMe();
  if (targetId === u.id) return false;
  if (u.following[targetId]) { delete u.following[targetId]; commit(); return false; }
  u.following[targetId] = Date.now();
  u.blocked = u.blocked.filter((b) => b !== targetId);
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
  return on;
}

export function toggleBlock(targetId) {
  const u = requireMe();
  const on = !u.blocked.includes(targetId);
  u.blocked = on ? [...u.blocked, targetId] : u.blocked.filter((x) => x !== targetId);
  if (on) { delete u.following[targetId]; const t = state.db.users[targetId]; if (t) delete t.following[u.id]; }
  commit();
  return on;
}

export function updateProfile(patch) {
  const u = requireMe();
  const old = { avatar: u.avatar, banner: u.banner };
  Object.assign(u, patch);
  if (patch.avatar && old.avatar?.type === 'img' && old.avatar.media !== patch.avatar.media) dropMedia([old.avatar.media]);
  if (patch.banner && old.banner?.type === 'img' && old.banner.media !== patch.banner.media) dropMedia([old.banner.media]);
  commit();
}

export function updatePrefs(patch) {
  const u = requireMe();
  u.prefs = { ...u.prefs, ...patch };
  commit();
}

export function saveAppearance(app) {
  const u = me();
  if (u) { u.appearance = app; commit(); }
}

export function setMutedWords(words) {
  const u = requireMe();
  u.mutedWords = words;
  commit();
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
    clubs: Object.values(db.clubs).filter((c) => c.members[id]).length,
    founded: Object.values(db.clubs).filter((c) => c.ownerId === id).length + Object.values(db.boards).filter((b) => b.ownerId === id).length,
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
  const u = state.db.users[id];
  if (!u || u.demo) return;
  const s = userStats(id);
  for (const t of TITLES) {
    if (!u.unlocked[t.id] && t.test(s)) {
      u.unlocked[t.id] = Date.now();
      pushNotif(id, { type: 'title', target: t.id });
      if (id === state.uid && titleToast) setTimeout(() => titleToast(t), 400);
    }
  }
}

export function setTitle(title) {
  const u = requireMe();
  if (title?.kind === 'badge' && !u.unlocked[title.id]) throw new ActionError('You have not unlocked that title yet');
  if (title?.kind === 'custom') title = { kind: 'custom', text: String(title.text || '').trim().slice(0, 24), color: title.color || 'accent' };
  u.title = title?.kind === 'custom' && !title.text ? null : title;
  commit();
}

export function displayTitle(u) {
  if (!u?.title) return null;
  if (u.title.kind === 'custom') return { text: u.title.text, color: u.title.color || 'accent' };
  const t = titleById(u.title.id);
  return t ? { text: t.name, color: u.title.color || t.color } : null;
}

// -------------------------------------------------------------- boards ---
function makeCategories(names) {
  return names.map((n, i) => ({ id: uid('c'), name: n, color: DEFAULT_CAT_COLORS[n] || CATEGORY_COLORS[i % CATEGORY_COLORS.length] }));
}

export function validateSlug(slug, kind, exceptId) {
  if (!/^[a-z0-9][a-z0-9-]{1,30}$/.test(slug)) return 'Use 2-31 lowercase letters, numbers or dashes';
  const list = Object.values(kind === 'board' ? state.db.boards : state.db.clubs);
  if (list.some((x) => x.slug === slug && x.id !== exceptId)) return 'That address is taken';
  if (['new', 'write', 'manage'].includes(slug)) return 'That address is reserved';
  return null;
}

export function createBoard({ name, slug, description, icon, color, categories }) {
  const u = requireMe();
  name = name.trim();
  if (name.length < 2) throw new ActionError('Board name is too short');
  slug = slug || slugify(name) || uid('b').slice(-6);
  const err = validateSlug(slug, 'board');
  if (err) throw new ActionError(err);
  const id = uid('b');
  state.db.boards[id] = {
    id, slug, name: name.slice(0, 40), description: (description || '').trim().slice(0, 200), icon: icon || '💬', color: color || '#f6a5c0',
    ownerId: u.id, categories: makeCategories(categories?.length ? categories : DEFAULT_CATEGORIES),
    allowUserCategories: true, bestThreshold: 10, createdAt: Date.now(), subscribers: { [u.id]: Date.now() }, nextNo: 1,
  };
  checkTitles();
  commit();
  return state.db.boards[id];
}

function requireBoardOwner(boardId) {
  const u = requireMe();
  const b = state.db.boards[boardId];
  if (!b) throw new ActionError('Board not found');
  if (b.ownerId !== u.id) throw new ActionError('Only the board manager can do that');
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
}

export function toggleSubscribe(boardId) {
  const u = requireMe();
  const b = state.db.boards[boardId];
  if (b.subscribers[u.id]) { delete b.subscribers[u.id]; commit(); return false; }
  b.subscribers[u.id] = Date.now();
  pushNotif(b.ownerId, { type: 'board_sub', from: u.id, kind: 'board', target: b.id });
  commit();
  return true;
}

export function canAddCategory(b) {
  return !!state.uid && (b.ownerId === state.uid || b.allowUserCategories);
}

export function addCategory(boardId, name, color) {
  const u = requireMe();
  const b = state.db.boards[boardId];
  if (!b) throw new ActionError('Board not found');
  if (!canAddCategory(b)) throw new ActionError('Only the manager can add categories here');
  name = name.trim().replace(/\s+/g, ' ').slice(0, 16);
  if (!name) throw new ActionError('Give the category a name');
  const existing = b.categories.find((c) => c.name.toLowerCase() === name.toLowerCase());
  if (existing) return existing;
  if (b.categories.length >= 24) throw new ActionError('This board already has 24 categories');
  const cat = { id: uid('c'), name, color: color || CATEGORY_COLORS[b.categories.length % CATEGORY_COLORS.length], by: u.id };
  b.categories.push(cat);
  commit();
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
}

export function moveCategory(boardId, catId, dir) {
  const b = requireBoardOwner(boardId);
  const i = b.categories.findIndex((c) => c.id === catId);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= b.categories.length) return;
  [b.categories[i], b.categories[j]] = [b.categories[j], b.categories[i]];
  commit();
}

export function removeCategory(boardId, catId) {
  const b = requireBoardOwner(boardId);
  if (b.categories.length <= 1) throw new ActionError('A board needs at least one category');
  b.categories = b.categories.filter((c) => c.id !== catId);
  const fallback = b.categories.find((c) => c.name === 'Chatting') || b.categories[0];
  for (const t of Object.values(state.db.threads)) if (t.boardId === b.id && t.categoryId === catId) t.categoryId = fallback.id;
  commit();
}

// ------------------------------------------------------------- threads ---
export function createThread({ boardId, title, body, media = [], categoryId, tags = [], nsfw = false }) {
  const u = requireMe();
  const b = state.db.boards[boardId];
  if (!b) throw new ActionError('Pick a board');
  title = title.trim();
  body = body.trim();
  if (title.length < 2) throw new ActionError('Add a title');
  if (title.length > THREAD_TITLE_LIMIT) throw new ActionError('Title is too long');
  if (body.length > THREAD_BODY_LIMIT) throw new ActionError('Body is too long');
  if (!body && !media.length) throw new ActionError('Write something in the body');
  const cat = categoryOf(b, categoryId) || b.categories[0];
  const id = uid('t');
  const no = b.nextNo || 1;
  b.nextNo = no + 1;
  const cleanTags = [...new Set(tags.map(normalizeTag).filter(Boolean))].slice(0, 10);
  state.db.threads[id] = {
    id, boardId, no, authorId: u.id, title, body, media, categoryId: cat.id, tags: cleanTags,
    nsfw: nsfw || cat.name === 'NSFW', createdAt: Date.now(), editedAt: null, views: 0, votes: {}, baseUp: 0, baseDown: 0, notice: false,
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
  const u = requireMe();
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
}

export function deleteThread(id) {
  const u = requireMe();
  const t = state.db.threads[id];
  if (!t) return;
  const b = state.db.boards[t.boardId];
  if (t.authorId !== u.id && b?.ownerId !== u.id) throw new ActionError('You cannot delete this thread');
  dropMedia(t.media || []);
  for (const c of Object.values(state.db.comments)) if (c.threadId === id) delete state.db.comments[c.id];
  delete state.db.threads[id];
  u.bookmarks = u.bookmarks.filter((x) => !(x.k === 'thread' && x.id === id));
  state.db.notifications = state.db.notifications.filter((n) => !(n.kind === 'thread' && n.target === id));
  commit();
}

export function toggleNotice(id) {
  const t = state.db.threads[id];
  requireBoardOwner(t.boardId);
  t.notice = !t.notice;
  commit();
  return t.notice;
}

function applyVote(item, u, dir) {
  const cur = item.votes[u.id] || 0;
  const next = cur === dir ? 0 : dir;
  if (next === 0) delete item.votes[u.id]; else item.votes[u.id] = next;
  return next;
}

export function voteThread(id, dir) {
  const u = requireMe();
  const t = state.db.threads[id];
  if (!t) return 0;
  const wasBest = isBest(t);
  const next = applyVote(t, u, dir);
  if (next === 1) pushNotif(t.authorId, { type: 'thread_vote', from: u.id, kind: 'thread', target: id });
  if (!wasBest && isBest(t)) checkTitles(t.authorId);
  commit();
  return next;
}

export function voteComment(id, dir) {
  const u = requireMe();
  const c = state.db.comments[id];
  if (!c || c.deleted) return 0;
  const next = applyVote(c, u, dir);
  commit();
  return next;
}

export function addComment({ threadId, parentId = null, body }) {
  const u = requireMe();
  const t = state.db.threads[threadId];
  if (!t) throw new ActionError('Thread not found');
  body = body.trim();
  if (!body) throw new ActionError('Write a comment first');
  if (body.length > COMMENT_LIMIT) throw new ActionError('Comment is too long');
  let parent = parentId ? state.db.comments[parentId] : null;
  if (parent?.parentId) parent = state.db.comments[parent.parentId] || parent; // keep one level deep, like most boards
  const id = uid('k');
  state.db.comments[id] = { id, threadId, parentId: parent ? parent.id : null, authorId: u.id, body, createdAt: Date.now(), votes: {}, baseUp: 0, baseDown: 0 };
  if (parent) pushNotif(parent.authorId, { type: 'comment_reply', from: u.id, kind: 'thread', target: threadId, extra: id });
  if (!parent || parent.authorId !== t.authorId) pushNotif(t.authorId, { type: 'comment', from: u.id, kind: 'thread', target: threadId, extra: id });
  for (const h of extractMentions(body)) {
    const m = userByHandle(h);
    if (m && m.id !== t.authorId && m.id !== parent?.authorId) pushNotif(m.id, { type: 'mention', from: u.id, kind: 'thread', target: threadId, extra: id });
  }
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
  if (c.authorId !== u.id && b?.ownerId !== u.id) throw new ActionError('You cannot delete this comment');
  const hasReplies = Object.values(state.db.comments).some((x) => x.parentId === id && !x.deleted);
  if (hasReplies) Object.assign(c, { deleted: true, body: '' });
  else delete state.db.comments[id];
  commit();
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
    .filter((t) => !t.deleted && now - t.createdAt < since && !isHiddenFor(t, t.title + ' ' + t.body))
    .map((t) => {
      const { score } = voteTally(t);
      const hrs = (now - t.createdAt) / HOUR;
      return { t, rank: (score * 2 + commentCount(t.id) * 1.5 + (t.views || 0) / 40 + 2) / Math.pow(hrs + 2, 1.2) };
    })
    .sort((a, b) => b.rank - a.rank)
    .slice(0, limit)
    .map((x) => x.t);
}

// --------------------------------------------------------------- clubs ---
export function createClub({ name, slug, description, icon, color, rules }) {
  const u = requireMe();
  name = name.trim();
  if (name.length < 2) throw new ActionError('Club name is too short');
  slug = slug || slugify(name) || uid('c').slice(-6);
  const err = validateSlug(slug, 'club');
  if (err) throw new ActionError(err);
  const id = uid('cl');
  state.db.clubs[id] = {
    id, slug, name: name.slice(0, 40), description: (description || '').trim().slice(0, 200), icon: icon || '🌷', color: color || '#ffb3c7',
    rules: (rules || '').trim().slice(0, 600), ownerId: u.id, members: { [u.id]: Date.now() }, createdAt: Date.now(),
  };
  checkTitles();
  commit();
  return state.db.clubs[id];
}

export function updateClub(id, patch) {
  const u = requireMe();
  const c = state.db.clubs[id];
  if (!c || c.ownerId !== u.id) throw new ActionError('Only the club owner can edit it');
  if (patch.slug && patch.slug !== c.slug) {
    const err = validateSlug(patch.slug, 'club', id);
    if (err) throw new ActionError(err);
  }
  if (patch.name !== undefined && patch.name.trim().length < 2) throw new ActionError('Club name is too short');
  Object.assign(c, patch);
  commit();
}

export function deleteClub(id) {
  const u = requireMe();
  const c = state.db.clubs[id];
  if (!c || c.ownerId !== u.id) throw new ActionError('Only the club owner can delete it');
  for (const p of Object.values(state.db.posts)) if (p.clubId === id) p.clubId = null;
  for (const x of Object.values(state.db.users)) if (x.featuredClub === id) x.featuredClub = null;
  delete state.db.clubs[id];
  commit();
}

export function toggleJoin(id) {
  const u = requireMe();
  const c = state.db.clubs[id];
  if (!c) return false;
  if (c.members[u.id]) {
    if (c.ownerId === u.id) throw new ActionError('Owners cannot leave their own club');
    delete c.members[u.id];
    if (u.featuredClub === id) u.featuredClub = null;
    commit();
    return false;
  }
  c.members[u.id] = Date.now();
  pushNotif(c.ownerId, { type: 'club_join', from: u.id, kind: 'club', target: id });
  checkTitles();
  commit();
  return true;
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
  const myClubs = new Set(u ? userClubs(u.id).map((c) => c.id) : []);
  return Object.values(state.db.posts)
    .filter((p) => !p.replyTo && visiblePost(p))
    .map((p) => {
      const hrs = (now - p.createdAt) / HOUR;
      let s = (likeCount(p) + repostCount(p) * 2 + replyCount(p) * 1.5 + 4) / Math.pow(hrs + 2, 1.25);
      if (u && u.following[p.authorId]) s *= 1.6;
      if (p.clubId && myClubs.has(p.clubId)) s *= 1.3;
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
  if (!raw) return { posts: [], threads: [], users: [], clubs: [], boards: [] };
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
  const clubs = isTag ? [] : Object.values(db.clubs).filter((c) => (c.name + ' ' + c.description).toLowerCase().includes(term));
  const boards = isTag ? [] : Object.values(db.boards).filter((b) => (b.name + ' ' + b.description).toLowerCase().includes(term));
  return { posts, threads, users, clubs, boards };
}

// ------------------------------------------------------- demo community ---
// Demo accounts react to what you do so notifications and votes have life
// in a single-browser sandbox. Can be switched off in Settings.
function demoUsers() { return Object.values(state.db.users).filter((u) => u.demo && u.id !== 'u_official'); }

function scheduleDemo(kind, id) {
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

export { storage, DEFAULT_APPEARANCE, MIN };
