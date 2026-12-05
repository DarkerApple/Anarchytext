// Overdub parties: dub a scene together online. The host picks the pack and
// casts the characters; everyone records their own lines at the same time on
// their own device (nobody hears anybody); finished takes go straight to the
// others over the room's private channel (never stored anywhere); then
// everyone watches the premiere together and votes for the best voice.
//
// Everyone needs the same pack on their device (they each drop the .zip).
// The host is whoever has been in the room longest; the host's state is the
// room's state. In the offline demo, rooms work between tabs, and two demo
// people join in (their takes are the pack's original voices).
import { useEffect, useReducer, useState } from './lib.js';
import * as R from './remote.js';
import { state, REMOTE, getUser, ActionError, me, isBanned, commit } from './store.js';
import { uid as localId } from './utils.js';
import { ensureProfiles } from './party.js';

const fail = (msg) => { throw new ActionError(msg); };
const CHUNK = 45000; // characters of base64 per message
export const dubInvite = (id) => `games/dub/${id}?join=1`;

// ------------------------------------------------------------------ rooms ---
const remoteRooms = {
  async create(name) { return R.W.rpc('create_dub', { p_name: name }); },
  async join(id) { await R.W.rpc('join_dub', { p_room: id }); },
  async leave(id) { await R.W.rpc('leave_dub', { p_room: id }); },
  async get(id) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    const { data, error } = await R.sb.from('dub_rooms').select('id,name,host_id,ended_at').eq('id', id).maybeSingle();
    if (error) throw new R.RemoteError(R.friendly(error));
    return data && { id: data.id, name: data.name, endedAt: data.ended_at ? Date.parse(data.ended_at) : null };
  },
};
const demoStore = () => (state.db.dubRooms = state.db.dubRooms || {});
const demoRooms = {
  async create(name) {
    const u = me();
    if (!u) fail('Log in first');
    if (isBanned(u)) fail('You can’t do that while you’re banned');
    const id = localId('dub');
    demoStore()[id] = { id, name: String(name || '').trim().slice(0, 60) || 'Dub night', bots: ['u_kai', 'u_luna'].filter((x) => getUser(x)), createdAt: Date.now() };
    commit();
    return id;
  },
  async join() { if (!me()) fail('Log in first'); },
  async leave() {},
  async get(id) { const r = demoStore()[id]; return r ? { id: r.id, name: r.name, endedAt: null, bots: r.bots } : null; },
};
const rooms = () => (REMOTE ? remoteRooms : demoRooms);
export const createDubRoom = (name) => rooms().create(name);

// -------------------------------------------------------------- transport ---
function remoteLink(id, me, on) {
  const ch = R.sb.channel('dubroom:' + id, { config: { private: true, broadcast: { self: false }, presence: { key: me.peer } } });
  ch.on('presence', { event: 'sync' }, () => on.people(Object.entries(ch.presenceState()).map(([peer, m]) => ({ peer, ...m[0] })).filter((p) => p.user)));
  ch.on('broadcast', { event: 'msg' }, ({ payload }) => on.msg(payload));
  return {
    open: () => new Promise((resolve, reject) => {
      let done = false;
      ch.subscribe(async (status) => {
        if (done) return;
        if (status === 'SUBSCRIBED') { done = true; await ch.track(me.meta()); resolve(); }
        else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') { done = true; reject(new Error('Couldn’t connect to the room')); }
      });
    }),
    update: () => ch.track(me.meta()),
    send: (payload) => ch.send({ type: 'broadcast', event: 'msg', payload }).catch(() => {}),
    close: () => R.sb.removeChannel(ch),
  };
}
function demoLink(id, me, on) {
  const bc = new BroadcastChannel('anarchytext-dub:' + id);
  const peers = new Map();
  const list = () => [{ peer: me.peer, ...me.meta() }, ...[...peers].map(([peer, p]) => ({ peer, ...p.meta }))];
  const post = (t, extra = {}) => bc.postMessage({ t, from: me.peer, meta: me.meta(), ...extra });
  bc.onmessage = ({ data }) => {
    if (!data || data.from === me.peer) return;
    if (data.t === 'hello' || data.t === 'here') {
      peers.set(data.from, { meta: data.meta, seen: Date.now() });
      if (data.t === 'hello') post('here');
      on.people(list());
    } else if (data.t === 'bye') { peers.delete(data.from); on.people(list()); }
    else if (data.t === 'msg') on.msg(data.payload);
  };
  let beat = 0;
  return {
    open: async () => {
      post('hello');
      beat = setInterval(() => {
        post('here');
        const now = Date.now();
        let gone = false;
        for (const [k, p] of peers) if (now - p.seen > 9000) { peers.delete(k); gone = true; }
        if (gone) on.people(list());
      }, 3000);
      on.people(list());
    },
    update: () => { post('here'); on.people(list()); },
    send: (payload) => post('msg', { payload }),
    close: () => { clearInterval(beat); post('bye'); bc.close(); },
  };
}

