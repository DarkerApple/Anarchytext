// Watch Party pages: the list of live parties (and a form to start one), and
import { VoiceButton } from '../components/Voice.js';
// a party room with the shared player, the queue and who's here.
import { html, raw, t, tx, useState, useEffect, useRef, useLayoutEffect } from '../lib.js';
import { Icon } from '../icons.js';
import { PageHeader, Empty, Avatar, UserName, Field, Segmented, Toggle, Tabs, Spinner, cx, withAuth } from '../components/common.js';
import { fmtTime } from '../components/PartyPlayer.js';
import { useStore, me, getUser, state, REMOTE } from '../store.js';
import { navigate, useRoute, setQuery } from '../router.js';
import { openMenu, openModal, closeLayer, confirmDialog, toast, errorToast, shareLink } from '../ui.js';
import { useTitle } from './util.js';
import { copyText, siteUrl } from '../utils.js';
import {
  useLiveParties, usePartyRoom, createParty, cleanName, NAME_LIMIT, ONLINE_MS, REMOVE_MS,
  nowPlaying, memberOf, isLeader, canAdd, canKick, upNext, myQueue, sortableQueue, played, isOnline, serverNow,
  classify, linkInfo, searchFor, youtubeThumb, siteName, itemTitle, youtubeSearchUrl, webSearchUrl,
  SETTINGS, DEFAULT_SETTINGS, cleanSettings, queueLimit, pickProblem, canVoteSkip, votesFor, votesNeeded, partyInvite,
} from '../party.js';
import { useChat } from '../chat.js';
import { ChatButton, ChatPanel, useSideChat } from '../components/Chat.js';
import { dockParty, undockParty, setDockSlot } from '../partyDock.js';
import { GAMES, PARTY_GAMES, inviteIn, createTable, tableInviteLink } from '../games.js';
import { MiniGame, MiniTable } from './Games.js';

const MODES = [
  { value: 'turns', label: 'Take turns', icon: 'users' },
  { value: 'leader', label: 'Leader picks', icon: 'crown' },
];
const MODE_INFO = {
  turns: 'Everyone queues their own picks, and one pick from each person plays in turn. Anyone offline is skipped.',
  leader: 'Only the party leader picks what plays. Everyone else watches along.',
};
const modeLabel = (m) => (m === 'leader' ? t('Leader picks') : t('Take turns'));
const BASE = 'games/watch';
const partyPath = (id) => BASE + '/' + id;
const ALLOW_LABEL = { music: 'Music only', video: 'Videos only', youtube: 'YouTube only' };

function Thumb({ src, kind, size = 'md' }) {
  const [bad, setBad] = useState(false);
  const icon = kind === 'audio' ? 'music' : kind === 'link' ? 'globe' : kind === 'youtube' ? 'youtube' : 'tv';
  return html`<span class=${cx('party-thumb', size)}>
    ${src && !bad ? html`<img src=${src} alt="" loading="lazy" onError=${() => setBad(true)}/>` : html`<${Icon} name=${icon} size=${size === 'lg' ? 26 : 18}/>`}
  </span>`;
}

// ------------------------------------------------------------- the list ---
export function PartyHub() {
  useTitle('Popcorn');
  useStore();
  const { list, mine } = useLiveParties();
  const u = me();
  return html`<div class="party-hub">
    <${PageHeader} title="Popcorn" sub="Watch and listen together" backTo="games"/>
    <div class="settings-body stack">
      ${mine ? html`<a class="card pad party-back" href=${partyPath(mine.id)}>
        <span class="party-back-icon"><${Icon} name="tv" size=${22}/></span>
        <span class="party-back-text"><span class="muted small-text">You’re in a party</span><strong>${raw(mine.name)}</strong></span>
        <span class="btn btn-primary btn-sm">Go back</span>
      </a>` : null}

      ${u ? html`<${StartParty}/>` : html`<section class="card pad party-intro">
        <h2 class="card-title"><${Icon} name="tv" size=${20}/> Start a party</h2>
        <p class="muted">Log in to start a party or join one.</p>
        <div class="row-gap"><a class="btn btn-primary" href=${'login?next=' + encodeURIComponent(BASE)}>Log in</a><a class="btn btn-outline" href=${'signup?next=' + encodeURIComponent(BASE)}>Sign up</a></div>
      </section>`}

      <section class="card">
        <h2 class="card-title pad-x party-card-head">Live now</h2>
        ${list === null ? html`<div class="center pad"><${Spinner}/></div>`
          : list.length ? html`<div class="party-list">${list.map((p) => html`<${PartyRow} key=${p.id} p=${p}/>`)}</div>`
          : html`<p class="muted small-text pad-x pad-b">No parties right now. Start one and share the link.</p>`}
      </section>

      <section class="card pad party-how">
        <h2 class="card-title">How it works</h2>
        <ul>
          <li><${Icon} name="users" size=${17}/><span><strong>Take turns</strong> — ${t(MODE_INFO.turns)}</span></li>
          <li><${Icon} name="crown" size=${17}/><span><strong>Leader picks</strong> — ${t(MODE_INFO.leader)}</span></li>
          <li><${Icon} name="clock" size=${17}/><span>Away for 45 seconds and your turn is skipped. After 5 minutes away you leave the party, along with your picks.</span></li>
          <li><${Icon} name="settings" size=${17}/><span>The leader can set what can be added (music only, videos only or YouTube only), a time limit for each pick, who can pause and skip, and whether everyone can vote to skip.</span></li>
          <li><${Icon} name="link" size=${17}/><span>Share the party’s link and anyone who opens it joins straight away, once they’re logged in.</span></li>
          <li><${Icon} name="youtube" size=${17}/><span>YouTube videos and video or audio files play in sync for everyone. Vimeo, SoundCloud, Spotify, Twitch and Dailymotion play here too; other websites open in a new tab.</span></li>
        </ul>
      </section>
    </div>
  </div>`;
}

