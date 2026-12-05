// Chats: one-to-one and group chats, text only (no pictures or files, so
// they take very little room). Online they live in the database (see
// supabase/migrations/…_chats.sql) and arrive live; in the offline demo
// they're kept in this browser and the demo people read and answer.
//
// Each person in a chat has a "read up to" message. That gives your unread
// count, and each message's count of people who haven't read it yet.
import { useEffect, useReducer, useState } from './lib.js';
import * as R from './remote.js';
import { state, REMOTE, commit, getUser, ActionError, me, isBanned } from './store.js';
import { uid as localId } from './utils.js';
import { ensureProfiles } from './party.js';
import { demoReact, QUICK } from './reactions.js';

export const TALK_LIMIT = 1000;
export const UNSEND_MS = 5 * 60 * 1000;
export const MAX_PEOPLE = 100;
const PAGE = 80;

const fail = (msg) => { throw new ActionError(msg); };
const ts = (v) => (v ? Date.parse(v) : 0);
const q = async (p) => { const { data, error } = await p; if (error) throw new R.RemoteError(R.friendly(error)); return data; };
export const isSystem = (m) => m.kind === 'i' || m.kind === 'l' || m.kind === 'n';
const invited = (m) => (m.kind === 'i' && m.body ? m.body.split(',') : []);

// --------------------------------------------------------------- remote ---
const toMsg = (r) => ({ id: Number(r.id), userId: r.user_id, kind: r.kind, body: r.body || '', createdAt: ts(r.created_at) });
const toMember = (r) => ({ userId: r.user_id, since: Number(r.since), lastRead: Number(r.last_read), hidden: r.hidden, muted: r.muted, joinedAt: ts(r.joined_at) });
const toChat = (r) => ({
  id: r.id, isGroup: r.is_group, name: r.name || '', createdAt: ts(r.created_at), members: r.members, faces: r.faces || [],
  lastRead: Number(r.last_read), muted: r.muted, unread: r.unread,
  last: r.msg_id ? { id: Number(r.msg_id), userId: r.msg_user, kind: r.msg_kind, body: r.msg_body || '', createdAt: ts(r.msg_at) } : null,
});

const remoteApi = {
  async chats() {
    const list = (await q(R.sb.rpc('my_chats'))).map(toChat);
    await ensureProfiles(list.flatMap((c) => [...c.faces, c.last?.userId])).catch(() => {});
    return list;
  },
  async room(id) {
    const [rooms, members] = await Promise.all([
      q(R.sb.from('chat_rooms').select('*').eq('id', id)),
      q(R.sb.from('chat_members').select('*').eq('room_id', id)),
    ]);
    if (!rooms.length) return null;
    const r = rooms[0];
    const list = members.map(toMember);
    await ensureProfiles(list.map((m) => m.userId)).catch(() => {});
    return { id: r.id, isGroup: r.is_group, name: r.name || '', createdAt: ts(r.created_at), members: list };
  },
  async messages(id, before) {
    let query = R.sb.from('chat_messages').select('*').eq('room_id', id).order('id', { ascending: false }).limit(PAGE);
    if (before) query = query.lt('id', before);
    const rows = (await q(query)).map(toMsg).reverse();
    await ensureProfiles(rows.flatMap((m) => [m.userId, ...invited(m)])).catch(() => {});
    return rows;
  },
  openDm: (userId) => R.W.rpc('chat_open', { p_user: userId }),
  group: (userIds, name) => R.W.rpc('chat_group', { p_users: userIds, p_name: name || null }),
  invite: (id, userIds) => R.W.rpc('chat_invite', { p_room: id, p_users: userIds }),
  leave: (id) => R.W.rpc('chat_leave', { p_room: id }),
  async send(id, body) { return toMsg(await R.W.rpc('chat_send', { p_room: id, p_body: body })); },
  read: (id, upto) => R.W.rpc('chat_read', { p_room: id, p_upto: upto }),
  rename: (id, name) => R.W.rpc('chat_rename', { p_room: id, p_name: name }),
  unsend: (id, msgId) => R.W.rpc('chat_unsend', { p_id: msgId }),
  mute: (id, on) => R.W.rpc('chat_mute', { p_room: id, p_on: on }),
};

