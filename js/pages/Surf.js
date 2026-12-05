// Web Surfing pages: the list of rooms (and starting one), and a room.
import { html, raw, t, tx, useState, useEffect } from '../lib.js';
import { Icon } from '../icons.js';
import { PageHeader, Empty, Avatar, UserName, Field, Segmented, Toggle, Spinner, Time, cx } from '../components/common.js';
import { SurfBrowser } from '../components/SurfBrowser.js';
import { ChatButton, ChatPanel, useSideChat } from '../components/Chat.js';
import { useStore, me, getUser, state } from '../store.js';
import { navigate, useRoute, setQuery } from '../router.js';
import { openMenu, openModal, closeLayer, confirmDialog, toast, errorToast, shareLink } from '../ui.js';
import { copyText, siteUrl } from '../utils.js';
import { useTitle } from './util.js';
import { useChat } from '../chat.js';
import {
  useLiveSurfs, useSurfRoom, createSurf, cleanName, NAME_LIMIT, TURN_LENGTHS, memberOf, isDriver, isHost, isOnline, timeLeft,
  turnOrder, toAddress, isSearch, searchWords, hostOf, pageLabel, surfInvite, serverNow,
} from '../surf.js';

const BASE = 'games/surf';
const roomPath = (id) => BASE + '/' + id;
const at = (u) => (u ? '@' + u.handle : t('Someone'));
const fmtClock = (ms) => { const s = Math.ceil(ms / 1000); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const turnLabel = (secs) => (secs >= 60 ? t('{n} min', { n: secs / 60 }) : t('{n} sec', { n: secs }));
const TURN_OPTIONS = TURN_LENGTHS.map((s) => ({ value: String(s), label: turnLabel(s) }));

function useTicker(ms) {
  const [, set] = useState(0);
  useEffect(() => { const i = setInterval(() => set((x) => x + 1), ms); return () => clearInterval(i); }, [ms]);
}

// ------------------------------------------------------------- the list ---
export function SurfHub() {
  useTitle('Web Surfing');
  useStore();
  const { list, mine } = useLiveSurfs();
  const u = me();
  const route = useRoute();
  return html`<div class="surf-hub">
    <${PageHeader} title="Web Surfing" sub="Take turns at the wheel of a shared browser" backTo="games"/>
    <div class="settings-body stack">
      ${mine ? html`<a class="card pad party-back" href=${roomPath(mine.id)}>
        <span class="party-back-icon"><${Icon} name="globe" size=${22}/></span>
        <span class="party-back-text"><span class="muted small-text">You’re in a room</span><strong>${raw(mine.name)}</strong></span>
        <span class="btn btn-primary btn-sm">Go back</span>
      </a>` : null}
      ${u ? html`<${StartRoom}/>` : html`<section class="card pad party-intro">
        <h2 class="card-title"><${Icon} name="globe" size=${20}/> Surf the web together</h2>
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
          <li><${Icon} name="globe" size=${18}/><span>${t('One person drives at a time. Everyone sees the page they’re on, and follows along as they click and scroll.')}</span></li>
          <li><${Icon} name="clock" size=${18}/><span>${t('Each turn lasts a set time, then the wheel passes to the next person. You can pass it early.')}</span></li>
          <li><${Icon} name="search" size=${18}/><span>${t('Type a web address, or some words to search Wikipedia.')}</span></li>
          <li><${Icon} name="info" size=${18}/><span>${t('Pages open without their scripts, so articles, wikis, blogs and news work best. Apps like YouTube won’t look right.')}</span></li>
        </ul>
      </section>
    </div>
  </div>`;
}

function RoomRow({ r }) {
  const driver = getUser(r.driverId);
  return html`<a class="party-row" href=${roomPath(r.id)}>
    <span class="party-thumb lg surf-thumb"><${Icon} name="globe" size=${22}/></span>
    <span class="party-row-main">
      <strong class="party-row-name">${raw(r.name)}</strong>
      <span class="party-row-now">${r.pageUrl ? html`<${Icon} name="globe" size=${11}/><span>${raw(pageLabel(r.pageUrl, r.pageTitle))}</span>` : html`<span>${t('Nothing open yet')}</span>`}</span>
      <span class="party-row-meta">${driver ? html`<span>${tx('{who} is driving', { who: raw(at(driver)) })}</span><span class="dot">·</span>` : null}
        <span class="online-text"><span class="online-dot on"></span>${t('{n} online', { n: r.online })}</span><span class="dot">·</span><span>${t('{time} turns', { time: turnLabel(r.turnSecs) })}</span></span>
    </span>
  </a>`;
}

function StartRoom() {
  const u = me();
  const [name, setName] = useState(() => t('{name}’s room', { name: u.name }).slice(0, NAME_LIMIT));
  const [secs, setSecs] = useState('180');
  const [listed, setListed] = useState(true);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try { navigate(roomPath(await createSurf(name, Number(secs), listed))); } catch (err) { errorToast(err); setBusy(false); }
  };
  return html`<form class="card pad party-start" onSubmit=${submit}>
    <h2 class="card-title"><${Icon} name="globe" size=${20}/> Open a room</h2>
    <${Field} label="Room name" count=${name.length} max=${NAME_LIMIT}>
      <input class="input" value=${name} maxLength=${NAME_LIMIT} onInput=${(e) => setName(e.currentTarget.value)} placeholder="Wiki rabbit hole"/>
    </${Field}>
    <div class="field">
      <span class="field-label">Each turn lasts</span>
      <${Segmented} options=${TURN_OPTIONS} value=${secs} onChange=${setSecs} label="Each turn lasts"/>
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
  useEffect(() => { document.title = (d?.room?.name || t('Web Surfing')) + ' · Anarchytext'; }, [d?.room?.name]);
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
    return html`<div><${PageHeader} title="Web Surfing" backTo=${BASE}/>
      ${room.error ? html`<${Empty} mood="sad" title="Can’t load this room" body="Check your connection and try again."/>` : html`<div class="center pad"><${Spinner}/></div>`}</div>`;
  }
  if (d === null) {
    return html`<div><${PageHeader} title="Web Surfing" backTo=${BASE}/>
      <${Empty} mood="sad" title="This room doesn’t exist" body="The link might be wrong." action=${html`<a class="btn btn-primary" href=${BASE}>See rooms on now</a>`}/></div>`;
  }
  if (d.room.endedAt) {
    return html`<div><${PageHeader} title=${raw(d.room.name)} backTo=${BASE}/>
      <${Empty} mood="sleepy" title="This room has closed" body="Open your own, or find another one that’s on now." action=${html`<a class="btn btn-primary" href=${BASE}>See rooms on now</a>`}/></div>`;
  }

  const mine = memberOf(d);
  const driver = getUser(d.room.driverId);
  const online = d.members.filter((m) => isOnline(m)).length;
  const chatNote = t('Only people in the room can see this chat.');
  const canRemove = (m) => m.userId === state.uid || isHost(room.data);
  const chatSub = { room, text: () => (room.data?.room.pageUrl ? pageLabel(room.data.room.pageUrl, room.data.room.pageTitle) : null) };
  return html`<div class="surf-room">
    <${PageHeader} title=${raw(d.room.name)} backTo=${BASE}
      sub=${html`<span class="party-sub">${driver ? html`<span>${tx('{who} is driving', { who: raw(at(driver)) })}</span><span class="dot">·</span>` : null}<span class="online-text"><span class="online-dot on"></span>${t('{n} online', { n: online })}</span></span>`}
      actions=${html`${chat && !side ? html`<${ChatButton} chat=${chat} title=${raw(d.room.name)} note=${chatNote} canRemove=${canRemove} sub=${chatSub}/>` : null}
        <button class="icon-btn" aria-label="Share" title="Share" onClick=${() => shareLink(surfInvite(d.room.id), { title: d.room.name })}><${Icon} name="share" size=${20}/></button>
        <button class="icon-btn" aria-label="More" title="More" onClick=${(e) => roomMenu(e.currentTarget, room)}><${Icon} name="more" size=${20}/></button>`}/>
    <div class="party-body surf-body">
      <div class="party-main">
        ${mine ? html`<${Toolbar} room=${room}/><${TurnBar} room=${room}/><${SurfBrowser} room=${room}/>` : html`<${JoinCard} room=${room}/>`}
      </div>
      <div class=${cx('party-side', chat && side && 'has-chat')}>
        ${chat && side ? html`<${ChatPanel} chat=${chat} note=${chatNote} canRemove=${canRemove}/>` : null}
        <${People} room=${room}/>
        <${History} room=${room}/>
      </div>
    </div>
  </div>`;
}

