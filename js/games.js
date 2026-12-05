// Games: the catalog, game rooms and invites.
//
// A game room is two seats and a list of moves. Online, the database keeps
// the turn order honest and every player's app replays the moves with the
// game's rules (see games/*.js): when the rules say the game is over, the
// first app to notice records the result. The offline demo runs the same
// rules in the browser, with demo people as opponents, and "Play the
// computer" works anywhere without an account.
//
// Seat 0 moves first (white in chess, X in tic-tac-toe). In Zoomies both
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
  watch: { id: 'watch', name: 'Popcorn', icon: 'tv', blurb: 'Watch and listen together, in sync.', href: 'games/watch' },
  surf: { id: 'surf', name: 'Wander', icon: 'globe', blurb: 'A Wikipedia race together: one click each, fewest clicks wins.', href: 'games/surf' },
  chess: { id: 'chess', name: 'Gambit', icon: 'chess', blurb: 'Chess, head to head. Checkmate the other king.', href: 'games/chess', seats: ['White', 'Black'] },
  runner: { id: 'runner', name: 'Zoomies', icon: 'runner', blurb: 'Jump, fly and flip through the same course. Whoever gets farther wins.', href: 'games/runner' },
  walls: { id: 'walls', name: 'Blockade', icon: 'walls', blurb: 'Get your pawn across first. Walls slow the other one down.', href: 'games/walls', seats: ['Goes first', 'Goes second'] },
  dub: { id: 'dub', name: 'Overdub', icon: 'mic', blurb: 'Dub a scene with your own voice. Solo, or pass the mic around.', href: 'games/dub' },
  tictactoe: { id: 'tictactoe', name: 'Trio', icon: 'hash', blurb: 'Tic-tac-toe, fast. Three in a row wins.', href: 'games/tictactoe', seats: ['X', 'O'] },
};
export const ORDER = ['watch', 'surf', 'dub', 'chess', 'runner', 'walls', 'tictactoe'];
// Clock choices (seconds per player; null = no clock) and the usual pick.
export const CLOCKS = {
  chess: { options: [null, 60, 180, 300, 600], pick: 300 },
  walls: { options: [null, 60, 120, 300], pick: 120 },
  tictactoe: { options: [null, 15, 30, 60], pick: 30 },
};
// Rooms to hang out in, rather than two-player games.
export const ROOMS = new Set(['watch', 'surf', 'dub']);
export const BOARD_GAMES = ['tictactoe', 'chess', 'walls'];
export const isGame = (id) => !!GAMES[id] && !ROOMS.has(id);
const RULES = { tictactoe: TicTacToe, chess: Chess, walls: Walls };

// Suggested games get a gold border: Watch Party always, plus whatever is
// busiest right now (Zoomies when nothing is).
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

