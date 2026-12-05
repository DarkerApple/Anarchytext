// Games pages: the Games list (Watch Party and the two-player games), each
import { VoiceButton } from '../components/Voice.js';
// game's page (start a game, open invites, your games, play the computer),
// and a game room.
import { html, raw, t, tx, useState, useEffect, useRef } from '../lib.js';
import { Icon } from '../icons.js';
import { PageHeader, Empty, Avatar, Segmented, Toggle, Spinner, Time, cx } from '../components/common.js';
import { TicTacToeBoard, ChessBoard, ChessMoves, WallsBoard, RaceTrack } from '../components/GameBoards.js';
import { useStore, me, getUser, state } from '../store.js';
import { navigate, useRoute, setQuery } from '../router.js';
import { openMenu, confirmDialog, toast, errorToast, shareLink } from '../ui.js';
import { copyText, siteUrl } from '../utils.js';
import { useTitle } from './util.js';
import { useLiveParties } from '../party.js';
import { useLiveSurfs } from '../surf.js';
import { useChat } from '../chat.js';
import { ChatButton, ChatPanel, useSideChat } from '../components/Chat.js';
import {
  GAMES, ORDER, isGame, suggested, useOverview, useLobby, useGameRoom, createGame, startPractice, playerAt, isOnline,
  seatName, resultFor, serverNow, CLAIM_MS, PRACTICE_ME, inviteLink, CLOCKS, clockLeft, levelOf,
  createTable, useTable, tableLine, tablePath, tableInviteLink, NEXT_ROUND_MS,
} from '../games.js';
import * as Runner from '../games/runner.js';

const name = (g) => t(GAMES[g].name);
// Zoomies: how far along the course a run got, as a percentage.
const lengths = new Map();
function pct(d, score) {
  const key = d.seed + ':' + levelOf(d);
  if (!lengths.has(key)) lengths.set(key, Runner.course(d.seed, levelOf(d)).length);
  return Math.min(100, Math.floor((score * 10 / lengths.get(key)) * 100)) + '%';
}
const runLabel = (d, score) => (pct(d, score) === '100%' ? t('Finished') : t('Got {n}', { n: pct(d, score) }));
const clockLabel = (secs) => (!secs ? t('Off') : secs < 60 ? t('{n} sec', { n: secs }) : t('{n} min', { n: secs / 60 }));
const fmtClock = (ms) => {
  const s = Math.max(0, ms) / 1000;
  if (s < 10) return '0:0' + s.toFixed(1);
  const whole = Math.ceil(s);
  return Math.floor(whole / 60) + ':' + String(whole % 60).padStart(2, '0');
};
const roomPath = (game, id) => `games/${game}/${id}`;
const loginHref = (next) => 'login?next=' + encodeURIComponent(next);

// ------------------------------------------------------------- the list ---
export function GamesHub() {
  useTitle('Games');
  useStore();
  const overview = useOverview();
  const parties = useLiveParties();
  const surfs = useLiveSurfs();
  const { mine, myTables } = useLobby(null);
  const picks = suggested(overview);
  const active = (mine || []).filter((g) => g.status !== 'done');
  return html`<div class="games-hub">
    <${PageHeader} title="Games" sub="Play and hang out with people here"/>
    <div class="settings-body stack">
      <div class="games-grid">
        ${ORDER.map((id) => html`<${GameCard} key=${id} id=${id} suggested=${picks.has(id)}
          note=${id === 'watch' ? partyNote(parties) : id === 'surf' ? surfNote(surfs) : id === 'dub' ? t('Drop in a pack and start dubbing') : gameNote(overview?.[id])}/>`)}
      </div>
      ${parties.mine ? html`<a class="card pad party-back" href=${'games/watch/' + parties.mine.id}>
        <span class="party-back-icon"><${Icon} name="tv" size=${22}/></span>
        <span class="party-back-text"><span class="muted small-text">You’re in a party</span><strong>${raw(parties.mine.name)}</strong></span>
        <span class="btn btn-primary btn-sm">Go back</span>
      </a>` : null}
      ${active.length || myTables?.length ? html`<section class="card">
        <h2 class="card-title pad-x games-card-head">Your games</h2>
        <div class="games-rows">${(myTables || []).map((x) => html`<${MyTableRow} key=${x.id} x=${x}/>`)}${active.map((g) => html`<${MyGameRow} key=${g.id} g=${g} showGame/>`)}</div>
      </section>` : null}
    </div>
  </div>`;
}

function partyNote(p) {
  if (!p.list) return null;
  return p.list.length ? t('{n} live now', { n: p.list.length }) : t('Start one and share the link');
}
function surfNote(s) {
  if (!s.list) return null;
  if (!s.list.length) return t('Open a room and share the link');
  return s.list.length === 1 ? t('1 room on now') : t('{n} rooms on now', { n: s.list.length });
}
function gameNote(o) {
  if (!o) return null;
  if (o.waiting) return t('{n} waiting for a player', { n: o.waiting });
  if (o.playing) return t('{n} playing now', { n: o.playing });
  if (o.today) return t('{n} played today', { n: o.today });
  return t('Play a friend or the computer');
}

function GameCard({ id, suggested: picked, note }) {
  const g = GAMES[id];
  return html`<a class=${cx('game-card', picked && 'suggested')} href=${g.href}>
    <span class="game-card-top">
      <span class="game-card-icon"><${Icon} name=${g.icon} size=${24}/></span>
      ${picked ? html`<span class="game-card-tag"><${Icon} name="star" size=${12}/> Suggested</span>` : null}
    </span>
    <strong class="game-card-name">${t(g.name)}</strong>
    <span class="game-card-blurb">${t(g.blurb)}</span>
    <span class="game-card-note">${note || ' '}</span>
  </a>`;
}

// What a game in your list is up to, for you.
function myGameState(g) {
  const seat = g.players.find((p) => p.userId === state.uid)?.seat;
  if (g.status === 'waiting') return t('Waiting for someone to join');
  if (g.status === 'done') return { won: t('You won'), lost: t('You lost'), draw: t('It’s a draw') }[resultFor(g, seat)] || t('Game over');
  if (g.game === 'runner') return t('Racing');
  return g.moves.length % 2 === seat ? t('Your turn') : t('Their turn');
}

function MyGameRow({ g, showGame }) {
  const seat = g.players.find((p) => p.userId === state.uid)?.seat;
  const opp = g.players.find((p) => p.seat !== seat);
  const u = opp && getUser(opp.userId);
  const yourTurn = g.status === 'playing' && g.game !== 'runner' && g.moves.length % 2 === seat;
  return html`<a class="games-row" href=${roomPath(g.game, g.id)}>
    <span class="games-row-icon"><${Icon} name=${GAMES[g.game].icon} size=${20}/></span>
    <span class="games-row-main">
      <strong>${showGame ? name(g.game) : u ? raw('@' + u.handle) : t('Waiting for someone to join')}</strong>
      <span class="muted small-text">${showGame && u ? html`${raw('@' + u.handle)}<span class="dot">·</span>` : null}<span class=${cx(yourTurn && 'games-yours')}>${myGameState(g)}</span></span>
    </span>
    <${Icon} name="chevronRight" size=${18}/>
  </a>`;
}