function Toolbar({ room }) {
  const d = room.data;
  const driving = isDriver(d);
  const url = d.room.pageUrl;
  const shown = url ? (isSearch(url) ? searchWords(url) : url) : '';
  const [text, setText] = useState(shown);
  const [editing, setEditing] = useState(false);
  useEffect(() => { if (!editing) setText(shown); }, [shown, editing]);
  const back = d.visits[1];
  const go = (e) => {
    e.preventDefault();
    const a = toAddress(text);
    if (!a) return;
    setEditing(false);
    e.currentTarget.querySelector('input')?.blur();
    room.go(a).catch(errorToast);
  };
  return html`<form class="surf-bar" onSubmit=${go}>
    <button type="button" class="icon-btn" aria-label="Back" title="Back" disabled=${!driving || !back} onClick=${() => back && room.go(back.url, back.title).catch(errorToast)}><${Icon} name="arrowLeft" size=${19}/></button>
    <label class="surf-address">
      <${Icon} name=${url && isSearch(url) ? 'search' : driving ? 'globe' : 'lock'} size=${16}/>
      <input class="surf-input" value=${text} readOnly=${!driving} enterKeyHint="go" autocomplete="off" autocapitalize="off" spellcheck=${false}
        placeholder=${driving ? t('Type a web address, or words to search') : t('The driver’s page')} aria-label="Address"
        onFocus=${(e) => { if (driving) { setEditing(true); e.currentTarget.select(); } }} onBlur=${() => setEditing(false)} onInput=${(e) => setText(e.currentTarget.value)}/>
    </label>
    ${driving ? html`<button type="submit" class="btn btn-primary btn-sm" disabled=${!text.trim()}>Go</button>` : null}
    ${url && !isSearch(url) ? html`<a class="icon-btn" href=${url} target="_blank" rel="noopener noreferrer" aria-label="Open in a new tab" title="Open in a new tab"><${Icon} name="external" size=${18}/></a>` : null}
  </form>`;
}

