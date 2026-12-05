// Web Surfing: take turns at the wheel of a shared browser.
//
// One person drives at a time, for the room's turn length (1–10 minutes);
// then the wheel passes to the next person in the order people joined,
// skipping anyone who's away. The driver opens pages (type an address, search
// Wikipedia, or click a link on the page) and everyone in the room sees the
// same page and follows the driver's scrolling.
//
// Pages are fetched and cleaned by the server (supabase/functions/surf-page):
// scripts never run, so pages that are really apps won't look right, but
// articles, wikis, blogs and news do. The offline demo makes pages up.
import { useEffect, useReducer, useState } from './lib.js';
import * as R from './remote.js';
import { state, REMOTE, commit, subscribe, getUser, ActionError, isBanned, me } from './store.js';
import { uid as localId } from './utils.js';
import { getLang } from './i18n.js';
import { serverNow, syncClock, ensureProfiles } from './party.js';

export { serverNow };
export const ONLINE_MS = 45 * 1000;
export const PING_MS = 15 * 1000;
export const NAME_LIMIT = 60;
export const TURN_LENGTHS = [60, 120, 180, 300, 600];
const REMOVE_MS = 3 * 60 * 1000;
const fail = (msg) => { throw new ActionError(msg); };

export const isOnline = (m, now = serverNow()) => !!m && now - m.lastSeen < ONLINE_MS;
export const memberOf = (d, userId = state.uid) => (d && userId ? d.members.find((m) => m.userId === userId) || null : null);
export const isDriver = (d) => !!(d && state.uid && d.room.driverId === state.uid && memberOf(d));
export const isHost = (d) => !!(d && state.uid && d.room.hostId === state.uid);
export const timeLeft = (d, now = serverNow()) => (d?.room.turnEndsAt ? Math.max(0, d.room.turnEndsAt - now) : 0);
export const cleanName = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, NAME_LIMIT);
export const surfInvite = (id) => 'games/surf/join?id=' + encodeURIComponent(id);

// Who drives after whom: the order people joined, starting after the driver.
const byJoin = (a, b) => a.joinedAt - b.joinedAt || (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0);
export function turnOrder(d, now = serverNow()) {
  const order = [...d.members].sort(byJoin);
  const i = order.findIndex((m) => m.userId === d.room.driverId);
  const rest = i < 0 ? order : [...order.slice(i + 1), ...order.slice(0, i)];
  const driver = i < 0 ? null : order[i];
  return { driver, next: rest.filter((m) => isOnline(m, now)), away: rest.filter((m) => !isOnline(m, now)) };
}