// ------------------------------------------------------------ a game page ---
const HOW = {
  chess: 'Standard chess, with castling, en passant and promotion. The game ends on checkmate or stalemate, when the same position comes up three times, after 50 moves each without a capture or pawn move, or when neither side has enough pieces left to win.',
  runner: 'You both play the same course at the same time. Tap or hold to jump over spikes and blocks. Portals turn you into a ship, a ball, a UFO or a wave, and some flip you upside down or speed you up. The course is made new each game. Whoever gets farther wins.',
  walls: 'Get your pawn to the far side first. On your turn, move one square or put down a wall in the other pawn’s way. Walls are two squares long, can’t cross, and can never shut anyone in completely. Face to face, you can jump over the other pawn. You each get 10 walls.',
  tictactoe: 'Take turns putting your mark in an empty square. Three in a row, across, down or corner to corner, wins. X goes first.',
};

function OpenTableRow({ o, game }) {
  const u = getUser(o.hostId);
  return html`<div class="games-row">
    ${u ? html`<${Avatar} user=${u} size=${36}/>` : html`<span class="games-row-icon"><${Icon} name="user" size=${18}/></span>`}
    <span class="games-row-main">
      <strong>${u ? raw('@' + u.handle) : t('Someone')}</strong>
      <span class="muted small-text">${t(o.people === 1 ? '1 person here' : '{n} people here', { n: o.people })}<span class="dot">·</span>${o.playing ? t('Playing now') : t('Waiting for a player')}${game === 'runner' ? html`<span class="dot">·</span>${t(Runner.LEVEL_NAMES[Runner.levelOf(o.options?.level)])}` : null}${o.clockSecs ? html`<span class="dot">·</span><span class="game-row-clock"><${Icon} name="clock" size=${12}/> ${clockLabel(o.clockSecs)}</span>` : null}</span>
    </span>
    <a class="btn btn-primary btn-sm" href=${tablePath(game, o.id) + '?join=1'}>${o.playing ? t('Line up') : t('Join')}</a>
  </div>`;
}

function MyTableRow({ x }) {
  return html`<a class="games-row" href=${tablePath(x.game, x.id)}>
    <span class="games-row-icon"><${Icon} name=${GAMES[x.game].icon} size=${20}/></span>
    <span class="games-row-main"><strong>${name(x.game)}</strong><span class="muted small-text">${x.round ? t('Round {n}', { n: x.round }) : t('Waiting for players')}</span></span>
    <${Icon} name="chevronRight" size=${18}/>
  </a>`;
}

export function GameLobby({ game }) {
  useTitle(GAMES[game].name);
  useStore();
  const { open, mine, tables, myTables } = useLobby(game);
  const u = me();
  const route = useRoute();
  return html`<div class="games-lobby">
    <${PageHeader} title=${name(game)} sub=${t(GAMES[game].blurb)} backTo="games"/>
    <div class="settings-body stack">
      ${u ? html`<${NewGame} game=${game}/>` : html`<section class="card pad games-new">
        <h2 class="card-title"><${Icon} name=${GAMES[game].icon} size=${20}/> Play ${name(game)}</h2>
        <p class="muted">Log in to play people here. You can play the computer without an account.</p>
        <div class="row-gap">
          <a class="btn btn-primary" href=${loginHref(route.href)}>Log in</a>
          <a class="btn btn-outline" href=${`games/${game}/practice`}><${Icon} name="bot" size=${16}/> Play the computer</a>
        </div>
      </section>`}

      <section class="card">
        <h2 class="card-title pad-x games-card-head">Open games</h2>
        ${open === null ? html`<div class="center pad"><${Spinner}/></div>`
          : open.length || tables?.length ? html`<div class="games-rows">${(tables || []).map((o) => html`<${OpenTableRow} key=${o.id} o=${o} game=${game}/>`)}${open.map((o) => html`<${OpenRow} key=${o.id} o=${o} game=${game}/>`)}</div>`
          : html`<p class="muted small-text pad-x pad-b">Nobody’s waiting right now. Start a game and send someone the link.</p>`}
      </section>

      ${(mine && mine.length) || (myTables && myTables.length) ? html`<section class="card">
        <h2 class="card-title pad-x games-card-head">Your games</h2>
        <div class="games-rows">${(myTables || []).map((x) => html`<${MyTableRow} key=${x.id} x=${x}/>`)}${(mine || []).map((g) => html`<${MyGameRow} key=${g.id} g=${g}/>`)}</div>
      </section>` : null}

      <section class="card pad games-how">
        <h2 class="card-title">How to play</h2>
        <p>${t(HOW[game])}</p>
        <p class="muted small-text">If the other player is away for a minute, you can claim the win.</p>
      </section>
    </div>
  </div>`;
}

function seatOptions(game) {
  const seats = GAMES[game].seats;
  if (!seats) return null;
  return [{ value: 'r', label: 'Random', icon: 'shuffle' }, { value: '0', label: seats[0] }, { value: '1', label: seats[1] }];
}

const LEVEL_OPTIONS = Object.keys(Runner.LEVELS).map((v) => ({ value: v, label: Runner.LEVEL_NAMES[v] }));
const LEVEL_HINTS = {
  easy: 'Slower, with more room. Cube, ship and ball.',
  normal: 'Adds the UFO and a faster bit or two.',
  hard: 'Faster, tighter gaps, the wave, and upside-down parts.',
  insane: 'Fastest and longest, with the tightest gaps.',
};