// ----------------------------------------------------------------- demo ---
function talkDb() {
  if (!state.db.talk) state.db.talk = { seq: 100, rooms: {}, seeded: [] };
  return state.db.talk;
}
const nextId = () => ++talkDb().seq;
const memberOf = (r, uid = state.uid) => r?.members.find((m) => m.userId === uid) || null;
const blockedEither = (a, b) => !!(getUser(a)?.blocked?.includes(b) || getUser(b)?.blocked?.includes(a));
const demoBus = new Set();
const ping = (roomId) => { commit(); demoBus.forEach((fn) => fn(roomId)); };

// A few chats to start with, so the demo has something to show.
function seedDemo(uid) {
  const t = talkDb();
  if (t.seeded.includes(uid)) return;
  t.seeded.push(uid);
  const now = Date.now();
  const H = 3600e3, M = 60e3;
  const make = (isGroup, name, people, msgs, unread, readBy = {}) => { // readBy: how many of the last messages someone hasn't read
    if (!people.every((u) => getUser(u))) return;
    const id = localId('c');
    const room = {
      id, isGroup, name, pair: isGroup ? null : [uid, people[0]].sort().join(':'), createdBy: people[0], createdAt: now - 72 * H,
      members: [uid, ...people].map((u) => ({ userId: u, since: 0, lastRead: 0, hidden: false, muted: false, joinedAt: now - 72 * H })),
      messages: msgs.map(([userId, body, ago, kind = 't']) => ({ id: nextId(), userId, kind, body, createdAt: now - ago })),
    };
    // Everyone has read it all, except the last few messages for some.
    const upTo = (n) => room.messages[room.messages.length - 1 - n]?.id || 0;
    for (const m of room.members) m.lastRead = upTo(readBy[m.userId] || 0);
    memberOf(room, uid).lastRead = upTo(unread);
    t.rooms[id] = room;
  };
  make(false, '', ['u_mochi'], [
    ['u_mochi', 'did you see the new pixel art board?', 26 * H],
    [uid, 'yes!! already posted something 🎨', 25.8 * H],
    ['u_mochi', 'saw it, so cute', 25.7 * H],
    ['u_mochi', 'are you coming to the watch party tonight? 🍿', 12 * M],
  ], 1);
  // Kai hasn't seen Jun's last message yet.
  make(true, 'Study buddies 📚', ['u_jun', 'u_luna', 'u_kai'], [
    ['u_jun', `${uid},u_luna,u_kai`, 72 * H, 'i'],
    ['u_jun', 'library at 7?', 5 * H],
    ['u_luna', 'I’ll be there, saving seats', 4.9 * H],
    ['u_kai', 'running late, 10 min 🏃', 40 * M],
    ['u_jun', 'no rush, we’re on the 3rd floor', 38 * M],
  ], 2, { u_kai: 1 });
  make(false, '', ['u_pip'], [
    [uid, 'how’s the farming game going?', 50 * H],
    ['u_pip', 'crops grow now!! devlog on friday', 49 * H],
  ], 0);
}

function demoSummary(r) {
  const m = memberOf(r);
  const seen = r.messages.filter((x) => x.id > m.since);
  const last = seen[seen.length - 1] || null;
  return {
    id: r.id, isGroup: r.isGroup, name: r.name || '', createdAt: r.createdAt, members: r.members.length,
    faces: r.members.filter((x) => x.userId !== state.uid).sort((a, b) => a.joinedAt - b.joinedAt).slice(0, 4).map((x) => x.userId),
    lastRead: m.lastRead, muted: m.muted,
    unread: seen.filter((x) => x.id > m.lastRead && x.userId !== state.uid && x.kind !== 'x').length,
    last: last && { ...last, body: last.body.slice(0, 200) },
  };
}
function demoMine(id) {
  const r = talkDb().rooms[id];
  if (!r || !memberOf(r)) fail('You’re not in this chat');
  return r;
}
function demoCheck() {
  const u = me();
  if (!u) fail('Log in first');
  if (isBanned(u)) fail('You can’t do that while you’re banned');
  return u;
}
function post(r, userId, kind, body) {
  const m = { id: nextId(), userId, kind, body, createdAt: Date.now() };
  r.messages.push(m);
  if (r.messages.length > 400) r.messages.splice(0, r.messages.length - 400); // keep the demo small
  return m;
}

