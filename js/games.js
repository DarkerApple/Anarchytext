// Games: the catalog, game rooms and invites.
//
// A game room is two seats and a list of moves. Online, the database keeps
// the turn order honest and every player's app replays the moves with the
// game's rules (see games/*.js): when the rules say the game is over, the
// first app to notice records the result. The offline demo runs the same
// rules in the browser, with demo people as opponents, and "Play the
// computer" works anywhere without an account.
//
// Seat 0 moves first (white in chess, X in tic-tac-toe). In Jump Race both
// players run the same course at the same time; the one who gets farther
// wins.
import { useEffect, useReducer, useState } from './lib.js';
import * as R from './remote.js';
import { state, REMOTE, commit, subscribe, getUser, ActionError, isBanned, me } from './store.js';
import { uid as localId } from './utils.js';
import { serverNow, syncClock, ensureProfiles } from './party.js';
import * as TicTacToe from './games/tictactoe.js';
import * as Chess from './games/chess.js';
import * as Walls from './games/walls.js';
import * as Runner from './games/runner.js';

export { serverNow };
export const PING_MS = 15 * 1000;
export const ONLINE_MS = 45 * 1000;
export const CLAIM_MS = 60 * 1000;
export const RACE_COUNTDOWN_MS = 4000;

// ---------------------------------------------------------------- catalog ---
export const GAMES = {
  watch: { id: 'watch', name: 'Watch Party', icon: 'tv', blurb: 'Watch and listen together, in sync.', href: 'games/watch' },
  surf: { id: 'surf', name: 'Web Surfing', icon: 'globe', blurb: 'Take turns at the wheel of a shared browser.', href: 'games/surf' },
  chess: { id: 'chess', name: 'Chess', icon: 'chess', blurb: 'The classic. Checkmate the other king.', href: 'games/chess', seats: ['White', 'Black'] },
  runner: { id: 'runner', name: 'Jump Race', icon: 'runner', blurb: 'Jump, fly and flip through the same course. Whoever gets farther wins.', href: 'games/runner' },
  walls: { id: 'walls', name: 'Wall Race', icon: 'walls', blurb: 'Get your pawn across first. Walls slow the other one down.', href: 'games/walls', seats: ['Goes first', 'Goes second'] },
  tictactoe: { id: 'tictactoe', name: 'Tic-tac-toe', icon: 'hash', blurb: 'Three in a row wins.', href: 'games/tictactoe', seats: ['X', 'O'] },
};
export const ORDER = ['watch', 'surf', 'chess', 'runner', 'walls', 'tictactoe'];
// Clock choices (seconds per player; null = no clock) and the usual pick.
export const CLOCKS = {
  chess: { options: [null, 60, 180, 300, 600], pick: 300 },
  walls: { options: [null, 60, 120, 300], pick: 120 },
  tictactoe: { options: [null, 15, 30, 60], pick: 30 },
};
// Rooms to hang out in, rather than two-player games.
export const ROOMS = new Set(['watch', 'surf']);
export const BOARD_GAMES = ['tictactoe', 'chess', 'walls'];
export const isGame = (id) => !!GAMES[id] && !ROOMS.has(id);
const RULES = { tictactoe: TicTacToe, chess: Chess, walls: Walls };

// Suggested games get a gold border: Watch Party always, plus whatever is
// busiest right now (Jump Race when nothing is).
export function suggested(overview) {
  const score = (g) => {
    const o = overview?.[g];
    return o ? o.waiting * 4 + o.playing * 3 + Math.min(o.today, 20) : 0;
  };
  const games = ORDER.filter(isGame);
  const best = games.reduce((a, b) => (score(b) > score(a) ? b : a), 'runner');
  return new Set(['watch', score(best) > 0 ? best : 'runner']);
}

// ----------------------------------------------------------------- rules ---
// Replays a board game's moves. A move the rules don't allow loses the game
// for whoever made it.
export function replay(game, moves) {
  const E = RULES[game];
  let s = E.init();
  for (let i = 0; i < moves.length; i++) {
    if (!E.legal(s, moves[i])) return { s, n: i, outcome: { winner: 1 - (i % 2), reason: 'illegal' } };
    s = E.apply(s, moves[i]);
  }
  return { s, n: moves.length, outcome: E.outcome(s) };
}
export const rules = (game) => RULES[game];
export const legal = (game, s, move) => RULES[game].legal(s, move);
export const botMove = (game, s) => RULES[game].bot(s);

