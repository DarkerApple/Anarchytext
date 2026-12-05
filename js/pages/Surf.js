// Wander pages: the list of rooms (and opening one), and a room: the
import { VoiceButton } from '../components/Voice.js';
// Wikipedia race everyone in it plays together, one click each.
import { html, raw, t, tx, useState, useEffect, useRef } from '../lib.js';
import { Icon } from '../icons.js';
import { PageHeader, Empty, Avatar, UserName, Field, Segmented, Toggle, Spinner, cx } from '../components/common.js';
import { SurfBrowser } from '../components/SurfBrowser.js';
import { ChatButton, ChatPanel, useSideChat } from '../components/Chat.js';
import { useStore, me, getUser, state } from '../store.js';
import { navigate, useRoute, setQuery } from '../router.js';
import { openMenu, openModal, closeLayer, confirmDialog, toast, errorToast, shareLink } from '../ui.js';
import { copyText, siteUrl } from '../utils.js';
import { useTitle } from './util.js';
import { useChat } from '../chat.js';
import {
  useLiveSurfs, useSurfRoom, createSurf, cleanName, NAME_LIMIT, CLICK_LENGTHS, memberOf, isDriver, isHost, isOnline, timeLeft,
  turnOrder, surfInvite, serverNow, racing, pathOf, wikiLang, WIKIS,
} from '../surf.js';
import { WIKI_NAMES, randomPair, findArticle, suggest, summary, articleUrl } from '../wiki.js';