function PartyRow({ p }) {
  const host = getUser(p.hostId);
  return html`<a class="party-row" href=${partyPath(p.id)}>
    <${Thumb} src=${p.now?.thumb} kind=${p.now?.kind || 'video'} size="lg"/>
    <span class="party-row-main">
      <strong class="party-row-name">${raw(p.name)}</strong>
      <span class="party-row-now">${p.now ? html`<${Icon} name="play" size=${11} filled/><span>${p.now.title ? raw(p.now.title) : p.now.kind === 'youtube' ? t('YouTube video') : t('Something')}</span>` : html`<span>Nothing playing yet</span>`}</span>
      <span class="party-row-meta">
        ${host ? html`<span>${raw('@' + host.handle)}</span><span class="dot">·</span>` : null}
        <span class="online-text"><span class="online-dot on"></span>${t('{n} online', { n: p.online })}</span><span class="dot">·</span>
        <span>${modeLabel(p.mode)}</span>
        ${ALLOW_LABEL[p.allow] ? html`<span class="dot">·</span><span>${t(ALLOW_LABEL[p.allow])}</span>` : null}
      </span>
    </span>
    <${Icon} name="chevronRight" size=${18}/>
  </a>`;
}

function StartParty() {
  const u = me();
  const [name, setName] = useState(() => t('{name}’s party', { name: u.name }).slice(0, NAME_LIMIT));
  const [mode, setMode] = useState('turns');
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const changed = settingsSummary(settings);
  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const id = await createParty(name, mode, settings);
      navigate(partyPath(id));
    } catch (err) { errorToast(err); setBusy(false); }
  };
  return html`<form class="card pad party-start" onSubmit=${submit}>
    <h2 class="card-title"><${Icon} name="tv" size=${20}/> Start a party</h2>
    <${Field} label="Party name" count=${name.length} max=${NAME_LIMIT}>
      <input class="input" value=${name} maxLength=${NAME_LIMIT} onInput=${(e) => setName(e.currentTarget.value)} placeholder="Movie night"/>
    </${Field}>
    <div class="field">
      <span class="field-label">How it plays</span>
      <${Segmented} options=${MODES} value=${mode} onChange=${setMode} label="How it plays"/>
      <span class="field-hint">${t(MODE_INFO[mode])}</span>
    </div>
    <button type="button" class="party-more-btn" aria-expanded=${more} onClick=${() => setMore(!more)}>
      <${Icon} name="settings" size=${17}/><span class="party-more-text"><strong>More settings</strong>
        <span class="muted small-text">${changed || t('What can be added, time limits, who controls playback')}</span></span>
      <${Icon} name=${more ? 'chevronUp' : 'chevronDown'} size=${18}/>
    </button>
    ${more ? html`<${SettingsFields} value=${settings} mode=${mode} onChange=${setSettings}/>` : null}
    <button class="btn btn-primary btn-block" type="submit" disabled=${busy || !cleanName(name)}><${Icon} name="play" size=${16} filled/> Start party</button>
  </form>`;
}

// ------------------------------------------------------------ settings ---
const ALLOW_OPTIONS = [
  { value: 'any', label: 'Anything' },
  { value: 'music', label: 'Music only' },
  { value: 'video', label: 'Videos only' },
  { value: 'youtube', label: 'YouTube only' },
];
const ALLOW_INFO = {
  any: 'YouTube, other video and music sites, files and links.',
  music: 'Music on YouTube, SoundCloud and Spotify, and audio files.',
  video: 'Videos only: no music sites, audio files or plain links.',
  youtube: 'Only YouTube videos.',
};
const lenLabel = (s) => (!s ? t('No limit') : s >= 3600 ? t('{n} hour', { n: s / 3600 }) : t('{n} min', { n: s / 60 }));

// A short line about the settings that aren't the defaults.
function settingsSummary(s) {
  const out = [];
  if (s.allow !== 'any') out.push(t(ALLOW_LABEL[s.allow]));
  if (s.max_len) out.push(t('Up to {time} each', { time: lenLabel(s.max_len) }));
  if (s.control === 'leader') out.push(t('Leader controls playback'));
  if (!s.vote_skip) out.push(t('No vote skipping'));
  if (!s.listed) out.push(t('Unlisted'));
  if (s.max_people !== DEFAULT_SETTINGS.max_people) out.push(t('Up to {n} people', { n: s.max_people }));
  if (s.per_person !== DEFAULT_SETTINGS.per_person) out.push(t('{n} picks each', { n: s.per_person }));
  if (!s.repeats) out.push(t('No repeats'));
  return out.join(' · ');
}

function Choice({ label, hint, value, options, onChange }) {
  return html`<label class="field">
    <span class="field-label">${label}</span>
    <select class="select" value=${String(value)} onChange=${(e) => { const o = options.find((x) => String(x.value) === e.currentTarget.value); if (o) onChange(o.value); }}>
      ${options.map((o) => html`<option key=${o.value} value=${String(o.value)}>${o.label}</option>`)}
    </select>
    ${hint ? html`<span class="field-hint">${hint}</span>` : null}
  </label>`;
}

function SettingsFields({ value, mode, onChange, members = 0 }) {
  const s = value;
  const set = (k, v) => onChange(cleanSettings({ ...s, [k]: v }));
  return html`<div class="party-settings">
    <div class="field">
      <span class="field-label">What can be added</span>
      <${Segmented} options=${ALLOW_OPTIONS} value=${s.allow} onChange=${(v) => set('allow', v)} small label="What can be added"/>
      <span class="field-hint">${t(ALLOW_INFO[s.allow])}</span>
    </div>
    <div class="party-settings-grid">
      <${Choice} label="Longest pick" value=${s.max_len} onChange=${(v) => set('max_len', v)}
        options=${SETTINGS.max_len.map((n) => ({ value: n, label: lenLabel(n) }))}/>
      ${mode === 'turns' ? html`<${Choice} label="Picks each person can queue" value=${s.per_person} onChange=${(v) => set('per_person', v)}
        options=${SETTINGS.per_person.map((n) => ({ value: n, label: String(n) }))}/>` : null}
      <${Choice} label="Who can pause and skip" value=${s.control} onChange=${(v) => set('control', v)}
        options=${[{ value: 'picker', label: t('Leader and whoever picked it') }, { value: 'leader', label: t('Only the leader') }]}/>
      <${Choice} label="Most people" value=${s.max_people} onChange=${(v) => set('max_people', v)}
        hint=${members > s.max_people ? t('Nobody is removed; new people can’t join until there’s room.') : null}
        options=${SETTINGS.max_people.map((n) => ({ value: n, label: String(n) }))}/>
    </div>
    <div class="party-toggles">
      <${Toggle} label="Vote to skip" desc="Anyone can vote. When most of the people online vote, it skips." checked=${s.vote_skip} onChange=${(v) => set('vote_skip', v)}/>
      <${Toggle} label="Show under Live now" desc="Turn off and only people with the link can find it." checked=${s.listed} onChange=${(v) => set('listed', v)}/>
      <${Toggle} label="Allow repeats" desc="The same link can be picked more than once." checked=${s.repeats} onChange=${(v) => set('repeats', v)}/>
    </div>
  </div>`;
}