// What the address bar turns into: a web address, or a Wikipedia search in
// your language.
const WIKI = { ko: 'ko', ja: 'ja', 'zh-CN': 'zh', 'zh-TW': 'zh', es: 'es', fr: 'fr', de: 'de', 'pt-BR': 'pt', ru: 'ru', id: 'id', vi: 'vi' };
export const wikiLang = () => WIKI[getLang()] || 'en';
export function toAddress(text) {
  const s = String(text || '').trim();
  if (!s) return null;
  if (/^https?:\/\/\S+$/i.test(s)) return s;
  if (/^[^\s/]+\.[a-z]{2,}([/:?#]\S*)?$/i.test(s)) return 'https://' + s;
  return `search:${wikiLang()}:${s.slice(0, 200)}`;
}
export const isSearch = (url) => /^search:/.test(url || '');
export const searchWords = (url) => (url || '').replace(/^search:[a-z-]+:/, '');
export const hostOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };
export const pageLabel = (url, title) => title || (isSearch(url) ? searchWords(url) : hostOf(url) || url);

// Places to start.
export const START_PAGES = () => {
  const w = wikiLang();
  return [
    { label: 'Random Wikipedia article', url: `https://${w}.wikipedia.org/wiki/Special:Random`, icon: 'shuffle' },
    { label: 'Wikipedia', url: `https://${w}.wikipedia.org/wiki/Main_Page`, icon: 'globe' },
    { label: 'Hacker News', url: 'https://news.ycombinator.com/', icon: 'flame' },
    { label: 'NASA picture of the day', url: 'https://apod.nasa.gov/apod/astropix.html', icon: 'star' },
    { label: 'xkcd', url: 'https://xkcd.com/', icon: 'smile' },
    { label: 'Project Gutenberg', url: 'https://www.gutenberg.org/', icon: 'bookmark' },
  ];
};

// ---------------------------------------------------------------- remote ---
const ts = (v) => (v ? Date.parse(v) : null);
const toRoom = (r) => ({
  id: r.id, name: r.name, hostId: r.host_id, driverId: r.driver_id, turnSecs: r.turn_secs, turnEndsAt: ts(r.turn_ends_at),
  pageUrl: r.page_url || null, pageTitle: r.page_title || '', pageAt: ts(r.page_at), pageBy: r.page_by || null,
  listed: !!r.listed, maxPeople: r.max_people, kicked: r.kicked || [], createdAt: ts(r.created_at), endedAt: ts(r.ended_at),
});
const toMember = (r) => ({ userId: r.user_id, joinedAt: ts(r.joined_at), lastSeen: ts(r.last_seen) });
const toVisit = (r) => ({ id: r.id, userId: r.user_id, url: r.url, title: r.title || '', at: ts(r.at) });
async function q(p) {
  const { data, error } = await p;
  if (error) throw new R.RemoteError(R.friendly(error));
  return data;
}
const rpc = (fn, args) => R.W.rpc(fn, args);

const remoteApi = {
  async live() {
    const rows = await q(R.sb.rpc('live_surfs'));
    await ensureProfiles(rows.flatMap((r) => [r.host_id, r.driver_id])).catch(() => {});
    return rows.map((r) => ({ id: r.id, name: r.name, hostId: r.host_id, driverId: r.driver_id, createdAt: ts(r.created_at), online: r.online, members: r.members, pageTitle: r.page_title || '', pageUrl: r.page_url || null, turnSecs: r.turn_secs }));
  },
  async mine() {
    if (!state.uid) return null;
    const rows = await q(R.sb.from('surf_members').select('room_id').eq('user_id', state.uid));
    if (!rows.length) return null;
    const rs = await q(R.sb.from('surf_rooms').select('*').in('id', rows.map((r) => r.room_id)).is('ended_at', null).limit(1));
    return rs[0] ? toRoom(rs[0]) : null;
  },
  async room(id) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    const [r, members, visits] = await Promise.all([
      q(R.sb.from('surf_rooms').select('*').eq('id', id).maybeSingle()),
      q(R.sb.from('surf_members').select('*').eq('room_id', id)),
      q(R.sb.from('surf_visits').select('*').eq('room_id', id).order('at', { ascending: false }).limit(30)),
    ]);
    if (!r) return null;
    const d = { room: toRoom(r), members: members.map(toMember), visits: visits.map(toVisit) };
    await ensureProfiles([d.room.hostId, ...d.members.map((m) => m.userId), ...d.visits.map((v) => v.userId)]).catch(() => {});
    return d;
  },
  create: (name, secs, listed) => rpc('create_surf', { p_name: name, p_turn_secs: secs, p_listed: listed }),
  async join(id) { const t0 = Date.now(); syncClock(await rpc('join_surf', { p_room: id }), t0); },
  leave: (id) => rpc('leave_surf', { p_room: id }),
  async ping(id) { const t0 = Date.now(); syncClock(await rpc('surf_ping', { p_room: id }), t0); },
  go: (id, url, title) => rpc('surf_go', { p_room: id, p_url: url, p_title: title || null }),
  pass: (id, from) => rpc('surf_pass', { p_room: id, p_from: from }),
  update: (id, name, secs, listed) => rpc('surf_update', { p_room: id, p_name: name, p_turn_secs: secs, p_listed: listed }),
  kick: (id, userId) => rpc('surf_kick', { p_room: id, p_user: userId }),
  end: (id) => rpc('end_surf', { p_room: id }),
  async page(id) {
    const { data, error } = await R.sb.functions.invoke('surf-page', { body: { room: id } });
    if (error) {
      let msg = null;
      try { msg = (await error.context.json()).error; } catch { /* not JSON */ }
      return { ok: false, error: msg || 'That page didn’t load' };
    }
    return data;
  },
};

// ------------------------------------------------------------------- demo ---
// Rooms kept in this browser, with demo people taking their turns, and pages
// made up from the address (the demo has no server to fetch real ones).
const DEMO_PEOPLE = ['u_luna', 'u_kai', 'u_pip'];
function demoRooms() {
  if (!state.db.surfs) {
    const now = Date.now();
    const M = (userId, minsAgo) => ({ userId, joinedAt: now - minsAgo * 60000, lastSeen: now });
    state.db.surfs = {
      surf_rabbit: {
        id: 'surf_rabbit', name: 'Wiki rabbit hole', hostId: 'u_luna', driverId: 'u_kai', turnSecs: 120, turnEndsAt: now + 75000,
        pageUrl: 'https://demo.wiki/Octopus', pageTitle: 'Octopus', pageAt: now - 30000, pageBy: 'u_kai', listed: true, maxPeople: 20, kicked: [],
        createdAt: now - 20 * 60000, endedAt: null, members: [M('u_luna', 20), M('u_kai', 14), M('u_pip', 6)],
        visits: [{ id: localId('v'), userId: 'u_kai', url: 'https://demo.wiki/Octopus', title: 'Octopus', at: now - 30000 }, { id: localId('v'), userId: 'u_luna', url: 'https://demo.wiki/Deep_sea', title: 'Deep sea', at: now - 140000 }],
      },
    };
    setTimeout(commit, 0);
  }
  return state.db.surfs;
}
const view = (r) => ({ room: { ...r, members: undefined, visits: undefined }, members: r.members.map((m) => ({ ...m })), visits: [...r.visits].sort((a, b) => b.at - a.at).slice(0, 30) });
const demoNext = (r, now) => {
  const order = [...r.members].sort(byJoin);
  const i = order.findIndex((m) => m.userId === r.driverId);
  const rest = i < 0 ? order : [...order.slice(i + 1), ...order.slice(0, i + 1)];
  const nxt = rest.find((m) => now - m.lastSeen < ONLINE_MS) || order[0] || null;
  r.driverId = nxt ? nxt.userId : null;
  r.turnEndsAt = nxt ? now + r.turnSecs * 1000 : null;
};
const TOPICS = ['Octopus', 'Deep sea', 'Bioluminescence', 'Coral reef', 'Squid', 'Jellyfish', 'Mariana Trench', 'Anglerfish', 'Whale song', 'Kelp forest', 'Sea otter', 'Tide pool'];
const pick = (n, seed) => { const out = []; let x = seed; while (out.length < n) { x = (x * 9301 + 49297) % 233280; const t = TOPICS[x % TOPICS.length]; if (!out.includes(t)) out.push(t); } return out; };
function demoPage(url) {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const search = isSearch(url);
  const words = search ? searchWords(url) : decodeURIComponent((url.split('/').pop() || 'Home').replace(/_/g, ' ')) || hostOf(url);
  const seed = [...words].reduce((a, c) => a + c.charCodeAt(0), 7);
  const links = pick(5, seed).map((t) => `<li><a href="https://demo.wiki/${encodeURIComponent(t.replace(/ /g, '_'))}">${esc(t)}</a></li>`).join('');
  const body = search
    ? `<h1>${esc(words)}</h1><p class="m">Made-up results (this is the demo).</p><ul>${links}</ul>`
    : `<h1>${esc(words)}</h1><p class="m">A made-up page for the demo. In a real room this would be <b>${esc(hostOf(url))}</b>.</p>
       ${Array.from({ length: 8 }, (_, i) => `<p>Paragraph ${i + 1} about ${esc(words)}. ${'Lorem ipsum dolor sit amet, consectetur adipiscing elit. '.repeat(4)}</p>`).join('')}
       <h2>See also</h2><ul>${links}</ul><form action="https://demo.wiki/search"><input name="q" placeholder="Search"><button>Go</button></form>`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><base href="${esc(url.startsWith('http') ? url : 'https://demo.wiki/')}"><title>${esc(words)}</title>
    <style>body{font:16px/1.6 system-ui,sans-serif;margin:0;padding:24px;color:#1f1f23;background:#fff}a{color:#1a5fd0}.m{color:#666}</style></head><body>${body}</body></html>`;
  return { ok: true, url: search ? 'https://demo.wiki/search?q=' + encodeURIComponent(words) : url, title: words, html };
}

const demoApi = {
  tick(id) {
    const r = demoRooms()[id];
    if (!r || r.endedAt) return;
    const now = Date.now();
    let changed = false;
    for (const m of r.members) if (getUser(m.userId)?.demo) m.lastSeen = now;
    if (r.turnEndsAt && now >= r.turnEndsAt) { demoNext(r, now); changed = true; }
    // A demo person at the wheel clicks around now and then.
    if (r.driverId && getUser(r.driverId)?.demo && now - (r.pageAt || 0) > 9000) {
      const [t] = pick(1, Math.floor(now / 1000));
      Object.assign(r, { pageUrl: `https://demo.wiki/${t.replace(/ /g, '_')}`, pageTitle: t, pageAt: now, pageBy: r.driverId });
      r.visits.push({ id: localId('v'), userId: r.driverId, url: r.pageUrl, title: t, at: now });
      changed = true;
    }
    if (changed) commit();
  },
  async live() {
    const now = Date.now();
    return Object.values(demoRooms()).filter((r) => !r.endedAt && r.listed && r.members.some((m) => now - m.lastSeen < 120000))
      .map((r) => ({ id: r.id, name: r.name, hostId: r.hostId, driverId: r.driverId, createdAt: r.createdAt, online: r.members.filter((m) => now - m.lastSeen < ONLINE_MS).length, members: r.members.length, pageTitle: r.pageTitle, pageUrl: r.pageUrl, turnSecs: r.turnSecs }));
  },
  async mine() {
    if (!state.uid) return null;
    const r = Object.values(demoRooms()).find((x) => !x.endedAt && x.members.some((m) => m.userId === state.uid));
    return r ? view(r).room : null;
  },
  async room(id) { const r = demoRooms()[id]; return r ? view(r) : null; },
  async create(name, secs, listed) {
    const u = me();
    if (!u) fail('Log in first');
    if (isBanned(u)) fail('You can’t do that while you’re banned');
    const nm = cleanName(name);
    if (!nm) fail('Give the room a name');
    if (!TURN_LENGTHS.includes(secs)) fail('Pick how long each turn lasts');
    for (const r of Object.values(demoRooms())) await this.drop(r, u.id);
    const now = Date.now();
    const id = localId('surf');
    demoRooms()[id] = { id, name: nm, hostId: u.id, driverId: u.id, turnSecs: secs, turnEndsAt: now + secs * 1000, pageUrl: null, pageTitle: '', pageAt: null, pageBy: null, listed: listed !== false, maxPeople: 20, kicked: [], createdAt: now, endedAt: null, members: [{ userId: u.id, joinedAt: now, lastSeen: now }], visits: [] };
    // A couple of demo people come along after a moment.
    setTimeout(() => {
      const r = demoRooms()[id];
      if (!r || r.endedAt) return;
      const t = Date.now();
      for (const p of DEMO_PEOPLE.slice(0, 2)) if (getUser(p) && !r.members.some((m) => m.userId === p)) r.members.push({ userId: p, joinedAt: t, lastSeen: t });
      commit();
    }, 2500);
    commit();
    return id;
  },
  async drop(r, userId) {
    if (!r.members.some((m) => m.userId === userId)) return;
    r.members = r.members.filter((m) => m.userId !== userId);
    if (r.driverId === userId) demoNext(r, Date.now());
    if (r.hostId === userId) r.hostId = [...r.members].sort(byJoin)[0]?.userId || null;
    if (!r.members.length) Object.assign(r, { endedAt: Date.now(), driverId: null, turnEndsAt: null });
  },
  member(id) {
    const r = demoRooms()[id];
    if (!state.uid) fail('Log in first');
    if (!r) fail('That room doesn’t exist');
    if (r.endedAt) fail('This room has closed');
    if (!r.members.some((m) => m.userId === state.uid)) fail('Join the room first');
    return r;
  },
  async join(id) {
    const u = me();
    if (!u) fail('Log in first');
    if (isBanned(u)) fail('You can’t do that while you’re banned');
    const r = demoRooms()[id];
    if (!r) fail('That room doesn’t exist');
    if (r.endedAt) fail('This room has closed');
    if (r.kicked.includes(u.id)) fail('The host removed you from this room');
    for (const o of Object.values(demoRooms())) if (o.id !== id) await this.drop(o, u.id);
    const now = Date.now();
    const m = r.members.find((x) => x.userId === u.id);
    if (m) m.lastSeen = now;
    else {
      if (r.members.length >= r.maxPeople) fail('This room is full');
      r.members.push({ userId: u.id, joinedAt: now, lastSeen: now });
    }
    if (!r.driverId) demoNext(r, now);
    commit();
  },
  async leave(id) { const r = demoRooms()[id]; if (r) { await this.drop(r, state.uid); commit(); } },
  async ping(id) {
    const r = this.member(id);
    r.members.find((m) => m.userId === state.uid).lastSeen = Date.now();
    commit();
  },
  async go(id, url, title) {
    const r = this.member(id);
    if (r.driverId !== state.uid) fail('It’s not your turn to drive');
    if (!/^(https?:\/\/\S+|search:[a-z-]{2,10}:.+)$/.test(url)) fail('That isn’t a web address');
    const now = Date.now();
    Object.assign(r, { pageUrl: url, pageTitle: (title || '').slice(0, 200), pageAt: now, pageBy: state.uid });
    r.visits.push({ id: localId('v'), userId: state.uid, url, title: r.pageTitle, at: now });
    r.visits = r.visits.slice(-50);
    commit();
  },
  async pass(id, from) {
    const r = this.member(id);
    if (r.driverId !== from) return;
    const now = Date.now();
    if (!(state.uid === r.driverId || state.uid === r.hostId || now >= r.turnEndsAt - 1000)) fail('It’s not your turn to drive');
    demoNext(r, now);
    commit();
  },
  async update(id, name, secs, listed) {
    const r = this.member(id);
    if (r.hostId !== state.uid) fail('Only the host can change the room');
    const nm = cleanName(name);
    if (!nm) fail('Give the room a name');
    Object.assign(r, { name: nm, turnSecs: secs, listed: listed !== false });
    commit();
  },
  async kick(id, userId) {
    const r = this.member(id);
    if (r.hostId !== state.uid) fail('Only the host can remove people');
    r.kicked.push(userId);
    await this.drop(r, userId);
    commit();
  },
  async end(id) {
    const r = this.member(id);
    if (r.hostId !== state.uid) fail('Only the host can close the room');
    Object.assign(r, { endedAt: Date.now(), driverId: null, turnEndsAt: null });
    commit();
  },
  async page(id) {
    const r = demoRooms()[id];
    if (!r?.pageUrl) return { ok: true, target: null, url: null, title: '', html: null };
    const target = r.pageUrl;
    await new Promise((res) => setTimeout(res, 150));
    const p = demoPage(target);
    if (!r.pageTitle && p.title && r.pageUrl === target) {
      r.pageTitle = p.title;
      const v = [...r.visits].reverse().find((x) => x.url === target);
      if (v && !v.title) v.title = p.title;
      commit();
    }
    return { ...p, target };
  },
};

const api = () => (REMOTE ? remoteApi : demoApi);

// ---------------------------------------------------------------- hooks ---
export async function createSurf(name, secs, listed = true) {
  return api().create(cleanName(name), secs, listed);
}

// The Web Surfing page: rooms on now, and the one you're in.
export function useLiveSurfs() {
  const [data, setData] = useState({ list: null, mine: null });
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const [list, mine] = await Promise.all([api().live(), api().mine()]);
        if (alive) setData({ list, mine });
      } catch (e) {
        console.warn('[surf]', e);
        if (alive) setData((d) => ({ ...d, list: d.list || [], failed: true }));
      }
    };
    load();
    const timer = setInterval(load, 20000);
    return () => { alive = false; clearInterval(timer); };
  }, [state.uid]);
  return data;
}