const BASE = 'games/surf';
const roomPath = (id) => BASE + '/' + id;
const at = (u) => (u ? '@' + u.handle : t('Someone'));
const fmtClock = (ms) => { const s = Math.ceil(ms / 1000); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const secsLabel = (secs) => (secs % 60 === 0 ? t('{n} min', { n: secs / 60 }) : t('{n} sec', { n: secs }));
const CLICK_OPTIONS = CLICK_LENGTHS.map((s) => ({ value: String(s), label: secsLabel(s) }));
const clicksText = (n) => t(n === 1 ? '{n} click' : '{n} clicks', { n });

function useTicker(ms) {
  const [, set] = useState(0);
  useEffect(() => { const i = setInterval(() => set((x) => x + 1), ms); return () => clearInterval(i); }, [ms]);
}

// ------------------------------------------------------------- the list ---
export function SurfHub() {
  useTitle('Wander');
  useStore();
  const { list, mine } = useLiveSurfs();
  const u = me();
  const route = useRoute();
  return html`<div class="surf-hub">
    <${PageHeader} title="Wander" sub="A Wikipedia race, together" backTo="games"/>
    <div class="settings-body stack">
      ${mine ? html`<a class="card pad party-back" href=${roomPath(mine.id)}>
        <span class="party-back-icon"><${Icon} name="globe" size=${22}/></span>
        <span class="party-back-text"><span class="muted small-text">You’re in a room</span><strong>${raw(mine.name)}</strong></span>
        <span class="btn btn-primary btn-sm">Go back</span>
      </a>` : null}
      ${u ? html`<${StartRoom}/>` : html`<section class="card pad party-intro">
        <h2 class="card-title"><${Icon} name="globe" size=${20}/> Race through Wikipedia together</h2>
        <p class="muted">Log in to open a room or join one.</p>
        <div class="row-gap"><a class="btn btn-primary" href=${'login?next=' + encodeURIComponent(route.href)}>Log in</a>
          <a class="btn btn-outline" href=${'signup?next=' + encodeURIComponent(route.href)}>Sign up</a></div>
      </section>`}
      <section class="card">
        <h2 class="card-title pad-x party-card-head">Rooms on now</h2>
        ${list === null ? html`<div class="center pad"><${Spinner}/></div>`
          : list.length ? html`<div class="party-list">${list.map((r) => html`<${RoomRow} key=${r.id} r=${r}/>`)}</div>`
          : html`<p class="muted small-text pad-x pad-b">No rooms right now. Open one and share the link.</p>`}
      </section>
      <section class="card pad party-how">
        <h2 class="card-title">How it works</h2>
        <ul>
          <li><${Icon} name="flag" size=${18}/><span>${t('Everyone in the room races together from one Wikipedia article to another.')}</span></li>
          <li><${Icon} name="users" size=${18}/><span>${t('Take turns: each person clicks one link, then it’s the next person’s turn.')}</span></li>
          <li><${Icon} name="trophy" size=${18}/><span>${t('Every click counts. Get to the goal in as few clicks as you can.')}</span></li>
          <li><${Icon} name="info" size=${18}/><span>${t('Only links to other articles count: no searching, and no going back.')}</span></li>
        </ul>
      </section>
    </div>
  </div>`;
}

function RaceLine({ start, goal }) {
  return html`<span class="wander-line"><span>${raw(start)}</span><${Icon} name="chevronRight" size=${13}/><strong>${raw(goal)}</strong></span>`;
}

function RoomRow({ r }) {
  return html`<a class="party-row" href=${roomPath(r.id)}>
    <span class="party-thumb lg surf-thumb"><${Icon} name="globe" size=${22}/></span>
    <span class="party-row-main">
      <strong class="party-row-name">${raw(r.name)}</strong>
      <span class="party-row-now">${r.goalTitle ? html`<${RaceLine} start=${r.startTitle} goal=${r.goalTitle}/>` : html`<span>${t('No race yet')}</span>`}</span>
      <span class="party-row-meta">
        ${r.goalTitle ? html`<span>${r.wonAt ? tx('Got there in {n}', { n: clicksText(r.clicks) }) : clicksText(r.clicks)}</span><span class="dot">·</span>` : null}
        <span class="online-text"><span class="online-dot on"></span>${t('{n} online', { n: r.online })}</span><span class="dot">·</span><span>${raw(WIKI_NAMES[r.wiki] || r.wiki)}</span></span>
    </span>
  </a>`;
}

function StartRoom() {
  const u = me();
  const [name, setName] = useState(() => t('{name}’s room', { name: u.name }).slice(0, NAME_LIMIT));
  const [secs, setSecs] = useState('60');
  const [wiki, setWiki] = useState(wikiLang());
  const [listed, setListed] = useState(true);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try { navigate(roomPath(await createSurf(name, Number(secs), listed, wiki))); } catch (err) { errorToast(err); setBusy(false); }
  };
  return html`<form class="card pad party-start" onSubmit=${submit}>
    <h2 class="card-title"><${Icon} name="globe" size=${20}/> Open a room</h2>
    <${Field} label="Room name" count=${name.length} max=${NAME_LIMIT}>
      <input class="input" value=${name} maxLength=${NAME_LIMIT} onInput=${(e) => setName(e.currentTarget.value)} placeholder="Wiki rabbit hole"/>
    </${Field}>
    <label class="field">
      <span class="field-label">Wikipedia</span>
      <select class="input" value=${wiki} onChange=${(e) => setWiki(e.currentTarget.value)} aria-label="Wikipedia">
        ${WIKIS.map((w) => html`<option value=${w}>${raw(WIKI_NAMES[w])}</option>`)}
      </select>
    </label>
    <div class="field">
      <span class="field-label">Time for each click</span>
      <${Segmented} options=${CLICK_OPTIONS} value=${secs} onChange=${setSecs} label="Time for each click"/>
    </div>
    <${Toggle} checked=${listed} onChange=${setListed} label="Show under Rooms on now" desc="Off: only people you send the link to can find it."/>
    <button class="btn btn-primary btn-block" type="submit" disabled=${busy || !cleanName(name)}><${Icon} name="globe" size=${16}/> Open room</button>
  </form>`;
}

