// Chat for the people in a game (its two players) and in a Watch Party (its
// members). Nobody else can read it: the database only hands the messages to
// people in the room. Online, new messages arrive live; in the offline demo
// they're kept in this browser and the demo people answer now and then.
import { useEffect, useReducer, useState } from './lib.js';
import * as R from './remote.js';
import { state, REMOTE, commit, getUser, ActionError, me, isBanned } from './store.js';
import { uid as localId } from './utils.js';
import { ensureProfiles } from './party.js';

export const CHAT_LIMIT = 500;
const KEEP = 150; // newest messages kept on screen

const KINDS = {
  game: { table: 'game_messages', col: 'room_id', send: 'send_game_message', arg: 'p_room' },
  party: { table: 'party_messages', col: 'party_id', send: 'send_party_message', arg: 'p_party' },
  surf: { table: 'surf_messages', col: 'room_id', send: 'send_surf_message', arg: 'p_room' },
  table: { table: 'table_messages', col: 'table_id', send: 'send_table_message', arg: 'p_table' },
};

const toMsg = (r) => ({ id: r.id, userId: r.user_id, body: r.body, createdAt: Date.parse(r.created_at) });
const fail = (msg) => { throw new ActionError(msg); };

// --------------------------------------------------------------- remote ---
const remoteApi = {
  async list(kind, id) {
    const k = KINDS[kind];
    const { data, error } = await R.sb.from(k.table).select('*').eq(k.col, id).order('created_at', { ascending: false }).limit(KEEP);
    if (error) throw new R.RemoteError(R.friendly(error));
    const rows = data.map(toMsg).reverse();
    await ensureProfiles(rows.map((m) => m.userId)).catch(() => {});
    return rows;
  },
  async send(kind, id, body) {
    const k = KINDS[kind];
    return toMsg(await R.W.rpc(k.send, { [k.arg]: id, p_body: body }));
  },
  remove(kind, id, msgId) { return R.W.remove(KINDS[kind].table, { id: msgId }); },
};

// ----------------------------------------------------------------- demo ---
const REPLIES = {
  hello: ['hi!! 👋', 'heyy', 'hello hello', 'hii, good luck 🍀'],
  gg: ['gg!', 'gg wp', 'good game 🙌', 'that was fun, again?'],
  thanks: ['np!', 'anytime ✨', '🫶'],
  ask: ['hmm, not sure tbh', 'yes!', 'maybe?', 'good question lol'],
  any: ['lol', 'haha', 'true', 'ok ok', '😂', 'wait what', 'nice', 'omg', '👀', 'fr'],
};
function pickReply(text) {
  const s = text.toLowerCase();
  const set = /\b(hi|hey|hello|yo|sup|안녕)\b/.test(s) ? REPLIES.hello
    : /\bgg|good game|wp\b/.test(s) ? REPLIES.gg
      : /thank|thx|ty\b/.test(s) ? REPLIES.thanks
        : /\?\s*$/.test(s) ? REPLIES.ask : REPLIES.any;
  return set[Math.floor(Math.random() * set.length)];
}

function demoStore() {
  if (!state.db.chats) state.db.chats = {};
  return state.db.chats;
}
function demoSeed(key) {
  const all = demoStore();
  if (all[key]) return all[key];
  const now = Date.now();
  const M = (userId, body, minsAgo) => ({ id: localId('m'), userId, body, createdAt: now - minsAgo * 60000 });
  all[key] = key === 'party:party_cartoons' ? [
    M('u_pip', 'spring next, it’s so pretty', 6),
    M('u_mochi', 'agreed!! then kai’s pick', 5),
    M('u_kai', 'cosmos laundromat is a bit weird but trust me', 4),
  ] : key === 'party:party_movies' ? [
    M('u_jun', 'sintel always gets me 😭', 14),
    M('u_luna', 'big buck bunny is the comfort movie', 2),
  ] : [];
  return all[key];
}
// Who's in the room besides you, and still a demo person.
function demoOthers(kind, id) {
  if (kind === 'table') return (state.db.tables?.[id]?.members || []).map((m) => m.userId).filter((u) => u !== state.uid && getUser(u)?.demo);
  if (kind === 'game') {
    const g = state.db.games?.[id];
    return (g?.players || []).map((p) => p.userId).filter((u) => u !== state.uid && getUser(u)?.demo);
  }
  const p = kind === 'surf' ? state.db.surfs?.[id] : state.db.parties?.[id];
  return (p?.members || []).filter((m) => !m.away).map((m) => m.userId).filter((u) => u !== state.uid && getUser(u)?.demo);
}
function demoMember(kind, id) {
  if (!state.uid) return false;
  if (kind === 'game') return !!state.db.games?.[id]?.players.some((p) => p.userId === state.uid);
  if (kind === 'table') { const t = state.db.tables?.[id]; return !!t && !t.endedAt && t.members.some((m) => m.userId === state.uid); }
  const p = kind === 'surf' ? state.db.surfs?.[id] : state.db.parties?.[id];
  return !!p && !p.endedAt && p.members.some((m) => m.userId === state.uid);
}