// A quick look at a room for a link card (cached for a minute).
const peeks = new Map();
export function peekSurf(id) {
  const hit = peeks.get(id);
  if (hit && Date.now() - hit.at < 60000) return hit.p;
  const p = api().room(id).then((d) => (d ? { id: d.room.id, name: d.room.name, hostId: d.room.hostId, driverId: d.room.driverId, endedAt: d.room.endedAt, online: d.members.filter((m) => isOnline(m)).length, pageUrl: d.room.pageUrl, pageTitle: d.room.pageTitle } : null)).catch(() => null);
  peeks.set(id, { p, at: Date.now() });
  return p;
}

// One room, kept live: realtime online, a ticking engine in the demo.
class Room {
  constructor(id) {
    this.id = id;
    this.data = undefined; // undefined = loading, null = no such room
    this.error = null;
    this.fns = new Set();
    this.page = { status: 'idle', url: null }; // the page as fetched: { status, url, finalUrl, title, html, error }
    this.scroll = null; // the driver's scroll position: { url, y (0..1), at }
  }
  emit() { this.fns.forEach((fn) => fn()); }
  get me() { return memberOf(this.data); }

  load() {
    if (this.loading) { this.again = true; return this.loading; }
    this.loading = (async () => {
      try {
        const wasMember = !!this.me;
        const d = await api().room(this.id);
        if (this.stopped) return;
        this.data = d;
        this.error = null;
        if (wasMember && d && !memberOf(d) && !this.left && !d.room.endedAt) this.removed = d.room.kicked.includes(state.uid) ? 'kicked' : 'away';
      } catch (e) {
        if (this.data === undefined) this.error = e;
        console.warn('[surf]', e);
      } finally {
        this.loading = null;
      }
      this.syncPage();
      this.emit();
      if (this.again) { this.again = false; this.load(); }
    })();
    return this.loading;
  }