// Seeded random numbers, so the computer's Jump Race run is the same
// everywhere it's worked out.
export function seeded(seed) {
  let a = (seed ^ 0x5bd1e995) | 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let x = Math.imul(a ^ (a >>> 15), a | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}
// How the computer's run on a course goes: its score and when it crashes.
export function botRun(seed, level) {
  const c = Runner.course(seed, level);
  const r = Runner.runner();
  const rand = seeded(seed);
  while (r.alive && !r.done && r.t < 600) { Runner.bot(c, r, rand); Runner.step(c, r); }
  return { score: Runner.score(r), time: r.t };
}
export const levelOf = (g) => Runner.levelOf(g?.options?.level);

// ------------------------------------------------------------ room views ---
export const playerAt = (room, seat) => room?.players.find((p) => p.seat === seat) || null;
export const isOnline = (p, now = serverNow()) => !!p && (p.bot || now - p.lastSeen < ONLINE_MS);
export const seatName = (game, seat) => GAMES[game]?.seats?.[seat] || null;

// What a result means for the person looking at it.
export function resultFor(room, seat) {
  const r = room?.result;
  if (!r) return null;
  if (r.reason === 'cancelled') return 'cancelled';
  if (r.winner == null) return 'draw';
  if (seat == null) return 'over';
  return r.winner === seat ? 'won' : 'lost';
}

// --------------------------------------------------------------- remote ---
const ts = (v) => (v ? Date.parse(v) : null);
const toPlayer = (r) => ({ userId: r.user_id, seat: r.seat, joinedAt: ts(r.joined_at), lastSeen: ts(r.last_seen) });
const toRoom = (r, players) => ({
  id: r.id, game: r.game, hostId: r.host_id, status: r.status, listed: r.listed, seed: r.seed,
  moves: Array.isArray(r.moves) ? r.moves : [], scores: r.scores || {}, drawOffer: r.draw_offer ?? null, result: r.result || null,
  nextRoom: r.next_room || null, createdAt: ts(r.created_at), startedAt: ts(r.started_at), updatedAt: ts(r.updated_at), endedAt: ts(r.ended_at),
  clockSecs: r.clock_secs ?? null, clocks: [r.clock0 ?? null, r.clock1 ?? null], turnAt: ts(r.turn_at), options: r.options || {},
  players: players.sort((a, b) => a.seat - b.seat),
});

async function q(p) {
  const { data, error } = await p;
  if (error) throw new R.RemoteError(R.friendly(error));
  return data;
}
const rpc = (fn, args) => R.W.rpc(fn, args);
const UUID = /^[0-9a-f-]{36}$/i;

const remoteApi = {
  async overview() {
    const rows = await q(R.sb.rpc('games_overview'));
    return Object.fromEntries(rows.map((r) => [r.game, { waiting: r.waiting, playing: r.playing, today: r.today }]));
  },
  async open(game) {
    const rows = await q(R.sb.rpc('open_games_timed', { p_game: game || null }));
    await ensureProfiles(rows.map((r) => r.host_id)).catch(() => {});
    // Their options (Jump Race difficulty), straight from the games.
    const ids = rows.filter((r) => r.game === 'runner').map((r) => r.id);
    const opts = ids.length ? Object.fromEntries((await q(R.sb.from('game_rooms').select('id, options').in('id', ids))).map((r) => [r.id, r.options || {}])) : {};
    return rows.filter((r) => r.host_id !== state.uid).map((r) => ({ id: r.id, game: r.game, hostId: r.host_id, hostSeat: r.host_seat, createdAt: ts(r.created_at), clockSecs: r.clock_secs ?? null, options: opts[r.id] || {} }));
  },
  async mine() {
    if (!state.uid) return [];
    const rows = await q(R.sb.rpc('my_games'));
    if (!rows.length) return [];
    const ps = await q(R.sb.from('game_players').select('*').in('room_id', rows.map((r) => r.id)));
    await ensureProfiles(ps.map((p) => p.user_id)).catch(() => {});
    return rows.map((r) => toRoom(r, ps.filter((p) => p.room_id === r.id).map(toPlayer)));
  },
  async room(id) {
    if (!UUID.test(id)) return null;
    const [g, ps] = await Promise.all([
      q(R.sb.from('game_rooms').select('*').eq('id', id).maybeSingle()),
      q(R.sb.from('game_players').select('*').eq('room_id', id)),
    ]);
    if (!g) return null;
    await ensureProfiles([g.host_id, ...ps.map((p) => p.user_id)]).catch(() => {});
    return toRoom(g, ps.map(toPlayer));
  },
  create: (game, listed, seat, clock, level) => rpc('create_game_opts', { p_game: game, p_listed: listed, p_seat: seat, p_clock: clock ?? null, p_level: game === 'runner' ? (level || 'normal') : null }),
  flag: (id) => rpc('game_flag', { p_room: id }),
  async join(id) { const t0 = Date.now(); syncClock(await rpc('join_game', { p_room: id }), t0); },
  leave: (id) => rpc('leave_game', { p_room: id }),
  move: (id, index, move) => rpc('game_move', { p_room: id, p_index: index, p_move: move }),
  over: (id, upto, winner, reason) => rpc('game_over', { p_room: id, p_upto: upto, p_winner: winner, p_reason: reason }),
  report: (id, score) => rpc('game_report', { p_room: id, p_score: score }),
  claim: (id) => rpc('game_claim', { p_room: id }),
  draw: (id, action) => rpc('game_draw', { p_room: id, p_action: action }),
  async ping(id) { const t0 = Date.now(); syncClock(await q(R.sb.rpc('game_ping', { p_room: id })), t0); },
  rematch: (id) => rpc('game_rematch', { p_room: id }),
};

// ---------------------------------------------------- demo and practice ---
// The same rules as the database, on rooms kept in this browser. In the
// demo, a demo person takes your invite after a moment and plays with the
// computer's moves; when practising, the computer is the other player.
const fail = (msg) => { throw new ActionError(msg); };
const BOT_ID = 'bot';
export const PRACTICE_ME = 'you';
const DEMO_PEOPLE = ['u_jun', 'u_luna', 'u_mochi', 'u_pip', 'u_kai'];

function demoGames() {
  if (!state.db.games) {
    const now = Date.now();
    state.db.games = {};
    const invite = (game, userId, seat, minsAgo) => {
      const id = localId('game');
      state.db.games[id] = blank(id, game, userId, seat, now - minsAgo * 60000);
    };
    invite('chess', 'u_luna', 0, 3);
    invite('runner', 'u_kai', 1, 1);
    invite('walls', 'u_pip', 0, 6);
    setTimeout(commit, 0); // keep them, so their links work after a reload
  }
  return state.db.games;
}

function blank(id, game, userId, seat, now, listed = true, clock = null, options = null) {
  return {
    id, game, hostId: userId, status: 'waiting', listed, seed: Math.floor(Math.random() * 2147483647), moves: [], scores: {}, drawOffer: null,
    result: null, nextRoom: null, createdAt: now, startedAt: null, updatedAt: now, endedAt: null, players: [{ userId, seat, joinedAt: now, lastSeen: now }],
    clockSecs: clock, clocks: [null, null], turnAt: null, options: options || (game === 'runner' ? { level: 'normal' } : {}),
  };
}
// Time left for a seat, right now (null without a clock).
export function clockLeft(g, seat, now = serverNow()) {
  if (!g?.clockSecs || g.clocks?.[seat] == null) return null;
  if (g.status === 'done' && g.result?.reason === 'time' && g.result.winner === 1 - seat) return 0;
  if (g.status !== 'playing' || !RULES[g.game] || g.moves.length % 2 !== seat || !g.turnAt) return Math.max(0, g.clocks[seat]);
  return Math.max(0, g.clocks[seat] - (now - g.turnAt));
}
// A move: the time it took comes off the mover's clock. False if they'd run out.
function spendClock(g, seat, now) {
  if (!g.clockSecs || !g.turnAt) { g.turnAt = now; return true; }
  const left = g.clocks[seat] - (now - g.turnAt);
  if (left <= 0) return false;
  g.clocks = seat === 0 ? [left, g.clocks[1]] : [g.clocks[0], left];
  g.turnAt = now;
  return true;
}

const practiceRooms = {};

function localApi(store, practice) {
  const meId = () => (practice ? PRACTICE_ME : state.uid);
  const save = () => { if (!practice) commit(); };
  const get = (id) => store()[id] || fail('That game doesn’t exist');
  const active = () => {
    if (practice) return;
    const u = me();
    if (!u) fail('Log in first');
    if (isBanned(u)) fail('You can’t do that while you’re banned');
  };
  const seatOf = (g, uid = meId()) => g.players.find((p) => p.userId === uid)?.seat ?? null;
  const player = (id) => {
    if (!practice && !state.uid) fail('Log in first');
    const g = get(id);
    const seat = seatOf(g);
    if (seat == null) fail('You’re not playing in this game');
    return { g, seat };
  };
  const finish = (g, winner, reason) => {
    if (g.status === 'done') return;
    Object.assign(g, { status: 'done', drawOffer: null, endedAt: Date.now(), updatedAt: Date.now(), result: { winner, reason } });
  };
  const opponent = (g) => g.players.find((p) => p.userId !== meId()) || null;
  const start = (g, now) => {
    g.status = 'playing'; g.updatedAt = now; g.startedAt = now + (g.game === 'runner' ? RACE_COUNTDOWN_MS : 0);
    if (g.clockSecs) { g.clocks = [g.clockSecs * 1000, g.clockSecs * 1000]; g.turnAt = now; }
  };

  // Moves the demo people and the computer along.
  const tick = (id) => {
    const g = store()[id];
    if (!g) return;
    const now = Date.now();
    let changed = false;
    for (const p of g.players) if (p.bot || (getUser(p.userId)?.demo && !practice)) p.lastSeen = now;
    if (g.status === 'waiting' && !practice && g.hostId === state.uid && now - g.createdAt > 2500) {
      const used = new Set(g.players.map((p) => p.userId));
      const who = DEMO_PEOPLE.find((u) => getUser(u) && !used.has(u));
      if (who) {
        g.players.push({ userId: who, seat: 1 - g.players[0].seat, joinedAt: now, lastSeen: now });
        start(g, now);
        changed = true;
      }
    }
    const opp = opponent(g);
    const botSide = opp && (opp.bot || getUser(opp.userId)?.demo);
    if (g.status === 'playing' && botSide) {
      if (g.game === 'runner') {
        if (!g.botRun) g.botRun = botRun(g.seed, levelOf(g));
        if (g.scores[opp.seat] == null && now >= g.startedAt + g.botRun.time * 1000) {
          g.scores = { ...g.scores, [opp.seat]: g.botRun.score };
          settleRace(g);
          changed = true;
        }
      } else {
        const r = replay(g.game, g.moves);
        if (!r.outcome && g.moves.length % 2 === opp.seat && now - g.updatedAt > (g.game === 'chess' ? 700 : 500)) {
          const m = botMove(g.game, r.s);
          if (m != null && spendClock(g, opp.seat, now)) {
            g.moves = [...g.moves, m];
            g.updatedAt = now;
            g.drawOffer = null;
            const after = replay(g.game, g.moves);
            if (after.outcome) finish(g, after.outcome.winner, after.outcome.reason);
            changed = true;
          }
        }
        // The computer takes a draw when it's behind on material, and turns it down otherwise.
        if (g.game === 'chess' && g.drawOffer != null && g.drawOffer !== opp.seat) {
          g.drawOffer = null;
          changed = true;
        }
      }
    }
    // Out of time.
    if (g.status === 'playing' && g.clockSecs && RULES[g.game]) {
      const side = g.moves.length % 2;
      if (clockLeft(g, side, now) <= 0) { finish(g, 1 - side, 'time'); changed = true; }
    }
    if (changed) save();
  };
  const settleRace = (g) => {
    if (g.scores[0] == null || g.scores[1] == null) return;
    const a = g.scores[0], b = g.scores[1];
    finish(g, a > b ? 0 : b > a ? 1 : null, 'race');
  };

  return {
    tick,
    async overview() {
      if (practice) return {};
      const now = Date.now();
      const out = {};
      for (const k of ORDER.filter(isGame)) out[k] = { waiting: 0, playing: 0, today: 0 };
      for (const g of Object.values(demoGames())) {
        const o = out[g.game];
        if (g.status === 'waiting' && g.listed && g.hostId !== state.uid) o.waiting++;
        if (g.status === 'playing') o.playing++;
        if (g.startedAt && now - g.startedAt < 86400000) o.today++;
      }
      return out;
    },
    async open(game) {
      return Object.values(demoGames()).filter((g) => g.status === 'waiting' && g.listed && g.hostId !== state.uid && (!game || g.game === game))
        .sort((a, b) => b.createdAt - a.createdAt).map((g) => ({ id: g.id, game: g.game, hostId: g.hostId, hostSeat: g.players[0].seat, createdAt: g.createdAt, clockSecs: g.clockSecs ?? null, options: g.options || {} }));
    },
    async mine() {
      if (!state.uid) return [];
      const now = Date.now();
      return Object.values(demoGames()).filter((g) => seatOf(g, state.uid) != null && (g.status !== 'done' || now - g.endedAt < 86400000) && g.result?.reason !== 'cancelled')
        .sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 30).map(view);
    },
    async room(id) { const g = store()[id]; return g ? view(g) : null; },
    async create(game, listed, seat, clock = null, level = null) {
      active();
      if (!isGame(game)) fail('Unknown game');
      if (clock != null && !CLOCKS[game]?.options.includes(clock)) fail('Pick a time for the clock');
      const now = Date.now();
      const s = seat ?? (Math.random() < 0.5 ? 0 : 1);
      if (!practice) for (const g of Object.values(store())) if (g.hostId === state.uid && g.game === game && g.status === 'waiting') finish(g, null, 'cancelled');
      const id = practice ? 'practice-' + game : localId('game');
      const g = blank(id, game, meId(), s, now, listed, practice ? null : clock, game === 'runner' ? { level: Runner.levelOf(level) } : null);
      if (practice) {
        g.players.push({ userId: BOT_ID, seat: 1 - s, joinedAt: now, lastSeen: now, bot: true });
        start(g, now);
      }
      store()[id] = g;
      save();
      return id;
    },
    async join(id) {
      active();
      const g = get(id);
      if (seatOf(g) != null) return;
      if (g.status === 'done') fail('This game is over');
      if (g.status === 'playing') fail('This game already has two players');
      const now = Date.now();
      g.players.push({ userId: meId(), seat: 1 - g.players[0].seat, joinedAt: now, lastSeen: now });
      start(g, now);
      save();
    },
    async leave(id) {
      const { g, seat } = player(id);
      if (g.status === 'waiting') finish(g, null, 'cancelled');
      else if (g.status === 'playing') finish(g, 1 - seat, 'resign');
      save();
    },
    async move(id, index, move) {
      const { g, seat } = player(id);
      if (g.status !== 'playing') fail('This game is over');
      if (index !== g.moves.length) fail('The board changed — try that again');
      if (g.moves.length % 2 !== seat) fail('It’s not your turn');
      if (!spendClock(g, seat, Date.now())) { finish(g, 1 - seat, 'time'); save(); return; }
      g.moves = [...g.moves, move];
      g.drawOffer = null;
      g.updatedAt = Date.now();
      save();
    },
    async flag(id) {
      const { g } = player(id);
      if (g.status !== 'playing' || !g.clockSecs || !RULES[g.game]) return;
      const side = g.moves.length % 2;
      if (clockLeft(g, side, Date.now()) > 0) fail('There’s still time on the clock');
      finish(g, 1 - side, 'time');
      save();
    },
    async over(id, upto, winner, reason) {
      const { g } = player(id);
      if (g.status !== 'playing' || upto !== g.moves.length) return;
      finish(g, winner, reason);
      save();
    },
    async report(id, score) {
      const { g, seat } = player(id);
      if (g.game !== 'runner' || g.status !== 'playing' || g.scores[seat] != null) return;
      if (Date.now() < g.startedAt) fail('The race hasn’t started yet');
      g.scores = { ...g.scores, [seat]: Math.max(0, Math.round(score)) };
      g.updatedAt = Date.now();
      settleRace(g);
      save();
    },
    async claim(id) {
      const { g, seat } = player(id);
      if (g.status !== 'playing') return;
      const opp = g.players.find((p) => p.seat !== seat);
      if (opp && Date.now() - opp.lastSeen < CLAIM_MS) fail('They’re still here — give them a minute');
      finish(g, seat, 'away');
      save();
    },
    async draw(id, action) {
      const { g, seat } = player(id);
      if (g.status !== 'playing' || g.game !== 'chess') return;
      if (action === 'offer') {
        if (g.drawOffer == null) g.drawOffer = seat;
        else if (g.drawOffer !== seat) finish(g, null, 'agreed');
      } else if (action === 'accept') {
        if (g.drawOffer !== 1 - seat) fail('There’s no draw offer to accept');
        finish(g, null, 'agreed');
      } else if (action === 'decline' && g.drawOffer === 1 - seat) g.drawOffer = null;
      save();
    },
    async ping(id) {
      const g = store()[id];
      const p = g && g.players.find((x) => x.userId === meId());
      if (p) { p.lastSeen = Date.now(); save(); }
    },
    async rematch(id) {
      const { g, seat } = player(id);
      if (g.status !== 'done') fail('Finish this game first');
      if (practice) {
        const nid = await this.create(g.game, false, 1 - seat, null, g.options?.level);
        return nid;
      }
      if (g.nextRoom) return g.nextRoom;
      const now = Date.now();
      const nid = localId('game');
      const n = blank(nid, g.game, state.uid, 1 - seat, now, false, g.clockSecs ?? null, g.options);
      store()[nid] = n;
      g.nextRoom = nid;
      // The demo opponent takes the new game straight away.
      const opp = g.players.find((p) => p.seat !== seat);
      if (opp && getUser(opp.userId)?.demo) {
        n.players.push({ userId: opp.userId, seat, joinedAt: now, lastSeen: now });
        start(n, now);
      }
      save();
      return nid;
    },
  };
}