// Demo people read what you sent, and some of them answer.
const REPLIES = {
  hello: ['hi!! 👋', 'heyy', 'hello hello', 'hii'],
  thanks: ['np!', 'anytime ✨', '🫶'],
  ask: ['hmm, not sure tbh', 'yes!', 'maybe?', 'good question lol', 'let me check'],
  plan: ['sounds good!', 'I’m in', 'ok see you there', 'can’t wait 😆'],
  any: ['lol', 'haha', 'true', 'ok ok', '😂', 'wait what', 'nice', 'omg', '👀', 'fr', 'ㅋㅋㅋ'],
};
function pickReply(text) {
  const s = text.toLowerCase();
  const set = /\b(hi|hey|hello|yo|sup)\b|안녕/.test(s) ? REPLIES.hello
    : /thank|thx|\bty\b|고마/.test(s) ? REPLIES.thanks
      : /\?\s*$/.test(s) ? REPLIES.ask
        : /tonight|tomorrow|later|meet|see you|let'?s/.test(s) ? REPLIES.plan : REPLIES.any;
  return set[Math.floor(Math.random() * set.length)];
}
function demoAnswer(r, text, msgId) {
  const others = r.members.filter((m) => m.userId !== state.uid && !m.hidden && getUser(m.userId)?.demo);
  others.forEach((m, i) => setTimeout(() => {
    if (!talkDb().rooms[r.id]) return;
    m.lastRead = Math.max(m.lastRead, r.messages[r.messages.length - 1]?.id || 0);
    ping(r.id);
    if (msgId && Math.random() < 0.35) demoReact('chat:' + r.id, String(msgId), m.userId, QUICK[Math.floor(Math.random() * 4)]);
  }, 900 + i * 700 + Math.random() * 1500));
  if (!others.length || Math.random() > (r.isGroup ? 0.55 : 0.8)) return;
  const who = others[Math.floor(Math.random() * others.length)];
  setTimeout(() => {
    if (!talkDb().rooms[r.id]) return;
    const m = post(r, who.userId, 't', pickReply(text));
    who.lastRead = m.id;
    r.lastAt = m.createdAt;
    ping(r.id);
  }, 2600 + Math.random() * 2400);
}