function SettingsDialog({ room, layerId }) {
  const d = room.data;
  const [name, setName] = useState(d.party.name);
  const [mode, setMode] = useState(d.party.mode);
  const [settings, setSettings] = useState(d.party.settings);
  const [busy, setBusy] = useState(false);
  const submit = (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    room.update(name, mode, settings).then(() => { closeLayer(layerId); toast('Party settings saved', { icon: 'check' }); })
      .catch((err) => { errorToast(err); setBusy(false); });
  };
  return html`<form class="party-dialog" onSubmit=${submit}>
    <h2>Party settings</h2>
    <${Field} label="Party name" count=${name.length} max=${NAME_LIMIT}>
      <input class="input" value=${name} maxLength=${NAME_LIMIT} onInput=${(e) => setName(e.currentTarget.value)}/>
    </${Field}>
    <div class="field">
      <span class="field-label">How it plays</span>
      <${Segmented} options=${MODES} value=${mode} onChange=${setMode} label="How it plays"/>
      <span class="field-hint">${t(MODE_INFO[mode])}</span>
    </div>
    <${SettingsFields} value=${settings} mode=${mode} onChange=${setSettings} members=${d.members.length}/>
    <p class="field-hint">Changes apply to new picks. What’s already queued stays.</p>
    <div class="row-gap party-dialog-actions">
      <button type="button" class="btn btn-ghost" onClick=${() => closeLayer(layerId)}>Cancel</button>
      <button type="submit" class="btn btn-primary" disabled=${busy || !cleanName(name)}>Save</button>
    </div>
  </form>`;
}

// ------------------------------------------------------------ games ---
// Play something with the party while you watch: start a game (everyone gets
// an invite in the chat), join one someone started, and play it right here.
const GAME_KEY = 'anarchytext.partyGame.';
function loadPartyGame(id) {
  try { const v = JSON.parse(sessionStorage.getItem(GAME_KEY + id) || 'null'); return v && GAMES[v.game] && typeof v.id === 'string' ? { game: v.game, id: v.id, table: !!v.table } : null; } catch { return null; }
}
function savePartyGame(id, g) {
  try { if (g) sessionStorage.setItem(GAME_KEY + id, JSON.stringify(g)); else sessionStorage.removeItem(GAME_KEY + id); } catch { /* private window */ }
}
const INVITE_FRESH_MS = 30 * 60 * 1000;

function PartyGames({ chat, active, games, onClose }) {
  const [busy, setBusy] = useState(null);
  // Invites from the chat in the last half hour, newest first.
  const now = Date.now();
  const seen = new Set();
  const invites = (chat.list || []).slice().reverse()
    .map((m) => ({ m, inv: inviteIn(m.body) }))
    .filter(({ m, inv }) => inv && !m.pending && now - m.createdAt < INVITE_FRESH_MS && !seen.has(inv.id) && seen.add(inv.id))
    .slice(0, 4);
  const start = async (game) => {
    if (busy) return;
    setBusy(game);
    try { await games.start(game); } finally { setBusy(null); }
  };
  return html`<section class="card party-games">
    <div class="party-games-head pad-x">
      <h2 class="card-title"><${Icon} name="gamepad" size=${19}/> Games</h2>
      ${active ? null : html`<span class="muted small-text">${t('Play something with the party while you watch.')}</span>`}
    </div>
    <div class="pad party-games-body">
      ${active ? (active.table ? html`<${MiniTable} key=${active.id} id=${active.id} game=${active.game} onClose=${onClose}/>`
        : html`<${MiniGame} key=${active.id} id=${active.id} game=${active.game} onClose=${onClose} onSwitch=${(nid) => games.open(active.game, nid)}/>`) : html`
        <div class="party-games-pick">
          ${PARTY_GAMES.map((g) => html`<button type="button" class="party-game-btn" onClick=${() => start(g)} disabled=${!!busy}>
            ${busy === g ? html`<span class="spinner small"></span>` : html`<${Icon} name=${GAMES[g].icon} size=${22}/>`}<span>${t(GAMES[g].name)}</span></button>`)}
        </div>
        <p class="field-hint">${t('Everyone in the party gets an invite in the chat.')}</p>
        ${invites.length ? html`<div class="party-invites">
          <span class="field-label">${t('Invites from the party')}</span>
          ${invites.map(({ m, inv }) => { const u = getUser(m.userId); const mineInv = m.userId === state.uid; return html`<div class="party-invite" key=${inv.id}>
            <span class="party-invite-icon"><${Icon} name=${GAMES[inv.game].icon} size=${18}/></span>
            <span class="party-invite-text"><strong>${t(GAMES[inv.game].name)}</strong><span class="muted small-text">${mineInv ? t('Your invite') : u ? raw('@' + u.handle) : t('Someone')}</span></span>
            <button class="btn btn-outline btn-sm" onClick=${() => games.open(inv.game, inv.id, inv.table)}>${mineInv ? t('Open') : t('Join')}</button>
          </div>`; })}
        </div>` : null}`}
    </div>
  </section>`;
}