// ------------------------------------------------------------- a room ---
export function SurfRoom({ id }) {
  useStore();
  const room = useSurfRoom(id);
  const route = useRoute();
  const d = room.data;
  const chat = useChat('surf', id, !!(d && !d.room.endedAt && memberOf(d) && me()));
  const side = useSideChat();
  useTicker(1000);
  useEffect(() => { document.title = (d?.room?.name || t('Wander')) + ' · Anarchytext'; }, [d?.room?.name]);
  // Invite links (…?join=1) join straight away once you're logged in.
  const wantsJoin = !!route.query.join;
  useEffect(() => {
    if (!wantsJoin || !d) return;
    const u = me();
    if (!u) return;
    setQuery({ join: null });
    if (d.room.endedAt || memberOf(d) || d.room.kicked.includes(u.id)) return;
    room.join().then(() => toast(t('You joined {name}', { name: d.room.name }), { icon: 'globe' })).catch(errorToast);
  }, [wantsJoin, !!d, state.uid]);

  if (d === undefined) {
    return html`<div><${PageHeader} title="Wander" backTo=${BASE}/>
      ${room.error ? html`<${Empty} mood="sad" title="Can’t load this room" body="Check your connection and try again."/>` : html`<div class="center pad"><${Spinner}/></div>`}</div>`;
  }
  if (d === null) {
    return html`<div><${PageHeader} title="Wander" backTo=${BASE}/>
      <${Empty} mood="sad" title="This room doesn’t exist" body="The link might be wrong." action=${html`<a class="btn btn-primary" href=${BASE}>See rooms on now</a>`}/></div>`;
  }
  if (d.room.endedAt) {
    return html`<div><${PageHeader} title=${raw(d.room.name)} backTo=${BASE}/>
      <${Empty} mood="sleepy" title="This room has closed" body="Open your own, or find another one that’s on now." action=${html`<a class="btn btn-primary" href=${BASE}>See rooms on now</a>`}/></div>`;
  }

  const mine = memberOf(d);
  const online = d.members.filter((m) => isOnline(m)).length;
  const chatNote = t('Only people in the room can see this chat.');
  const canRemove = (m) => m.userId === state.uid || isHost(room.data);
  const chatSub = { room, text: () => (room.data?.room.goalTitle ? tx('Goal: {title}', { title: room.data.room.goalTitle }) : null) };
  return html`<div class="surf-room">
    <${PageHeader} title=${raw(d.room.name)} backTo=${BASE}
      sub=${html`<span class="party-sub"><span>${raw(WIKI_NAMES[d.room.wiki] || d.room.wiki)}</span><span class="dot">·</span><span class="online-text"><span class="online-dot on"></span>${t('{n} online', { n: online })}</span></span>`}
      actions=${html`${chat ? html`<${VoiceButton} room=${'surf:' + d.room.id} title=${d.room.name} href=${roomPath(d.room.id)}/>` : null}${chat && !side ? html`<${ChatButton} chat=${chat} title=${raw(d.room.name)} note=${chatNote} canRemove=${canRemove} sub=${chatSub}/>` : null}
        <button class="icon-btn" aria-label="Share" title="Share" onClick=${() => shareLink(surfInvite(d.room.id), { title: d.room.name })}><${Icon} name="share" size=${20}/></button>
        <button class="icon-btn" aria-label="More" title="More" onClick=${(e) => roomMenu(e.currentTarget, room)}><${Icon} name="more" size=${20}/></button>`}/>
    <div class="party-body surf-body">
      <div class="party-main">
        ${mine ? html`<${RaceBar} room=${room}/>
          ${d.room.wonAt ? html`<${Finish} room=${room}/>` : racing(d) ? html`<${TurnBar} room=${room}/>` : html`<${StartRace} room=${room}/>`}
          <${SurfBrowser} room=${room}/>` : html`<${JoinCard} room=${room}/>`}
      </div>
      <div class=${cx('party-side', chat && side && 'has-chat')}>
        ${chat && side ? html`<${ChatPanel} chat=${chat} note=${chatNote} canRemove=${canRemove}/>` : null}
        <${People} room=${room}/>
        <${Path} room=${room}/>
      </div>
    </div>
  </div>`;
}