function NewGame({ game }) {
  const clocks = CLOCKS[game];
  const [clock, setClock] = useState(clocks ? String(clocks.pick) : '');
  const [seat, setSeat] = useState('r');
  const [listed, setListed] = useState(true);
  const [level, setLevel] = useState('normal');
  const [rotation, setRotation] = useState('winner');
  const [busy, setBusy] = useState(false);
  const opts = seatOptions(game);
  const race = game === 'runner';
  const start = async () => {
    if (busy) return;
    setBusy(true);
    try {
      // A table: the same people can play round after round, and more can line up.
      const id = await createTable(game, { listed, clock: clock && clock !== 'off' ? Number(clock) : null, level: race ? level : null, rotation });
      navigate(tablePath(game, id));
    } catch (e) { errorToast(e); setBusy(false); }
  };
  return html`<section class="card pad games-new">
    <h2 class="card-title"><${Icon} name=${GAMES[game].icon} size=${20}/> New game</h2>
    ${opts ? html`<p class="field-hint">${t(game === 'chess' ? 'Colors are picked at random each round.' : 'Who goes first is picked at random each round.')}</p>` : null}
    ${clocks ? html`<div class="field">
      <span class="field-label">Clock</span>
      <${Segmented} options=${clocks.options.map((c) => ({ value: c ? String(c) : 'off', label: clockLabel(c) }))} value=${clock || 'off'} onChange=${setClock} label="Clock"/>
      <span class="field-hint">${t('Time for each player. Run out and you lose.')}</span>
    </div>` : null}
    ${race ? html`<div class="field">
      <span class="field-label">Difficulty</span>
      <${Segmented} options=${LEVEL_OPTIONS} value=${level} onChange=${setLevel} label="Difficulty"/>
      <span class="field-hint">${t(LEVEL_HINTS[level])}</span>
    </div>` : null}
    <div class="field">
      <span class="field-label">After each round</span>
      <${Segmented} options=${[{ value: 'winner', label: 'Winner stays' }, { value: 'turns', label: 'Take turns' }]} value=${rotation} onChange=${setRotation} label="After each round"/>
      <span class="field-hint">${t(rotation === 'winner' ? 'The winner plays the next person in line; the loser goes to the back.' : 'Both players go to the back of the line, so everyone gets a go.')} ${t('Anyone with the link can line up to play.')}</span>
    </div>
    <${Toggle} checked=${listed} onChange=${setListed} label="Show it in Open games" desc="Off: only people you send the link to can join."/>
    <div class="row-gap">
      <button class="btn btn-primary" onClick=${start} disabled=${busy}><${Icon} name="plus" size=${16}/> Start a game</button>
      <a class="btn btn-outline" href=${`games/${game}/practice` + (race ? '?level=' + level : '')}><${Icon} name="bot" size=${16}/> Play the computer</a>
    </div>
  </section>`;
}

function OpenRow({ o, game }) {
  const u = getUser(o.hostId);
  const theirs = seatName(game, o.hostSeat);
  const yours = seatName(game, 1 - o.hostSeat);
  return html`<div class="games-row">
    ${u ? html`<${Avatar} user=${u} size=${36}/>` : html`<span class="games-row-icon"><${Icon} name="user" size=${18}/></span>`}
    <span class="games-row-main">
      <strong>${u ? raw('@' + u.handle) : t('Someone')}</strong>
      <span class="muted small-text">${yours ? html`${t('You’d play {seat}', { seat: t(yours) })}<span class="dot">·</span>` : null}${game === 'runner' ? html`${t(Runner.LEVEL_NAMES[Runner.levelOf(o.options?.level)])}<span class="dot">·</span>` : null}${o.clockSecs ? html`<span class="game-row-clock"><${Icon} name="clock" size=${12}/> ${clockLabel(o.clockSecs)}</span><span class="dot">·</span>` : null}<${Time} ts=${o.createdAt}/></span>
    </span>
    <a class="btn btn-primary btn-sm" href=${roomPath(game, o.id) + '?join=1'} title=${theirs ? t('They play {seat}', { seat: t(theirs) }) : undefined}>Join</a>
  </div>`;
}

// ------------------------------------------------------------- a room ---
export function GameRoomPage({ game, id }) {
  useStore();
  const room = useGameRoom(id);
  const d = room.data;
  const route = useRoute();
  useEffect(() => { document.title = t(GAMES[game].name) + ' · Anarchytext'; }, [game]);
  // Invite links (?join=1) take the free seat straight away once you're logged in.
  const [tried, setTried] = useState(false);
  useEffect(() => {
    if (!route.query.join || !d || tried) return;
    if (d.status === 'waiting' && room.seat == null && me()) {
      setTried(true);
      room.join().catch(errorToast).finally(() => setQuery({ join: null }));
    } else if (d.status !== 'waiting' || room.seat != null) setQuery({ join: null });
  }, [d?.status, state.uid, room.seat]);
  useEffect(() => { if (d && d.game !== game) navigate(roomPath(d.game, d.id), { replace: true }); }, [d?.game]);
  // A match at a table: show it at its table.
  useEffect(() => { if (d && d.tableId) navigate(tablePath(d.game, d.tableId), { replace: true }); }, [d?.tableId]);

  if (d === undefined) {
    return html`<div><${PageHeader} title=${name(game)} backTo=${'games/' + game}/>
      ${room.error ? html`<${Empty} mood="sad" title="Can’t load this game" body="Check your connection and try again."/>` : html`<div class="center pad"><${Spinner}/></div>`}</div>`;
  }
  if (d === null) {
    return html`<div><${PageHeader} title=${name(game)} backTo=${'games/' + game}/>
      <${Empty} mood="sad" title="This game doesn’t exist" body="The link might be wrong." action=${html`<a class="btn btn-primary" href=${'games/' + game}>${t('Play {game}', { game: name(game) })}</a>`}/></div>`;
  }
  return html`<${RoomView} room=${room} game=${d.game}/>`;
}

export function PracticePage({ game }) {
  useTitle(GAMES[game].name);
  const route = useRoute();
  const [id, setId] = useState(null);
  const level = game === 'runner' ? Runner.levelOf(route.query.level) : null;
  useEffect(() => { startPractice(game, null, level).then(setId).catch(errorToast); }, [game, level]);
  if (!id) return html`<div><${PageHeader} title=${name(game)} backTo=${'games/' + game}/><div class="center pad"><${Spinner}/></div></div>`;
  return html`<${PracticeRoom} key=${id} id=${id} game=${game}/>`;
}

function PracticeRoom({ id, game }) {
  const room = useGameRoom(id, { practice: true });
  if (!room.data) return html`<div><${PageHeader} title=${name(game)} backTo=${'games/' + game}/><div class="center pad"><${Spinner}/></div></div>`;
  return html`<${RoomView} room=${room} game=${game} practice/>`;
}

function who(room, p, practice) {
  if (!p) return null;
  if (p.bot) return { label: t('Computer'), icon: 'bot' };
  if (practice && p.userId === PRACTICE_ME) { const u = me(); return u ? { user: u, label: '@' + u.handle } : { label: t('You'), icon: 'user' }; }
  const u = getUser(p.userId);
  return u ? { user: u, label: '@' + u.handle } : { label: t('Someone'), icon: 'user' };
}