// ------------------------------------------------------------- the room ---
export function PartyRoom({ id }) {
  useStore();
  const room = usePartyRoom(id);
  const route = useRoute();
  const d = room.data;
  // Everyone in the party can chat.
  const chat = useChat('party', id, !!(d && !d.party.endedAt && memberOf(d) && me()));
  const side = useSideChat();
  // A game being played right here, in the party's Games card.
  const [activeGame, setActiveGame] = useState(() => loadPartyGame(id));
  const openGame = (g) => {
    setActiveGame(g);
    savePartyGame(id, g);
    if (g) setTimeout(() => document.querySelector('.party-games')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 60);
  };
  const partyGames = {
    open: (game, gid, table) => openGame({ game, id: gid, table: !!table }),
    // Start a table (everyone in the party can line up), invite everyone in the chat, and open it here.
    start: async (game) => {
      try {
        const tid = await createTable(game, { listed: false, level: game === 'runner' ? 'normal' : null });
        openGame({ game, id: tid, table: true });
        await chat.send(siteUrl(tableInviteLink(game, tid)));
      } catch (e) { errorToast(e); }
    },
  };
  // While you're in the party, its player keeps going as you look around the site.
  const inParty = !!(d && !d.party.endedAt && memberOf(d));
  useEffect(() => { if (inParty) dockParty(id); }, [inParty, id]);
  useEffect(() => { document.title = (d?.party?.name || t('Popcorn')) + ' · Anarchytext'; }, [d?.party?.name]);
  // An invite link (…?join=1) joins straight away once you're logged in.
  const wantsJoin = !!route.query.join;
  useEffect(() => {
    if (!wantsJoin || !d) return;
    const u = me();
    if (!u) return; // JoinCard asks them to log in and brings them back here
    setQuery({ join: null });
    if (d.party.endedAt || memberOf(d) || d.party.kicked.includes(u.id)) return;
    room.join().then(() => toast(t('You joined {name}', { name: d.party.name }), { icon: 'tv' })).catch(errorToast);
  }, [wantsJoin, !!d, state.uid]);

  if (d === undefined) {
    return html`<div><${PageHeader} title="Popcorn" backTo=${BASE}/>
      ${room.error ? html`<${Empty} mood="sad" title="Can’t load this party" body="Check your connection and try again."/>` : html`<div class="center pad"><${Spinner}/></div>`}</div>`;
  }
  if (d === null) {
    return html`<div><${PageHeader} title="Popcorn" backTo=${BASE}/>
      <${Empty} mood="sad" title="This party doesn’t exist" body="The link might be wrong." action=${html`<a class="btn btn-primary" href=${BASE}>See live parties</a>`}/></div>`;
  }
  if (d.party.endedAt) {
    return html`<div><${PageHeader} title=${raw(d.party.name)} backTo=${BASE}/>
      <${Empty} mood="sleepy" title="This party has ended" body="Start your own, or find another one that’s on now." action=${html`<a class="btn btn-primary" href=${BASE}>See live parties</a>`}/></div>`;
  }

  const mine = memberOf(d);
  const now = serverNow();
  const online = d.members.filter((m) => isOnline(m, now)).length;
  const chatNote = t('Only people in the party can see this chat.');
  const canRemove = (m) => m.userId === state.uid || isLeader(room.data);
  const chatSub = { room, text: () => { const it = room.data && nowPlaying(room.data); return it ? html`<${Icon} name="play" size=${11} filled/> ${raw(itemTitle(it))}` : null; } };
  const games = chat ? partyGames : null;
  return html`<div class="party-room">
    <${PageHeader} title=${raw(d.party.name)} backTo=${BASE}
      sub=${html`<span class="party-sub"><span>${modeLabel(d.party.mode)}</span><span class="dot">·</span><span class="online-text"><span class="online-dot on"></span>${t('{n} online', { n: online })}</span></span>`}
      actions=${html`${chat ? html`<${VoiceButton} room=${'party:' + d.party.id} title=${d.party.name} href=${'games/watch/' + d.party.id}/>` : null}${chat && !side ? html`<${ChatButton} chat=${chat} title=${raw(d.party.name)} note=${chatNote} canRemove=${canRemove} sub=${chatSub} games=${games}/>` : null}
        <button class="icon-btn" aria-label="Share" title="Share" onClick=${() => shareLink(partyInvite(d.party.id), { title: d.party.name })}><${Icon} name="share" size=${20}/></button>
        ${mine || canKick(d) ? html`<button class="icon-btn" aria-label="More" title="More" onClick=${(e) => roomMenu(e.currentTarget, room)}><${Icon} name="more" size=${20}/></button>` : null}`}/>
    <div class="party-body">
      <div class="party-main">
        ${mine ? html`<${StageSlot}/>` : html`<${JoinCard} room=${room}/>`}
        <${NowPlaying} room=${room}/>
        ${chat ? html`<${PartyGames} chat=${chat} active=${activeGame} games=${partyGames} onClose=${() => openGame(null)}/>` : null}
        ${mine ? (canAdd(d) ? html`<${AddPanel} room=${room}/>`
          : html`<section class="card pad party-leader-only"><${Icon} name="crown" size=${18}/><span>Only the party leader picks what plays in this party.</span></section>`) : null}
      </div>
      <div class=${cx('party-side', chat && side && 'has-chat')}>
        ${chat && side ? html`<${ChatPanel} chat=${chat} note=${chatNote} canRemove=${canRemove} games=${games}/>` : null}
        <${UpNext} room=${room}/>
        ${mine && d.party.mode === 'turns' ? html`<${MyPicks} room=${room}/>` : null}
        <${People} room=${room}/>
        <${History} room=${room}/>
      </div>
    </div>
  </div>`;
}

// Where the player goes on this page (the player itself lives in PartyDock,
// so it keeps playing on other pages).
function StageSlot() {
  const ref = useRef(null);
  useLayoutEffect(() => { setDockSlot(ref.current); return () => setDockSlot(null); }, []);
  return html`<div class="party-stage-slot" ref=${ref}></div>`;
}

function roomMenu(anchor, room) {
  const d = room.data;
  const leader = isLeader(d);
  const mine = memberOf(d);
  const items = [];
  if (leader) {
    items.push({ label: 'Party settings', icon: 'settings', onClick: () => openModal(SettingsDialog, { room }, { label: 'Party settings' }) });
  }
  items.push({ label: 'Copy invite link', icon: 'link', onClick: () => copyText(siteUrl(partyInvite(d.party.id))).then(() => toast('Invite link copied', { icon: 'link' })).catch(errorToast) });
  if (leader || canKick(d)) {
    items.push({
      label: 'End party', icon: 'x', danger: true,
      onClick: async () => {
        if (!(await confirmDialog({ title: 'End the party for everyone?', body: 'Everyone in it will be sent back to the list.', confirm: 'End party', danger: true }))) return;
        room.end().then(() => { undockParty(d.party.id); toast('Party ended', { icon: 'tv' }); }).catch(errorToast);
      },
    });
  }
  if (mine) {
    items.push({
      label: 'Leave party', icon: 'logout',
      onClick: async () => {
        const picks = d.party.mode === 'turns' ? myQueue(d).length : 0;
        if (picks && !(await confirmDialog({ title: 'Leave the party?', body: t('Your queued picks ({n}) will be removed.', { n: picks }), confirm: 'Leave' }))) return;
        room.leave().then(() => { undockParty(d.party.id); toast('You left the party', { icon: 'logout' }); navigate(BASE); }).catch(errorToast);
      },
    });
  }
  openMenu(anchor, items);
}