// Where the race goes from and to, and how many clicks so far.
function RaceBar({ room }) {
  const d = room.data;
  const r = d.room;
  if (!r.goalTitle) return null;
  const about = () => openModal(GoalInfo, { wiki: r.wiki, title: r.goalTitle }, { size: 'sm', label: t('The goal') });
  return html`<div class="wander-bar">
    <span class="wander-ends">
      <span class="wander-end"><span class="muted small-text">${t('From')}</span><strong>${raw(r.startTitle)}</strong></span>
      <${Icon} name="chevronRight" size=${16}/>
      <span class="wander-end goal"><span class="muted small-text">${t('Goal')}</span>
        <button type="button" class="wander-goal" onClick=${about} title=${t('What’s this?')}><${Icon} name="flag" size=${14}/> ${raw(r.goalTitle)}</button></span>
    </span>
    <span class="wander-count"><strong>${raw(String(r.clicks))}</strong><span class="muted small-text">${t(r.clicks === 1 ? 'click' : 'clicks')}</span></span>
    ${r.best != null ? html`<span class="wander-count best" title=${t('Best in this room')}><${Icon} name="trophy" size=${14}/><strong>${raw(String(r.best))}</strong></span>` : null}
  </div>`;
}

function GoalInfo({ wiki, title, layerId }) {
  const [text, setText] = useState(null);
  useEffect(() => { summary(wiki, title).then((s) => setText(s || '')).catch(() => setText('')); }, []);
  return html`<div class="party-dialog">
    <h2><${Icon} name="flag" size=${18}/> ${raw(title)}</h2>
    ${text === null ? html`<div class="center pad"><${Spinner}/></div>` : html`<p class="wander-about">${text ? raw(text) : t('No summary for this one.')}</p>`}
    <div class="row-gap party-dialog-actions">
      <a class="btn btn-ghost" href=${articleUrl(wiki, title)} target="_blank" rel="noopener noreferrer"><${Icon} name="external" size=${15}/> ${t('Open it on Wikipedia')}</a>
      <button type="button" class="btn btn-primary" onClick=${() => closeLayer(layerId)}>${t('Got it')}</button>
    </div>
  </div>`;
}

// Whose turn it is, and how long they have.
function TurnBar({ room }) {
  const d = room.data;
  const driving = isDriver(d);
  const driver = getUser(d.room.driverId);
  const left = timeLeft(d);
  const pct = d.room.clickSecs ? Math.min(100, (left / (d.room.clickSecs * 1000)) * 100) : 0;
  const order = turnOrder(d);
  const nextMe = order.next[0]?.userId === state.uid;
  const myPlace = order.next.findIndex((m) => m.userId === state.uid);
  const [busy, setBusy] = useState(false);
  const pass = async () => {
    if (busy) return;
    setBusy(true);
    try { await room.pass(); } catch (e) { errorToast(e); }
    setBusy(false);
  };
  return html`<div class=${cx('surf-turn', driving && 'mine', left < 10000 && 'ending')}>
    <span class="surf-turn-who">
      ${driver ? html`<${Avatar} user=${driver} size=${28}/>` : null}
      <span><strong>${driving ? t('Your turn: click one link') : tx('{who}’s turn', { who: raw(at(driver)) })}</strong>
        <span class="muted small-text">${driving ? t('Pick the link that gets you closest to the goal.') : nextMe ? t('You’re next') : myPlace > 0 ? t('Your turn in {n}', { n: myPlace + 1 }) : t('Watch, and help in the chat.')}</span></span>
    </span>
    <span class="surf-clock" title=${t('Time left in this turn')}><${Icon} name="clock" size=${15}/> ${fmtClock(left)}</span>
    ${driving && order.next.length ? html`<button class="btn btn-outline btn-sm" onClick=${pass} disabled=${busy}>${t('Skip my turn')}</button>` : null}
    <span class="surf-turn-bar" style=${{ '--pct': pct + '%' }}></span>
  </div>`;
}