function PlayerChip({ room, seat, practice }) {
  const d = room.data;
  const p = playerAt(d, seat);
  const w = who(room, p, practice);
  const turn = d.status === 'playing' && d.game !== 'runner' && d.moves.length % 2 === seat && !room.board?.outcome;
  const on = p && (practice || isOnline(p));
  const sn = seatName(d.game, seat);
  const you = p && p.userId === room.meId;
  return html`<div class=${cx('player-chip', turn && 'turn', !p && 'empty')}>
    <span class="player-av">
      ${w?.user ? html`<${Avatar} user=${w.user} size=${34}/>` : html`<span class="games-row-icon"><${Icon} name=${w?.icon || 'user'} size=${18}/></span>`}
      ${p && !p.bot ? html`<span class=${cx('online-dot', on && 'on')} title=${on ? t('Online') : t('Away')}></span>` : null}
    </span>
    <span class="player-text">
      <strong>${w ? raw(w.label) : t('Waiting…')}${you ? html` <span class="muted">${t('(you)')}</span>` : null}</strong>
      <span class="muted small-text">${d.game === 'chess' || d.game === 'walls' ? html`<span class=${cx('seat-swatch', 'seat-' + seat)}></span>` : null}${sn ? t(sn) : null}
        ${d.game === 'runner' && d.scores[seat] != null ? runLabel(d, d.scores[seat]) : null}</span>
    </span>
    ${d.clockSecs && d.status !== 'waiting' && !practice ? (() => {
      const left = clockLeft(d, seat);
      const ticking = d.status === 'playing' && d.moves.length % 2 === seat;
      return html`<span class=${cx('player-clock', ticking && 'ticking', left != null && left < 10000 && 'low')} title=${t('Time left')}>${fmtClock(left ?? 0)}</span>`;
    })() : turn ? html`<span class="player-turn">${you ? t('Your move') : t('To move')}</span>` : null}
  </div>`;
}

const REASONS = {
  checkmate: 'Checkmate', stalemate: 'Stalemate', repetition: 'The same position came up three times', fifty: '50 moves without a capture or pawn move',
  material: 'Not enough pieces left to win', line: 'Three in a row', full: 'The board is full', goal: 'Made it to the other side',
  illegal: 'A move broke the rules', resign: 'Someone resigned', away: 'Someone left the game', agreed: 'Draw agreed', race: 'Both runs are over',
  cancelled: 'The invite was cancelled', abandoned: 'Nobody played for days', time: 'Ran out of time',
};

function headline(room, practice) {
  const d = room.data;
  const res = resultFor(d, room.seat);
  if (res === 'won') return t('You won');
  if (res === 'lost') return t('You lost');
  if (res === 'draw') return t('It’s a draw');
  if (res === 'cancelled') return t('Invite cancelled');
  const w = who(room, playerAt(d, d.result?.winner), practice);
  return w ? t('{name} won', { name: w.label }) : t('Game over');
}

// One line on how the game is going, from where you sit.
function roomStatus(room, game, practice) {
  const d = room.data;
  const seat = room.seat;
  const now = serverNow();
  if (d.status === 'waiting') return seat != null ? t('Waiting for someone to join') : t('Waiting for a second player');
  if (d.status === 'done') return headline(room, practice);
  if (game === 'runner') return now < d.startedAt ? t('Get ready…') : seat != null && d.scores[seat] != null ? t('Waiting for the other runner') : t('Run!');
  if (room.myTurn) return t('Your turn');
  if (seat != null) return t('Their turn');
  return t('In play');
}