function JoinCard({ room }) {
  const d = room.data;
  const u = me();
  const [busy, setBusy] = useState(false);
  const kicked = u && d.party.kicked.includes(u.id);
  const full = d.members.length >= d.party.settings.max_people;
  const next = encodeURIComponent(partyPath(d.party.id) + '?join=1');
  const join = () => withAuth(async () => {
    setBusy(true);
    try { await room.join(); } catch (e) { errorToast(e); }
    setBusy(false);
  }, 'join the party');
  return html`<section class="party-stage-wrap"><div class="party-stage idle party-join">
    <span class="party-idle-icon"><${Icon} name="tv" size=${40}/></span>
    ${kicked ? html`<strong>The party leader removed you from this party</strong>`
      : html`<strong>${room.removed === 'away' ? t('You were away for a while, so you left the party') : t('Join to watch along')}</strong>
        <span class="small-text">${t('People here: {n}', { n: d.members.length })}${full ? html`<span class="dot">·</span>${t('The party is full')}` : null}</span>
        ${!u ? html`<div class="row-gap"><a class="btn btn-primary" href=${'login?next=' + next}>Log in to join</a><a class="btn btn-outline" href=${'signup?next=' + next}>Sign up</a></div>`
          : html`<button class="btn btn-primary" onClick=${join} disabled=${busy || full}><${Icon} name="play" size=${16} filled/> ${room.removed ? t('Join again') : t('Join party')}</button>`}`}
  </div></section>`;
}

function Who({ id }) {
  const u = getUser(id);
  return u ? html`<a class="link" href=${'u/' + u.handle}>${raw('@' + u.handle)}</a>` : html`<span>${t('someone who left')}</span>`;
}

function NowPlaying({ room }) {
  const d = room.data;
  const it = nowPlaying(d);
  const [busy, setBusy] = useState(false);
  if (!it) return null;
  const voting = canVoteSkip(d);
  const voted = d.party.skipVotes.includes(state.uid);
  const have = votesFor(d);
  const need = votesNeeded(d);
  const vote = () => {
    if (busy || voted) return;
    setBusy(true);
    room.voteSkip(it.id).catch(errorToast).finally(() => setBusy(false));
  };
  return html`<div class="party-now">
    <div class="party-now-text">
      <strong class="party-now-title">${raw(itemTitle(it))}</strong>
      <span class="muted small-text">${tx('Picked by {who}', { who: html`<${Who} id=${it.addedBy}/>` })}<span class="dot">·</span>${raw(siteName(it.url))}</span>
    </div>
    ${voting ? html`<button class=${cx('btn btn-sm party-vote', voted ? 'btn-outline on' : 'btn-outline')} onClick=${vote} disabled=${busy || voted}
      title=${voted ? t('You voted to skip') : t('Vote to skip')} aria-pressed=${voted}>
      <${Icon} name="skip" size=${15}/><span>${voted ? t('Voted') : t('Skip')}</span><span class="party-vote-count">${have}/${need}</span></button>`
    : d.party.settings.vote_skip && have > 0 ? html`<span class="muted small-text party-vote-note">${t('Votes to skip: {n}/{need}', { n: have, need })}</span>` : null}
    <a class="icon-btn" href=${it.url} target="_blank" rel="noopener noreferrer" aria-label="Open the original" title="Open the original"><${Icon} name="external" size=${18}/></a>
  </div>`;
}

// ------------------------------------------------------------ adding ---
const TABS = [
  { id: 'youtube', label: 'YouTube' },
  { id: 'web', label: 'Web' },
  { id: 'link', label: 'Paste a link' },
];
// Web search (free: Dailymotion and the Internet Archive) is left out where
// the party only takes YouTube. In music-only parties it looks for music.
const tabsFor = (allow) => (allow === 'youtube' ? TABS.filter((x) => x.id !== 'web') : TABS);
const WEB_HINT = {
  any: 'Videos from Dailymotion, and films and music from the Internet Archive. Internet Archive picks play in sync for everyone.',
  video: 'Videos from Dailymotion, and films from the Internet Archive. Internet Archive picks play in sync for everyone.',
  music: 'Music from the Internet Archive. It plays in sync for everyone.',
};
const LINK_HINT = {
  any: 'YouTube, Vimeo, SoundCloud, Spotify, Twitch, Dailymotion, or a direct link to a video or audio file. Anything else is shared as a link everyone can open.',
  music: 'Music on YouTube, SoundCloud or Spotify, or a direct link to an audio file.',
  video: 'YouTube, Vimeo, Twitch, Dailymotion, or a direct link to a video file.',
  youtube: 'A YouTube link.',
};