function TurnBar({ room }) {
  const d = room.data;
  const driving = isDriver(d);
  const driver = getUser(d.room.driverId);
  const left = timeLeft(d);
  const pct = d.room.turnSecs ? Math.min(100, (left / (d.room.turnSecs * 1000)) * 100) : 0;
  const order = turnOrder(d);
  const nextMe = order.next[0]?.userId === state.uid;
  const myPlace = order.next.findIndex((m) => m.userId === state.uid);
  const [busy, setBusy] = useState(false);
  const pass = async () => {
    if (busy) return;
    setBusy(true);
    try { await room.pass(); toast(t('You passed the wheel'), { icon: 'globe' }); } catch (e) { errorToast(e); }
    setBusy(false);
  };
  return html`<div class=${cx('surf-turn', driving && 'mine', left < 15000 && 'ending')}>
    <span class="surf-turn-who">
      ${driver ? html`<${Avatar} user=${driver} size=${28}/>` : null}
      <span><strong>${driving ? t('You’re driving') : tx('{who} is driving', { who: raw(at(driver)) })}</strong>
        <span class="muted small-text">${driving ? t('Click links on the page to take everyone along.') : nextMe ? t('You’re next') : myPlace > 0 ? t('Your turn in {n}', { n: myPlace + 1 }) : t('Scroll yourself any time, or follow along.')}</span></span>
    </span>
    <span class="surf-clock" title=${t('Time left in this turn')}><${Icon} name="clock" size=${15}/> ${fmtClock(left)}</span>
    ${driving ? html`<button class="btn btn-outline btn-sm" onClick=${pass} disabled=${busy}>${t('Pass the wheel')}</button>` : null}
    <span class="surf-turn-bar" style=${{ '--pct': pct + '%' }}></span>
  </div>`;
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
      : html`<strong>${room.removed === 'away' ? t('You were away for a while, so you left the room') : t('Join to surf along')}</strong>
        <span class="small-text">${t('People here: {n}', { n: d.members.length })}${full ? html`<span class="dot">·</span>${t('This room is full')}` : null}</span>
        ${!u ? html`<div class="row-gap"><a class="btn btn-primary" href=${'login?next=' + next}>Log in to join</a><a class="btn btn-outline" href=${'signup?next=' + next}>Sign up</a></div>`
          : html`<button class="btn btn-primary" onClick=${join} disabled=${busy || full}><${Icon} name="globe" size=${16}/> ${room.removed ? t('Join again') : t('Join room')}</button>`}`}
  </div></section>`;
}

function People({ room }) {
  const d = room.data;
  const host = isHost(d);
  const now = serverNow();
  const { driver, next, away } = turnOrder(d, now);
  const left = timeLeft(d, now);
  const rows = [...(driver ? [{ m: driver, role: 'driver' }] : []), ...next.map((m, i) => ({ m, role: 'next', i })), ...away.map((m) => ({ m, role: 'away' }))];
  const manage = (e, m) => {
    const u = getUser(m.userId);
    const handle = u ? u.handle : '?';
    openMenu(e.currentTarget, [
      m.userId === d.room.driverId ? { label: 'Skip this turn', icon: 'skip', onClick: () => room.pass().catch(errorToast) } : null,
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
        const when = role === 'driver' ? t('Driving · {time} left', { time: fmtClock(left) })
          : role === 'next' ? (i === 0 ? t('Next') : t('In about {n} min', { n: Math.max(1, Math.round((left + i * d.room.turnSecs * 1000) / 60000)) }))
            : t('Away — skipped');
        return html`<li key=${m.userId} class=${cx('party-person', !on && 'off', role === 'driver' && 'surf-driving')}>
          <span class="party-person-av">${u ? html`<${Avatar} user=${u} size=${36}/>` : html`<span class="party-thumb"><${Icon} name="user" size=${18}/></span>`}
            <span class=${cx('online-dot', on && 'on')}></span></span>
          <span class="party-person-text">
            <span class="party-person-name">${u ? html`<${UserName} user=${u} handle=${false} title=${false}/>` : t('Someone')}
              ${d.room.hostId === m.userId ? html`<span class="party-tag leader"><${Icon} name="crown" size=${12}/> Host</span>` : null}
              ${role === 'driver' ? html`<span class="party-tag"><${Icon} name="globe" size=${11}/> Driving</span>` : null}</span>
            <span class="muted small-text">${when}</span>
          </span>
          ${host && m.userId !== state.uid ? html`<button class="icon-btn sm" aria-label="Manage" title="Manage" onClick=${(e) => manage(e, m)}><${Icon} name="more" size=${18}/></button>` : null}
        </li>`;
      })}
    </ul>
  </section>`;
}

