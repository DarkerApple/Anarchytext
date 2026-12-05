// Watch Party: watch and listen to things together.
//
// The database runs the party (who's next, who's online, who leads); this
// module talks to it and keeps a live copy of one room. The offline demo runs
// the same rules in the browser so the feature works without a server.
//
//   Take turns   everyone queues their own picks; one pick from each person
//                plays in the order they joined, skipping anyone offline.
//   Leader picks only the party leader adds things; they play in order.
//
// Everyone in the room checks in every 15 seconds. 45 seconds without a
// check-in and you're offline (your turn is skipped); 5 minutes and you're
// out of the party along with your queued picks. An offline leader hands
// over to whoever has been there longest.
import { useEffect, useReducer, useState, t } from './lib.js';
import * as R from './remote.js';
import { state, REMOTE, commit, subscribe, getUser, ActionError, isStaff, isBanned, me, defaultPrefs } from './store.js';
import { uid as localId } from './utils.js';

export const ONLINE_MS = 45 * 1000;
export const REMOVE_MS = 5 * 60 * 1000;
const HOST_AWAY_MS = 90 * 1000;
const LISTED_MS = 2 * 60 * 1000;
export const PING_MS = 15 * 1000;
export const NAME_LIMIT = 60;
export const QUEUE_LIMIT = 25;
export const MEMBER_LIMIT = 50;

// Party settings, as the database keeps them (anything unknown → the default).
//   allow       any | music | video | youtube   what can be added
//   max_len     seconds per pick, 0 = no limit
//   per_person  picks each person can have queued (Take turns)
//   control     picker | leader                 who can play, pause and skip
//   vote_skip   everyone can vote to skip; a majority of people online skips
//   listed      shown under "Live now"
//   max_people  how many can be in the party
//   repeats     the same link more than once
export const SETTINGS = {
  allow: ['any', 'music', 'video', 'youtube'],
  max_len: [0, 300, 600, 1200, 3600],
  per_person: [1, 3, 5, 10, 25],
  control: ['picker', 'leader'],
  max_people: [2, 5, 10, 20, 50],
};
export const DEFAULT_SETTINGS = { allow: 'any', max_len: 0, per_person: 25, control: 'picker', vote_skip: true, listed: true, max_people: 50, repeats: true };
export function cleanSettings(v) {
  const s = v && typeof v === 'object' ? v : {};
  const out = { ...DEFAULT_SETTINGS };
  for (const [k, list] of Object.entries(SETTINGS)) if (list.includes(s[k])) out[k] = s[k];
  for (const k of ['vote_skip', 'listed', 'repeats']) if (typeof s[k] === 'boolean') out[k] = s[k];
  return out;
}
// SoundCloud and Spotify links are music.
export const musicSite = (url) => /^https?:\/\/(www\.|m\.)?(soundcloud\.com|open\.spotify\.com)\//i.test(url || '');
const HEAD_START_MS = 800; // a moment for every player to load before a pick starts
const KEEP_PLAYED = 20;

// ----------------------------------------------------------------- clock ---
// Playback is described in server time; this keeps our guess of it.
let clockOffset = 0;
export const serverNow = () => Date.now() + clockOffset;
export function syncClock(serverTime, sentAt) {
  const t = Date.parse(serverTime);
  if (!t) return;
  const now = Date.now();
  clockOffset = t - (sentAt + now) / 2;
}

export const isOnline = (m, now = serverNow()) => !!m && now - m.lastSeen < ONLINE_MS;

// Where playback should be right now, in seconds.
export function playhead(party, now = serverNow()) {
  if (!party || !party.nowItem || party.startedAt == null && party.pausedAt == null) return { pos: 0, playing: false };
  if (party.pausedAt != null) return { pos: party.pausedAt, playing: false };
  const pos = (now - party.startedAt) / 1000;
  return pos < 0 ? { pos: 0, playing: false, startsIn: -pos } : { pos, playing: true };
}

// ----------------------------------------------------------------- links ---
const YT_ID = /^[\w-]{11}$/;
export function youtubeId(raw) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch { return null; }
  const host = u.hostname.toLowerCase().replace(/^(www|m|music)\./, '');
  let id = null;
  if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (u.pathname === '/watch') id = u.searchParams.get('v');
    else id = (u.pathname.match(/^\/(?:embed|shorts|live|v)\/([\w-]{11})/) || [])[1];
  }
  return id && YT_ID.test(id) ? id : null;
}

const VIDEO_EXT = /\.(mp4|webm|m4v|mov|ogv)$/i;
const AUDIO_EXT = /\.(mp3|m4a|aac|ogg|oga|opus|wav|flac)$/i;

// Sites whose own players can go on the page. The address is always worked
// out here from the link, never taken from stored data.
export function embedSrc(raw) {
  let u;
  try { u = new URL(String(raw || '')); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname.toLowerCase().replace(/^(www|m)\./, '');
  const p = u.pathname;
  let m;
  if ((host === 'vimeo.com' && (m = p.match(/^\/(?:video\/)?(\d{3,12})(?:\/|$)/))) || (host === 'player.vimeo.com' && (m = p.match(/^\/video\/(\d{3,12})/)))) {
    return `https://player.vimeo.com/video/${m[1]}?autoplay=1`;
  }
  if (host === 'dailymotion.com' && (m = p.match(/^\/video\/([a-z0-9]{5,12})/i))) return `https://www.dailymotion.com/embed/video/${m[1]}?autoplay=1`;
  if (host === 'dai.ly' && (m = p.match(/^\/([a-z0-9]{5,12})$/i))) return `https://www.dailymotion.com/embed/video/${m[1]}?autoplay=1`;
  if (host === 'soundcloud.com' && /^\/[\w-]+\/[\w-]+(\/[\w-]+)?\/?$/.test(p)) {
    return `https://w.soundcloud.com/player/?url=${encodeURIComponent('https://soundcloud.com' + p)}&auto_play=true&visual=true`;
  }
  if (host === 'open.spotify.com' && (m = p.match(/^\/(?:intl-[a-z-]+\/)?(track|album|playlist|episode|show)\/([A-Za-z0-9]{10,40})/))) {
    return `https://open.spotify.com/embed/${m[1]}/${m[2]}`;
  }
  if (host === 'twitch.tv') {
    const parent = encodeURIComponent(location.hostname || 'localhost');
    if ((m = p.match(/^\/videos\/(\d{3,15})/))) return `https://player.twitch.tv/?video=${m[1]}&parent=${parent}&autoplay=true`;
    if ((m = p.match(/^\/([A-Za-z0-9_]{3,25})\/?$/)) && !['directory', 'search', 'settings', 'downloads', 'p'].includes(m[1].toLowerCase())) {
      return `https://player.twitch.tv/?channel=${m[1]}&parent=${parent}&autoplay=true`;
    }
  }
  return null;
}

// What kind of thing a link is: youtube | video | audio | embed | link.
export function classify(raw) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.')) return null;
  u.hash = '';
  const url = u.href;
  if (url.length > 2000) return null;
  const yt = youtubeId(url);
  if (yt) return { kind: 'youtube', url: `https://www.youtube.com/watch?v=${yt}`, id: yt };
  if (VIDEO_EXT.test(u.pathname)) return { kind: 'video', url };
  if (AUDIO_EXT.test(u.pathname)) return { kind: 'audio', url };
  if (embedSrc(url)) return { kind: 'embed', url };
  return { kind: 'link', url };
}