function AddPanel({ room }) {
  const [tab, setTab] = useState('youtube');
  const [text, setText] = useState({ youtube: '', web: '', link: '' });
  const [res, setRes] = useState({}); // per tab: { status, results, q }
  const [adding, setAdding] = useState(null);
  const d = room.data;
  const allow = d.party.settings.allow;
  const tabs = tabsFor(allow);
  useEffect(() => { if (!tabs.some((x) => x.id === tab)) setTab('youtube'); }, [allow]);
  const queued = myQueue(d).length;
  const limit = queueLimit(d);
  const full = queued >= limit;
  // Results the party won't take are shown greyed out, with the reason.
  const infoFor = (r) => {
    const c = classify(r.url);
    return c ? { url: c.url, kind: c.kind, title: r.title || '', thumb: r.thumb || (c.kind === 'youtube' ? youtubeThumb(c.id) : null), duration: r.duration || null, music: r.music ?? (tab === 'youtube' && allow === 'music' ? true : null) } : null;
  };

  const add = async (info, key) => {
    if (adding) return;
    setAdding(key);
    try {
      await room.add(info);
      toast(d.party.mode === 'turns' ? t('Added to your picks') : t('Added to the queue'), { icon: 'check' });
      return true;
    } catch (e) { errorToast(e); return false; } finally { setAdding(null); }
  };
  const addResult = (r) => {
    const info = infoFor(r);
    if (info) add(info, r.url);
  };
  const addLink = (e) => { e && e.preventDefault(); return addUrl(text.link.trim()); };
  const addUrl = async (v) => {
    if (!v) return;
    if (!classify(v)) { toast('That isn’t a link', { kind: 'error', icon: 'alert' }); return; }
    setAdding('link');
    let info;
    try { info = await linkInfo(v); } catch (err) { errorToast(err); setAdding(null); return; }
    setAdding(null);
    // A YouTube link in a music-only party: trust the person adding it.
    if (allow === 'music' && info.kind === 'youtube' && info.music == null) info = { ...info, music: true };
    if (await add(info, 'link')) setText((x) => ({ ...x, link: '' }));
  };
  // YouTube can't be shown inside another site, and a site can't see what you
  // click in a YouTube tab. So: find the video on YouTube, tap its "Copy link",
  // come back, and "Paste and add" reads the copied link and adds it.
  const linkRef = useRef(null);
  const [back, setBack] = useState(false); // came back from looking on YouTube
  const away = useRef(false);
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible' && away.current) { away.current = false; setBack(true); } };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => { document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('focus', onVisible); };
  }, []);
  const lookOnYouTube = () => { away.current = true; setBack(false); };
  const pasteAndAdd = async () => {
    let copied = '';
    try { copied = (await navigator.clipboard.readText()).trim(); } catch { /* the browser said no */ }
    // "Copy link" gives just the link; sharing sometimes adds words around it.
    const url = (copied.match(/https?:\/\/\S+/) || [])[0] || copied;
    if (url && classify(url)) { setBack(false); await addUrl(url); return; }
    // Couldn't read it: paste by hand.
    setTab('link');
    setTimeout(() => linkRef.current?.focus(), 50);
    toast(copied ? 'That isn’t a link' : 'Paste the link into the box', { icon: 'link' });
  };
  const pasteBtn = (cls = 'btn btn-outline btn-sm') => html`<button type="button" class=${cls} onClick=${pasteAndAdd} disabled=${!!adding || full}>
    ${adding === 'link' ? html`<span class="spinner small"></span>` : html`<${Icon} name="clipboard" size=${15}/>`} ${t('Paste and add')}</button>`;
  const ytBtn = (q) => html`<a class="btn btn-outline btn-sm" href=${q ? youtubeSearchUrl(q) : 'https://www.youtube.com/'} target="_blank" rel="noopener noreferrer" onClick=${lookOnYouTube}>
    <${Icon} name="external" size=${15}/> ${q ? t('Search on YouTube') : t('Browse YouTube')}</a>`;
  const search = async (e) => {
    e.preventDefault();
    const q = text[tab].trim();
    if (!q) return;
    setRes((x) => ({ ...x, [tab]: { status: 'loading', q } }));
    try {
      const r = await searchFor(tab, q, { music: allow === 'music', video: allow === 'video' });
      // YouTube searches used up for today: web results stand in (not in a YouTube-only party).
      const results = r.ok && r.fallback && allow === 'youtube' ? [] : r.results;
      setRes((x) => ({ ...x, [tab]: r.ok ? { status: 'done', q, results, fallback: r.fallback } : { status: 'unconfigured', q } }));
    } catch (err) {
      setRes((x) => ({ ...x, [tab]: { status: 'error', q, message: err.message } }));
    }
  };
  const cur = res[tab] || { status: 'idle' };
  const setQ = (v) => setText((x) => ({ ...x, [tab]: v }));

  return html`<section class="card party-add">
    <div class="party-add-head pad-x">
      <h2 class="card-title">${d.party.mode === 'turns' ? t('Add a pick') : t('Add to the queue')}</h2>
      ${d.party.mode === 'turns' ? html`<span class=${cx('small-text', full ? 'party-full' : 'muted')}>${t('{n} of {max} queued', { n: queued, max: limit })}</span>` : null}
    </div>
    ${allow !== 'any' || d.party.settings.max_len ? html`<p class="party-rules small-text pad-x">
      ${allow !== 'any' ? html`<span class="party-tag">${t(ALLOW_LABEL[allow])}</span>` : null}
      ${d.party.settings.max_len ? html`<span class="party-tag">${t('Up to {time} each', { time: lenLabel(d.party.settings.max_len) })}</span>` : null}
    </p>` : null}
    <${Tabs} tabs=${tabs} active=${tab} onChange=${setTab}/>
    <div class="pad party-add-body">
      ${tab === 'link' ? html`<form class="party-search" onSubmit=${addLink}>
          <input class="input" type="url" inputMode="url" ref=${linkRef} value=${text.link} onInput=${(e) => setQ(e.currentTarget.value)} placeholder="https://…" aria-label="Link"/>
          <button class="btn btn-primary" type="submit" disabled=${!text.link.trim() || !!adding}>${adding === 'link' ? html`<span class="spinner small"></span>` : html`<${Icon} name="plus" size=${16}/>`} Add</button>
        </form>
        <p class="field-hint">${t(LINK_HINT[allow])}</p>
        <div class="row-gap">${pasteBtn()}</div>`
      : html`<form class="party-search" onSubmit=${search}>
          <input class="input" type="search" enterKeyHint="search" value=${text[tab]} onInput=${(e) => setQ(e.currentTarget.value)}
            placeholder=${tab === 'youtube' ? 'Search YouTube' : 'Search the web'} aria-label=${tab === 'youtube' ? 'Search YouTube' : 'Search the web'}/>
          <button class="btn btn-primary" type="submit" disabled=${!text[tab].trim() || cur.status === 'loading'}><${Icon} name="search" size=${16}/> Search</button>
        </form>
        ${tab === 'web' && cur.status !== 'done' ? html`<p class="field-hint">${t(WEB_HINT[allow] || WEB_HINT.any)}</p>` : null}
        ${tab === 'youtube' ? html`<div class=${cx('party-yt-copy', back && 'back')}>
          <span class=${cx('small-text', !back && 'muted')}>${back ? t('Copied a video’s link? Add it in one tap.') : t('Or find it on YouTube, tap Share → Copy link, and come back.')}</span>
          <div class="row-gap">${ytBtn(text.youtube.trim())}${pasteBtn(back ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm')}</div>
        </div>` : null}
        ${cur.status === 'loading' ? html`<div class="center pad"><${Spinner}/></div>` : null}
        ${cur.status === 'error' ? html`<p class="field-error">${cur.message}</p>
          ${tab === 'youtube' ? html`<div class="row-gap party-fallback-btns">${ytBtn(cur.q)}${pasteBtn()}</div>` : null}` : null}
        ${cur.status === 'done' && cur.fallback === 'quota' ? html`<div class="party-fallback">
          <p class="small-text">${allow === 'youtube' ? t('YouTube search is out of free searches for today. Find the video on YouTube, then paste its link here.')
            : t('YouTube search is out of free searches for today, so these are from the web instead. For a YouTube video, find it on YouTube, then paste its link here.')}</p>
          <div class="row-gap">${ytBtn(cur.q)}${pasteBtn()}</div>
        </div>` : null}
        ${cur.status === 'unconfigured' ? html`<div class="party-fallback">
          <p class="small-text">${REMOTE ? t('Search inside Anarchytext isn’t switched on yet.') : t('Search isn’t available in the demo.')} ${t('Search in a new tab, then copy the link and paste it here.')}</p>
          <div class="row-gap">
            ${tab === 'youtube' ? ytBtn(cur.q) : html`<a class="btn btn-outline btn-sm" href=${webSearchUrl(cur.q)} target="_blank" rel="noopener noreferrer" onClick=${lookOnYouTube}>
              <${Icon} name="external" size=${15}/> ${t('Search the web')}</a>`}
            ${pasteBtn()}
          </div>
        </div>` : null}
        ${cur.status === 'done' ? (cur.results.length ? html`<ul class="party-results">
          ${cur.results.map((r) => {
            const c = classify(r.url);
            const info = infoFor(r);
            const no = info ? pickProblem(d, info, { queued: false }) : null;
            return html`<li key=${r.url} class=${cx('party-result', no && 'off')}>
              <${Thumb} src=${r.thumb} kind=${c?.kind}/>
              <span class="party-result-text">
                <strong>${raw(r.title || siteName(r.url))}</strong>
                <span class="muted small-text">${raw([r.by, siteName(r.url)].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(' · '))}${r.duration ? html`<span class="dot">·</span>${fmtTime(r.duration)}` : null}</span>
                ${no ? html`<span class="party-result-no small-text">${t(no)}</span>` : r.description ? html`<span class="party-result-desc small-text">${raw(r.description)}</span>` : null}
              </span>
              <button class="btn btn-outline btn-sm" onClick=${() => addResult(r)} disabled=${!!adding || !!no || full} aria-label=${t('Add “{title}”', { title: r.title || siteName(r.url) })}>
                ${adding === r.url ? html`<span class="spinner small"></span>` : html`<${Icon} name="plus" size=${15}/>`}<span class="party-add-label">Add</span></button>
            </li>`;
          })}
        </ul>` : cur.fallback && allow === 'youtube' ? null : html`<p class="muted small-text">${t('Nothing found for “{q}”', { q: cur.q })}</p>`) : null}`}
    </div>
  </section>`;
}