function view(g) {
  return {
    ...g, moves: [...g.moves], scores: { ...g.scores }, result: g.result ? { ...g.result } : null,
    players: g.players.map((p) => ({ ...p })).sort((a, b) => a.seat - b.seat),
  };
}

const demoApi = localApi(demoGames, false);
const practiceApi = localApi(() => practiceRooms, true);
const api = REMOTE ? remoteApi : demoApi;

// ------------------------------------------------------------- actions ---
// The link to send someone. It opens a real page (games/chess/join) whose
// link preview says what it is, then goes on to the game and joins it.
export const inviteLink = (game, id) => `games/${game}/join?id=${encodeURIComponent(id)}`;

// A game invite inside a chat message is just its invite link; chats show it as a card.
const INVITE_RE = /(?:https?:\/\/([^\s/]+))?\/?\bgames\/([a-z]+)\/join\?id=([A-Za-z0-9_-]{4,64})/;
export function inviteIn(text) {
  const m = INVITE_RE.exec(String(text || ''));
  if (!m || !isGame(m[2])) return null;
  // Only links to this site (another site's link is just a link).
  if (m[1] && m[1] !== location.host && !/(^|\.)anarchytext\.com$/i.test(m[1])) return null;
  return { game: m[2], id: m[3], rest: String(text).replace(m[0], '').trim() };
}
// The games you can play with a Watch Party.
export const PARTY_GAMES = ['tictactoe', 'chess', 'walls', 'runner'];
export const validId = (id) => /^[\w-]{6,64}$/.test(id || '');