export const itemTitle = (it) => (it.title || (it.kind === 'youtube' ? t('YouTube video') : siteName(it.url)));
export const youtubeThumb = (id) => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
export const siteName = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };
const safeThumb = (v) => (typeof v === 'string' && /^https:\/\//.test(v) && v.length <= 2000 ? v : null);

function titleFromUrl(url) {
  try {
    const u = new URL(url);
    const last = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() || '').replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[-_]+/g, ' ').trim();
    return (last ? `${last} · ` : '') + u.hostname.replace(/^www\./, '');
  } catch { return url; }
}

// ---------------------------------------------------------- shared rules ---
const cmpId = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const byJoin = (a, b) => a.joinedAt - b.joinedAt || cmpId(a.userId, b.userId);
const bySeq = (a, b) => a.seq - b.seq;
const afterTurn = (m, p) => m.joinedAt > p.turnAt || (m.joinedAt === p.turnAt && cmpId(m.userId, p.turnUser) > 0);

// Members in the order their turns come up, starting after whoever went last.
export function rotation(party, members) {
  const order = [...members].sort(byJoin);
  if (party.turnAt == null || party.turnUser == null) return order;
  return [...order.filter((m) => afterTurn(m, party)), ...order.filter((m) => !afterTurn(m, party))];
}

// What plays next, as far as anyone can tell right now.
export function upNext(room, now = serverNow()) {
  const queued = room.items.filter((i) => !i.playedAt).sort(bySeq);
  if (room.party.mode === 'leader') return queued.map((item) => ({ item, online: true }));
  const out = [];
  for (const m of rotation(room.party, room.members)) {
    const item = queued.find((i) => i.addedBy === m.userId);
    if (item) out.push({ item, member: m, online: isOnline(m, now) });
  }
  return out;
}

export const nowPlaying = (room) => (room?.party.nowItem ? room.items.find((i) => i.id === room.party.nowItem) || null : null);
export const memberOf = (room, userId = state.uid) => (room && userId ? room.members.find((m) => m.userId === userId) || null : null);
export const isLeader = (room) => !!(room && state.uid && room.party.hostId === state.uid);
export const canAdd = (room) => !!memberOf(room) && (room.party.mode === 'turns' || isLeader(room));
export const canKick = (room) => !!memberOf(room) && (isLeader(room) || isStaff());
// The leader runs play / pause / skip, and so does whoever picked what's
// playing unless the party leaves that to the leader.
export function canControl(room) {
  const it = nowPlaying(room);
  if (!memberOf(room)) return false;
  return isLeader(room) || (room.party.settings.control !== 'leader' && !!it && it.addedBy === state.uid);
}
// Moving the playhead is up to whoever picked what's playing (or the leader,
// if they've left the party).
export function canSeek(room) {
  const it = nowPlaying(room);
  if (!it || !memberOf(room)) return false;
  return it.addedBy === state.uid || (isLeader(room) && !memberOf(room, it.addedBy));
}
export const queueLimit = (room) => (room.party.mode === 'turns' ? room.party.settings.per_person : QUEUE_LIMIT);

// Voting to skip: a majority of the people online.
// Voting to skip: whoever picked what's playing isn't counted (their vote, or the number it takes).
const pickerOf = (room) => nowPlaying(room)?.addedBy || null;
export const votesNeeded = (room, now = serverNow()) => Math.floor(room.members.filter((m) => isOnline(m, now) && m.userId !== pickerOf(room)).length / 2) + 1;
export const votesFor = (room, now = serverNow()) => room.party.skipVotes.filter((v) => v !== pickerOf(room) && room.members.some((m) => m.userId === v && isOnline(m, now))).length;
export const canVoteSkip = (room) => !!memberOf(room) && room.party.settings.vote_skip && !!nowPlaying(room) && !canControl(room);

// Would this party take this pick? The same checks as the database, so the
// reason shows straight away. Returns the reason, or null.
export function pickProblem(room, info, { queued = true } = {}) {
  const s = room.party.settings;
  const music = info.kind === 'audio' || (info.kind === 'embed' && musicSite(info.url));
  if (s.allow === 'youtube' && info.kind !== 'youtube') return 'This party only plays YouTube videos';
  if (s.allow === 'video' && (info.kind === 'audio' || info.kind === 'link' || music)) return 'This party only plays videos';
  if (s.allow === 'music' && !(music || (info.kind === 'youtube' && info.music !== false))) return 'This party only plays music';
  if (s.max_len && info.duration > s.max_len) return 'That’s longer than this party allows';
  if (!s.repeats && room.items.some((i) => i.url === info.url)) return 'That’s already been picked in this party';
  if (queued && myQueue(room).length >= queueLimit(room)) return 'You’ve queued as many picks as this party allows';
  return null;
}
// The queued picks you can put in order: your own, or (the leader of a
// leader-picks party) the whole queue.
export const sortableQueue = (room) => (!memberOf(room) ? []
  : room.items.filter((i) => !i.playedAt && (i.addedBy === state.uid || (room.party.mode === 'leader' && isLeader(room)))).sort(bySeq));