// The goal's reached.
function Finish({ room }) {
  const d = room.data;
  const r = d.room;
  const path = pathOf(d);
  const record = r.best === r.clicks;
  return html`<section class="wander-finish">
    <div class="wander-finish-head">
      <${Icon} name="trophy" size=${26}/>
      <span><strong>${tx('You got there in {n}!', { n: clicksText(r.clicks) })}</strong>
        <span class="muted small-text">${record ? t('That’s the best in this room.') : tx('Best in this room: {n}', { n: clicksText(r.best) })}</span></span>
    </div>
    <ol class="wander-trail">${path.map((v, i) => html`<li key=${v.id}><span class="wander-step">${raw(String(i))}</span><span>${raw(v.title)}</span></li>`)}</ol>
    <${StartRace} room=${room} compact/>
  </section>`;
}

// Start a race: two random articles, or ones you choose.
function StartRace({ room, compact, onDone }) {
  const d = room.data;
  const wiki = d.room.wiki;
  const [busy, setBusy] = useState(null);
  const [choose, setChoose] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const go = async (kind) => {
    if (busy) return;
    setBusy(kind);
    try {
      let start;
      let goal;
      if (kind === 'random') [start, goal] = await randomPair(wiki);
      else {
        [start, goal] = await Promise.all([findArticle(wiki, from), findArticle(wiki, to)]);
        if (!start) throw new Error(t('Can’t find an article called “{title}”', { title: from }));
        if (!goal) throw new Error(t('Can’t find an article called “{title}”', { title: to }));
      }
      await room.race(start, goal);
      onDone?.();
    } catch (e) { errorToast(e); }
    setBusy(null);
  };
  return html`<div class=${cx('wander-start', compact && 'compact')}>
    ${compact ? null : html`<span class="wander-start-text"><strong>${t('Start a race')}</strong>
      <span class="muted small-text">${t('Everyone here plays together, one click each.')}</span></span>`}
    <div class="row-gap">
      <button type="button" class="btn btn-primary" onClick=${() => go('random')} disabled=${!!busy}>${busy === 'random' ? html`<${Spinner} size=${16}/>` : html`<${Icon} name="shuffle" size=${16}/>`} ${t('Random race')}</button>
      <button type="button" class=${cx('btn btn-outline', choose && 'on')} onClick=${() => setChoose(!choose)} aria-expanded=${choose}><${Icon} name="edit" size=${16}/> ${t('Choose the articles')}</button>
    </div>
    ${choose ? html`<form class="wander-choose" onSubmit=${(e) => { e.preventDefault(); go('chosen'); }}>
      <${TitleInput} wiki=${wiki} value=${from} onInput=${setFrom} label=${t('From')} placeholder=${t('e.g. Pizza')}/>
      <${TitleInput} wiki=${wiki} value=${to} onInput=${setTo} label=${t('Goal')} placeholder=${t('e.g. Moon')}/>
      <button type="submit" class="btn btn-primary" disabled=${!!busy || !from.trim() || !to.trim()}>${busy === 'chosen' ? html`<${Spinner} size=${16}/>` : null} ${t('Start race')}</button>
    </form>` : null}
  </div>`;
}

// A title box with Wikipedia's suggestions as you type.
let listIds = 0;
function TitleInput({ wiki, value, onInput, label, placeholder }) {
  const [opts, setOpts] = useState([]);
  const [listId] = useState(() => 'wander-titles-' + (++listIds));
  const timer = useRef(0);
  const change = (v) => {
    onInput(v);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => suggest(wiki, v).then(setOpts).catch(() => {}), 250);
  };
  return html`<label class="field wander-title-field">
    <span class="field-label">${label}</span>
    <input class="input" list=${listId} value=${value} placeholder=${placeholder} autocomplete="off" onInput=${(e) => change(e.currentTarget.value)}/>
    <datalist id=${listId}>${opts.map((o) => html`<option value=${o}></option>`)}</datalist>
  </label>`;
}