// A quick look at a game for a link card (cached for a minute).
const peeks = new Map();
export function peekGame(id) {
  const hit = peeks.get(id);
  if (hit && Date.now() - hit.at < 60000) return hit.p;
  const p = (validId(id) ? api.room(id) : Promise.resolve(null)).catch(() => null);
  peeks.set(id, { p, at: Date.now() });
  return p;
}

export async function createGame(game, { listed = true, seat = null, clock = null, level = null } = {}) {
  return api.create(game, listed, seat, clock, level);
}
export async function startPractice(game, seat = null, level = null) {
  return practiceApi.create(game, false, seat, null, level);
}

// The Games page: how busy each game is, refreshed while it's open.
export function useOverview() {
  const [data, setData] = useState(null);
  useEffect(() => {
    let alive = true;
    const load = () => api.overview().then((d) => alive && setData(d)).catch((e) => { console.warn('[games]', e); if (alive) setData((x) => x || {}); });
    load();
    const timer = setInterval(load, 30000);
    return () => { alive = false; clearInterval(timer); };
  }, []);
  return data;
}

// A game's page: open invites from others, and your own games.
export function useLobby(game) {
  const [data, setData] = useState({ open: null, mine: null });
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const [open, mine] = await Promise.all([api.open(game), api.mine()]);
        if (alive) setData({ open, mine: mine.filter((g) => !game || g.game === game) });
      } catch (e) {
        console.warn('[games]', e);
        if (alive) setData((d) => ({ open: d.open || [], mine: d.mine || [], failed: true }));
      }
    };
    load();
    const timer = setInterval(load, 10000);
    const unsub = REMOTE ? null : subscribe(load);
    return () => { alive = false; clearInterval(timer); if (unsub) unsub(); };
  }, [game, state.uid]);
  return data;
}