function RoomView({ room, game, practice, table }) {
  const d = room.data;
  const seat = room.seat;
  const route = useRoute();
  const [busy, setBusy] = useState(false);
  const [, tick] = useState(0);
  const fast = !!(d.clockSecs && d.status === 'playing' && !practice);
  useEffect(() => { const i = setInterval(() => tick((x) => x + 1), fast ? 100 : 1000); return () => clearInterval(i); }, [fast]);
  const b = room.board;
  const now = serverNow();
  const opp = seat != null ? playerAt(d, 1 - seat) : null;
  const oppGone = !practice && d.status === 'playing' && opp && !opp.bot && now - opp.lastSeen > CLAIM_MS;
  const invite = inviteLink(game, d.id); // opens the game; joins it if there's a free seat
  const run = async (fn) => { if (busy) return; setBusy(true); try { await fn(); } catch (e) { errorToast(e); } setBusy(false); };

  const resign = async () => {
    if (!(await confirmDialog({ title: game === 'runner' ? 'Give up the race?' : 'Resign this game?', body: 'The other player wins.', confirm: game === 'runner' ? 'Give up' : 'Resign', danger: true }))) return;
    run(() => room.leave());
  };
  const cancel = () => run(async () => { await room.leave(); if (!practice) navigate('games/' + game); });
  const again = () => run(async () => {
    const nid = await room.rematch();
    if (nid === d.id) await room.load();
    else navigate(roomPath(game, nid) + '?join=1');
  });
  const menu = (e) => {
    const items = [];
    if (d.status === 'playing' && seat != null) {
      if (game === 'chess' && d.drawOffer == null) items.push({ label: 'Offer a draw', icon: 'equal', onClick: () => run(() => room.draw('offer').then(() => toast('Draw offered', { icon: 'equal' }))) });
      items.push({ label: game === 'runner' ? 'Give up' : 'Resign', icon: 'flag', danger: true, onClick: resign });
    }
    if (d.status === 'waiting' && seat != null) items.push({ label: 'Cancel invite', icon: 'x', danger: true, onClick: cancel });
    if (!practice) items.push({ label: 'Copy invite link', icon: 'link', onClick: async () => { if (await copyText(siteUrl(invite))) toast('Link copied', { icon: 'link' }); } });
    openMenu(e.currentTarget, items);
  };

  const status = roomStatus(room, game, practice);
  // The two players can chat once they're both in.
  const chat = useChat('game', d.id, !table && !practice && seat != null && d.status !== 'waiting' && !!me());
  const side = useSideChat();
  const chatNote = t('Only the two players can see this chat.');
  const mineOnly = (m) => m.userId === state.uid;

  const top = seat === 1 ? 0 : 1;
  const bottom = 1 - top;
  const oppWho = who(room, opp, practice);
  const main = html`<div class="game-main">
      ${d.status === 'waiting' && !table ? html`<${WaitingCard} room=${room} game=${game} invite=${invite} busy=${busy} run=${run} cancel=${cancel} route=${route}/>` : null}

      ${d.status === 'done' ? html`<section class=${cx('card pad game-result', resultFor(d, seat))}>
        <strong class="game-result-title">${headline(room, practice)}</strong>
        <span class="muted small-text">${t(REASONS[d.result?.reason] || 'Game over')}${game === 'runner' && d.scores[0] != null && d.scores[1] != null ? html`<span class="dot">·</span>${seat != null ? t('You {a}, them {b}', { a: pct(d, d.scores[seat]), b: pct(d, d.scores[1 - seat]) }) : `${pct(d, d.scores[0])} – ${pct(d, d.scores[1])}`}` : null}</span>
        ${table ? html`<${TableNext} table=${table} room=${room}/>` : seat != null && d.result?.reason !== 'cancelled' ? html`<div class="row-gap">
          <button class="btn btn-primary" onClick=${again} disabled=${busy}><${Icon} name="refresh" size=${16}/> ${d.nextRoom && !practice ? t('Join the rematch') : t('Play again')}</button>
          <a class="btn btn-outline" href=${'games/' + game}>${t('More {game}', { game: name(game) })}</a>
        </div>` : html`<div class="row-gap"><a class="btn btn-outline" href=${'games/' + game}>${t('Play {game}', { game: name(game) })}</a></div>`}
      </section>` : null}

      ${d.status === 'playing' && game === 'chess' && seat != null && d.drawOffer === 1 - seat ? html`<section class="card pad game-banner">
        <span><${Icon} name="equal" size=${18}/> ${t('{name} offers a draw', { name: oppWho?.label || t('They') })}</span>
        <div class="row-gap"><button class="btn btn-primary btn-sm" onClick=${() => run(() => room.draw('accept'))} disabled=${busy}>Accept</button>
          <button class="btn btn-ghost btn-sm" onClick=${() => run(() => room.draw('decline'))} disabled=${busy}>No thanks</button></div>
      </section>` : null}
      ${oppGone ? html`<section class="card pad game-banner">
        <span><${Icon} name="clock" size=${18}/> ${t('{name} has been away for a while', { name: oppWho?.label || t('They') })}</span>
        <button class="btn btn-primary btn-sm" onClick=${() => run(() => room.claim())} disabled=${busy}>Claim the win</button>
      </section>` : null}

      ${game !== 'runner' || d.status !== 'waiting' ? html`<${PlayerChip} room=${room} seat=${top} practice=${practice}/>` : null}
      <div class="game-board">${board(room, game, practice)}</div>
      ${game !== 'runner' || d.status !== 'waiting' ? html`<${PlayerChip} room=${room} seat=${bottom} practice=${practice}/>` : null}

      ${d.status === 'playing' && seat != null ? html`<div class="row-gap game-actions">
        ${game === 'chess' ? html`<button class="btn btn-outline btn-sm" disabled=${busy || d.drawOffer === seat} onClick=${() => run(() => room.draw('offer').then(() => toast('Draw offered', { icon: 'equal' })))}>
          <${Icon} name="equal" size=${15}/> ${d.drawOffer === seat ? t('Draw offered') : t('Offer a draw')}</button>` : null}
        <button class="btn btn-ghost btn-sm" onClick=${resign} disabled=${busy}><${Icon} name="flag" size=${15}/> ${game === 'runner' ? t('Give up') : t('Resign')}</button>
      </div>` : null}

      ${game === 'chess' && d.moves.length ? html`<section class="card pad"><h2 class="card-title">Moves</h2><${ChessMoves} moves=${d.moves}/></section>` : null}
      ${seat == null && d.status === 'playing' && !practice ? html`<p class="muted small-text center">You’re watching this game.</p>` : null}
      </div>`;
  // At a table, the table's page has the header and the people around it.
  if (table) return main;
  return html`<div class="game-room">
    <${PageHeader} title=${practice ? t('{game} · practice', { game: name(game) }) : name(game)} backTo=${'games/' + game}
      sub=${html`<span class=${cx('game-status-sub', room.myTurn && 'games-yours')}>${status}</span>`}
      actions=${html`${chat ? html`<${VoiceButton} room=${'game:' + d.id} title=${name(game)} href=${location.pathname.slice(1)}/>` : null}${chat && !side ? html`<${ChatButton} chat=${chat} title=${name(game)} note=${chatNote} canRemove=${mineOnly}
          sub=${{ room, text: () => roomStatus(room, game, practice), hot: () => room.myTurn }}/>` : null}
        ${!practice ? html`<button class="icon-btn" aria-label="Share" title="Share" onClick=${() => shareLink(invite, { title: name(game) })}><${Icon} name="share" size=${20}/></button>` : null}
        ${(seat != null && d.status !== 'done') || !practice ? html`<button class="icon-btn" aria-label="More" title="More" onClick=${menu}><${Icon} name="more" size=${20}/></button>` : null}`}/>
    <div class=${cx('game-body', chat && side && 'has-chat')}>
      ${main}
      ${chat && side ? html`<aside class="game-side"><${ChatPanel} chat=${chat} note=${chatNote} canRemove=${mineOnly}/></aside>` : null}
    </div>
  </div>`;
}