// ------------------------------------------------------------- queue ---
// Drag rows by their handle (mouse or touch), or focus the handle and use
// the arrow keys. `onMove` gets the new order of ids.
function useSortable(ids, onMove) {
  const [drag, setDrag] = useState(null); // { id, from, to, y0, dy, rects }
  const rows = useRef(new Map());
  const refocus = useRef(null);
  useLayoutEffect(() => {
    const id = refocus.current;
    refocus.current = null;
    if (id) rows.current.get(id)?.querySelector('.party-grip')?.focus();
  });
  const moveTo = (from, to) => {
    if (to === from || to < 0 || to >= ids.length) return;
    const next = [...ids];
    const [x] = next.splice(from, 1);
    next.splice(to, 0, x);
    onMove(next);
  };
  const grip = (id) => ({
    onPointerDown: (e) => {
      if (e.button) return;
      const from = ids.indexOf(id);
      const rects = ids.map((x) => rows.current.get(x)?.getBoundingClientRect());
      if (from < 0 || rects.some((r) => !r)) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture?.(e.pointerId);
      setDrag({ id, from, to: from, y0: e.clientY, dy: 0, rects });
    },
    onPointerMove: (e) => {
      if (!drag || drag.id !== id) return;
      const dy = e.clientY - drag.y0;
      const r = drag.rects[drag.from];
      const mid = r.top + r.height / 2 + dy;
      let to = 0;
      drag.rects.forEach((x, i) => { if (i !== drag.from && mid > x.top + x.height / 2) to++; });
      setDrag({ ...drag, dy, to });
    },
    onPointerUp: () => { if (!drag || drag.id !== id) return; const { from, to } = drag; setDrag(null); moveTo(from, to); },
    onPointerCancel: () => setDrag(null),
    onKeyDown: (e) => {
      const from = ids.indexOf(id);
      const to = e.key === 'ArrowUp' ? from - 1 : e.key === 'ArrowDown' ? from + 1 : e.key === 'Home' ? 0 : e.key === 'End' ? ids.length - 1 : null;
      if (to == null) return;
      e.preventDefault();
      refocus.current = id;
      moveTo(from, Math.max(0, Math.min(ids.length - 1, to)));
    },
  });
  // Where each row sits while one is being dragged.
  const place = (id, i) => {
    if (!drag) return null;
    if (id === drag.id) return { transform: `translateY(${drag.dy}px)` };
    const h = drag.rects[drag.from].height;
    if (drag.from < drag.to && i > drag.from && i <= drag.to) return { transform: `translateY(${-h}px)` };
    if (drag.from > drag.to && i >= drag.to && i < drag.from) return { transform: `translateY(${h}px)` };
    return { transform: 'translateY(0)' };
  };
  const rowRef = (id) => (el) => { if (el) rows.current.set(id, el); else rows.current.delete(id); };
  return { drag, grip, place, rowRef };
}

function QueueRow({ room, item, note, off, removable, sort, i }) {
  const remove = () => room.remove(item.id).then(() => toast('Removed from the queue', { icon: 'trash' })).catch(errorToast);
  const dragging = sort?.drag?.id === item.id;
  return html`<li class=${cx('party-q', off && 'off', sort && 'sortable', dragging && 'dragging', sort?.drag && !dragging && 'shifting')}
    ref=${sort ? sort.rowRef(item.id) : undefined} style=${sort ? sort.place(item.id, i) : undefined}>
    ${sort ? html`<button type="button" class="party-grip" ...${sort.grip(item.id)}
      aria-label=${t('Reorder “{title}”', { title: itemTitle(item) })} title=${t('Drag to reorder, or use the arrow keys')}>
      <${Icon} name="grip" size=${16}/></button>` : null}
    <${Thumb} src=${item.thumb} kind=${item.kind}/>
    <span class="party-q-text">
      <span class="party-q-title">${raw(itemTitle(item))}</span>
      <span class="muted small-text"><${Who} id=${item.addedBy}/>${item.duration ? html`<span class="dot">·</span>${fmtTime(item.duration)}` : null}${note ? html`<span class="dot">·</span><span class=${cx(off && 'party-away')}>${note}</span>` : null}</span>
    </span>
    ${removable ? html`<button class="icon-btn sm" aria-label="Remove" title="Remove" onClick=${remove}><${Icon} name="x" size=${16}/></button>` : null}
  </li>`;
}