  // Fetch the page the room is on, whenever it changes.
  syncPage() {
    const d = this.data;
    const url = d && this.me && !d.room.endedAt ? d.room.pageUrl : null;
    if (url === this.page.url) return;
    this.fetchPage(url);
  }
  fetchPage(url) {
    this.page = { status: url ? 'loading' : 'idle', url };
    if (!url) return;
    const want = url;
    api().page(this.id).then((r) => {
      if (this.stopped || this.page.url !== want) return;
      // The room had already moved on: the change brings the newer page.
      if (r?.ok && r.target !== want) return;
      this.page = r?.ok && r.html ? { status: 'done', url: want, finalUrl: r.url, title: r.title, html: r.html } : { status: 'error', url: want, error: r?.error || 'That page didn’t load' };
      this.emit();
    }).catch((e) => {
      if (this.stopped || this.page.url !== want) return;
      this.page = { status: 'error', url: want, error: e.message };
      this.emit();
    });
  }

  start() {
    this.load().then(() => { if (this.me) this.ping(); });
    if (REMOTE) this.listen();
    else {
      this.unsub = subscribe(() => { if (!this.loading) this.load(); });
      this.ticker = setInterval(() => demoApi.tick(this.id), 1000);
    }
    this.timer = setInterval(() => this.beat(), PING_MS);
    this.clock = setInterval(() => this.turnCheck(), 1000);
    this.onVisible = () => { if (document.visibilityState === 'visible') this.beat(); };
    document.addEventListener('visibilitychange', this.onVisible);
  }
  stop() {
    this.stopped = true;
    clearInterval(this.timer);
    clearInterval(this.clock);
    clearInterval(this.ticker);
    document.removeEventListener('visibilitychange', this.onVisible);
    if (this.channel) R.sb.removeChannel(this.channel);
    if (this.scrollCh) R.sb.removeChannel(this.scrollCh);
    if (this.unsub) this.unsub();
    this.fns.clear();
  }
  beat() { return this.me ? this.ping() : this.load(); }
  async ping() {
    try { await api().ping(this.id); } catch { /* not in the room any more; the reload shows it */ }
    await this.load();
  }