const demoApi = {
  async chats() {
    if (!state.uid) return [];
    seedDemo(state.uid);
    return Object.values(talkDb().rooms).filter((r) => { const m = memberOf(r); return m && !m.hidden; })
      .map(demoSummary).sort((a, b) => (b.last?.createdAt || b.createdAt) - (a.last?.createdAt || a.createdAt));
  },
  async room(id) {
    const r = talkDb().rooms[id];
    if (!memberOf(r)) return null;
    return { id, isGroup: r.isGroup, name: r.name || '', createdAt: r.createdAt, members: r.members.map((m) => ({ ...m })) };
  },
  async messages(id, before) {
    const r = talkDb().rooms[id];
    const m = memberOf(r);
    if (!m) return [];
    return r.messages.filter((x) => x.id > m.since && (!before || x.id < before)).slice(-PAGE).map((x) => ({ ...x }));
  },
  async openDm(userId) {
    const u = demoCheck();
    if (userId === u.id) fail('That’s you');
    if (!getUser(userId)) fail('Can’t find that person');
    if (blockedEither(u.id, userId)) fail('You can’t message this person');
    const pair = [u.id, userId].sort().join(':');
    let r = Object.values(talkDb().rooms).find((x) => x.pair === pair);
    if (!r) {
      r = { id: localId('c'), isGroup: false, name: '', pair, createdBy: u.id, createdAt: Date.now(), members: [], messages: [] };
      talkDb().rooms[r.id] = r;
    }
    for (const who of [u.id, userId]) if (!memberOf(r, who)) r.members.push({ userId: who, since: 0, lastRead: 0, hidden: false, muted: false, joinedAt: Date.now() });
    memberOf(r).hidden = false;
    ping(r.id);
    return r.id;
  },
  async group(userIds, name) {
    const u = demoCheck();
    const people = [...new Set(userIds)].filter((x) => x !== u.id && getUser(x));
    if (!people.length) fail('Pick someone to chat with');
    if (people.length > MAX_PEOPLE - 1) fail('A group can have up to 100 people');
    if (people.some((x) => blockedEither(u.id, x))) fail('Some of these people can’t be added');
    const r = { id: localId('c'), isGroup: true, name: (name || '').trim().slice(0, 50), pair: null, createdBy: u.id, createdAt: Date.now(), messages: [],
      members: [...people, u.id].map((x) => ({ userId: x, since: 0, lastRead: 0, hidden: false, muted: false, joinedAt: Date.now() })) };
    talkDb().rooms[r.id] = r;
    memberOf(r).lastRead = post(r, u.id, 'i', people.join(',')).id;
    ping(r.id);
    return r.id;
  },
  async invite(id, userIds) {
    const u = demoCheck();
    const r = demoMine(id);
    if (!r.isGroup) fail('You can only invite people to a group chat');
    const people = [...new Set(userIds)].filter((x) => getUser(x) && !memberOf(r, x));
    if (!people.length) fail('They’re already in this chat');
    if (r.members.length + people.length > MAX_PEOPLE) fail('A group can have up to 100 people');
    if (people.some((x) => blockedEither(u.id, x))) fail('Some of these people can’t be added');
    const m = post(r, u.id, 'i', people.join(','));
    for (const x of people) r.members.push({ userId: x, since: m.id - 1, lastRead: m.id - 1, hidden: false, muted: false, joinedAt: Date.now() });
    memberOf(r).lastRead = m.id;
    ping(id);
  },
  async leave(id) {
    const r = talkDb().rooms[id];
    const mine = memberOf(r);
    if (!mine) return;
    if (r.isGroup) {
      r.members = r.members.filter((m) => m !== mine);
      if (r.members.length) post(r, state.uid, 'l', '');
      else delete talkDb().rooms[id];
    } else {
      const top = r.messages[r.messages.length - 1]?.id || 0;
      Object.assign(mine, { hidden: true, since: top, lastRead: top });
      if (r.members.every((m) => m.hidden)) delete talkDb().rooms[id];
    }
    ping(id);
  },
  async send(id, body) {
    const u = demoCheck();
    const r = demoMine(id);
    if (!r.isGroup) {
      const other = r.members.find((m) => m.userId !== u.id);
      if (!other) fail('This person isn’t here any more');
      if (blockedEither(u.id, other.userId)) fail('You can’t message this person');
    }
    const recent = Object.values(talkDb().rooms).flatMap((x) => x.messages).filter((x) => x.userId === u.id && Date.now() - x.createdAt < 10000).length;
    if (recent >= 10) fail('You’re sending messages too fast. Wait a moment.');
    const m = post(r, u.id, 't', body);
    r.lastAt = m.createdAt;
    for (const x of r.members) x.hidden = false;
    memberOf(r).lastRead = m.id;
    ping(id);
    demoAnswer(r, body, m.id);
    return { ...m };
  },
  async read(id, upto) {
    const r = talkDb().rooms[id];
    const m = memberOf(r);
    if (!m || m.lastRead >= upto) return;
    m.lastRead = Math.min(upto, r.messages[r.messages.length - 1]?.id || 0);
    ping(id);
  },
  async rename(id, name) {
    demoCheck();
    const r = demoMine(id);
    if (!r.isGroup) fail('Only group chats have names');
    const nm = (name || '').trim();
    if ([...nm].length > 50) fail('That name is too long');
    if ((r.name || '') === nm) return;
    r.name = nm;
    post(r, state.uid, 'n', nm);
    ping(id);
  },
  async unsend(id, msgId) {
    const r = demoMine(id);
    const m = r.messages.find((x) => x.id === msgId);
    if (!m || m.userId !== state.uid || m.kind !== 't' || Date.now() - m.createdAt > UNSEND_MS) fail('You can only unsend your messages from the last 5 minutes');
    m.kind = 'x';
    m.body = '';
    ping(id);
  },
  async mute(id, on) {
    const m = memberOf(demoMine(id));
    m.muted = !!on;
    ping(id);
  },
};

