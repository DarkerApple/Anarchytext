// Wander: a Wikipedia race. Everyone in a room goes from one article to
// another together, in as few clicks as they can. People take turns, one
// click each, in the order they joined (skipping anyone who's away); every
// click counts. Only links to other articles count: no searching, no going
// back. The articles are read straight from Wikipedia (see wiki.js).
import { useEffect, useReducer, useState } from './lib.js';
import * as R from './remote.js';
import { state, REMOTE, commit, subscribe, getUser, ActionError, isBanned, me } from './store.js';
import { uid as localId } from './utils.js';
import { serverNow, syncClock, ensureProfiles } from './party.js';
import { WIKIS, wikiLang, fetchArticle, namespaces, articleLinks, sameArticle, articleUrl } from './wiki.js';

export { serverNow };
export const ONLINE_MS = 45 * 1000;
export const PING_MS = 15 * 1000;
export const NAME_LIMIT = 60;
export const CLICK_LENGTHS = [30, 60, 90, 120];
const fail = (msg) => { throw new ActionError(msg); };

export const isOnline = (m, now = serverNow()) => !!m && now - m.lastSeen < ONLINE_MS;
export const memberOf = (d, userId = state.uid) => (d && userId ? d.members.find((m) => m.userId === userId) || null : null);
export const isDriver = (d) => !!(d && state.uid && d.room.driverId === state.uid && memberOf(d));
export const isHost = (d) => !!(d && state.uid && d.room.hostId === state.uid);
export const timeLeft = (d, now = serverNow()) => (d?.room.turnEndsAt ? Math.max(0, d.room.turnEndsAt - now) : 0);
export const cleanName = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, NAME_LIMIT);
export const surfInvite = (id) => 'games/surf/join?id=' + encodeURIComponent(id);
// Is a race on (started, not finished)?
export const racing = (d) => !!(d?.room.raceAt && !d.room.wonAt && d.room.goalTitle);
// The way the room has come this race: start first.
export const pathOf = (d) => (d?.room.raceAt ? [...d.visits].filter((v) => v.at >= d.room.raceAt - 1000).sort((a, b) => a.at - b.at) : []);
export { wikiLang, WIKIS };

// Who clicks after whom: the order people joined, starting after the one up now.
const byJoin = (a, b) => a.joinedAt - b.joinedAt || (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0);
export function turnOrder(d, now = serverNow()) {
  const order = [...d.members].sort(byJoin);
  const i = order.findIndex((m) => m.userId === d.room.driverId);
  const rest = i < 0 ? order : [...order.slice(i + 1), ...order.slice(0, i)];
  const driver = i < 0 ? null : order[i];
  return { driver, next: rest.filter((m) => isOnline(m, now)), away: rest.filter((m) => !isOnline(m, now)) };
}

// ---------------------------------------------------------------- remote ---
const ts = (v) => (v ? Date.parse(v) : null);
const toRoom = (r) => ({
  id: r.id, name: r.name, hostId: r.host_id, driverId: r.driver_id, clickSecs: r.click_secs || 60, turnEndsAt: ts(r.turn_ends_at),
  pageUrl: r.page_url || null, pageTitle: r.page_title || '', pageAt: ts(r.page_at), pageBy: r.page_by || null,
  listed: !!r.listed, maxPeople: r.max_people, kicked: r.kicked || [], createdAt: ts(r.created_at), endedAt: ts(r.ended_at),
  wiki: r.wiki || 'en', startTitle: r.start_title || '', goalTitle: r.goal_title || '', clicks: r.clicks || 0,
  raceAt: ts(r.race_at), wonAt: ts(r.won_at), best: r.best ?? null,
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
    const rows = await q(R.sb.rpc('live_wanders'));
    await ensureProfiles(rows.flatMap((r) => [r.host_id, r.driver_id])).catch(() => {});
    return rows.map((r) => ({ id: r.id, name: r.name, hostId: r.host_id, driverId: r.driver_id, createdAt: ts(r.created_at), online: r.online, members: r.members,
      wiki: r.wiki, startTitle: r.start_title || '', goalTitle: r.goal_title || '', pageTitle: r.page_title || '', clicks: r.clicks || 0, wonAt: ts(r.won_at), clickSecs: r.click_secs }));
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
      q(R.sb.from('surf_visits').select('*').eq('room_id', id).order('at', { ascending: false }).limit(200)),
    ]);
    if (!r) return null;
    const d = { room: toRoom(r), members: members.map(toMember), visits: visits.map(toVisit) };
    await ensureProfiles([d.room.hostId, ...d.members.map((m) => m.userId), ...d.visits.map((v) => v.userId)]).catch(() => {});
    return d;
  },
  create: (name, secs, listed, wiki) => rpc('create_wander', { p_name: name, p_click_secs: secs, p_listed: listed, p_wiki: wiki }),
  async join(id) { const t0 = Date.now(); syncClock(await rpc('join_surf', { p_room: id }), t0); },
  leave: (id) => rpc('leave_surf', { p_room: id }),
  async ping(id) { const t0 = Date.now(); syncClock(await rpc('surf_ping', { p_room: id }), t0); },
  race: (id, start, goal) => rpc('wander_race', { p_room: id, p_start: start, p_goal: goal }),
  click: (id, title) => rpc('wander_click', { p_room: id, p_title: title }),
  pass: (id, from) => rpc('surf_pass', { p_room: id, p_from: from }),
  update: (id, name, secs, listed) => rpc('surf_update', { p_room: id, p_name: name, p_turn_secs: secs, p_listed: listed }),
  kick: (id, userId) => rpc('surf_kick', { p_room: id, p_user: userId }),
  end: (id) => rpc('end_surf', { p_room: id }),
};