function JoinCard({ room }) {
  const d = room.data;
  const u = me();
  const [busy, setBusy] = useState(false);
  const kicked = u && d.room.kicked.includes(u.id);
  const full = d.members.length >= d.room.maxPeople;
  const next = encodeURIComponent(roomPath(d.room.id) + '?join=1');
  const join = async () => {
    setBusy(true);
    try { await room.join(); } catch (e) { errorToast(e); }
    setBusy(false);
  };
  return html`<section class="party-stage-wrap"><div class="party-stage idle party-join">
    <span class="party-idle-icon"><${Icon} name="globe" size=${40}/></span>
    ${kicked ? html`<strong>The host removed you from this room</strong>`
      : html`<strong>${room.removed === 'away' ? t('You were away for a while, so you left the room') : t('Join the race')}</strong>
        ${d.room.goalTitle ? html`<span class="small-text"><${RaceLine} start=${d.room.startTitle} goal=${d.room.goalTitle}/></span>` : null}
        <span class="small-text">${t('People here: {n}', { n: d.members.length })}${full ? html`<span class="dot">·</span>${t('This room is full')}` : null}</span>
        ${!u ? html`<div class="row-gap"><a class="btn btn-primary" href=${'login?next=' + next}>Log in to join</a><a class="btn btn-outline" href=${'signup?next=' + next}>Sign up</a></div>`
          : html`<button class="btn btn-primary" onClick=${join} disabled=${busy || full}><${Icon} name="globe" size=${16}/> ${room.removed ? t('Join again') : t('Join room')}</button>`}`}
  </div></section>`;
}

function People({ room }) {
  const d = room.data;
  const host = isHost(d);
  const now = serverNow();
  const live = racing(d);
  const { driver, next, away } = turnOrder(d, now);
  const left = timeLeft(d, now);
  const rows = [...(driver ? [{ m: driver, role: 'driver' }] : []), ...next.map((m, i) => ({ m, role: 'next', i })), ...away.map((m) => ({ m, role: 'away' }))];
  const manage = (e, m) => {
    const u = getUser(m.userId);
    const handle = u ? u.handle : '?';
    openMenu(e.currentTarget, [
      m.userId === d.room.driverId && live ? { label: 'Skip this turn', icon: 'skip', onClick: () => room.pass().catch(errorToast) } : null,
      {
        label: 'Remove from room', icon: 'ban', danger: true,
        onClick: async () => {
          if (!(await confirmDialog({ title: t('Remove @{handle} from the room?', { handle }), body: 'They won’t be able to join this room again.', confirm: 'Remove', danger: true }))) return;
          room.kick(m.userId).then(() => toast(t('Removed @{handle}', { handle }), { icon: 'ban' })).catch(errorToast);
        },
      },
    ].filter(Boolean));
  };
  return html`<section class="card">
    <h2 class="card-title pad-x party-card-head">${t('Turn order ({n})', { n: d.members.length })}</h2>
    <ul class="party-people">
      ${rows.map(({ m, role, i }) => {
        const u = getUser(m.userId);
        const on = isOnline(m, now);
        const when = !live ? (on ? t('Here') : t('Away')) : role === 'driver' ? t('Clicking · {time} left', { time: fmtClock(left) })
          : role === 'next' ? (i === 0 ? t('Next') : t('In {n} turns', { n: i + 1 }))
            : t('Away — skipped');
        return html`<li key=${m.userId} class=${cx('party-person', !on && 'off', role === 'driver' && live && 'surf-driving')}>
          <span class="party-person-av">${u ? html`<${Avatar} user=${u} size=${36}/>` : html`<span class="party-thumb"><${Icon} name="user" size=${18}/></span>`}
            <span class=${cx('online-dot', on && 'on')}></span></span>
          <span class="party-person-text">
            <span class="party-person-name">${u ? html`<${UserName} user=${u} handle=${false} title=${false}/>` : t('Someone')}
              ${d.room.hostId === m.userId ? html`<span class="party-tag leader"><${Icon} name="crown" size=${12}/> Host</span>` : null}
              ${role === 'driver' && live ? html`<span class="party-tag"><${Icon} name="globe" size=${11}/> ${t('Up now')}</span>` : null}</span>
            <span class="muted small-text">${when}</span>
          </span>
          ${host && m.userId !== state.uid ? html`<button class="icon-btn sm" aria-label="Manage" title="Manage" onClick=${(e) => manage(e, m)}><${Icon} name="more" size=${18}/></button>` : null}
        </li>`;
      })}
    </ul>
  </section>`;
}