const api = () => (REMOTE ? remoteApi : demoApi);

// ---------------------------------------------------------------- inbox ---
// Your chats, kept fresh while you're logged in (for the list and the badge).
class Inbox {
  constructor() {
    this.uid = null;
    this.list = null; // null = loading
    this.error = null;
    this.fns = new Set();
    this.viewing = null; // the chat open on screen
    this.timer = 0;
  }
  emit() { this.fns.forEach((fn) => fn()); }
  get total() { return (this.list || []).reduce((n, c) => n + (c.muted ? 0 : c.unread), 0); }
  chat(id) { return this.list?.find((c) => c.id === id) || null; }

  // Follow whoever is logged in now.
  ensure() {
    if (this.uid === (state.uid || null)) return;
    this.stop();
    this.uid = state.uid || null;
    this.list = null;
    this.error = null;
    if (this.uid) this.start();
    this.emit();
  }
  start() {
    this.load();
    if (REMOTE) this.listen();
    else {
      this.bus = () => this.soon(60);
      demoBus.add(this.bus);
    }
    this.onVisible = () => { if (document.visibilityState === 'visible') this.soon(); };
    document.addEventListener('visibilitychange', this.onVisible);
  }
  stop() {
    clearTimeout(this.timer);
    if (this.channel) R.sb.removeChannel(this.channel);
    this.channel = null;
    if (this.bus) demoBus.delete(this.bus);
    this.bus = null;
    if (this.onVisible) document.removeEventListener('visibilitychange', this.onVisible);
  }
  soon(ms = 300) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.load(), ms);
  }
  async load() {
    const uid = this.uid;
    try {
      const list = await api().chats();
      if (uid !== this.uid) return;
      // The chat on screen counts as read, even before the database hears so.
      for (const c of list) if (c.id === this.viewing) c.unread = 0;
      this.list = list;
      this.error = null;
    } catch (e) {
      console.warn('[chats]', e);
      if (!this.list) this.error = e;
    }
    this.emit();
  }
  listen() {
    const ch = R.sb.channel(`talk-inbox-${Math.random().toString(36).slice(2, 8)}`);
    // Only messages in your chats reach you (the database checks).
    ch.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages' }, (p) => this.arrived(p.new.room_id, toMsg(p.new)));
    ch.on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'chat_messages' }, () => this.soon());
    ch.on('postgres_changes', { event: '*', schema: 'public', table: 'chat_members', filter: `user_id=eq.${this.uid}` }, () => this.soon());
    ch.subscribe((status) => { if (status === 'SUBSCRIBED' && this.list) this.soon(); });
    this.channel = ch;
  }
  // A new message: show it at once, then check with the database.
  arrived(roomId, m) {
    const c = this.chat(roomId);
    if (c) {
      c.last = m;
      if (m.userId !== this.uid && roomId !== this.viewing && m.kind !== 'x') c.unread++;
      this.list = [c, ...this.list.filter((x) => x !== c)];
      if (!getUser(m.userId)) ensureProfiles([m.userId]).then(() => this.emit()).catch(() => {});
      this.emit();
    }
    this.soon(c ? 1500 : 200);
  }
  // You've seen this chat.
  seen(id) {
    const c = this.chat(id);
    if (c && c.unread) { c.unread = 0; this.emit(); }
  }
}
export const inbox = new Inbox();