// A game inside another page (a Watch Party): the board, the two players and
// what's happening, with a button to open the full game page.
export function MiniGame({ id, game, onClose, onSwitch, table, bare }) {
  useStore();
  const room = useGameRoom(id);
  const d = room.data;
  const [busy, setBusy] = useState(false);
  const [, tick] = useState(0);
  const fast = !!(d && d.clockSecs && d.status === 'playing');
  useEffect(() => { const i = setInterval(() => tick((x) => x + 1), fast ? 100 : 1000); return () => clearInterval(i); }, [fast]);
  const run = async (fn) => { if (busy) return; setBusy(true); try { await fn(); } catch (e) { errorToast(e); } setBusy(false); };
  const close = html`<button class="icon-btn" aria-label="Close the game" title="Close the game" onClick=${onClose}><${Icon} name="x" size=${18}/></button>`;
  if (d === undefined) return html`<div class="mini-game"><div class="mini-game-head"><span class="mini-game-title"><strong>${name(game)}</strong></span>${close}</div>
    ${room.error ? html`<p class="muted small-text">Can’t load this game.</p>` : html`<div class="center pad"><${Spinner}/></div>`}</div>`;
  if (d === null) return html`<div class="mini-game"><div class="mini-game-head"><span class="mini-game-title"><strong>${name(game)}</strong></span>${close}</div>
    <p class="muted small-text">This game doesn’t exist any more.</p></div>`;
  const g = d.game;
  const seat = room.seat;
  const top = seat === 1 ? 0 : 1;
  const bottom = 1 - top;
  const resign = async () => {
    if (!(await confirmDialog({ title: g === 'runner' ? 'Give up the race?' : 'Resign this game?', body: 'The other player wins.', confirm: g === 'runner' ? 'Give up' : 'Resign', danger: true }))) return;
    run(() => room.leave());
  };
  const again = () => run(async () => {
    const nid = await room.rematch();
    if (nid === d.id) await room.load(); else onSwitch && onSwitch(nid);
  });
  return html`<div class=${cx('mini-game', bare && 'bare')}>
    ${bare ? html`<div class=${cx('small-text', room.myTurn ? 'games-yours' : 'muted')}>${roomStatus(room, g, false)}</div>` : html`<div class="mini-game-head">
      <span class="mini-game-title"><${Icon} name=${GAMES[g].icon} size=${18}/><strong>${name(g)}</strong>
        <span class=${cx('small-text', room.myTurn ? 'games-yours' : 'muted')}>${roomStatus(room, g, false)}</span></span>
      <a class="icon-btn" href=${roomPath(g, d.id)} aria-label="Open the full game" title="Open the full game"><${Icon} name="maximize" size=${17}/></a>
      ${close}
    </div>`}
    ${d.status === 'waiting' ? (seat != null
      ? html`<div class="mini-game-note"><span class="muted small-text">${t('Waiting for someone from the party to join…')}</span>
          <button class="btn btn-ghost btn-sm" onClick=${() => run(async () => { await room.leave(); onClose(); })} disabled=${busy}><${Icon} name="x" size=${15}/> Cancel</button></div>`
      : me() ? html`<div class="mini-game-note"><span class="small-text">${t('{who} wants to play', { who: '@' + (getUser(d.hostId)?.handle || '?') })}</span>
          <button class="btn btn-primary btn-sm" onClick=${() => run(() => room.join())} disabled=${busy}><${Icon} name="play" size=${15} filled/> Join game</button></div>` : null) : null}
    ${d.status === 'done' ? html`<div class=${cx('mini-game-note game-result', resultFor(d, seat))}>
      <span><strong>${headline(room, false)}</strong> <span class="muted small-text">${t(REASONS[d.result?.reason] || 'Game over')}</span></span>
      ${table ? html`<${TableNext} table=${table} room=${room} compact/>` : seat != null && d.result?.reason !== 'cancelled' ? html`<button class="btn btn-primary btn-sm" onClick=${again} disabled=${busy}><${Icon} name="refresh" size=${15}/> ${d.nextRoom ? t('Join the rematch') : t('Play again')}</button>` : null}
    </div>` : null}
    ${g !== 'runner' || d.status !== 'waiting' ? html`<${PlayerChip} room=${room} seat=${top}/>` : null}
    <div class="game-board">${board(room, g, false)}</div>
    ${g !== 'runner' || d.status !== 'waiting' ? html`<${PlayerChip} room=${room} seat=${bottom}/>` : null}
    ${d.status === 'playing' && seat != null ? html`<div class="row-gap"><button class="btn btn-ghost btn-sm" onClick=${resign} disabled=${busy}><${Icon} name="flag" size=${15}/> ${g === 'runner' ? t('Give up') : t('Resign')}</button></div>` : null}
  </div>`;
}