export const myQueue = (room) => room.items.filter((i) => !i.playedAt && i.addedBy === state.uid).sort(bySeq);
export const played = (room) => room.items.filter((i) => i.playedAt && i.id !== room.party.nowItem).sort((a, b) => b.playedAt - a.playedAt);

export function cleanName(s) {
  return String(s || '').replace(/\s+/g, ' ').trim().slice(0, NAME_LIMIT);
}

// ---------------------------------------------------------------- remote ---
const ts = (v) => (v ? Date.parse(v) : null);
const toParty = (r) => ({
  id: r.id, name: r.name, hostId: r.host_id, mode: r.mode, nowItem: r.now_item, turnUser: r.turn_user, turnAt: ts(r.turn_at),
  startedAt: ts(r.started_at), pausedAt: r.paused_at ?? null, kicked: r.kicked || [], createdAt: ts(r.created_at), endedAt: ts(r.ended_at),
  settings: cleanSettings(r.settings), skipVotes: r.skip_votes || [],
});
const toMember = (r) => ({ userId: r.user_id, joinedAt: ts(r.joined_at), lastSeen: ts(r.last_seen) });
const toItem = (r) => ({
  id: r.id, addedBy: r.added_by, url: r.url, kind: r.kind, title: r.title || '', thumb: safeThumb(r.thumb),
  duration: r.duration || null, seq: Number(r.seq), playedAt: ts(r.played_at), createdAt: ts(r.created_at), music: r.music ?? null,
});

async function q(p) {
  const { data, error } = await p;
  if (error) throw new R.RemoteError(R.friendly(error));
  return data;
}

// People who joined after the page loaded aren't in the local copy yet.
export async function ensureProfiles(ids) {
  const missing = [...new Set(ids)].filter((id) => id && !state.db.users[id]);
  if (!missing.length || !REMOTE) return false;
  const rows = await q(R.sb.from('profiles').select('*').in('id', missing));
  for (const r of rows) state.db.users[r.id] = R.toUser(r, defaultPrefs);
  if (rows.length) commit();
  return rows.length > 0;
}

const rpc = (fn, args) => R.W.rpc(fn, args);

const remoteApi = {
  async live() {
    const rows = await q(R.sb.rpc('live_parties'));
    await ensureProfiles(rows.map((r) => r.host_id)).catch(() => {});
    return rows.map((r) => ({
      id: r.id, name: r.name, hostId: r.host_id, mode: r.mode, createdAt: ts(r.created_at), online: r.online, members: r.members, allow: r.allow || 'any',
      now: r.now_kind ? { title: r.now_title || '', thumb: safeThumb(r.now_thumb), kind: r.now_kind } : null,
    }));
  },
  async mine() {
    if (!state.uid) return null;
    const rows = await q(R.sb.from('party_members').select('party_id').eq('user_id', state.uid));
    if (!rows.length) return null;
    const ps = await q(R.sb.from('parties').select('*').in('id', rows.map((r) => r.party_id)).is('ended_at', null).limit(1));
    return ps[0] ? toParty(ps[0]) : null;
  },
  async room(id) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    const [p, members, queued, done] = await Promise.all([
      q(R.sb.from('parties').select('*').eq('id', id).maybeSingle()),
      q(R.sb.from('party_members').select('*').eq('party_id', id)),
      q(R.sb.from('party_items').select('*').eq('party_id', id).is('played_at', null).order('seq').limit(1000)),
      q(R.sb.from('party_items').select('*').eq('party_id', id).not('played_at', 'is', null).order('played_at', { ascending: false }).limit(KEEP_PLAYED)),
    ]);
    if (!p) return null;
    const room = { party: toParty(p), members: members.map(toMember), items: [...queued, ...done].map(toItem).sort(bySeq) };
    await ensureProfiles([room.party.hostId, ...room.members.map((m) => m.userId), ...room.items.map((i) => i.addedBy)]).catch(() => {});
    return room;
  },
  create: (name, mode, settings) => rpc('create_party', { p_name: name, p_mode: mode, p_settings: settings || null }),
  async join(id) { const t0 = Date.now(); syncClock(await rpc('join_party', { p_party: id }), t0); },
  leave: (id) => rpc('leave_party', { p_party: id }),
  async ping(id) { const t0 = Date.now(); syncClock(await rpc('party_ping', { p_party: id }), t0); },
  add: (id, it) => rpc('party_add', {
    p_party: id, p_url: it.url, p_kind: it.kind, p_title: it.title || '', p_thumb: it.thumb || null, p_duration: it.duration || null, p_music: typeof it.music === 'boolean' ? it.music : null,
  }),
  voteSkip: (id, itemId) => rpc('party_vote_skip', { p_party: id, p_item: itemId }),
  remove: (id, itemId) => rpc('party_remove', { p_item: itemId }),
  reorder: (id, ids) => rpc('party_reorder', { p_party: id, p_items: ids }),
  advance: (id, from) => rpc('party_advance', { p_party: id, p_from: from || null }),
  control: (id, action, pos) => rpc('party_control', { p_party: id, p_action: action, p_pos: pos ?? null }),
  setDuration: (id, itemId, secs) => rpc('party_set_duration', { p_item: itemId, p_seconds: secs }),
  kick: (id, userId) => rpc('party_kick', { p_party: id, p_user: userId }),
  setHost: (id, userId) => rpc('party_set_host', { p_party: id, p_user: userId }),
  update: (id, name, mode, settings) => rpc('party_update', { p_party: id, p_name: name, p_mode: mode, p_settings: settings || null }),
  end: (id) => rpc('end_party', { p_party: id }),
};

// ------------------------------------------------------------ demo engine ---
// The same rules as the database, on data kept in this browser. Demo people
// in a party stay online unless marked `away`.
function demoParties() {
  if (!state.db.parties) { state.db.parties = {}; seedDemoParties(state.db.parties); }
  return state.db.parties;
}