// Re-render when the inbox changes (and keep it following the logged-in person).
export function useInbox() {
  const [, force] = useReducer((x) => x + 1, 0);
  useEffect(() => {
    inbox.fns.add(force);
    return () => inbox.fns.delete(force);
  }, []);
  useEffect(() => { inbox.ensure(); }, [state.uid]);
  return inbox;
}

// ----------------------------------------------------------------- room ---
class TalkRoom {
  constructor(id) {
    this.id = id;
    this.info = null; // { isGroup, name, members }
    this.list = null; // messages, oldest first (null = loading)
    this.more = false;
    this.missing = false;
    this.error = null;
    this.fns = new Set();
    this.on = false;
    this.readTimer = 0;
    this.sentRead = 0;
  }
  emit() { this.fns.forEach((fn) => fn()); }
  get mine() { return this.info?.members.find((m) => m.userId === state.uid) || null; }

  start() {
    this.on = true;
    inbox.viewing = this.id;
    inbox.seen(this.id);
    this.load();
    if (REMOTE) this.listen();
    else {
      this.bus = (id) => { if (id === this.id) this.load(); };
      demoBus.add(this.bus);
    }
    this.onVisible = () => { if (document.visibilityState === 'visible') { this.load(); this.markRead(); } };
    document.addEventListener('visibilitychange', this.onVisible);
  }
  stop() {
    this.on = false;
    if (inbox.viewing === this.id) inbox.viewing = null;
    clearTimeout(this.readTimer);
    if (this.channel) R.sb.removeChannel(this.channel);
    this.channel = null;
    if (this.bus) demoBus.delete(this.bus);
    document.removeEventListener('visibilitychange', this.onVisible);
  }

  async load() {
    try {
      const [info, rows] = await Promise.all([api().room(this.id), api().messages(this.id)]);
      if (!this.on) return;
      if (!info) { this.missing = true; this.list = []; this.emit(); return; }
      this.info = info;
      const pending = (this.list || []).filter((m) => m.pending);
      const older = (this.list || []).filter((m) => !m.pending && rows.length && m.id < rows[0].id);
      this.list = [...older, ...rows, ...pending];
      if (this.more === false && !older.length) this.more = rows.length >= PAGE;
      this.error = null;
    } catch (e) {
      console.warn('[chat]', e);
      if (!this.list) this.error = e;
    }
    this.emit();
  }
  async loadInfo() {
    try {
      const info = await api().room(this.id);
      if (!this.on) return;
      if (!info) this.missing = true;
      else this.info = info;
      this.emit();
    } catch (e) { console.warn('[chat]', e); }
  }
  // Earlier messages (scrolling up).
  async older() {
    if (!this.more || this.loadingOlder || !this.list) return;
    const first = this.list.find((m) => !m.pending);
    if (!first) return;
    this.loadingOlder = true;
    this.emit();
    try {
      const rows = await api().messages(this.id, first.id);
      this.list = [...rows, ...this.list];
      this.more = rows.length >= PAGE;
    } catch (e) { console.warn('[chat]', e); }
    this.loadingOlder = false;
    this.emit();
  }