// Seeded random numbers, so the computer's Zoomies run is the same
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
export function botRun(seed, level, salt = 0) {
  const c = Runner.course(seed, level);
  const r = Runner.runner();
  const rand = seeded(salt ? (seed ^ Math.imul(salt, 0x9e3779b1)) | 0 : seed);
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
  tableId: r.table_id || null,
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
    const rows = await q(R.sb.rpc('games_overview2'));
    return Object.fromEntries(rows.map((r) => [r.game, { waiting: r.waiting, playing: r.playing, today: r.today }]));
  },
  async open(game) {
    const rows = await q(R.sb.rpc('open_games_timed', { p_game: game || null }));
    await ensureProfiles(rows.map((r) => r.host_id)).catch(() => {});
    // Their options (Zoomies difficulty), straight from the games.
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
    // The computer, and demo people, play their own seats (at a table, two demo people can play each other).
    const bots = g.players.filter((p) => p.bot || (!practice && getUser(p.userId)?.demo));
    const human = g.players.some((p) => !bots.includes(p));
    if (g.status === 'playing' && bots.length) {
      if (g.game === 'runner') {
        g.botRuns = g.botRuns || {};
        for (const p of bots) {
          if (g.scores[p.seat] != null) continue;
          const run = g.botRuns[p.seat] || (g.botRuns[p.seat] = botRun(g.seed, levelOf(g), human ? 0 : p.seat + 1));
          if (now >= g.startedAt + run.time * 1000) {
            g.scores = { ...g.scores, [p.seat]: run.score };
            settleRace(g);
            changed = true;
          }
        }
      } else {
        const r = replay(g.game, g.moves);
        const side = g.moves.length % 2;
        const mover = g.players.find((p) => p.seat === side);
        if (!r.outcome && mover && bots.includes(mover) && now - g.updatedAt > (g.game === 'chess' ? 700 : 500)) {
          const m = botMove(g.game, r.s);
          if (m != null && spendClock(g, side, now)) {
            g.moves = [...g.moves, m];
            g.updatedAt = now;
            g.drawOffer = null;
            const after = replay(g.game, g.moves);
            if (after.outcome) finish(g, after.outcome.winner, after.outcome.reason);
            changed = true;
          }
        }
        // The computer turns down draw offers.
        if (g.game === 'chess' && g.drawOffer != null && bots.some((p) => p.seat === 1 - g.drawOffer)) {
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
    // A match at a table: a game that starts straight away, between a and b.
    startMatch(t, a, b) {
      const now = Date.now();
      const s = Math.random() < 0.5 ? 0 : 1;
      const id = localId('game');
      const g = blank(id, t.game, a, s, now, false, t.clockSecs ?? null, t.options);
      g.tableId = t.id;
      g.players.push({ userId: b, seat: 1 - s, joinedAt: now, lastSeen: now });
      start(g, now);
      store()[id] = g;
      return id;
    },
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
const INVITE_RE = /(?:https?:\/\/([^\s/]+))?\/?\bgames\/([a-z]+)\/join\?(id|table)=([A-Za-z0-9_-]{4,64})/;
export function inviteIn(text) {
  const m = INVITE_RE.exec(String(text || ''));
  if (!m || !isGame(m[2])) return null;
  // Only links to this site (another site's link is just a link).
  if (m[1] && m[1] !== location.host && !/(^|\.)anarchytext\.com$/i.test(m[1])) return null;
  return { game: m[2], id: m[4], table: m[3] === 'table', rest: String(text).replace(m[0], '').trim() };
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
  const [data, setData] = useState({ open: null, mine: null, tables: null, myTables: null });
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const [open, mine, tables, myTabs] = await Promise.all([api.open(game), api.mine(), tableApi.open(game).catch(() => []), tableApi.mine().catch(() => [])]);
        const mineTables = myTabs.filter((x) => !game || x.game === game);
        const myIds = new Set(mineTables.map((x) => x.id));
        // Matches at tables show as their table, not one by one.
        if (alive) setData({ open, mine: mine.filter((g) => (!game || g.game === game) && !g.tableId), tables: tables.filter((x) => !myIds.has(x.id)), myTables: mineTables });
      } catch (e) {
        console.warn('[games]', e);
        if (alive) setData((d) => ({ open: d.open || [], mine: d.mine || [], tables: d.tables || [], myTables: d.myTables || [], failed: true }));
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
    this.peer = null; // the other player in Zoomies: { d, y, m, g, rot, alive, done, score, at }
    this.peers = {}; // both players, by seat (for people watching)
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
  // Zoomies: where the other runner is, a few times a second (only for drawing them).
  raceChannel() {
    if (this.race || this.local || this.stopped || this.data?.game !== 'runner') return this.race;
    const ch = R.sb.channel(`race-${this.id}`, { config: { broadcast: { self: false } } });
    ch.on('broadcast', { event: 'pos' }, ({ payload }) => {
      if (!payload || typeof payload.d !== 'number' || (payload.seat !== 0 && payload.seat !== 1) || payload.seat === this.seat) return;
      const mode = Runner.MODES.includes(payload.m) ? payload.m : 'cube';
      const p = { d: payload.d, y: Number(payload.y) || 0, m: mode, g: payload.g === -1 ? -1 : 1, rot: Number(payload.rot) || 0, alive: payload.alive !== false, done: !!payload.done, score: Number(payload.score) || 0, at: Date.now() };
      this.peers[payload.seat] = p; // watchers see both players
      if (this.seat != null) this.peer = p;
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

  // Zoomies: tell the other player where you are.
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

// --------------------------------------------------------------- tables ---
// A table keeps a group together round after round. The two at the front of
// the line play a match (an ordinary game room); everyone else waits and
// watches. When a match ends the line moves (the winner stays on, or
// everyone takes turns) and, after a moment, the next match starts.
export const NEXT_ROUND_MS = 6000; // how long a result stays up before the next round
export const MAX_AT_TABLE = 16;
export const tablePath = (game, id) => `games/${game}/table/${id}`;
export const tableInviteLink = (game, id) => `games/${game}/join?table=${encodeURIComponent(id)}`;

const toTableMember = (m) => ({ userId: m.user_id, joinedAt: ts(m.joined_at), queuedAt: ts(m.queued_at), lastSeen: ts(m.last_seen), wins: m.wins || 0, played: m.played || 0 });
const toTable = (t, members) => ({
  id: t.id, game: t.game, hostId: t.host_id, listed: t.listed, clockSecs: t.clock_secs ?? null, options: t.options || {}, rotation: t.rotation || 'winner',
  roomId: t.room_id || null, round: t.round || 0, createdAt: ts(t.created_at), updatedAt: ts(t.updated_at), endedAt: ts(t.ended_at),
  members: members.map(toTableMember),
});

// The line, for showing it: who's playing now, who's next (in order), who's away.
export function tableLine(t, room, now = serverNow()) {
  const playing = room && room.status !== 'done' && room.tableId === t.id ? room.players.map((p) => p.userId) : [];
  const order = [...t.members].sort((a, b) => a.queuedAt - b.queuedAt || a.joinedAt - b.joinedAt);
  const here = (m) => now - m.lastSeen < ONLINE_MS;
  return {
    playing: playing.map((id) => order.find((m) => m.userId === id)).filter(Boolean),
    waiting: order.filter((m) => !playing.includes(m.userId) && here(m)),
    away: order.filter((m) => !playing.includes(m.userId) && !here(m)),
  };
}

const remoteTables = {
  create: (game, o) => rpc('table_create', { p_game: game, p_listed: o.listed !== false, p_clock: o.clock ?? null, p_level: game === 'runner' ? (o.level || 'normal') : null, p_rotation: o.rotation || 'winner' }),
  async get(id) {
    if (!UUID.test(id)) return null;
    const [t, ms] = await Promise.all([
      q(R.sb.from('game_tables').select('*').eq('id', id).maybeSingle()),
      q(R.sb.from('game_table_members').select('*').eq('table_id', id)),
    ]);
    if (!t) return null;
    await ensureProfiles([t.host_id, ...ms.map((m) => m.user_id)]).catch(() => {});
    return toTable(t, ms);
  },
  async join(id) { const t0 = Date.now(); syncClock(await rpc('table_join', { p_table: id }), t0); },
  leave: (id) => rpc('table_leave', { p_table: id }),
  async ping(id) { const t0 = Date.now(); syncClock(await q(R.sb.rpc('table_ping', { p_table: id })), t0); },
  next: (id) => rpc('table_next', { p_table: id }),
  async open(game) {
    const rows = await q(R.sb.rpc('open_tables', { p_game: game || null }));
    await ensureProfiles(rows.map((r) => r.host_id)).catch(() => {});
    return rows.map((r) => ({ id: r.id, game: r.game, hostId: r.host_id, people: r.people, playing: r.playing, clockSecs: r.clock_secs ?? null, options: r.options || {}, rotation: r.rotation, createdAt: ts(r.created_at) }));
  },
  async mine() {
    if (!state.uid) return [];
    const rows = await q(R.sb.rpc('my_tables'));
    return rows.map((r) => ({ id: r.id, game: r.game, hostId: r.host_id, updatedAt: ts(r.updated_at), round: r.round || 0 }));
  },
};

// Demo: tables kept in this browser. Two demo people sit down after you, so
// there's a line; demo people play their own matches (you can watch them).
function demoTables() {
  if (!state.db.tables) state.db.tables = {};
  return state.db.tables;
}
const DEMO_SITTERS = [2500, 7000]; // when demo people sit down at your table (ms after it opens)
const localTables = {
  async create(game, o) {
    const u = me();
    if (!u) fail('Log in first');
    if (isBanned(u)) fail('You can’t do that while you’re banned');
    if (!isGame(game)) fail('Unknown game');
    if (o.clock != null && !CLOCKS[game]?.options.includes(o.clock)) fail('Pick a time for the clock');
    const now = Date.now();
    const id = localId('table');
    demoTables()[id] = {
      id, game, hostId: u.id, listed: o.listed !== false, clockSecs: o.clock ?? null, options: game === 'runner' ? { level: Runner.levelOf(o.level) } : {},
      rotation: o.rotation === 'turns' ? 'turns' : 'winner', roomId: null, round: 0, createdAt: now, updatedAt: now, endedAt: null, settled: null,
      members: [{ userId: u.id, joinedAt: now, queuedAt: now, lastSeen: now, wins: 0, played: 0 }],
    };
    commit();
    return id;
  },
  async get(id) {
    const t = demoTables()[id];
    return t ? { ...t, options: { ...t.options }, members: t.members.map((m) => ({ ...m })) } : null;
  },
  async join(id) {
    const u = me();
    if (!u) fail('Log in first');
    if (isBanned(u)) fail('You can’t do that while you’re banned');
    const t = demoTables()[id] || fail('That game doesn’t exist');
    if (t.endedAt) fail('This game is over');
    const now = Date.now();
    const m = t.members.find((x) => x.userId === u.id);
    if (m) m.lastSeen = now;
    else {
      if (t.members.length >= MAX_AT_TABLE) fail('This table is full');
      t.members.push({ userId: u.id, joinedAt: now, queuedAt: now, lastSeen: now, wins: 0, played: 0 });
    }
    t.updatedAt = now;
    tableAdvance(t);
    commit();
  },
  async leave(id) {
    const t = demoTables()[id];
    if (!t || !state.uid) return;
    const g = t.roomId && demoGames()[t.roomId];
    if (g && g.status === 'playing' && g.players.some((p) => p.userId === state.uid)) await demoApi.leave(t.roomId);
    tableSettle(t);
    t.members = t.members.filter((m) => m.userId !== state.uid);
    if (!t.members.some((m) => !getUser(m.userId)?.demo)) t.endedAt = Date.now(); // only demo people left
    else if (t.hostId === state.uid) t.hostId = [...t.members].sort((a, b) => a.joinedAt - b.joinedAt)[0].userId;
    t.updatedAt = Date.now();
    commit();
  },
  async ping(id) {
    const t = demoTables()[id];
    const m = t && t.members.find((x) => x.userId === state.uid);
    if (m) { m.lastSeen = Date.now(); tableAdvance(t); commit(); }
  },
  async next(id) {
    const t = demoTables()[id];
    if (!t) return null;
    tableAdvance(t);
    commit();
    return t.roomId;
  },
  async open(game) {
    return Object.values(demoTables()).filter((t) => !t.endedAt && t.listed && (!game || t.game === game) && !t.members.some((m) => m.userId === state.uid))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((t) => ({ id: t.id, game: t.game, hostId: t.hostId, people: t.members.length, playing: !!(t.roomId && demoGames()[t.roomId]?.status === 'playing'), clockSecs: t.clockSecs, options: t.options, rotation: t.rotation, createdAt: t.createdAt }));
  },
  async mine() {
    return Object.values(demoTables()).filter((t) => !t.endedAt && t.members.some((m) => m.userId === state.uid))
      .sort((a, b) => b.updatedAt - a.updatedAt).map((t) => ({ id: t.id, game: t.game, hostId: t.hostId, updatedAt: t.updatedAt, round: t.round }));
  },
  // Demo people sit down and stay; the line moves when a match ends.
  tick(id) {
    const t = demoTables()[id];
    if (!t || t.endedAt) return;
    const now = Date.now();
    let changed = false;
    const demoIn = t.members.filter((m) => getUser(m.userId)?.demo);
    if (t.hostId === state.uid && demoIn.length < DEMO_SITTERS.length && now - t.createdAt > DEMO_SITTERS[demoIn.length]) {
      const used = new Set(t.members.map((m) => m.userId));
      const who = DEMO_PEOPLE.find((u) => getUser(u) && !used.has(u));
      if (who) { t.members.push({ userId: who, joinedAt: now, queuedAt: now, lastSeen: now, wins: 0, played: 0 }); changed = true; }
    }
    for (const m of t.members) if (getUser(m.userId)?.demo) m.lastSeen = now;
    const g = t.roomId && demoGames()[t.roomId];
    if (g) demoApi.tick(g.id);
    if (tableSettle(t)) changed = true;
    if (tableAdvance(t)) changed = true;
    if (changed) commit();
  },
};
// A match at the table just ended: count it, and move the line (as the database does).
function tableSettle(t) {
  const g = t.roomId && demoGames()[t.roomId];
  if (!g || g.status !== 'done' || t.settled === g.id) return false;
  t.settled = g.id;
  const at = (seat) => g.players.find((p) => p.seat === seat)?.userId;
  const mem = (uid) => t.members.find((m) => m.userId === uid);
  for (const p of g.players) { const m = mem(p.userId); if (m) m.played++; }
  const w = g.result?.winner != null ? at(g.result.winner) : null;
  const l = g.result?.winner != null ? at(1 - g.result.winner) : null;
  if (w && mem(w)) mem(w).wins++;
  const now = Date.now();
  if (w && t.rotation === 'winner') { if (mem(l)) mem(l).queuedAt = now; }
  else { const a = mem(w || at(0)), b = mem(l || at(1)); if (a) a.queuedAt = now; if (b) b.queuedAt = now + 1; }
  t.updatedAt = now;
  return true;
}
// Starts the next match when the table is ready (as the database does).
function tableAdvance(t) {
  if (t.endedAt) return false;
  tableSettle(t);
  const now = Date.now();
  const g = t.roomId && demoGames()[t.roomId];
  if (g && (g.status !== 'done' || now - g.endedAt < 5000)) return false;
  const line = [...t.members].filter((m) => now - m.lastSeen < ONLINE_MS).sort((a, b) => a.queuedAt - b.queuedAt || a.joinedAt - b.joinedAt);
  if (line.length < 2) return false;
  t.roomId = demoApi.startMatch(t, line[0].userId, line[1].userId);
  t.round++;
  t.updatedAt = now;
  return true;
}
const tableApi = REMOTE ? remoteTables : localTables;

export async function createTable(game, { listed = true, clock = null, level = null, rotation = 'winner' } = {}) {
  return tableApi.create(game, { listed, clock, level, rotation });
}
export const openTables = (game) => tableApi.open(game).catch((e) => { console.warn('[games]', e); return []; });
export const myTables = () => tableApi.mine().catch(() => []);

// One table, kept live.
class Table {
  constructor(id) {
    this.id = id;
    this.data = undefined; // undefined = loading, null = no such table
    this.error = null;
    this.fns = new Set();
  }
  get me() { return this.data?.members.find((m) => m.userId === state.uid) || null; }
  emit() { this.fns.forEach((fn) => fn()); }
  load() {
    if (this.loading) { this.again = true; return this.loading; }
    this.loading = (async () => {
      try {
        const d = await tableApi.get(this.id);
        if (this.stopped) return;
        this.data = d;
        this.error = null;
      } catch (e) {
        if (this.data === undefined) this.error = e;
        console.warn('[games]', e);
      } finally { this.loading = null; }
      this.emit();
      if (this.again) { this.again = false; this.load(); }
    })();
    return this.loading;
  }
  start() {
    this.load().then(() => { if (this.me) this.ping(); });
    if (!REMOTE) {
      this.ticker = setInterval(() => { localTables.tick(this.id); }, 700);
      this.unsub = subscribe(() => { if (!this.loading) this.load(); });
    } else this.listen();
    this.timer = setInterval(() => (this.me ? this.ping() : this.load()), PING_MS);
    this.onVisible = () => { if (document.visibilityState === 'visible') (this.me ? this.ping() : this.load()); };
    document.addEventListener('visibilitychange', this.onVisible);
  }
  stop() {
    this.stopped = true;
    clearInterval(this.timer);
    clearInterval(this.ticker);
    document.removeEventListener('visibilitychange', this.onVisible);
    if (this.channel) R.sb.removeChannel(this.channel);
    if (this.unsub) this.unsub();
    this.fns.clear();
  }
  async ping() {
    try { await tableApi.ping(this.id); } catch { /* the reload shows what's up */ }
    if (REMOTE) await this.load();
  }
  // Live: the table itself, and people sitting down, getting up and checking in.
  listen() {
    const id = this.id;
    const ch = R.sb.channel(`table-${id}-${Math.random().toString(36).slice(2, 8)}`);
    ch.on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'game_tables', filter: `id=eq.${id}` }, (p) => {
      if (!this.data || !p.new) return;
      this.data = { ...toTable(p.new, []), members: this.data.members };
      this.emit();
    });
    const member = (p) => {
      if (!this.data) return;
      if (p.eventType === 'DELETE') {
        if (p.old?.table_id !== id) return;
        this.data = { ...this.data, members: this.data.members.filter((m) => m.userId !== p.old.user_id) };
      } else {
        const m = toTableMember(p.new);
        if (!getUser(m.userId)) ensureProfiles([m.userId]).then(() => this.emit()).catch(() => {});
        this.data = { ...this.data, members: [...this.data.members.filter((x) => x.userId !== m.userId), m] };
      }
      this.emit();
    };
    ch.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'game_table_members', filter: `table_id=eq.${id}` }, member);
    ch.on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'game_table_members', filter: `table_id=eq.${id}` }, member);
    ch.on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'game_table_members' }, member);
    ch.subscribe((status) => { if (status === 'SUBSCRIBED' && this.data) this.load(); });
    this.channel = ch;
  }
  async act(fn) { const r = await fn(); await this.load(); return r; }
  join() { return this.act(() => tableApi.join(this.id)); }
  leave() { return this.act(() => tableApi.leave(this.id)); }
  next() { return this.act(() => tableApi.next(this.id)); }
}

export function useTable(id) {
  const [table] = useState(() => new Table(id));
  const [, force] = useReducer((x) => x + 1, 0);
  useEffect(() => {
    table.fns.add(force);
    table.start();
    return () => table.stop();
  }, []);
  return table;
}

// A quick look at a table for a link card (cached for a minute).
const tablePeeks = new Map();
export function peekTable(id) {
  const hit = tablePeeks.get(id);
  if (hit && Date.now() - hit.at < 60000) return hit.p;
  const p = (validId(id) ? tableApi.get(id) : Promise.resolve(null)).catch(() => null);
  tablePeeks.set(id, { p, at: Date.now() });
  return p;
}