const demoApi = {
  async list(kind, id) { return demoMember(kind, id) ? demoSeed(kind + ':' + id).slice(-KEEP) : []; },
  async send(kind, id, body) {
    const u = me();
    if (!u) fail('Log in first');
    if (isBanned(u)) fail('You can’t do that while you’re banned');
    if (!demoMember(kind, id)) fail(kind === 'game' ? 'Only the players can chat in this game' : kind === 'surf' ? 'Join the room first' : kind === 'table' ? 'Sit down at the table first' : 'Join the party first');
    const list = demoSeed(kind + ':' + id);
    const recent = list.filter((m) => m.userId === u.id && Date.now() - m.createdAt < 10000).length;
    if (recent >= 8) fail('You’re sending messages too fast. Wait a moment.');
    const m = { id: localId('m'), userId: u.id, body, createdAt: Date.now() };
    list.push(m);
    commit();
    // Someone answers, sometimes.
    const others = demoOthers(kind, id);
    if (others.length && (kind === 'game' || kind === 'table' || Math.random() < 0.6)) {
      const who = others[Math.floor(Math.random() * others.length)];
      setTimeout(() => {
        list.push({ id: localId('m'), userId: who, body: pickReply(body), createdAt: Date.now() });
        commit();
        demoBus.forEach((fn) => fn(kind, id));
      }, 1200 + Math.random() * 1600);
    }
    return m;
  },
  async remove(kind, id, msgId) {
    const all = demoStore();
    const key = kind + ':' + id;
    const list = all[key];
    const i = list ? list.findIndex((m) => m.id === msgId) : -1;
    if (i >= 0) list.splice(i, 1); // in place: a demo reply on its way adds to this same list
    commit();
  },
};
const demoBus = new Set();

const api = () => (REMOTE ? remoteApi : demoApi);

// ------------------------------------------------------ what you've read ---
const SEEN_KEY = 'anarchytext.chatSeen';
let seen = null;
function seenMap() {
  if (seen) return seen;
  try { seen = JSON.parse(localStorage.getItem(SEEN_KEY) || '{}') || {}; } catch { seen = {}; }
  return seen;
}
function saveSeen() {
  try {
    const m = seenMap();
    const keys = Object.keys(m);
    // Keep it small: only the latest rooms.
    if (keys.length > 200) for (const k of keys.sort((a, b) => m[a] - m[b]).slice(0, keys.length - 200)) delete m[k];
    localStorage.setItem(SEEN_KEY, JSON.stringify(m));
  } catch { /* private window */ }
}

// ----------------------------------------------------------------- room ---
class Chat {
  constructor(kind, id) {
    this.kind = kind;
    this.id = id;
    this.key = kind + ':' + id;
    this.list = null; // null = loading
    this.error = null;
    this.fns = new Set();
    this.on = false;
  }
  emit() { this.fns.forEach((fn) => fn()); }
  get unread() {
    if (!this.list) return 0;
    const at = seenMap()[this.key] || 0;
    return this.list.filter((m) => m.userId !== state.uid && m.createdAt > at && !m.pending).length;
  }
  markSeen() {
    const last = this.list?.[this.list.length - 1];
    if (!last) return;
    const m = seenMap();
    if ((m[this.key] || 0) >= last.createdAt) return;
    m[this.key] = last.createdAt;
    saveSeen();
    this.emit();
  }