function WaitingCard({ room, game, invite, busy, run, cancel, route }) {
  const d = room.data;
  const host = getUser(d.hostId);
  if (room.seat != null) {
    const link = siteUrl(invite);
    return html`<section class="card pad game-wait">
      <strong>Send this link to someone to play</strong>
      <div class="game-invite">
        <input class="input" readOnly value=${link} aria-label="Invite link" onFocus=${(e) => e.currentTarget.select()}/>
        <button class="btn btn-primary" onClick=${async () => { if (await copyText(link)) toast('Link copied', { icon: 'link' }); }}><${Icon} name="copy" size=${16}/> Copy</button>
      </div>
      <span class="muted small-text">${d.listed ? t('It’s also listed under Open games. The game starts as soon as someone joins.') : t('The game starts as soon as someone joins.')}</span>
      <div class="row-gap">
        <button class="btn btn-outline btn-sm" onClick=${() => shareLink(invite, { title: name(game) })}><${Icon} name="share" size=${15}/> Share</button>
        <button class="btn btn-ghost btn-sm" onClick=${cancel} disabled=${busy}><${Icon} name="x" size=${15}/> Cancel</button>
      </div>
    </section>`;
  }
  const sn = seatName(game, 1 - (d.players[0]?.seat ?? 0));
  return html`<section class="card pad game-wait">
    <strong>${host ? tx('{who} wants to play', { who: html`<a class="link" href=${'u/' + host.handle}>${raw('@' + host.handle)}</a>` }) : t('Someone wants to play')}</strong>
    ${sn ? html`<span class="muted small-text">${t('You’d play {seat}', { seat: t(sn) })}</span>` : null}
    ${me() ? html`<div class="row-gap"><button class="btn btn-primary" onClick=${() => run(() => room.join())} disabled=${busy}><${Icon} name="play" size=${16} filled/> Join game</button></div>`
      : html`<div class="row-gap"><a class="btn btn-primary" href=${loginHref(route.path.replace(/^\//, '') + '?join=1')}>Log in to join</a>
        <a class="btn btn-outline" href=${'signup?next=' + encodeURIComponent(route.path.replace(/^\//, '') + '?join=1')}>Sign up</a></div>`}
  </section>`;
}

function board(room, game, practice) {
  const d = room.data;
  const seat = room.seat;
  const move = (m) => room.move(m);
  if (game === 'runner') {
    if (d.status === 'waiting') return html`<div class="race race-idle"><${Icon} name="runner" size=${36}/><span class="muted small-text">The race starts with a countdown once both runners are here.</span></div>`;
    if (seat == null) {
      if (d.status === 'playing') {
        // Watching: both runners (in the demo, demo people's runs are worked out here too).
        const runners = d.players.map((p) => ({ label: who(room, p, practice)?.label,
          ghost: room.local ? (p.bot || getUser(p.userId)?.demo ? { salt: p.seat + 1 } : null) : () => room.peers[p.seat] }));
        return html`<${RaceTrack} seed=${d.seed} startedAt=${d.startedAt} level=${levelOf(d)} runners=${runners} watch/>`;
      }
      return html`<div class="race race-idle"><${Icon} name="runner" size=${36}/>
        <span class="muted small-text">${`${d.scores[0] != null ? pct(d, d.scores[0]) : '–'} – ${d.scores[1] != null ? pct(d, d.scores[1]) : '–'}`}</span></div>`;
    }
    const opp = playerAt(d, 1 - seat);
    const label = who(room, opp, practice)?.label;
    return html`<${RaceTrack} seed=${d.seed} startedAt=${d.startedAt} level=${levelOf(d)} label=${label}
      active=${d.status === 'playing' && d.scores[seat] == null}
      myScore=${d.scores[seat]}
      ghost=${room.local ? 'bot' : () => room.peer}
      onPos=${room.local ? null : (p) => room.sendPos(p)}
      onCrash=${(score) => room.report(score).catch(errorToast)}/>`;
  }
  const b = room.board;
  if (!b) return null;
  const canMove = room.myTurn;
  if (game === 'tictactoe') return html`<${TicTacToeBoard} s=${b.s} canMove=${canMove} onMove=${move}/>`;
  if (game === 'chess') return html`<${ChessBoard} s=${b.s} seat=${seat} canMove=${canMove} onMove=${move}/>`;
  if (game === 'walls') return html`<${WallsBoard} s=${b.s} seat=${seat} canMove=${canMove} onMove=${move}/>`;
  return null;
}

export { isGame };

// -------------------------------------------------------------- tables ---
// A table: the same people play round after round, and more can line up.
// Two play; the rest wait their turn and watch.
export function TablePage({ game, id }) {
  useStore();
  const table = useTable(id);
  const d = table.data;
  const route = useRoute();
  useEffect(() => { document.title = t(GAMES[game].name) + ' · Anarchytext'; }, [game]);
  // Invite links (…?join=1) sit you down once you're logged in.
  const [tried, setTried] = useState(false);
  useEffect(() => {
    if (!route.query.join || !d || tried) return;
    if (!d.endedAt && !table.me && me()) {
      setTried(true);
      table.join().catch(errorToast).finally(() => setQuery({ join: null }));
    } else if (table.me || d.endedAt) setQuery({ join: null });
  }, [!!d, state.uid, !!table.me]);
  useEffect(() => { if (d && d.game !== game) navigate(tablePath(d.game, d.id), { replace: true }); }, [d?.game]);

  if (d === undefined) {
    return html`<div><${PageHeader} title=${name(game)} backTo=${'games/' + game}/>
      ${table.error ? html`<${Empty} mood="sad" title="Can’t load this game" body="Check your connection and try again."/>` : html`<div class="center pad"><${Spinner}/></div>`}</div>`;
  }
  if (d === null || d.endedAt) {
    return html`<div><${PageHeader} title=${name(game)} backTo=${'games/' + game}/>
      <${Empty} mood="sleepy" title=${d ? 'This table has closed' : 'This game doesn’t exist'} body=${d ? 'Everyone got up. Start a new one?' : 'The link might be wrong.'}
        action=${html`<a class="btn btn-primary" href=${'games/' + game}>${t('Play {game}', { game: name(game) })}</a>`}/></div>`;
  }
  return html`<${TableView} table=${table} game=${d.game}/>`;
}

function TableView({ table, game }) {
  const d = table.data;
  const invite = tableInviteLink(game, d.id);
  // Everyone at the table can chat: the players and the people waiting.
  const chat = useChat('table', d.id, !!table.me && !!me());
  const side = useSideChat();
  const chatNote = t('Only people at the table can see this chat.');
  const canRemove = (m) => m.userId === state.uid || d.hostId === state.uid;
  const chatBox = { chat, side, note: chatNote, canRemove };
  const leave = async () => {
    if (!(await confirmDialog({ title: 'Leave the table?', body: 'If you’re playing, you resign this round.', confirm: 'Leave', danger: true }))) return;
    try { await table.leave(); navigate('games/' + game); } catch (e) { errorToast(e); }
  };
  const menu = (e) => openMenu(e.currentTarget, [
    { label: 'Copy invite link', icon: 'link', onClick: async () => { if (await copyText(siteUrl(invite))) toast('Link copied', { icon: 'link' }); } },
    ...(table.me ? [{ label: 'Leave the table', icon: 'logout', danger: true, onClick: leave }] : []),
  ]);
  return html`<div class="game-room table-room">
    <${PageHeader} title=${name(game)} backTo=${'games/' + game}
      sub=${html`<span class="game-status-sub">${d.roomId ? t('Round {n}', { n: d.round }) : t('Waiting for players')}<span class="dot">·</span>${t(d.rotation === 'turns' ? 'Taking turns' : 'Winner stays')}</span>`}
      actions=${html`${chat ? html`<${VoiceButton} room=${'table:' + d.id} title=${name(game)} href=${tablePath(game, d.id)}/>` : null}${chat && !side ? html`<${ChatButton} chat=${chat} title=${name(game)} note=${chatNote} canRemove=${canRemove}/>` : null}
        <button class="icon-btn" aria-label="Share" title="Share" onClick=${() => shareLink(invite, { title: name(game) })}><${Icon} name="share" size=${20}/></button>
        <button class="icon-btn" aria-label="More" title="More" onClick=${menu}><${Icon} name="more" size=${20}/></button>`}/>
    ${d.roomId ? html`<${TableRound} key=${d.roomId} table=${table} roomId=${d.roomId} game=${game} invite=${invite} chatBox=${chatBox}/>`
      : html`<${TableLayout} table=${table} room=${null} game=${game} chatBox=${chatBox}><${TableWaiting} table=${table} invite=${invite}/></${TableLayout}>`}
  </div>`;
}

function TableRound({ table, roomId, game, invite, chatBox }) {
  const room = useGameRoom(roomId);
  return html`<${TableLayout} table=${table} room=${room} game=${game} chatBox=${chatBox}>
    ${room.data ? html`<${RoomView} room=${room} game=${game} table=${table}/>` : html`<div class="center pad"><${Spinner}/></div>`}
  </${TableLayout}>`;
}

function TableLayout({ table, room, game, chatBox, children }) {
  const c = chatBox || {};
  return html`<div class="table-body">
    <div class="table-main">
      ${!table.me ? html`<${TableJoin} table=${table}/>` : null}
      ${children}
    </div>
    <aside class="table-side">
      <${TableSide} table=${table} room=${room?.data ? room : null}/>
      ${c.chat && c.side ? html`<${ChatPanel} chat=${c.chat} note=${c.note} canRemove=${c.canRemove}/>` : null}
    </aside>
  </div>`;
}

function TableJoin({ table }) {
  const route = useRoute();
  const [busy, setBusy] = useState(false);
  const join = async () => { setBusy(true); try { await table.join(); } catch (e) { errorToast(e); } setBusy(false); };
  return html`<section class="card pad table-join">
    <span><strong>${t('Want to play?')}</strong> <span class="muted small-text">${t('Get in line. You’ll play when it’s your turn, and watch until then.')}</span></span>
    ${me() ? html`<button class="btn btn-primary" onClick=${join} disabled=${busy}><${Icon} name="plus" size=${16}/> ${t('Get in line')}</button>`
      : html`<a class="btn btn-primary" href=${loginHref(route.path.replace(/^\//, '') + '?join=1')}>Log in to join</a>`}
  </section>`;
}

function TableWaiting({ table, invite }) {
  const link = siteUrl(invite);
  return html`<section class="card pad game-wait">
    <strong>${t('Waiting for one more person')}</strong>
    <div class="game-invite">
      <input class="input" readOnly value=${link} aria-label="Invite link" onFocus=${(e) => e.currentTarget.select()}/>
      <button class="btn btn-primary" onClick=${async () => { if (await copyText(link)) toast('Link copied', { icon: 'link' }); }}><${Icon} name="copy" size=${16}/> Copy</button>
    </div>
    <span class="muted small-text">${table.data.listed ? t('It’s also listed under Open games.') : null} ${t('The first round starts as soon as two people are here.')}</span>
  </section>`;
}

// Who's playing, who's next, and how everyone's doing.
function TableSide({ table, room }) {
  const d = table.data;
  const line = tableLine(d, room?.data || null);
  const row = (m, extra) => {
    const u = getUser(m.userId);
    const you = m.userId === state.uid;
    return html`<li class="table-person" key=${m.userId}>
      ${u ? html`<${Avatar} user=${u} size=${28}/>` : html`<span class="games-row-icon"><${Icon} name="user" size=${16}/></span>`}
      <span class="table-person-text"><strong>${u ? raw(u.name) : t('Someone')}${you ? html` <span class="muted">${t('(you)')}</span>` : null}</strong>
        <span class="muted small-text">${t(m.wins === 1 ? '1 win' : '{n} wins', { n: m.wins })}<span class="dot">·</span>${t(m.played === 1 ? '1 game' : '{n} games', { n: m.played })}</span></span>
      ${extra || null}
    </li>`;
  };
  return html`<section class="card table-line">
    <h2 class="card-title pad-x">${t('At the table')} <span class="muted small-text">${d.members.length}</span></h2>
    ${line.playing.length ? html`<div class="table-group"><span class="field-label pad-x">${t('Playing now')}</span><ul>${line.playing.map((m) => row(m, html`<span class="table-badge"><${Icon} name="play" size=${11} filled/></span>`))}</ul></div>` : null}
    <div class="table-group"><span class="field-label pad-x">${t('Up next')}</span>
      ${line.waiting.length ? html`<ul>${line.waiting.map((m, i) => row(m, html`<span class="table-num">${i + 1}</span>`))}</ul>` : html`<p class="muted small-text pad-x">${t('Nobody’s waiting.')}</p>`}
    </div>
    ${line.away.length ? html`<div class="table-group away"><span class="field-label pad-x">${t('Away')}</span><ul>${line.away.map((m) => row(m))}</ul></div>` : null}
    <p class="muted small-text pad-x pad-b">${t(d.rotation === 'turns' ? 'After each round, both players go to the back of the line.' : 'After each round, the winner stays and the loser goes to the back of the line.')}</p>
  </section>`;
}

// After a round: who plays next, and when (the next round starts by itself).
function TableNext({ table, room, compact }) {
  const d = room.data;
  const [, tick] = useState(0);
  useEffect(() => { const i = setInterval(() => tick((x) => x + 1), 500); return () => clearInterval(i); }, []);
  const left = Math.max(0, NEXT_ROUND_MS - (serverNow() - (d.endedAt || 0)));
  const asked = useRef(0);
  // Whoever's at the table starts it (the first to ask does; asking twice does nothing).
  useEffect(() => {
    if (!table.me || left > 0 || Date.now() - asked.current < 2000) return;
    asked.current = Date.now();
    table.next().catch(() => {});
  });
  const t0 = table.data;
  if (!t0) return null;
  // Who plays next, worked out from the result (the line may not have caught up yet).
  const players = d.players.map((p) => p.userId);
  const waiting = tableLine(t0, null).waiting.filter((m) => !players.includes(m.userId));
  const at = (seat) => t0.members.find((m) => m.userId === d.players.find((p) => p.seat === seat)?.userId);
  const w = d.result?.winner != null ? at(d.result.winner) : null;
  const l = d.result?.winner != null ? at(1 - d.result.winner) : null;
  const next = (w && t0.rotation === 'winner' ? [w, waiting[0] || l] : [...waiting, w || at(0), l || at(1)]).filter(Boolean).slice(0, 2);
  const label = (m) => { const u = getUser(m.userId); return m.userId === state.uid ? t('You') : u ? '@' + u.handle : t('Someone'); };
  return html`<div class=${cx('table-next', compact && 'compact')}>
    ${next.length < 2 ? html`<span class="muted small-text">${t('Waiting for someone to play next…')}</span>` : html`
      <span class="small-text"><strong>${left > 0 ? t('Next round in {n}s', { n: Math.ceil(left / 1000) }) : t('Starting the next round…')}</strong></span>
      <span class="small-text muted">${t('Up next: {a} vs {b}', { a: label(next[0]), b: label(next[1]) })}</span>`}
  </div>`;
}

// A table inside another page (a Watch Party): the match on now, and the line.
export function MiniTable({ id, game, onClose }) {
  useStore();
  const table = useTable(id);
  const d = table.data;
  const [tried, setTried] = useState(false);
  // Opening an invite gets you in line.
  useEffect(() => {
    if (!d || d.endedAt || table.me || !me() || tried) return;
    setTried(true);
    table.join().catch(errorToast);
  }, [!!d, !!table.me]);
  const close = html`<button class="icon-btn" aria-label="Close the game" title="Close the game" onClick=${onClose}><${Icon} name="x" size=${18}/></button>`;
  if (d === undefined) return html`<div class="mini-game"><div class="mini-game-head"><span class="mini-game-title"><strong>${name(game)}</strong></span>${close}</div><div class="center pad"><${Spinner}/></div></div>`;
  if (d === null || d.endedAt) return html`<div class="mini-game"><div class="mini-game-head"><span class="mini-game-title"><strong>${name(game)}</strong></span>${close}</div>
    <p class="muted small-text">${d ? t('This table has closed.') : t('This game doesn’t exist any more.')}</p></div>`;
  const line = tableLine(d, null);
  const leave = async () => { try { await table.leave(); onClose(); } catch (e) { errorToast(e); } };
  return html`<div class="mini-game">
    <div class="mini-game-head">
      <span class="mini-game-title"><${Icon} name=${GAMES[d.game].icon} size=${18}/><strong>${name(d.game)}</strong>
        <span class="small-text muted">${d.roomId ? t('Round {n}', { n: d.round }) : t('Waiting for players')}</span></span>
      <a class="icon-btn" href=${tablePath(d.game, d.id)} aria-label="Open the full game" title="Open the full game"><${Icon} name="maximize" size=${17}/></a>
      ${close}
    </div>
    ${d.roomId ? html`<${MiniGame} key=${d.roomId} id=${d.roomId} game=${d.game} table=${table} bare/>`
      : html`<div class="mini-game-note"><span class="muted small-text">${t('Waiting for one more person…')}</span></div>`}
    <div class="mini-table-line small-text">
      <span class="muted">${t('In line: {n}', { n: line.waiting.length })}${line.waiting.length ? ' · ' + line.waiting.slice(0, 3).map((m) => (m.userId === state.uid ? t('You') : '@' + (getUser(m.userId)?.handle || '?'))).join(', ') : ''}</span>
      ${table.me ? html`<button class="btn btn-ghost btn-sm" onClick=${leave}><${Icon} name="logout" size=${14}/> ${t('Leave')}</button>` : null}
    </div>
  </div>`;
}