function seedDemoParties(all) {
  const now = Date.now();
  const M = (userId, minsAgo) => ({ userId, joinedAt: now - minsAgo * 60000, lastSeen: now });
  let seq = 0;
  const I = (addedBy, yt, title, duration, playedMinsAgo = null) => ({
    id: localId('pi'), addedBy, url: `https://www.youtube.com/watch?v=${yt}`, kind: 'youtube', title, thumb: youtubeThumb(yt), duration,
    seq: ++seq, playedAt: playedMinsAgo == null ? null : now - playedMinsAgo * 60000, createdAt: now - 50 * 60000 + seq * 1000,
  });
  const movie = {
    id: 'party_movies', name: 'Blender open movie night', hostId: 'u_official', mode: 'leader', kicked: [], createdAt: now - 45 * 60000, endedAt: null,
    members: [M('u_official', 45), M('u_jun', 30), M('u_luna', 12)],
    items: [
      I('u_official', 'eRsGyueVLvQ', 'Sintel – Open Movie by Blender Foundation', 888, 20),
      I('u_official', 'aqz-KE-bpKQ', 'Big Buck Bunny 60fps 4K – Official Blender Foundation Short Film', 635, 3),
      I('u_official', 'WhWc3b3KhnY', 'Spring – Blender Open Movie', 464),
      I('u_official', 'R6MlUcmOul8', 'Tears of Steel – Blender VFX Open Movie', 734),
    ],
  };
  const cartoons = {
    id: 'party_cartoons', name: 'Sunday cartoons', hostId: 'u_mochi', mode: 'turns', kicked: [], createdAt: now - 25 * 60000, endedAt: null,
    members: [M('u_mochi', 25), M('u_pip', 22), M('u_kai', 9)],
    items: [
      I('u_mochi', 'mN0zPOpADL4', 'Agent 327: Operation Barbershop', 231, 2),
      I('u_pip', 'WhWc3b3KhnY', 'Spring – Blender Open Movie', 464),
      I('u_kai', 'Y-rmzh0PI3c', 'Cosmos Laundromat – First Cycle', 730),
      I('u_mochi', 'aqz-KE-bpKQ', 'Big Buck Bunny 60fps 4K – Official Blender Foundation Short Film', 635),
    ],
  };
  for (const p of [movie, cartoons]) {
    const playing = p.items.filter((i) => i.playedAt).sort((a, b) => b.playedAt - a.playedAt)[0];
    const by = p.members.find((m) => m.userId === playing.addedBy);
    Object.assign(p, { seq, nowItem: playing.id, turnUser: playing.addedBy, turnAt: by.joinedAt, startedAt: playing.playedAt + HEAD_START_MS, pausedAt: null, settings: { ...DEFAULT_SETTINGS }, skipVotes: [] });
    all[p.id] = p;
  }
}

const fail = (msg) => { throw new ActionError(msg); };
const D = {
  tidy(p, now) {
    if (p.endedAt) return;
    for (const m of p.members) if (!m.away && getUser(m.userId)?.demo) m.lastSeen = now;
    const gone = p.members.filter((m) => now - m.lastSeen > REMOVE_MS).map((m) => m.userId);
    if (gone.length) {
      p.members = p.members.filter((m) => !gone.includes(m.userId));
      if (p.mode === 'turns') p.items = p.items.filter((i) => i.playedAt || !gone.includes(i.addedBy));
    }
    const host = p.members.find((m) => m.userId === p.hostId);
    if (!host || now - host.lastSeen > HOST_AWAY_MS) {
      const order = [...p.members].sort(byJoin);
      let next = order.find((m) => now - m.lastSeen < ONLINE_MS);
      if (!next && !host) next = order[0];
      if (next) p.hostId = next.userId;
    }
    if (!p.members.length) Object.assign(p, { endedAt: now, nowItem: null, startedAt: null, pausedAt: null });
  },
  pickNext(p, now) {
    if (p.endedAt) return;
    const queued = p.items.filter((i) => !i.playedAt).sort(bySeq);
    let next = null;
    if (p.mode === 'leader') next = queued[0] || null;
    else {
      for (const m of rotation(p, p.members)) {
        if (now - m.lastSeen >= ONLINE_MS) continue;
        next = queued.find((i) => i.addedBy === m.userId);
        if (next) break;
      }
    }
    p.skipVotes = [];
    if (!next) { Object.assign(p, { nowItem: null, startedAt: null, pausedAt: null }); return; }
    const by = p.members.find((m) => m.userId === next.addedBy);
    next.playedAt = now;
    Object.assign(p, { nowItem: next.id, turnUser: next.addedBy, turnAt: by ? by.joinedAt : now, startedAt: now + HEAD_START_MS, pausedAt: null });
    const done = p.items.filter((i) => i.playedAt).sort((a, b) => b.playedAt - a.playedAt);
    if (done.length > KEEP_PLAYED) { const drop = new Set(done.slice(KEEP_PLAYED).map((i) => i.id)); p.items = p.items.filter((i) => !drop.has(i.id)); }
  },
  drop(p, userId, now) {
    p.members = p.members.filter((m) => m.userId !== userId);
    if (p.mode === 'turns') p.items = p.items.filter((i) => i.playedAt || i.addedBy !== userId);
    D.tidy(p, now);
  },
  member(id) {
    const u = me();
    if (!u) fail('Log in first');
    const p = demoParties()[id];
    if (!p) fail('That party doesn’t exist');
    if (p.endedAt) fail('This party has ended');
    if (!p.members.some((m) => m.userId === u.id)) fail('Join the party first');
    return p;
  },
  leaveAll(userId, except, now) {
    for (const p of Object.values(demoParties())) if (p.id !== except && !p.endedAt && p.members.some((m) => m.userId === userId)) D.drop(p, userId, now);
  },
  view(p) {
    return {
      party: {
        id: p.id, name: p.name, hostId: p.hostId, mode: p.mode, nowItem: p.nowItem, turnUser: p.turnUser, turnAt: p.turnAt, startedAt: p.startedAt, pausedAt: p.pausedAt,
        kicked: [...p.kicked], createdAt: p.createdAt, endedAt: p.endedAt, settings: cleanSettings(p.settings), skipVotes: [...(p.skipVotes || [])],
      },
      members: p.members.map((m) => ({ userId: m.userId, joinedAt: m.joinedAt, lastSeen: m.lastSeen })),
      items: p.items.map((i) => ({ ...i })).sort(bySeq),
    };
  },
};
const demoActive = () => { const u = me(); if (!u) fail('Log in first'); if (isBanned(u)) fail('You can’t do that while you’re banned'); return u; };