// ------------------------------------------------------------------- demo ---
// Rooms kept in this browser, with demo people taking their turns. The
// articles are real (read from Wikipedia); the demo people click links that
// look like they lead toward the goal.
const DEMO_PEOPLE = ['u_luna', 'u_kai', 'u_pip'];
function demoRooms() {
  if (!state.db.surfs || Object.values(state.db.surfs).some((r) => r.goalTitle === undefined)) {
    const now = Date.now();
    const M = (userId, minsAgo) => ({ userId, joinedAt: now - minsAgo * 60000, lastSeen: now });
    const V = (userId, title, secsAgo) => ({ id: localId('v'), userId, url: articleUrl('en', title), title, at: now - secsAgo * 1000 });
    state.db.surfs = {
      surf_rabbit: {
        id: 'surf_rabbit', name: 'Wiki rabbit hole', hostId: 'u_luna', driverId: 'u_pip', clickSecs: 60, turnEndsAt: now + 50000,
        pageUrl: articleUrl('en', 'Squid'), pageTitle: 'Squid', pageAt: now - 10000, pageBy: 'u_kai', listed: true, maxPeople: 20, kicked: [],
        createdAt: now - 20 * 60000, endedAt: null, members: [M('u_luna', 20), M('u_kai', 14), M('u_pip', 6)],
        wiki: 'en', startTitle: 'Octopus', goalTitle: 'Moon', clicks: 2, raceAt: now - 95000, wonAt: null, best: 4,
        visits: [V('u_luna', 'Octopus', 95), V('u_luna', 'Cephalopod', 60), V('u_kai', 'Squid', 10)],
      },
    };
    setTimeout(commit, 0);
  }
  return state.db.surfs;
}
const view = (r) => ({ room: { ...r, members: undefined, visits: undefined }, members: r.members.map((m) => ({ ...m })), visits: [...r.visits].sort((a, b) => b.at - a.at).slice(0, 200) });
const demoNext = (r, now) => {
  const order = [...r.members].sort(byJoin);
  const i = order.findIndex((m) => m.userId === r.driverId);
  const rest = i < 0 ? order : [...order.slice(i + 1), ...order.slice(0, i + 1)];
  const nxt = rest.find((m) => now - m.lastSeen < ONLINE_MS) || order[0] || null;
  r.driverId = nxt ? nxt.userId : null;
  r.turnEndsAt = nxt ? now + r.clickSecs * 1000 : null;
};
function demoClick(r, userId, title) {
  const now = Date.now();
  r.clicks += 1;
  const won = sameArticle(title, r.goalTitle);
  Object.assign(r, { pageUrl: articleUrl(r.wiki, title), pageTitle: title, pageAt: now, pageBy: userId });
  r.visits.push({ id: localId('v'), userId, url: r.pageUrl, title, at: now });
  r.visits = r.visits.slice(-200);
  if (won) { r.wonAt = now; r.best = r.best == null ? r.clicks : Math.min(r.best, r.clicks); } else demoNext(r, now);
  return r.clicks;
}
// A demo person's pick: the goal if it's right there, else the link that
// shares the most words with the goal, else any link.
const words = (s) => String(s).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2);
export function guessLink(links, goal, rand = Math.random) {
  if (!links.length) return null;
  const hit = links.find((l) => sameArticle(l, goal));
  if (hit) return hit;
  const g = new Set(words(goal));
  let best = null;
  let bestScore = 0;
  for (const l of links) {
    const sc = words(l).filter((w) => g.has(w)).length;
    if (sc > bestScore) { best = l; bestScore = sc; }
  }
  return best && rand() < 0.8 ? best : links[Math.floor(rand() * links.length)];
}
async function demoBot(r) {
  r.botBusy = true;
  const who = r.driverId;
  const at = r.pageTitle;
  try {
    const [page, ns] = await Promise.all([fetchArticle(r.wiki, r.pageTitle), namespaces(r.wiki)]);
    const links = articleLinks(page.html, ns).filter((l) => !sameArticle(l, page.title));
    const pickTitle = guessLink(links, r.goalTitle);
    // Still their turn, still on that page, still racing: click.
    if (pickTitle && r.driverId === who && r.pageTitle === at && !r.wonAt && !r.endedAt) { demoClick(r, who, pickTitle); commit(); }
  } catch {
    if (r.driverId === who) { demoNext(r, Date.now()); commit(); } // Wikipedia's out of reach: pass
  } finally {
    r.botBusy = false;
  }
}