  async load() {
    try {
      const rows = await api().list(this.kind, this.id);
      if (!this.on) return;
      const pending = (this.list || []).filter((m) => m.pending);
      this.list = [...rows, ...pending.filter((p) => !rows.some((r) => r.id === p.id))];
      this.error = null;
    } catch (e) {
      console.warn('[chat]', e);
      if (!this.list) this.error = e;
    }
    this.emit();
  }

  start() {
    this.on = true;
    this.load();
    if (REMOTE) this.listen();
    else {
      this.bus = (kind, id) => { if (kind === this.kind && id === this.id) this.load(); };
      demoBus.add(this.bus);
    }
    this.onVisible = () => { if (document.visibilityState === 'visible') this.load(); };
    document.addEventListener('visibilitychange', this.onVisible);
  }
  stop() {
    this.on = false;
    if (this.channel) R.sb.removeChannel(this.channel);
    this.channel = null;
    if (this.bus) demoBus.delete(this.bus);
    document.removeEventListener('visibilitychange', this.onVisible);
  }

  listen() {
    const k = KINDS[this.kind];
    const ch = R.sb.channel(`chat-${this.kind}-${this.id}-${Math.random().toString(36).slice(2, 8)}`);
    ch.on('postgres_changes', { event: 'INSERT', schema: 'public', table: k.table, filter: `${k.col}=eq.${this.id}` }, (p) => this.add(toMsg(p.new)));
    // Deletes can't be filtered by room: drop the message if it's one of ours.
    ch.on('postgres_changes', { event: 'DELETE', schema: 'public', table: k.table }, (p) => this.drop(p.old?.id));
    ch.subscribe((status) => { if (status === 'SUBSCRIBED' && this.list) this.load(); });
    this.channel = ch;
  }
  add(m) {
    if (!this.list || this.list.some((x) => x.id === m.id)) return;
    // Our own message coming back: it replaces the one we showed while sending.
    const mine = this.list.findIndex((x) => x.pending && x.userId === m.userId && x.body === m.body);
    const list = mine >= 0 ? this.list.filter((_, i) => i !== mine) : this.list;
    this.list = [...list, m].sort((a, b) => a.createdAt - b.createdAt).slice(-KEEP);
    if (!getUser(m.userId)) ensureProfiles([m.userId]).then(() => this.emit()).catch(() => {});
    this.emit();
  }
  drop(id) {
    if (!id || !this.list?.some((m) => m.id === id)) return;
    this.list = this.list.filter((m) => m.id !== id);
    this.emit();
  }

  // Shown straight away, then confirmed (or taken back if it couldn't be sent).
  async send(text) {
    const body = String(text || '').trim();
    if (!body) return;
    if ([...body].length > CHAT_LIMIT) fail('That message is too long');
    const temp = { id: 'tmp-' + localId('m'), userId: state.uid, body, createdAt: Date.now(), pending: true };
    this.list = [...(this.list || []), temp];
    this.emit();
    try {
      const m = await api().send(this.kind, this.id, body);
      this.list = this.list.filter((x) => x.id !== temp.id);
      if (!this.list.some((x) => x.id === m.id)) this.list = [...this.list, m].sort((a, b) => a.createdAt - b.createdAt);
      this.markSeen();
    } catch (e) {
      this.list = this.list.filter((x) => x.id !== temp.id);
      this.emit();
      throw e;
    }
    this.emit();
  }
  async remove(msgId) {
    const before = this.list;
    this.list = this.list.filter((m) => m.id !== msgId);
    this.emit();
    try { await api().remove(this.kind, this.id, msgId); } catch (e) { this.list = before; this.emit(); throw e; }
  }
}

// The chat of a game or party, while `enabled` (you're one of the people in it).
export function useChat(kind, id, enabled) {
  const [chat, setChat] = useState(null);
  const [, force] = useReducer((x) => x + 1, 0);
  useEffect(() => {
    if (!enabled || !id) { setChat(null); return undefined; }
    const c = new Chat(kind, id);
    c.fns.add(force);
    c.start();
    setChat(c);
    return () => c.stop();
  }, [kind, id, enabled, state.uid]);
  return chat;
}