// ------------------------------------------------------------------ party ---
const b64 = async (blob) => {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
};
const unb64 = (s, type) => {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return new Blob([out], { type });
};

class DubParty {
  constructor(id) {
    this.id = id;
    this.fns = new Set();
    this.room = undefined; // undefined: loading; null: no such room
    this.people = []; // [{ peer, user, at, pack }]
    this.pack = null; // this device's pack
    this.game = { phase: 'lobby', round: 0, pack: null, cast: {}, tr: null, premiereAt: 0 };
    this.takes = {}; // round:userId -> { lineKey: { url } }
    this.incoming = {};
    this.myTakes = {}; // lineKey -> { url, blob }
    this.done = {}; // userId -> true (this round)
    this.votes = {}; // voter userId -> for userId
    this.me = { peer: localId('dp'), user: state.uid, at: Date.now(), pack: null };
    this.me.meta = () => ({ user: this.me.user, at: this.me.at, pack: this.me.pack });
  }
  emit() { this.fns.forEach((fn) => fn()); }
  get members() {
    // One entry per person (someone in two tabs counts once), oldest first; demo people last.
    const seen = new Map();
    for (const p of [...this.people].sort((a, b) => a.at - b.at)) if (!seen.has(p.user)) seen.set(p.user, p);
    const out = [...seen.values()];
    for (const b of this.room?.bots || []) if (!seen.has(b)) out.push({ peer: 'bot:' + b, user: b, at: Infinity, pack: this.game.pack?.id || null, bot: true });
    return out;
  }
  get hostId() { return this.members.find((m) => !m.bot)?.user || null; }
  get isHost() { return this.hostId === state.uid; }
  hasPack(userId) { const m = this.members.find((x) => x.user === userId); return !!(m && this.game.pack && m.pack === this.game.pack.id); }

  async start() {
    try {
      this.room = await rooms().get(this.id);
    } catch (e) { this.error = e; this.room = null; this.emit(); return; }
    if (!this.room || this.room.endedAt) { this.emit(); return; }
    try { await rooms().join(this.id); } catch (e) { this.error = e; this.emit(); return; }
    this.link = (REMOTE ? remoteLink : demoLink)(this.id, this.me, { people: (l) => this.onPeople(l), msg: (m) => this.onMsg(m) });
    try { await this.link.open(); } catch (e) { this.error = e; this.emit(); return; }
    this.link.send({ type: 'ask' });
    this.emit();
  }
  stop() {
    this.stopped = true;
    clearTimeout(this.botTimer);
    try { this.link?.close(); } catch { /* closed */ }
    rooms().leave(this.id).catch(() => {});
  }
  onPeople(list) {
    this.people = list;
    ensureProfiles(list.map((p) => p.user)).then((got) => got && this.emit()).catch(() => {});
    if (this.isHost) this.share();
    this.emit();
  }
  share() { if (this.isHost) this.link?.send({ type: 'state', game: this.game, done: this.done, votes: this.votes }); }
  setGame(patch) {
    if (!this.isHost) return;
    this.game = { ...this.game, ...patch };
    this.share();
    this.emit();
  }

  // This device's pack (everyone drops the same .zip).
  usePack(pack) {
    this.pack = pack;
    this.me.pack = pack?.id || null;
    this.link?.update();
    if (this.isHost && pack && pack.id !== this.game.pack?.id) {
      this.setGame({ pack: { id: pack.id, title: pack.title }, cast: autoCast(pack, this.members.map((m) => m.user)), phase: 'lobby', tr: null });
    }
    this.emit();
  }
  cast(character, userId) { this.setGame({ cast: { ...this.game.cast, [character]: userId || null } }); }
  shuffleCast() { if (this.pack) this.setGame({ cast: autoCast(this.pack, shuffle(this.members.map((m) => m.user))) }); }
  shareTranslation(tr) { this.setGame({ tr }); }
  myLines() { return this.pack ? this.pack.lines.filter((l) => this.game.cast[l.who] === state.uid) : []; }
  linesOf(userId) { return this.pack ? this.pack.lines.filter((l) => this.game.cast[l.who] === userId) : []; }