const demoApi = {
  tick(id) {
    const r = demoRooms()[id];
    if (!r || r.endedAt) return;
    const now = Date.now();
    let changed = false;
    for (const m of r.members) if (getUser(m.userId)?.demo) m.lastSeen = now;
    if (r.turnEndsAt && now >= r.turnEndsAt) { demoNext(r, now); changed = true; }
    // A demo person who's up thinks for a few seconds, then clicks.
    if (r.raceAt && !r.wonAt && r.driverId && getUser(r.driverId)?.demo && !r.botBusy && now - (r.pageAt || 0) > 4500) demoBot(r);
    if (changed) commit();
  },
  async live() {
    const now = Date.now();
    return Object.values(demoRooms()).filter((r) => !r.endedAt && r.listed && r.members.some((m) => now - m.lastSeen < 120000))
      .map((r) => ({ id: r.id, name: r.name, hostId: r.hostId, driverId: r.driverId, createdAt: r.createdAt, online: r.members.filter((m) => now - m.lastSeen < ONLINE_MS).length, members: r.members.length,
        wiki: r.wiki, startTitle: r.startTitle, goalTitle: r.goalTitle, pageTitle: r.pageTitle, clicks: r.clicks, wonAt: r.wonAt, clickSecs: r.clickSecs }));
  },
  async mine() {
    if (!state.uid) return null;
    const r = Object.values(demoRooms()).find((x) => !x.endedAt && x.members.some((m) => m.userId === state.uid));
    return r ? view(r).room : null;
  },
  async room(id) { const r = demoRooms()[id]; return r ? view(r) : null; },
  async create(name, secs, listed, wiki) {
    const u = me();
    if (!u) fail('Log in first');
    if (isBanned(u)) fail('You can’t do that while you’re banned');
    const nm = cleanName(name);
    if (!nm) fail('Give the room a name');
    if (!CLICK_LENGTHS.includes(secs)) fail('Pick how long each turn lasts');
    if (!WIKIS.includes(wiki)) fail('Pick a Wikipedia');
    for (const r of Object.values(demoRooms())) await this.drop(r, u.id);
    const now = Date.now();
    const id = localId('surf');
    demoRooms()[id] = {
      id, name: nm, hostId: u.id, driverId: u.id, clickSecs: secs, turnEndsAt: now + secs * 1000, pageUrl: null, pageTitle: '', pageAt: null, pageBy: null,
      listed: listed !== false, maxPeople: 20, kicked: [], createdAt: now, endedAt: null, members: [{ userId: u.id, joinedAt: now, lastSeen: now }], visits: [],
      wiki, startTitle: '', goalTitle: '', clicks: 0, raceAt: null, wonAt: null, best: null,
    };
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
  async race(id, start, goal) {
    const r = this.member(id);
    if (isBanned(me())) fail('You can’t do that while you’re banned');
    if (r.raceAt && !r.wonAt && r.clicks > 0 && r.hostId !== state.uid) fail('Only the host can start over in the middle of a race');
    const s = String(start || '').trim().slice(0, 255);
    const g = String(goal || '').trim().slice(0, 255);
    if (!s || !g) fail('Pick a start and a goal');
    if (sameArticle(s, g)) fail('Pick two different articles');
    const now = Date.now();
    Object.assign(r, { startTitle: s, goalTitle: g, clicks: 0, raceAt: now, wonAt: null, pageUrl: articleUrl(r.wiki, s), pageTitle: s, pageAt: now, pageBy: state.uid, turnEndsAt: now + r.clickSecs * 1000 });
    r.visits.push({ id: localId('v'), userId: state.uid, url: r.pageUrl, title: s, at: now });
    r.visits = r.visits.slice(-200);
    commit();
  },
  async click(id, title) {
    const r = this.member(id);
    if (!r.raceAt) fail('Start a race first');
    if (r.wonAt) fail('You already got there. Start a new race.');
    if (r.driverId !== state.uid) fail('It’s not your turn');
    if (r.turnEndsAt && Date.now() > r.turnEndsAt + 3000) fail('Your turn is over');
    const ti = String(title || '').trim().slice(0, 255);
    if (!ti) fail('That isn’t an article');
    const n = demoClick(r, state.uid, ti);
    commit();
    return n;
  },
  async pass(id, from) {
    const r = this.member(id);
    if (r.driverId !== from) return;
    const now = Date.now();
    if (!(state.uid === r.driverId || state.uid === r.hostId || now >= r.turnEndsAt - 1000)) fail('It’s not your turn');
    demoNext(r, now);
    commit();
  },
  async update(id, name, secs, listed) {
    const r = this.member(id);
    if (r.hostId !== state.uid) fail('Only the host can change the room');
    const nm = cleanName(name);
    if (!nm) fail('Give the room a name');
    if (!CLICK_LENGTHS.includes(secs)) fail('Pick how long each turn lasts');
    Object.assign(r, { name: nm, clickSecs: secs, listed: listed !== false });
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
};

const api = () => (REMOTE ? remoteApi : demoApi);

// ---------------------------------------------------------------- hooks ---
export async function createSurf(name, secs, listed = true, wiki = wikiLang()) {
  return api().create(cleanName(name), secs, listed, wiki);
}

// The Wander page: rooms on now, and the one you're in.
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
  const p = api().room(id).then((d) => (d ? { id: d.room.id, name: d.room.name, hostId: d.room.hostId, driverId: d.room.driverId, endedAt: d.room.endedAt, online: d.members.filter((m) => isOnline(m)).length, startTitle: d.room.startTitle, goalTitle: d.room.goalTitle, clicks: d.room.clicks, wonAt: d.room.wonAt, raceAt: d.room.raceAt } : null)).catch(() => null);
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

  // Fetch the article the room is on, whenever it changes.
  syncPage() {
    const d = this.data;
    const key = d && this.me && !d.room.endedAt && d.room.pageTitle ? d.room.wiki + ':' + d.room.pageTitle : null;
    if (key === this.page.url) return;
    this.fetchPage(key, d?.room.wiki, d?.room.pageTitle);
  }
  fetchPage(key, wiki, title) {
    this.page = { status: key ? 'loading' : 'idle', url: key, title, wiki };
    if (!key) return;
    Promise.all([fetchArticle(wiki, title), namespaces(wiki)]).then(([a, ns]) => {
      if (this.stopped || this.page.url !== key) return;
      this.page = { status: 'done', url: key, wiki, title: a.title, displayTitle: a.displayTitle, html: a.html, ns };
      this.emit();
    }).catch((e) => {
      if (this.stopped || this.page.url !== key) return;
      this.page = { status: 'error', url: key, wiki, title, error: e.message || 'That article didn’t load' };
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
    if (!d || !this.me || d.room.endedAt || !d.room.turnEndsAt || !racing(d)) return;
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
      d.visits = [v, ...d.visits.filter((x) => x.id !== v.id)].sort((a, b) => b.at - a.at).slice(0, 200);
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
  // Your click: the room moves to that article (shown at once), and it's the next person's turn.
  click(title) {
    const d = this.data;
    if (d && isDriver(d) && racing(d)) {
      d.room = { ...d.room, pageTitle: title, pageUrl: articleUrl(d.room.wiki, title), pageAt: serverNow(), pageBy: state.uid, clicks: d.room.clicks + 1 };
      this.data = { ...d };
      this.syncPage();
      this.emit();
    }
    return this.act(() => api().click(this.id, title)).catch((e) => { this.load(); throw e; });
  }
  race(start, goal) { return this.act(() => api().race(this.id, start, goal)); }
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