// The way the room has come this race.
function Path({ room }) {
  const d = room.data;
  const path = pathOf(d);
  if (!path.length) return null;
  return html`<section class="card">
    <h2 class="card-title pad-x party-card-head">${t('The way so far')}</h2>
    <ol class="wander-path">${path.map((v, i) => html`<li key=${v.id} class=${cx(i === path.length - 1 && 'now')}>
      <span class="wander-step">${raw(String(i))}</span>
      <span class="party-q-text">
        <span class="party-q-title">${raw(v.title)}</span>
        <span class="muted small-text">${i === 0 ? t('Start') : raw(at(getUser(v.userId)))}</span>
      </span>
    </li>`)}</ol>
  </section>`;
}

function roomMenu(anchor, room) {
  const d = room.data;
  const host = isHost(d);
  const mine = memberOf(d);
  const items = [];
  if (host && racing(d)) items.push({ label: 'Start over', icon: 'refresh', onClick: () => openModal(NewRaceDialog, { room }, { size: 'sm', label: t('Start a race') }) });
  if (host) items.push({ label: 'Room settings', icon: 'settings', onClick: () => openModal(SettingsDialog, { room }, { label: 'Room settings' }) });
  items.push({ label: 'Copy invite link', icon: 'link', onClick: () => copyText(siteUrl(surfInvite(d.room.id))).then(() => toast('Invite link copied', { icon: 'link' })).catch(errorToast) });
  if (host) {
    items.push({
      label: 'Close room', icon: 'x', danger: true,
      onClick: async () => {
        if (!(await confirmDialog({ title: 'Close the room for everyone?', body: 'Everyone in it will be sent back to the list.', confirm: 'Close room', danger: true }))) return;
        room.end().then(() => toast('Room closed', { icon: 'globe' })).catch(errorToast);
      },
    });
  }
  if (mine) items.push({ label: 'Leave room', icon: 'logout', onClick: () => room.leave().then(() => { toast('You left the room', { icon: 'logout' }); navigate(BASE); }).catch(errorToast) });
  openMenu(anchor, items);
}

function NewRaceDialog({ room, layerId }) {
  return html`<div class="party-dialog">
    <h2>${t('Start over')}</h2>
    <p class="muted small-text">${t('This race ends for everyone, and a new one starts.')}</p>
    <${StartRace} room=${room} compact onDone=${() => closeLayer(layerId)}/>
  </div>`;
}

function SettingsDialog({ room, layerId }) {
  const d = room.data;
  const [name, setName] = useState(d.room.name);
  const [secs, setSecs] = useState(String(d.room.clickSecs));
  const [listed, setListed] = useState(d.room.listed);
  const [busy, setBusy] = useState(false);
  const submit = (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    room.update(name, Number(secs), listed).then(() => { closeLayer(layerId); toast('Room settings saved', { icon: 'check' }); })
      .catch((err) => { errorToast(err); setBusy(false); });
  };
  return html`<form class="party-dialog" onSubmit=${submit}>
    <h2>Room settings</h2>
    <${Field} label="Room name" count=${name.length} max=${NAME_LIMIT}>
      <input class="input" value=${name} maxLength=${NAME_LIMIT} onInput=${(e) => setName(e.currentTarget.value)}/>
    </${Field}>
    <div class="field">
      <span class="field-label">Time for each click</span>
      <${Segmented} options=${CLICK_OPTIONS} value=${secs} onChange=${setSecs} label="Time for each click"/>
      <span class="field-hint">Starts with the next turn.</span>
    </div>
    <${Toggle} checked=${listed} onChange=${setListed} label="Show under Rooms on now" desc="Off: only people you send the link to can find it."/>
    <div class="row-gap party-dialog-actions">
      <button type="button" class="btn btn-ghost" onClick=${() => closeLayer(layerId)}>Cancel</button>
      <button type="submit" class="btn btn-primary" disabled=${busy || !cleanName(name)}>Save</button>
    </div>
  </form>`;
}