// One game room, kept live: realtime updates online, a ticking engine offline.
class Room {
  constructor(id, practice) {
    this.id = id;
    this.practice = practice;
    this.api = practice ? practiceApi : api;
    this.data = undefined; // undefined = loading, null = no such game
    this.error = null;
    this.fns = new Set();
    this.reported = new Set();
    this.peer = null; // the other player in Jump Race: { d, y, m, g, rot, alive, done, score, at }
  }
  get local() { return this.practice || !REMOTE; }
  get meId() { return this.practice ? PRACTICE_ME : state.uid; }
  get seat() { return this.data?.players.find((p) => p.userId === this.meId)?.seat ?? null; }
  get opponent() { const s = this.seat; return this.data?.players.find((p) => p.seat !== s && (s != null || p.seat === 1)) || null; }
  emit() { this.fns.forEach((fn) => fn()); }

  // The board after every move, worked out once per move.
  get board() {
    const d = this.data;
    if (!d || !RULES[d.game]) return null;
    if (this.cache?.key !== d.moves.length + ':' + d.id) this.cache = { key: d.moves.length + ':' + d.id, ...replay(d.game, d.moves) };
    return this.cache;
  }
  // The player to move has run out of time: say so (the database checks).
  clockCheck() {
    const d = this.data;
    if (!d || d.status !== 'playing' || !d.clockSecs || !RULES[d.game] || this.seat == null || this.sending) return;
    const side = d.moves.length % 2;
    if (clockLeft(d, side) > 0) return;
    const key = d.id + ':' + d.moves.length;
    if (this.flagged === key) return;
    this.flagged = key;
    (this.api.flag ? this.api.flag(this.id) : Promise.resolve()).catch(() => { this.flagged = null; }).finally(() => this.load());
  }
  get myTurn() {
    const d = this.data;
    return !!d && d.status === 'playing' && this.seat != null && d.moves.length % 2 === this.seat && !this.board?.outcome;
  }