  startRecording() {
    this.myTakes = {};
    this.done = {};
    this.votes = {};
    this.setGame({ phase: 'recording', round: this.game.round + 1 });
    this.botsRecord();
  }
  // Send my takes to everyone, then say I'm done.
  async finish() {
    const round = this.game.round;
    for (const l of this.myLines()) {
      const t = this.myTakes[l.key];
      if (!t) continue;
      const data = await b64(t.blob);
      const parts = Math.ceil(data.length / CHUNK) || 1;
      for (let i = 0; i < parts; i++) this.link.send({ type: 'take', round, from: state.uid, key: l.key, mime: t.blob.type, i, n: parts, data: data.slice(i * CHUNK, (i + 1) * CHUNK) });
      this.keep(round, state.uid, l.key, t.url);
    }
    this.done = { ...this.done, [state.uid]: true };
    this.link.send({ type: 'done', round, from: state.uid });
    this.emit();
  }
  keep(round, userId, key, url) {
    const k = round + ':' + userId;
    this.takes[k] = { ...(this.takes[k] || {}), [key]: { url } };
  }
  // Everyone's takes this round: { lineKey: { url, by } }.
  allTakes() {
    const out = {};
    for (const [k, v] of Object.entries(this.takes)) {
      const [round, userId] = [Number(k.split(':')[0]), k.split(':').slice(1).join(':')];
      if (round !== this.game.round) continue;
      for (const [key, t] of Object.entries(v)) out[key] = { ...t, by: userId };
    }
    return out;
  }
  premiere() { this.setGame({ phase: 'premiere', premiereAt: Date.now() + 2500 }); }
  toVoting() { this.setGame({ phase: 'voting' }); this.botsVote(); }
  vote(forUser) {
    if (forUser === state.uid) return;
    this.votes = { ...this.votes, [state.uid]: forUser };
    this.link.send({ type: 'vote', round: this.game.round, from: state.uid, for: forUser });
    this.emit();
    if (this.isHost) this.share();
  }
  results() { this.setGame({ phase: 'results' }); }
  backToLobby() { this.setGame({ phase: 'lobby' }); }
  tally() {
    const n = {};
    for (const f of Object.values(this.votes)) n[f] = (n[f] || 0) + 1;
    return this.members.map((m) => ({ user: m.user, votes: n[m.user] || 0, lines: this.linesOf(m.user).length })).filter((x) => x.lines > 0).sort((a, b) => b.votes - a.votes);
  }

  onMsg(m) {
    if (!m || typeof m !== 'object') return;
    if (m.type === 'ask') { if (this.isHost) this.share(); return; }
    if (m.type === 'state') {
      // Only the host's word counts.
      const host = this.hostId;
      if (!host || host === state.uid) return;
      const fresh = m.game.round !== this.game.round;
      if (fresh) { this.myTakes = {}; this.done = {}; this.votes = {}; }
      this.game = m.game;
      this.done = { ...this.done, ...m.done };
      this.votes = { ...this.votes, ...m.votes };
      this.emit();
      return;
    }
    if (m.type === 'take' && m.round === this.game.round && typeof m.data === 'string' && m.n <= 400) {
      const k = `${m.round}:${m.from}:${m.key}`;
      const buf = (this.incoming[k] = this.incoming[k] || []);
      buf[m.i] = m.data;
      if (buf.filter((x) => x != null).length === m.n) {
        const url = URL.createObjectURL(unb64(buf.join(''), String(m.mime || 'audio/webm').slice(0, 40)));
        delete this.incoming[k];
        this.keep(m.round, m.from, m.key, url);
        this.emit();
      }
      return;
    }
    if (m.type === 'done' && m.round === this.game.round) { this.done = { ...this.done, [m.from]: true }; this.emit(); if (this.isHost) this.share(); return; }
    if (m.type === 'vote' && m.round === this.game.round && m.from !== m.for) { this.votes = { ...this.votes, [m.from]: m.for }; this.emit(); if (this.isHost) this.share(); }
  }

  // Demo people: their takes are the pack's own voices, after a little while.
  botsRecord() {
    if (REMOTE || !this.room?.bots?.length || !this.pack) return;
    const round = this.game.round;
    this.room.bots.forEach((b, i) => {
      this.botTimer = setTimeout(() => {
        if (this.stopped || this.game.round !== round) return;
        for (const l of this.linesOf(b)) if (l.original) this.keep(round, b, l.key, l.original);
        this.done = { ...this.done, [b]: true };
        this.share();
        this.emit();
      }, 2500 + i * 2000);
    });
  }
  botsVote() {
    if (REMOTE || !this.room?.bots?.length) return;
    const round = this.game.round;
    setTimeout(() => {
      if (this.stopped || this.game.round !== round) return;
      for (const b of this.room.bots) {
        const pool = this.tally().map((x) => x.user).filter((u) => u !== b);
        if (pool.length) this.votes = { ...this.votes, [b]: pool[Math.floor(Math.random() * pool.length)] };
      }
      this.share();
      this.emit();
    }, 1500);
  }
}

const shuffle = (a) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };
// Characters handed round the players in turn (the most lines first).
function autoCast(pack, users) {
  const count = {};
  for (const l of pack.lines) count[l.who] = (count[l.who] || 0) + 1;
  const chars = [...pack.characters].sort((a, b) => count[b] - count[a]);
  const out = {};
  chars.forEach((c, i) => { out[c] = users.length ? users[i % users.length] : null; });
  return out;
}

export function useDubParty(id) {
  const [party] = useState(() => new DubParty(id));
  const [, force] = useReducer((x) => x + 1, 0);
  useEffect(() => {
    party.fns.add(force);
    party.start();
    return () => party.stop();
  }, []);
  return party;
}