const demoApi = {
  async live() {
    const now = Date.now();
    return Object.values(demoParties()).filter((p) => !p.endedAt).map((p) => { D.tidy(p, now); return p; })
      .filter((p) => !p.endedAt && cleanSettings(p.settings).listed && p.members.some((m) => now - m.lastSeen < LISTED_MS))
      .map((p) => {
        const it = p.items.find((i) => i.id === p.nowItem);
        return {
          id: p.id, name: p.name, hostId: p.hostId, mode: p.mode, createdAt: p.createdAt, members: p.members.length, allow: cleanSettings(p.settings).allow,
          online: p.members.filter((m) => now - m.lastSeen < ONLINE_MS).length, now: it ? { title: it.title, thumb: it.thumb, kind: it.kind } : null,
        };
      })
      .sort((a, b) => b.online - a.online || b.createdAt - a.createdAt);
  },
  async mine() {
    if (!state.uid) return null;
    const p = Object.values(demoParties()).find((x) => !x.endedAt && x.members.some((m) => m.userId === state.uid));
    return p ? D.view(p).party : null;
  },
  async room(id) { const p = demoParties()[id]; return p ? D.view(p) : null; },
  async create(name, mode, settings) {
    const u = demoActive();
    const now = Date.now();
    if (!['turns', 'leader'].includes(mode)) fail('Pick how the party plays things');
    const nm = cleanName(name);
    if (!nm) fail('Give the party a name');
    D.leaveAll(u.id, null, now);
    const id = localId('party');
    demoParties()[id] = { id, name: nm, hostId: u.id, mode, nowItem: null, turnUser: null, turnAt: null, startedAt: null, pausedAt: null, kicked: [], createdAt: now, endedAt: null, seq: 0, members: [{ userId: u.id, joinedAt: now, lastSeen: now }], items: [], settings: cleanSettings(settings), skipVotes: [] };
    commit();
    return id;
  },
  async join(id) {
    const u = demoActive();
    const now = Date.now();
    const p = demoParties()[id];
    if (!p) fail('That party doesn’t exist');
    if (p.endedAt) fail('This party has ended');
    if (p.kicked.includes(u.id)) fail('The party leader removed you from this party');
    D.leaveAll(u.id, id, now);
    const m = p.members.find((x) => x.userId === u.id);
    if (m) m.lastSeen = now;
    else {
      if (p.members.length >= Math.min(MEMBER_LIMIT, cleanSettings(p.settings).max_people)) fail('This party is full');
      p.members.push({ userId: u.id, joinedAt: now, lastSeen: now });
    }
    D.tidy(p, now);
    commit();
  },
  async leave(id) {
    const p = demoParties()[id];
    if (!p || !state.uid) return;
    D.drop(p, state.uid, Date.now());
    commit();
  },
  async ping(id) {
    const now = Date.now();
    const p = demoParties()[id];
    const m = p && p.members.find((x) => x.userId === state.uid);
    if (!m) fail('You’re not in this party');
    m.lastSeen = now;
    D.tidy(p, now);
    if (!p.endedAt) {
      if (!p.nowItem) D.pickNext(p, now);
      else if (p.pausedAt == null) {
        const it = p.items.find((i) => i.id === p.nowItem);
        if (it?.duration && now > p.startedAt + (it.duration + 4) * 1000) D.pickNext(p, now);
      }
    }
    commit();
  },
  async add(id, it) {
    const u = demoActive();
    const p = D.member(id);
    if (p.mode === 'leader' && p.hostId !== u.id) fail('Only the party leader picks what plays in this party');
    const problem = pickProblem(D.view(p), it, { queued: false });
    if (problem) fail(problem);
    const limit = p.mode === 'turns' ? cleanSettings(p.settings).per_person : QUEUE_LIMIT;
    if (p.items.filter((i) => i.addedBy === u.id && !i.playedAt).length >= limit) fail('You’ve queued as many picks as this party allows');
    const now = Date.now();
    const item = {
      id: localId('pi'), addedBy: u.id, url: it.url, kind: it.kind, title: String(it.title || '').trim().slice(0, 200), thumb: safeThumb(it.thumb),
      duration: it.duration >= 1 && it.duration <= 86400 ? Math.round(it.duration) : null, seq: (p.seq = (p.seq || 0) + 1), playedAt: null, createdAt: now,
      music: typeof it.music === 'boolean' ? it.music : null,
    };
    p.items.push(item);
    p.members.find((m) => m.userId === u.id).lastSeen = now;
    if (!p.nowItem) D.pickNext(p, now);
    commit();
    return item.id;
  },
  async remove(id, itemId) {
    const p = demoParties()[id];
    const it = p?.items.find((i) => i.id === itemId);
    if (!it || it.playedAt) return;
    if (it.addedBy !== state.uid && p.hostId !== state.uid) fail('You can only remove your own picks');
    p.items = p.items.filter((i) => i.id !== itemId);
    commit();
  },
  async reorder(id, ids) {
    const p = D.member(id);
    const mine = p.items.filter((i) => !i.playedAt && (i.addedBy === state.uid || (p.mode === 'leader' && p.hostId === state.uid))).sort(bySeq);
    const set = new Set(ids);
    if (ids.length !== mine.length || set.size !== ids.length || mine.some((i) => !set.has(i.id))) fail('The queue just changed. Try again.');
    const seqs = mine.map((i) => i.seq);
    ids.forEach((itemId, k) => { p.items.find((i) => i.id === itemId).seq = seqs[k]; });
    commit();
  },
  async advance(id, from) {
    const p = D.member(id);
    if ((p.nowItem || null) !== (from || null)) return;
    const now = Date.now();
    if (p.nowItem) {
      const it = p.items.find((i) => i.id === p.nowItem);
      const on = (uid) => p.members.some((m) => m.userId === uid && now - m.lastSeen < ONLINE_MS);
      const picker = cleanSettings(p.settings).control !== 'leader' && it?.addedBy === state.uid;
      const ok = p.hostId === state.uid || picker
        || (it?.duration && p.pausedAt == null && now >= p.startedAt + Math.max(it.duration - 3, 0) * 1000)
        || (!on(p.hostId) && !on(it?.addedBy));
      if (!ok) fail('Only the party leader or whoever picked this can skip it');
    }
    D.pickNext(p, now);
    commit();
  },
  async control(id, action, pos) {
    const p = D.member(id);
    if (!p.nowItem) return;
    const it = p.items.find((i) => i.id === p.nowItem);
    if (action === 'seek') {
      if (it?.addedBy !== state.uid && !(p.hostId === state.uid && !p.members.some((m) => m.userId === it?.addedBy))) fail('Only the person who picked this can move the playhead');
    } else if (p.hostId !== state.uid && (it?.addedBy !== state.uid || cleanSettings(p.settings).control === 'leader')) fail('Only the party leader or whoever picked this can control it');
    const now = Date.now();
    let at = pos ?? (p.pausedAt != null ? p.pausedAt : (now - p.startedAt) / 1000);
    at = Math.max(0, Math.min(86400, at));
    if (action === 'pause') p.pausedAt = at;
    else if (action === 'play') { p.pausedAt = null; p.startedAt = now - at * 1000; }
    else if (action === 'seek') { if (p.pausedAt != null) p.pausedAt = at; else p.startedAt = now - at * 1000; }
    else fail('Unknown action');
    commit();
  },
  async setDuration(id, itemId, secs) {
    const p = demoParties()[id];
    const it = p?.items.find((i) => i.id === itemId);
    if (!it || it.duration || !(secs >= 1 && secs <= 86400)) return;
    it.duration = Math.round(secs);
    const max = cleanSettings(p.settings).max_len;
    if (max && it.duration > max && p.nowItem === it.id && !p.endedAt) D.pickNext(p, Date.now());
    commit();
  },
  async voteSkip(id, itemId) {
    const p = D.member(id);
    if (!cleanSettings(p.settings).vote_skip) fail('Voting to skip is off in this party');
    if (!p.nowItem || p.nowItem !== itemId) return;
    const now = Date.now();
    p.skipVotes = [...new Set([...(p.skipVotes || []), state.uid])];
    p.members.find((m) => m.userId === state.uid).lastSeen = now;
    const picker = p.items.find((i) => i.id === p.nowItem)?.addedBy;
    const online = p.members.filter((m) => now - m.lastSeen < ONLINE_MS && m.userId !== picker);
    const yes = online.filter((m) => p.skipVotes.includes(m.userId)).length;
    if (online.length && yes >= Math.floor(online.length / 2) + 1) D.pickNext(p, now);
    commit();
  },
  async kick(id, userId) {
    const p = demoParties()[id];
    if (!state.uid) fail('Log in first');
    if (!p || p.endedAt) return;
    if (p.hostId !== state.uid && !isStaff()) fail('Only the party leader can remove people');
    if (userId === state.uid) fail('You can’t remove yourself — leave the party instead');
    if (!p.kicked.includes(userId)) p.kicked.push(userId);
    const owner = p.items.find((i) => i.id === p.nowItem)?.addedBy;
    const now = Date.now();
    D.drop(p, userId, now);
    if (owner === userId && p.mode === 'turns') D.pickNext(p, now);
    commit();
  },
  async setHost(id, userId) {
    const p = D.member(id);
    if (p.hostId !== state.uid) fail('Only the party leader can do that');
    if (!p.members.some((m) => m.userId === userId)) fail('They’re not in this party');
    p.hostId = userId;
    commit();
  },
  async update(id, name, mode, settings) {
    const p = D.member(id);
    if (p.hostId !== state.uid) fail('Only the party leader can do that');
    if (!['turns', 'leader'].includes(mode)) fail('Pick how the party plays things');
    const nm = cleanName(name);
    if (!nm) fail('Give the party a name');
    Object.assign(p, { name: nm, mode });
    if (settings) p.settings = cleanSettings(settings);
    commit();
  },
  async end(id) {
    const p = demoParties()[id];
    if (!state.uid) fail('Log in first');
    if (!p || p.endedAt) return;
    if (p.hostId !== state.uid && !isStaff()) fail('Only the party leader can end the party');
    Object.assign(p, { endedAt: Date.now(), nowItem: null, startedAt: null, pausedAt: null });
    commit();
  },
};