  listen() {
    const f = `room_id=eq.${this.id}`;
    const ch = R.sb.channel(`talk-${this.id}-${Math.random().toString(36).slice(2, 8)}`);
    ch.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages', filter: f }, (p) => {
      const m = toMsg(p.new);
      this.add(m);
      if (isSystem(m)) this.loadInfo();
    });
    ch.on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'chat_messages', filter: f }, (p) => this.replace(toMsg(p.new)));
    ch.on('postgres_changes', { event: '*', schema: 'public', table: 'chat_members', filter: f }, (p) => { if (p.new?.user_id) this.member(toMember(p.new)); });
    ch.subscribe((status) => { if (status === 'SUBSCRIBED' && this.list) this.load(); });
    this.channel = ch;
  }
  add(m) {
    if (!this.list || this.list.some((x) => x.id === m.id)) return;
    // Our own message coming back: it replaces the one shown while sending.
    const mine = this.list.findIndex((x) => x.pending && x.userId === m.userId && x.body === m.body);
    const list = mine >= 0 ? this.list.filter((_, i) => i !== mine) : this.list;
    this.list = [...list.filter((x) => !x.pending), m, ...list.filter((x) => x.pending)];
    if (!getUser(m.userId)) ensureProfiles([m.userId, ...invited(m)]).then(() => this.emit()).catch(() => {});
    this.emit();
  }
  replace(m) {
    if (!this.list?.some((x) => x.id === m.id)) return;
    this.list = this.list.map((x) => (x.id === m.id ? m : x));
    this.emit();
  }
  member(m) {
    if (!this.info) return;
    const has = this.info.members.some((x) => x.userId === m.userId);
    this.info = { ...this.info, members: has ? this.info.members.map((x) => (x.userId === m.userId ? m : x)) : [...this.info.members, m] };
    if (!getUser(m.userId)) ensureProfiles([m.userId]).then(() => this.emit()).catch(() => {});
    this.emit();
  }

  // How many people in the chat haven't read this message yet.
  unreadBy(m) {
    if (!this.info || m.pending || m.kind === 'x') return 0;
    return this.info.members.filter((x) => x.userId !== m.userId && x.since < m.id && x.lastRead < m.id).length;
  }
  // What's on screen counts as read (told to the database at most twice a second).
  markRead() {
    if (!this.list || document.visibilityState !== 'visible') return;
    const last = [...this.list].reverse().find((m) => !m.pending);
    const mine = this.mine;
    inbox.seen(this.id);
    if (!last || !mine || mine.lastRead >= last.id) return;
    mine.lastRead = last.id;
    this.emit();
    if (this.readTimer) return;
    this.readTimer = setTimeout(() => {
      this.readTimer = 0;
      const upto = this.mine?.lastRead || 0;
      if (upto > this.sentRead) { this.sentRead = upto; api().read(this.id, upto).catch((e) => console.warn('[chat]', e)); }
    }, 500);
  }

  // Shown straight away, then confirmed (or taken back if it couldn't be sent).
  async send(text) {
    const body = String(text || '').trim();
    if (!body) return;
    if ([...body].length > TALK_LIMIT) fail('That message is too long');
    const temp = { id: 'tmp-' + localId('m'), userId: state.uid, kind: 't', body, createdAt: Date.now(), pending: true };
    this.list = [...(this.list || []), temp];
    this.emit();
    try {
      const m = await api().send(this.id, body);
      this.list = this.list.filter((x) => x.id !== temp.id);
      if (!this.list.some((x) => x.id === m.id)) this.list = [...this.list.filter((x) => !x.pending), m, ...this.list.filter((x) => x.pending)];
      const mine = this.mine;
      if (mine && mine.lastRead < m.id) mine.lastRead = m.id;
      inbox.soon(400);
    } catch (e) {
      this.list = this.list.filter((x) => x.id !== temp.id);
      this.emit();
      throw e;
    }
    this.emit();
  }
  async unsend(msgId) {
    await api().unsend(this.id, msgId);
    this.replace({ ...this.list.find((x) => x.id === msgId), kind: 'x', body: '' });
  }
}

// The chat with this id, live while it's on screen.
export function useTalkRoom(id) {
  const [room, setRoom] = useState(null);
  const [, force] = useReducer((x) => x + 1, 0);
  useEffect(() => {
    if (!id || !state.uid) { setRoom(null); return undefined; }
    const r = new TalkRoom(id);
    r.fns.add(force);
    r.start();
    setRoom(r);
    return () => r.stop();
  }, [id, state.uid]);
  return room && room.id === id ? room : null;
}

// --------------------------------------------------------------- actions ---
export const openDm = (userId) => api().openDm(userId);
export const startGroup = (userIds, name) => api().group(userIds, name);
export const inviteTo = (id, userIds) => api().invite(id, userIds).then(() => inbox.soon(100));
export const leaveChat = (id) => api().leave(id).then(() => inbox.load());
export const renameChat = (id, name) => api().rename(id, name).then(() => inbox.soon(100));
export const muteChat = (id, on) => api().mute(id, on).then(() => inbox.load());