function History({ room }) {
  const d = room.data;
  const driving = isDriver(d);
  if (!d.visits.length) return null;
  return html`<section class="card">
    <h2 class="card-title pad-x party-card-head">Been to</h2>
    <ul class="party-qlist">${d.visits.slice(0, 12).map((v, i) => html`<li key=${v.id} class="party-q surf-visit">
      <span class="party-thumb surf-thumb"><${Icon} name=${isSearch(v.url) ? 'search' : 'globe'} size=${16}/></span>
      <span class="party-q-text">
        ${driving && i > 0 ? html`<button type="button" class="party-q-title surf-visit-go" onClick=${() => room.go(v.url, v.title).catch(errorToast)}>${raw(pageLabel(v.url, v.title))}</button>`
          : html`<span class="party-q-title">${raw(pageLabel(v.url, v.title))}</span>`}
        <span class="muted small-text">${v.userId ? html`${raw(at(getUser(v.userId)))}<span class="dot">·</span>` : null}${isSearch(v.url) ? t('Search') : raw(hostOf(v.url))}<span class="dot">·</span><${Time} ts=${v.at}/></span>
      </span>
    </li>`)}</ul>
  </section>`;
}

function roomMenu(anchor, room) {
  const d = room.data;
  const host = isHost(d);
  const mine = memberOf(d);
  const items = [];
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

function SettingsDialog({ room, layerId }) {
  const d = room.data;
  const [name, setName] = useState(d.room.name);
  const [secs, setSecs] = useState(String(d.room.turnSecs));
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
      <span class="field-label">Each turn lasts</span>
      <${Segmented} options=${TURN_OPTIONS} value=${secs} onChange=${setSecs} label="Each turn lasts"/>
      <span class="field-hint">Starts with the next turn.</span>
    </div>
    <${Toggle} checked=${listed} onChange=${setListed} label="Show under Rooms on now" desc="Off: only people you send the link to can find it."/>
    <div class="row-gap party-dialog-actions">
      <button type="button" class="btn btn-ghost" onClick=${() => closeLayer(layerId)}>Cancel</button>
      <button type="submit" class="btn btn-primary" disabled=${busy || !cleanName(name)}>Save</button>
    </div>
  </form>`;
}