  load() {
    if (this.loading) { this.again = true; return this.loading; }
    this.loading = (async () => {
      try {
        const d = await this.api.room(this.id);
        if (this.stopped) return;
        this.data = this.keepPending(d);
        this.error = null;
      } catch (e) {
        if (this.data === undefined) this.error = e;
        console.warn('[games]', e);
      } finally {
        this.loading = null;
      }
      this.settle();
      this.raceChannel();
      this.emit();
      if (this.again) { this.again = false; this.load(); }
    })();
    return this.loading;
  }

  // The rules say it's over: record it (whichever player's app gets there
  // first; recording it twice does nothing).
  settle() {
    const d = this.data;
    if (!d || d.status !== 'playing' || this.seat == null || !RULES[d.game] || this.sending) return;
    const b = this.board;
    if (!b.outcome || this.settling || Date.now() - (this.lastSettle || 0) < 2000) return;
    this.settling = true;
    this.lastSettle = Date.now();
    this.api.over(this.id, d.moves.length, b.outcome.winner, b.outcome.reason)
      .then(() => this.load()).catch(() => {}).finally(() => { this.settling = false; });
  }

  start() {
    this.load().then(() => { if (this.seat != null) this.ping(); });
    if (this.local) {
      this.ticker = setInterval(() => { this.api.tick(this.id); if (this.practice) this.load(); }, 400);
      if (!this.practice) this.unsub = subscribe(() => { if (!this.loading) this.load(); });
    } else this.listen();
    this.timer = setInterval(() => this.beat(), PING_MS);
    this.clockTimer = setInterval(() => this.clockCheck(), 500);
    this.onVisible = () => { if (document.visibilityState === 'visible') this.beat(); };
    document.addEventListener('visibilitychange', this.onVisible);
  }
  stop() {
    this.stopped = true;
    clearInterval(this.timer);
    clearInterval(this.clockTimer);
    clearInterval(this.ticker);
    document.removeEventListener('visibilitychange', this.onVisible);
    if (this.channel) R.sb.removeChannel(this.channel);
    if (this.race) R.sb.removeChannel(this.race);
    if (this.unsub) this.unsub();
    this.fns.clear();
  }
  beat() { return this.seat != null ? this.ping() : this.load(); }
  async ping() {
    try { await this.api.ping(this.id); } catch { /* the reload shows what's up */ }
    if (!this.local) await this.load();
  }