const api = REMOTE ? remoteApi : demoApi;

// ------------------------------------------------------------- actions ---
export async function createParty(name, mode, settings = null) {
  const nm = cleanName(name);
  if (!nm) throw new ActionError('Give the party a name');
  return api.create(nm, mode, settings ? cleanSettings(settings) : null);
}
export const joinParty = (id) => api.join(id);
export const leaveParty = (id) => api.leave(id);
export const endParty = (id) => api.end(id);

// Live parties for the list page, refreshed while it's open.
export function useLiveParties() {
  const [data, setData] = useState({ list: null, mine: null });
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const [list, mine] = await Promise.all([api.live(), api.mine()]);
        if (alive) setData({ list, mine });
      } catch (e) {
        console.warn('[party]', e);
        if (alive) setData((d) => ({ ...d, list: d.list || [], failed: true }));
      }
    };
    load();
    const timer = setInterval(load, 20000);
    return () => { alive = false; clearInterval(timer); };
  }, [state.uid]);
  return data;
}

// One party room: its data, kept live, plus the check-in heartbeat.
class Room {
  constructor(id) {
    this.id = id;
    this.data = undefined; // undefined = loading, null = no such party
    this.error = null;
    this.fns = new Set();
    this.loading = null;
    this.removed = false;
  }
  emit() { this.fns.forEach((fn) => fn()); }
  get me() { return memberOf(this.data); }