  // The turn's up: the driver's app hands over (others step in if it doesn't).
  turnCheck() {
    const d = this.data;
    if (!d || !this.me || d.room.endedAt || !d.room.turnEndsAt) return;
    const late = serverNow() - d.room.turnEndsAt;
    if (late < 0) return;
    const mine = d.room.driverId === state.uid;
    const nextUp = turnOrder(d).next[0]?.userId === state.uid;
    if ((mine && late >= 0) || (nextUp && late > 1500) || late > 4000) {
      if (this.passing === d.room.driverId + d.room.turnEndsAt) return;
      this.passing = d.room.driverId + d.room.turnEndsAt;
      api().pass(this.id, d.room.driverId).catch(() => {}).finally(() => this.load());
    }
  }

  listen() {
    const id = this.id;
    const ch = R.sb.channel(`surf-${id}-${Math.random().toString(36).slice(2, 8)}`);
    const on = (table, event, filter) => ch.on('postgres_changes', { event, schema: 'public', table, ...(filter ? { filter } : {}) }, (p) => this.change(table, event, p));
    on('surf_rooms', 'UPDATE', `id=eq.${id}`);
    on('surf_members', 'INSERT', `room_id=eq.${id}`);
    on('surf_members', 'UPDATE', `room_id=eq.${id}`);
    on('surf_members', 'DELETE');
    on('surf_visits', 'INSERT', `room_id=eq.${id}`);
    on('surf_visits', 'UPDATE', `room_id=eq.${id}`);
    ch.subscribe((status) => { if (status === 'SUBSCRIBED' && this.data) this.load(); });
    this.channel = ch;
    // Scrolling goes person to person, not through the database.
    const sc = R.sb.channel(`surf-scroll-${id}`, { config: { broadcast: { self: false } } });
    sc.on('broadcast', { event: 'scroll' }, ({ payload }) => {
      if (!payload || typeof payload.y !== 'number' || payload.from !== this.data?.room.driverId) return;
      this.scroll = { url: payload.url, y: Math.max(0, Math.min(1, payload.y)), at: Date.now() };
      this.emit();
    });
    sc.subscribe();
    this.scrollCh = sc;
  }
  change(table, event, p) {
    const d = this.data;
    if (!d) return;
    if (table === 'surf_rooms') {
      if (p.new?.id !== this.id) return;
      d.room = toRoom(p.new);
    } else if (table === 'surf_members') {
      if (event === 'DELETE') {
        if (p.old?.room_id !== this.id) return;
        if (p.old.user_id === state.uid) { this.load(); return; }
        d.members = d.members.filter((m) => m.userId !== p.old.user_id);
      } else {
        const m = toMember(p.new);
        d.members = [...d.members.filter((x) => x.userId !== m.userId), m];
        if (!getUser(m.userId)) ensureProfiles([m.userId]).then((got) => got && this.emit()).catch(() => {});
      }
    } else if (table === 'surf_visits') {
      const v = toVisit(p.new);
      d.visits = [v, ...d.visits.filter((x) => x.id !== v.id)].sort((a, b) => b.at - a.at).slice(0, 30);
    }
    this.data = { ...d };
    this.syncPage();
    this.emit();
  }