  listen() {
    const id = this.id;
    const ch = R.sb.channel(`game-${id}-${Math.random().toString(36).slice(2, 8)}`);
    ch.on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'game_rooms', filter: `id=eq.${id}` }, (p) => this.change('room', p.new));
    ch.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'game_players', filter: `room_id=eq.${id}` }, (p) => this.change('player', p.new));
    ch.on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'game_players', filter: `room_id=eq.${id}` }, (p) => this.change('player', p.new));
    ch.subscribe((status) => { if (status === 'SUBSCRIBED' && this.data) this.load(); });
    this.channel = ch;
  }
  // Jump Race: where the other runner is, a few times a second (only for drawing them).
  raceChannel() {
    if (this.race || this.local || this.stopped || this.data?.game !== 'runner') return this.race;
    const ch = R.sb.channel(`race-${this.id}`, { config: { broadcast: { self: false } } });
    ch.on('broadcast', { event: 'pos' }, ({ payload }) => {
      if (!payload || typeof payload.d !== 'number' || payload.seat === this.seat) return;
      const mode = Runner.MODES.includes(payload.m) ? payload.m : 'cube';
      this.peer = { d: payload.d, y: Number(payload.y) || 0, m: mode, g: payload.g === -1 ? -1 : 1, rot: Number(payload.rot) || 0, alive: payload.alive !== false, done: !!payload.done, score: Number(payload.score) || 0, at: Date.now() };
    });
    ch.subscribe();
    this.race = ch;
    return ch;
  }
  // While a move is on its way, an older copy of the room shouldn't take it back.
  keepPending(d) {
    const cur = this.data;
    if (!this.sending || !d || !cur || d.status !== 'playing' || d.moves.length >= cur.moves.length) return d;
    return { ...d, moves: cur.moves, drawOffer: null };
  }
  change(kind, row) {
    const d = this.data;
    if (!d || !row) return;
    if (kind === 'room') {
      if (row.id !== this.id) return;
      this.data = this.keepPending(toRoom(row, d.players));
    } else {
      if (row.room_id !== this.id) return;
      const p = toPlayer(row);
      this.data = { ...d, players: [...d.players.filter((x) => x.userId !== p.userId), p].sort((a, b) => a.seat - b.seat) };
      if (!getUser(p.userId)) ensureProfiles([p.userId]).then((got) => got && this.emit()).catch(() => {});
    }
    this.settle();
    this.emit();
  }

  async act(fn) {
    try { return await fn(); } finally { await this.load(); }
  }
  join() { return this.act(() => this.api.join(this.id)); }
  leave() { return this.act(() => this.api.leave(this.id)); }
  claim() { return this.act(() => this.api.claim(this.id)); }
  draw(action) { return this.act(() => this.api.draw(this.id, action)); }
  report(score) { return this.act(() => this.api.report(this.id, score)); }
  rematch() { return this.api.rematch(this.id); }

  // A move: shown straight away, then confirmed by the database.
  async move(m) {
    const d = this.data;
    const b = this.board;
    if (!d || !b || !this.myTurn || this.sending) return;
    if (!legal(d.game, b.s, m)) throw new ActionError('That move isn’t allowed');
    const index = d.moves.length;
    const now = serverNow();
    const clocks = d.clockSecs && d.turnAt ? d.clocks.map((c, i) => (i === this.seat ? Math.max(0, c - (now - d.turnAt)) : c)) : d.clocks;
    this.data = { ...d, moves: [...d.moves, m], drawOffer: null, clocks, turnAt: d.clockSecs ? now : d.turnAt };
    this.sending = true;
    this.emit();
    try {
      await this.api.move(this.id, index, m);
    } catch (e) {
      this.sending = false;
      await this.load();
      throw e;
    }
    this.sending = false;
    this.lastSettle = 0;
    if (this.local) await this.load();
    else this.settle();
  }

  // Jump Race: tell the other player where you are.
  sendPos(pos) {
    const ch = this.raceChannel();
    if (!ch || this.seat == null) return;
    ch.send({ type: 'broadcast', event: 'pos', payload: { ...pos, seat: this.seat } }).catch(() => {});
  }
}

export function useGameRoom(id, { practice = false } = {}) {
  const [room] = useState(() => new Room(id, practice));
  const [, force] = useReducer((x) => x + 1, 0);
  useEffect(() => {
    room.fns.add(force);
    room.start();
    return () => room.stop();
  }, []);
  return room;
}