  load() {
    if (this.loading) { this.again = true; return this.loading; }
    this.loading = (async () => {
      try {
        const wasMember = !!this.me;
        const d = await api.room(this.id);
        if (this.stopped) return;
        this.data = d;
        this.error = null;
        // Removed by the leader, or away too long.
        if (wasMember && d && !memberOf(d) && !this.left && !d.party.endedAt) this.removed = d.party.kicked.includes(state.uid) ? 'kicked' : 'away';
      } catch (e) {
        if (this.data === undefined) this.error = e;
        console.warn('[party]', e);
      } finally {
        this.loading = null;
      }
      this.emit();
      if (this.again) { this.again = false; this.load(); }
    })();
    return this.loading;
  }

  start() {
    this.load().then(() => { if (this.me) this.ping(); });
    if (REMOTE) this.listen();
    else this.unsub = subscribe(() => { if (!this.loading) this.load(); });
    this.timer = setInterval(() => this.beat(), PING_MS);
    this.onVisible = () => { if (document.visibilityState === 'visible') this.beat(); };
    document.addEventListener('visibilitychange', this.onVisible);
  }
  stop() {
    this.stopped = true;
    clearInterval(this.timer);
    document.removeEventListener('visibilitychange', this.onVisible);
    if (this.channel) R.sb.removeChannel(this.channel);
    if (this.unsub) this.unsub();
    this.fns.clear();
  }

  beat() { return this.me ? this.ping() : this.load(); }
  async ping() {
    try { await api.ping(this.id); } catch (e) { /* not in the party any more; the reload shows it */ }
    await this.load();
  }

  // Live updates from the database, applied as they come.
  listen() {
    const id = this.id;
    const ch = R.sb.channel(`party-${id}-${Math.random().toString(36).slice(2, 8)}`);
    const on = (table, event, filter) => ch.on('postgres_changes', { event, schema: 'public', table, ...(filter ? { filter } : {}) }, (p) => this.change(table, event, p));
    on('parties', 'UPDATE', `id=eq.${id}`);
    on('party_members', 'INSERT', `party_id=eq.${id}`);
    on('party_members', 'UPDATE', `party_id=eq.${id}`);
    on('party_members', 'DELETE'); // deletes can't be filtered; checked below
    on('party_items', 'INSERT', `party_id=eq.${id}`);
    on('party_items', 'UPDATE', `party_id=eq.${id}`);
    on('party_items', 'DELETE');
    ch.subscribe((status) => { if (status === 'SUBSCRIBED' && this.data) this.load(); });
    this.channel = ch;
  }
  change(table, event, p) {
    const d = this.data;
    if (!d) return;
    if (table === 'parties') {
      if (p.new?.id !== this.id) return;
      d.party = toParty(p.new);
    } else if (table === 'party_members') {
      if (event === 'DELETE') {
        if (p.old?.party_id !== this.id) return;
        if (p.old.user_id === state.uid) { this.load(); return; }
        d.members = d.members.filter((m) => m.userId !== p.old.user_id);
      } else {
        const m = toMember(p.new);
        d.members = [...d.members.filter((x) => x.userId !== m.userId), m];
        if (!getUser(m.userId)) ensureProfiles([m.userId]).then((got) => got && this.emit()).catch(() => {});
      }
    } else if (table === 'party_items') {
      if (event === 'DELETE') {
        if (!d.items.some((i) => i.id === p.old?.id)) return;
        d.items = d.items.filter((i) => i.id !== p.old.id);
      } else {
        const it = toItem(p.new);
        d.items = [...d.items.filter((x) => x.id !== it.id), it].sort(bySeq);
        const done = d.items.filter((i) => i.playedAt).sort((a, b) => b.playedAt - a.playedAt);
        if (done.length > KEEP_PLAYED) { const drop = new Set(done.slice(KEEP_PLAYED).map((i) => i.id)); d.items = d.items.filter((i) => !drop.has(i.id)); }
      }
    }
    this.data = { ...d };
    this.emit();
  }

  async act(fn) {
    const r = await fn();
    await this.load();
    return r;
  }
  join() { this.removed = false; this.left = false; return this.act(() => api.join(this.id)); }
  leave() { this.left = true; return this.act(() => api.leave(this.id)); }
  add(item) {
    const problem = this.data && pickProblem(this.data, item);
    if (problem) return Promise.reject(new ActionError(problem));
    return this.act(() => api.add(this.id, item));
  }
  remove(itemId) { return this.act(() => api.remove(this.id, itemId)); }
  // A new order for queued picks: shown right away, then saved.
  reorder(ids) {
    const d = this.data;
    if (!d) return Promise.resolve();
    const items = ids.map((id) => d.items.find((i) => i.id === id)).filter(Boolean);
    const seqs = items.map((i) => i.seq).sort((a, b) => a - b);
    const next = new Map(items.map((it, k) => [it.id, seqs[k]]));
    this.data = { ...d, items: d.items.map((i) => (next.has(i.id) ? { ...i, seq: next.get(i.id) } : i)).sort(bySeq) };
    this.emit();
    return api.reorder(this.id, ids).catch((e) => { this.load(); throw e; });
  }
  advance(from) { return this.act(() => api.advance(this.id, from)); }
  kick(userId) { return this.act(() => api.kick(this.id, userId)); }
  setHost(userId) { return this.act(() => api.setHost(this.id, userId)); }
  update(name, mode, settings = null) { return this.act(() => api.update(this.id, cleanName(name), mode, settings ? cleanSettings(settings) : null)); }
  voteSkip(itemId) { return this.act(() => api.voteSkip(this.id, itemId)); }
  end() { return this.act(() => api.end(this.id)); }
  setDuration(itemId, secs) {
    const it = this.data?.items.find((i) => i.id === itemId);
    if (!it || it.duration || !(secs >= 1)) return;
    it.duration = Math.round(Math.min(secs, 86400)); // shown right away; the database keeps the first one reported
    api.setDuration(this.id, itemId, it.duration).catch(() => {});
  }
  // Play / pause / seek. Shown right away, then confirmed by the database.
  async control(action, pos = null) {
    const p = this.data?.party;
    if (!p) return;
    const now = serverNow();
    const at = Math.max(0, pos ?? playhead(p, now).pos);
    const next = { ...p };
    if (action === 'pause') next.pausedAt = at;
    else if (action === 'play') { next.pausedAt = null; next.startedAt = now - at * 1000; }
    else if (p.pausedAt != null) next.pausedAt = at;
    else next.startedAt = now - at * 1000;
    this.data = { ...this.data, party: next };
    this.emit();
    try { await api.control(this.id, action, pos); } catch (e) { this.load(); throw e; }
  }
}