  sendScroll(url, y) {
    if (!this.scrollCh || !isDriver(this.data)) return;
    this.scrollCh.send({ type: 'broadcast', event: 'scroll', payload: { url, y, from: state.uid } }).catch(() => {});
  }

  async act(fn) { const r = await fn(); await this.load(); return r; }
  join() { this.removed = false; this.left = false; return this.act(() => api().join(this.id)); }
  leave() { this.left = true; return this.act(() => api().leave(this.id)); }
  // Open a page: the address shows straight away; the page loads once the
  // room is on it (everyone else gets it at the same moment).
  go(url, title = '') {
    const d = this.data;
    if (d && isDriver(d)) {
      d.room = { ...d.room, pageUrl: url, pageTitle: title, pageAt: serverNow(), pageBy: state.uid };
      this.data = { ...d };
      this.page = { status: 'loading', url };
      this.emit();
    }
    return api().go(this.id, url, title)
      .then(() => { if (this.page.url === url && this.page.status === 'loading') this.fetchPage(url); this.emit(); })
      .catch((e) => { this.load(); throw e; });
  }
  pass() { return this.act(() => api().pass(this.id, this.data?.room.driverId)); }
  update(name, secs, listed) { return this.act(() => api().update(this.id, cleanName(name), secs, listed)); }
  kick(userId) { return this.act(() => api().kick(this.id, userId)); }
  end() { return this.act(() => api().end(this.id)); }
}

export function useSurfRoom(id) {
  const [room] = useState(() => new Room(id));
  const [, force] = useReducer((x) => x + 1, 0);
  useEffect(() => {
    room.fns.add(force);
    room.start();
    return () => room.stop();
  }, []);
  return room;
}