const reorder = (room) => (ids) => room.reorder(ids).catch(errorToast);

function UpNext({ room }) {
  const d = room.data;
  const list = upNext(d);
  const leader = isLeader(d);
  const firstOnline = list.findIndex((x) => x.online);
  // In a leader-picks party the leader can put the whole queue in order.
  const canSort = d.party.mode === 'leader' && leader && list.length > 1 && sortableQueue(d).length === list.length;
  const shown = list.slice(0, 30);
  const sort = useSortable(shown.map((x) => x.item.id), reorder(room));
  return html`<section class="card">
    <h2 class="card-title pad-x party-card-head">Up next</h2>
    ${list.length ? html`<ul class="party-qlist">
      ${shown.map((x, i) => html`<${QueueRow} key=${x.item.id} room=${room} item=${x.item} off=${!x.online} i=${i} sort=${canSort ? sort : null}
        note=${!x.online ? t('Away — skipped') : i === firstOnline ? t('Next') : null}
        removable=${!!memberOf(d) && (x.item.addedBy === state.uid || leader)}/>`)}
    </ul>` : html`<p class="muted small-text pad-x pad-b">${d.party.mode === 'turns' ? t('Nothing queued. Everyone can add picks.') : t('Nothing queued.')}</p>`}
  </section>`;
}

function MyPicks({ room }) {
  const d = room.data;
  const mine = myQueue(d);
  const sort = useSortable(mine.map((it) => it.id), reorder(room));
  return html`<section class="card">
    <h2 class="card-title pad-x party-card-head">Your picks</h2>
    ${mine.length ? html`<ul class="party-qlist">${mine.map((it, i) => html`<${QueueRow} key=${it.id} room=${room} item=${it} removable i=${i} sort=${mine.length > 1 ? sort : null}/>`)}</ul>`
      : html`<p class="muted small-text pad-x pad-b">You haven’t queued anything. Your picks play when your turn comes.</p>`}
    ${mine.length > 1 ? html`<p class="muted small-text pad-x pad-b party-sort-hint">${t('Drag to reorder. The top one plays at your next turn.')}</p>` : null}
  </section>`;
}

function awayFor(ms) {
  const m = Math.floor(ms / 60000);
  return m < 1 ? t('Away') : t('Away · {n} min', { n: m });
}

function People({ room }) {
  const d = room.data;
  const now = serverNow();
  const leader = isLeader(d);
  const kick = canKick(d);
  const it = nowPlaying(d);
  const members = [...d.members].sort((a, b) => a.joinedAt - b.joinedAt || (a.userId < b.userId ? -1 : 1));
  const manage = (e, m) => {
    const u = getUser(m.userId);
    const handle = u ? u.handle : '?';
    openMenu(e.currentTarget, [
      leader ? { label: 'Make party leader', icon: 'crown', onClick: () => room.setHost(m.userId).then(() => toast(t('@{handle} leads the party now', { handle }), { icon: 'crown' })).catch(errorToast) } : null,
      kick ? {
        label: 'Remove from party', icon: 'ban', danger: true,
        onClick: async () => {
          if (!(await confirmDialog({ title: t('Remove @{handle} from the party?', { handle }), body: 'They won’t be able to join this party again.', confirm: 'Remove', danger: true }))) return;
          room.kick(m.userId).then(() => toast(t('Removed @{handle}', { handle }), { icon: 'ban' })).catch(errorToast);
        },
      } : null,
    ].filter(Boolean));
  };
  return html`<section class="card">
    <h2 class="card-title pad-x party-card-head">${t('People ({n})', { n: members.length })}</h2>
    <ul class="party-people">
      ${members.map((m) => {
        const u = getUser(m.userId);
        const on = isOnline(m, now);
        const picking = it && it.addedBy === m.userId && d.party.mode === 'turns';
        return html`<li key=${m.userId} class=${cx('party-person', !on && 'off')}>
          <span class="party-person-av">${u ? html`<${Avatar} user=${u} size=${36}/>` : html`<span class="party-thumb"><${Icon} name="user" size=${18}/></span>`}
            <span class=${cx('online-dot', on && 'on')} title=${on ? 'Online' : 'Away'}></span></span>
          <span class="party-person-text">
            <span class="party-person-name">${u ? html`<${UserName} user=${u} handle=${false} title=${false}/>` : t('Someone')}
              ${d.party.hostId === m.userId ? html`<span class="party-tag leader"><${Icon} name="crown" size=${12}/> Leader</span>` : null}
              ${picking ? html`<span class="party-tag"><${Icon} name="play" size=${10} filled/> Their pick</span>` : null}</span>
            <span class="muted small-text">${u ? raw('@' + u.handle) : null}${u ? html`<span class="dot">·</span>` : null}${on ? t('Online') : awayFor(now - m.lastSeen)}</span>
          </span>
          ${m.userId !== state.uid && (leader || kick) ? html`<button class="icon-btn sm" aria-label="Manage" title="Manage" onClick=${(e) => manage(e, m)}><${Icon} name="more" size=${18}/></button>` : null}
        </li>`;
      })}
    </ul>
    <p class="muted small-text pad-x pad-b">${t('Away for {a} seconds: turn skipped. Away for {b} minutes: out of the party.', { a: ONLINE_MS / 1000, b: REMOVE_MS / 60000 })}</p>
  </section>`;
}

function History({ room }) {
  const list = played(room.data).slice(0, 8);
  if (!list.length) return null;
  return html`<section class="card">
    <h2 class="card-title pad-x party-card-head">Played</h2>
    <ul class="party-qlist">${list.map((it) => html`<li key=${it.id} class="party-q">
      <${Thumb} src=${it.thumb} kind=${it.kind}/>
      <span class="party-q-text"><a class="party-q-title" href=${it.url} target="_blank" rel="noopener noreferrer">${raw(itemTitle(it))}</a>
        <span class="muted small-text"><${Who} id=${it.addedBy}/></span></span>
    </li>`)}</ul>
  </section>`;
}