// The link to send someone: a real page (games/watch/join) with its own link
// preview, which goes on to the party and joins it.
export const partyInvite = (id) => 'games/watch/join?id=' + encodeURIComponent(id);

// A quick look at a party for a link card: its name, how many are on and
// what's playing (cached for a minute).
const peeks = new Map();
export function peekParty(id) {
  const hit = peeks.get(id);
  if (hit && Date.now() - hit.at < 60000) return hit.p;
  const p = loadPeek(id).catch(() => null);
  peeks.set(id, { p, at: Date.now() });
  return p;
}
async function loadPeek(id) {
  if (!/^[\w-]{6,64}$/.test(id || '')) return null;
  const now = serverNow();
  if (!REMOTE) {
    const r = await api.room(id);
    if (!r) return null;
    const it = nowPlaying(r);
    return { id, name: r.party.name, hostId: r.party.hostId, endedAt: r.party.endedAt, online: r.members.filter((m) => isOnline(m, now)).length, now: it ? { title: itemTitle(it), thumb: it.thumb, kind: it.kind } : null };
  }
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [p, members] = await Promise.all([
    q(R.sb.from('parties').select('*').eq('id', id).maybeSingle()),
    q(R.sb.from('party_members').select('user_id,last_seen').eq('party_id', id)),
  ]);
  if (!p) return null;
  const row = p.now_item ? await q(R.sb.from('party_items').select('*').eq('id', p.now_item).maybeSingle()).catch(() => null) : null;
  const it = row ? toItem(row) : null;
  await ensureProfiles([p.host_id]).catch(() => {});
  const party = toParty(p);
  return {
    id, name: party.name, hostId: party.hostId, endedAt: party.endedAt,
    online: members.filter((m) => isOnline(toMember(m), now)).length,
    now: it ? { title: itemTitle(it), thumb: it.thumb, kind: it.kind } : null,
  };
}

// One live copy per party, shared by everything showing it (the party page
// and the mini player), so it keeps going while you look at other pages.
const rooms = new Map(); // id -> { room, refs }
function acquireRoom(id) {
  let e = rooms.get(id);
  if (!e) { e = { room: new Room(id), refs: 0 }; rooms.set(id, e); e.room.start(); }
  e.refs++;
  return e.room;
}
function releaseRoom(room) {
  const e = rooms.get(room.id);
  if (!e || e.room !== room) return;
  if (--e.refs <= 0) { rooms.delete(room.id); e.room.stop(); }
}

export function usePartyRoom(id) {
  const [room] = useState(() => acquireRoom(id));
  const [, force] = useReducer((x) => x + 1, 0);
  useEffect(() => {
    room.fns.add(force);
    force(); // it may have loaded before we started listening
    return () => { room.fns.delete(force); releaseRoom(room); };
  }, []);
  return room;
}

// ------------------------------------------------------------- finding ---
// Search YouTube (needs the server's YouTube key; without it the page offers
// to search in a new tab instead) or the web (free: Dailymotion and the
// Internet Archive).
export async function searchFor(kind, text, { music = false, video = false } = {}) {
  const qText = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 100);
  if (!qText) return { ok: true, results: [] };
  if (!REMOTE) return { ok: false, reason: 'not_configured' };
  const { data, error } = await R.sb.functions.invoke('party-search', { body: { kind, q: qText, ...(music ? { music: true } : video && kind === 'web' ? { video: true } : {}) } });
  if (error) {
    let msg = null;
    try { msg = (await error.context.json()).error; } catch { /* not JSON */ }
    throw new ActionError(msg || 'Search isn’t working right now — try again later');
  }
  if (!data?.ok) return { ok: false, reason: data?.reason || 'not_configured' };
  // fallback 'quota': YouTube's searches for today are used up; these are web results.
  return { ok: true, fallback: data.fallback || null, results: (data.results || []).map((r) => ({ ...r, thumb: safeThumb(r.thumb) })).filter((r) => classify(r.url)) };
}

// Title, picture and length for a pasted link.
export async function linkInfo(raw) {
  const c = classify(raw);
  if (!c) throw new ActionError('That isn’t a link');
  let title = '', thumb = null, duration = null, music = null;
  if (REMOTE && state.uid) {
    try {
      if (c.kind === 'youtube') {
        const { data } = await R.sb.functions.invoke('party-search', { body: { kind: 'meta', url: c.url } });
        if (data?.ok) { title = data.title || ''; thumb = safeThumb(data.thumb); duration = data.duration || null; music = typeof data.music === 'boolean' ? data.music : null; }
      } else if (c.kind === 'link' || c.kind === 'embed') {
        const p = await R.linkPreview(c.url);
        if (p) { title = p.title || ''; thumb = safeThumb(p.image?.src); }
      }
    } catch { /* fall back to what the link itself says */ }
  }
  if (c.kind === 'youtube' && !thumb) thumb = youtubeThumb(c.id);
  // A YouTube video without a title is shown as "YouTube video" in each reader's language.
  if (!title && c.kind !== 'youtube') title = titleFromUrl(c.url);
  return { url: c.url, kind: c.kind, title: title.slice(0, 200), thumb, duration, music };
}

export const youtubeSearchUrl = (text) => 'https://www.youtube.com/results?search_query=' + encodeURIComponent(text || '');
export const webSearchUrl = (text) => 'https://duckduckgo.com/?q=' + encodeURIComponent(text || '');
