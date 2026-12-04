// Watch Party pages: the list of live parties (and a form to start one), and
// a party room with the shared player, the queue and who's here.
import { html, raw, t, tx, useState, useEffect } from '../lib.js';
import { Icon } from '../icons.js';
import { PageHeader, Empty, Avatar, UserName, Field, Segmented, Tabs, Spinner, cx, withAuth } from '../components/common.js';
import { PartyStage, fmtTime } from '../components/PartyPlayer.js';
import { useStore, me, getUser, state, REMOTE } from '../store.js';
import { navigate } from '../router.js';
import { openMenu, openModal, closeLayer, confirmDialog, toast, errorToast, shareLink } from '../ui.js';
import { useTitle } from './util.js';
import {
  useLiveParties, usePartyRoom, createParty, cleanName, NAME_LIMIT, QUEUE_LIMIT, ONLINE_MS, REMOVE_MS,
  nowPlaying, memberOf, isLeader, canAdd, canKick, upNext, myQueue, played, isOnline, serverNow,
  classify, linkInfo, searchFor, youtubeThumb, siteName, itemTitle, youtubeSearchUrl, webSearchUrl,
} from '../party.js';

const MODES = [
  { value: 'turns', label: 'Take turns', icon: 'users' },
  { value: 'leader', label: 'Leader picks', icon: 'crown' },
];
const MODE_INFO = {
  turns: 'Everyone queues their own picks, and one pick from each person plays in turn. Anyone offline is skipped.',
  leader: 'Only the party leader picks what plays. Everyone else watches along.',
};
const modeLabel = (m) => (m === 'leader' ? t('Leader picks') : t('Take turns'));

function Thumb({ src, kind, size = 'md' }) {
  const [bad, setBad] = useState(false);
  const icon = kind === 'audio' ? 'music' : kind === 'link' ? 'globe' : kind === 'youtube' ? 'youtube' : 'tv';
  return html`<span class=${cx('party-thumb', size)}>
    ${src && !bad ? html`<img src=${src} alt="" loading="lazy" onError=${() => setBad(true)}/>` : html`<${Icon} name=${icon} size=${size === 'lg' ? 26 : 18}/>`}
  </span>`;
}

// ------------------------------------------------------------- the list ---
export function PartyHub() {
  useTitle('Watch Party');
  useStore();
  const { list, mine } = useLiveParties();
  const u = me();
  return html`<div class="party-hub">
    <${PageHeader} title="Watch Party" sub="Watch and listen together"/>
    <div class="settings-body stack">
      ${mine ? html`<a class="card pad party-back" href=${'party/' + mine.id}>
        <span class="party-back-icon"><${Icon} name="tv" size=${22}/></span>
        <span class="party-back-text"><span class="muted small-text">You’re in a party</span><strong>${raw(mine.name)}</strong></span>
        <span class="btn btn-primary btn-sm">Go back</span>
      </a>` : null}

      ${u ? html`<${StartParty}/>` : html`<section class="card pad party-intro">
        <h2 class="card-title"><${Icon} name="tv" size=${20}/> Start a party</h2>
        <p class="muted">Log in to start a party or join one.</p>
        <div class="row-gap"><a class="btn btn-primary" href="login">Log in</a><a class="btn btn-outline" href="signup">Sign up</a></div>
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
          <li><${Icon} name="youtube" size=${17}/><span>YouTube videos and video or audio files play in sync for everyone. Vimeo, SoundCloud, Spotify, Twitch and Dailymotion play here too; other websites open in a new tab.</span></li>
        </ul>
      </section>
    </div>
  </div>`;
}

function PartyRow({ p }) {
  const host = getUser(p.hostId);
  return html`<a class="party-row" href=${'party/' + p.id}>
    <${Thumb} src=${p.now?.thumb} kind=${p.now?.kind || 'video'} size="lg"/>
    <span class="party-row-main">
      <strong class="party-row-name">${raw(p.name)}</strong>
      <span class="party-row-now">${p.now ? html`<${Icon} name="play" size=${11} filled/><span>${p.now.title ? raw(p.now.title) : p.now.kind === 'youtube' ? t('YouTube video') : t('Something')}</span>` : html`<span>Nothing playing yet</span>`}</span>
      <span class="party-row-meta">
        ${host ? html`<span>${raw('@' + host.handle)}</span><span class="dot">·</span>` : null}
        <span class="online-text"><span class="online-dot on"></span>${t('{n} online', { n: p.online })}</span><span class="dot">·</span>
        <span>${modeLabel(p.mode)}</span>
      </span>
    </span>
    <${Icon} name="chevronRight" size=${18}/>
  </a>`;
}

function StartParty() {
  const u = me();
  const [name, setName] = useState(() => t('{name}’s party', { name: u.name }).slice(0, NAME_LIMIT));
  const [mode, setMode] = useState('turns');
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const id = await createParty(name, mode);
      navigate('party/' + id);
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
    <button class="btn btn-primary btn-block" type="submit" disabled=${busy || !cleanName(name)}><${Icon} name="play" size=${16} filled/> Start party</button>
  </form>`;
}

// ------------------------------------------------------------- the room ---
export function PartyRoom({ id }) {
  useStore();
  const room = usePartyRoom(id);
  const d = room.data;
  useEffect(() => { document.title = (d?.party?.name || t('Watch Party')) + ' · Anarchytext'; }, [d?.party?.name]);

  if (d === undefined) {
    return html`<div><${PageHeader} title="Watch Party" backTo="party"/>
      ${room.error ? html`<${Empty} mood="sad" title="Can’t load this party" body="Check your connection and try again."/>` : html`<div class="center pad"><${Spinner}/></div>`}</div>`;
  }
  if (d === null) {
    return html`<div><${PageHeader} title="Watch Party" backTo="party"/>
      <${Empty} mood="sad" title="This party doesn’t exist" body="The link might be wrong." action=${html`<a class="btn btn-primary" href="party">See live parties</a>`}/></div>`;
  }
  if (d.party.endedAt) {
    return html`<div><${PageHeader} title=${raw(d.party.name)} backTo="party"/>
      <${Empty} mood="sleepy" title="This party has ended" body="Start your own, or find another one that’s on now." action=${html`<a class="btn btn-primary" href="party">See live parties</a>`}/></div>`;
  }

  const mine = memberOf(d);
  const now = serverNow();
  const online = d.members.filter((m) => isOnline(m, now)).length;
  return html`<div class="party-room">
    <${PageHeader} title=${raw(d.party.name)} backTo="party"
      sub=${html`<span class="party-sub"><span>${modeLabel(d.party.mode)}</span><span class="dot">·</span><span class="online-text"><span class="online-dot on"></span>${t('{n} online', { n: online })}</span></span>`}
      actions=${html`<button class="icon-btn" aria-label="Share" title="Share" onClick=${() => shareLink('party/' + d.party.id, { title: d.party.name })}><${Icon} name="share" size=${20}/></button>
        ${mine || canKick(d) ? html`<button class="icon-btn" aria-label="More" title="More" onClick=${(e) => roomMenu(e.currentTarget, room)}><${Icon} name="more" size=${20}/></button>` : null}`}/>
    <div class="party-body">
      <div class="party-main">
        ${mine ? html`<${PartyStage} room=${room}/>` : html`<${JoinCard} room=${room}/>`}
        <${NowPlaying} room=${room}/>
        ${mine ? (canAdd(d) ? html`<${AddPanel} room=${room}/>`
          : html`<section class="card pad party-leader-only"><${Icon} name="crown" size=${18}/><span>Only the party leader picks what plays in this party.</span></section>`) : null}
      </div>
      <div class="party-side">
        <${UpNext} room=${room}/>
        ${mine && d.party.mode === 'turns' ? html`<${MyPicks} room=${room}/>` : null}
        <${People} room=${room}/>
        <${History} room=${room}/>
      </div>
    </div>
  </div>`;
}

function roomMenu(anchor, room) {
  const d = room.data;
  const leader = isLeader(d);
  const mine = memberOf(d);
  const items = [];
  if (leader) {
    items.push({ label: 'Rename party', icon: 'edit', onClick: () => openModal(RenameDialog, { room }, { size: 'sm', label: 'Rename party' }) });
    const other = d.party.mode === 'turns' ? 'leader' : 'turns';
    items.push({
      label: other === 'leader' ? t('Switch to Leader picks') : t('Switch to Take turns'), icon: other === 'leader' ? 'crown' : 'users',
      onClick: () => room.update(d.party.name, other).then(() => toast(t('Now: {mode}', { mode: modeLabel(other) }), { icon: 'tv' })).catch(errorToast),
    });
  }
  if (leader || canKick(d)) {
    items.push({
      label: 'End party', icon: 'x', danger: true,
      onClick: async () => {
        if (!(await confirmDialog({ title: 'End the party for everyone?', body: 'Everyone in it will be sent back to the list.', confirm: 'End party', danger: true }))) return;
        room.end().then(() => toast('Party ended', { icon: 'tv' })).catch(errorToast);
      },
    });
  }
  if (mine) {
    items.push({
      label: 'Leave party', icon: 'logout',
      onClick: async () => {
        const picks = d.party.mode === 'turns' ? myQueue(d).length : 0;
        if (picks && !(await confirmDialog({ title: 'Leave the party?', body: t('Your queued picks ({n}) will be removed.', { n: picks }), confirm: 'Leave' }))) return;
        room.leave().then(() => { toast('You left the party', { icon: 'logout' }); navigate('party'); }).catch(errorToast);
      },
    });
  }
  openMenu(anchor, items);
}

function RenameDialog({ room, layerId }) {
  const d = room.data;
  const [name, setName] = useState(d.party.name);
  const submit = (e) => {
    e.preventDefault();
    room.update(name, d.party.mode).then(() => { closeLayer(layerId); toast('Party renamed', { icon: 'edit' }); }).catch(errorToast);
  };
  return html`<form class="party-dialog" onSubmit=${submit}>
    <h2>Rename party</h2>
    <${Field} label="Party name" count=${name.length} max=${NAME_LIMIT}>
      <input class="input" value=${name} maxLength=${NAME_LIMIT} onInput=${(e) => setName(e.currentTarget.value)} autoFocus/>
    </${Field}>
    <div class="row-gap party-dialog-actions">
      <button type="button" class="btn btn-ghost" onClick=${() => closeLayer(layerId)}>Cancel</button>
      <button type="submit" class="btn btn-primary" disabled=${!cleanName(name)}>Save</button>
    </div>
  </form>`;
}

function JoinCard({ room }) {
  const d = room.data;
  const u = me();
  const [busy, setBusy] = useState(false);
  const kicked = u && d.party.kicked.includes(u.id);
  const join = () => withAuth(async () => {
    setBusy(true);
    try { await room.join(); } catch (e) { errorToast(e); }
    setBusy(false);
  }, 'join the party');
  return html`<section class="party-stage-wrap"><div class="party-stage idle party-join">
    <span class="party-idle-icon"><${Icon} name="tv" size=${40}/></span>
    ${kicked ? html`<strong>The party leader removed you from this party</strong>`
      : html`<strong>${room.removed === 'away' ? t('You were away for a while, so you left the party') : t('Join to watch along')}</strong>
        <span class="small-text">${t('People here: {n}', { n: d.members.length })}</span>
        <button class="btn btn-primary" onClick=${join} disabled=${busy}><${Icon} name="play" size=${16} filled/> ${room.removed ? t('Join again') : t('Join party')}</button>`}
  </div></section>`;
}

function Who({ id }) {
  const u = getUser(id);
  return u ? html`<a class="link" href=${'u/' + u.handle}>${raw('@' + u.handle)}</a>` : html`<span>${t('someone who left')}</span>`;
}

function NowPlaying({ room }) {
  const d = room.data;
  const it = nowPlaying(d);
  if (!it) return null;
  return html`<div class="party-now">
    <div class="party-now-text">
      <strong class="party-now-title">${raw(itemTitle(it))}</strong>
      <span class="muted small-text">${tx('Picked by {who}', { who: html`<${Who} id=${it.addedBy}/>` })}<span class="dot">·</span>${raw(siteName(it.url))}</span>
    </div>
    <a class="icon-btn" href=${it.url} target="_blank" rel="noopener noreferrer" aria-label="Open the original" title="Open the original"><${Icon} name="external" size=${18}/></a>
  </div>`;
}

// ------------------------------------------------------------ adding ---
const TABS = [
  { id: 'youtube', label: 'YouTube' },
  { id: 'web', label: 'Web' },
  { id: 'link', label: 'Paste a link' },
];

function AddPanel({ room }) {
  const [tab, setTab] = useState('youtube');
  const [text, setText] = useState({ youtube: '', web: '', link: '' });
  const [res, setRes] = useState({}); // per tab: { status, results, q }
  const [adding, setAdding] = useState(null);
  const d = room.data;
  const queued = myQueue(d).length;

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
    const c = classify(r.url);
    if (!c) return;
    add({ url: c.url, kind: c.kind, title: r.title || '', thumb: r.thumb || (c.kind === 'youtube' ? youtubeThumb(c.id) : null), duration: r.duration || null }, r.url);
  };
  const addLink = async (e) => {
    e && e.preventDefault();
    const v = text.link.trim();
    if (!v) return;
    if (!classify(v)) { toast('That isn’t a link', { kind: 'error', icon: 'alert' }); return; }
    setAdding('link');
    let info;
    try { info = await linkInfo(v); } catch (err) { errorToast(err); setAdding(null); return; }
    setAdding(null);
    if (await add(info, 'link')) setText((x) => ({ ...x, link: '' }));
  };
  const search = async (e) => {
    e.preventDefault();
    const q = text[tab].trim();
    if (!q) return;
    setRes((x) => ({ ...x, [tab]: { status: 'loading', q } }));
    try {
      const r = await searchFor(tab, q);
      setRes((x) => ({ ...x, [tab]: r.ok ? { status: 'done', q, results: r.results } : { status: 'unconfigured', q } }));
    } catch (err) {
      setRes((x) => ({ ...x, [tab]: { status: 'error', q, message: err.message } }));
    }
  };
  const cur = res[tab] || { status: 'idle' };
  const setQ = (v) => setText((x) => ({ ...x, [tab]: v }));

  return html`<section class="card party-add">
    <div class="party-add-head pad-x">
      <h2 class="card-title">${d.party.mode === 'turns' ? t('Add a pick') : t('Add to the queue')}</h2>
      ${d.party.mode === 'turns' ? html`<span class="muted small-text">${t('{n} of {max} queued', { n: queued, max: QUEUE_LIMIT })}</span>` : null}
    </div>
    <${Tabs} tabs=${TABS} active=${tab} onChange=${setTab}/>
    <div class="pad party-add-body">
      ${tab === 'link' ? html`<form class="party-search" onSubmit=${addLink}>
          <input class="input" type="url" inputMode="url" value=${text.link} onInput=${(e) => setQ(e.currentTarget.value)} placeholder="https://…" aria-label="Link"/>
          <button class="btn btn-primary" type="submit" disabled=${!text.link.trim() || !!adding}>${adding === 'link' ? html`<span class="spinner small"></span>` : html`<${Icon} name="plus" size=${16}/>`} Add</button>
        </form>
        <p class="field-hint">YouTube, Vimeo, SoundCloud, Spotify, Twitch, Dailymotion, or a direct link to a video or audio file. Anything else is shared as a link everyone can open.</p>`
      : html`<form class="party-search" onSubmit=${search}>
          <input class="input" type="search" enterKeyHint="search" value=${text[tab]} onInput=${(e) => setQ(e.currentTarget.value)}
            placeholder=${tab === 'youtube' ? 'Search YouTube' : 'Search the web'} aria-label=${tab === 'youtube' ? 'Search YouTube' : 'Search the web'}/>
          <button class="btn btn-primary" type="submit" disabled=${!text[tab].trim() || cur.status === 'loading'}><${Icon} name="search" size=${16}/> Search</button>
        </form>
        ${cur.status === 'loading' ? html`<div class="center pad"><${Spinner}/></div>` : null}
        ${cur.status === 'error' ? html`<p class="field-error">${cur.message}</p>` : null}
        ${cur.status === 'unconfigured' ? html`<div class="party-fallback">
          <p class="small-text">${REMOTE ? t('Search inside Anarchytext isn’t switched on yet.') : t('Search isn’t available in the demo.')} ${t('Search in a new tab, then copy the link and paste it here.')}</p>
          <div class="row-gap">
            <a class="btn btn-outline btn-sm" href=${tab === 'youtube' ? youtubeSearchUrl(cur.q) : webSearchUrl(cur.q)} target="_blank" rel="noopener noreferrer">
              <${Icon} name="external" size=${15}/> ${tab === 'youtube' ? t('Search on YouTube') : t('Search the web')}</a>
            <button class="btn btn-ghost btn-sm" onClick=${() => setTab('link')}><${Icon} name="link" size=${15}/> Paste a link</button>
          </div>
        </div>` : null}
        ${cur.status === 'done' ? (cur.results.length ? html`<ul class="party-results">
          ${cur.results.map((r) => {
            const c = classify(r.url);
            return html`<li key=${r.url} class="party-result">
              <${Thumb} src=${r.thumb} kind=${c?.kind}/>
              <span class="party-result-text">
                <strong>${raw(r.title || siteName(r.url))}</strong>
                <span class="muted small-text">${raw([r.by, siteName(r.url)].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(' · '))}${r.duration ? html`<span class="dot">·</span>${fmtTime(r.duration)}` : null}</span>
                ${r.description ? html`<span class="party-result-desc small-text">${raw(r.description)}</span>` : null}
              </span>
              <button class="btn btn-outline btn-sm" onClick=${() => addResult(r)} disabled=${!!adding} aria-label=${t('Add “{title}”', { title: r.title || siteName(r.url) })}>
                ${adding === r.url ? html`<span class="spinner small"></span>` : html`<${Icon} name="plus" size=${15}/>`}<span class="party-add-label">Add</span></button>
            </li>`;
          })}
        </ul>` : html`<p class="muted small-text">${t('Nothing found for “{q}”', { q: cur.q })}</p>`) : null}`}
    </div>
  </section>`;
}

// ------------------------------------------------------------- queue ---
function QueueRow({ room, item, note, off, removable }) {
  const remove = () => room.remove(item.id).then(() => toast('Removed from the queue', { icon: 'trash' })).catch(errorToast);
  return html`<li class=${cx('party-q', off && 'off')}>
    <${Thumb} src=${item.thumb} kind=${item.kind}/>
    <span class="party-q-text">
      <span class="party-q-title">${raw(itemTitle(item))}</span>
      <span class="muted small-text"><${Who} id=${item.addedBy}/>${item.duration ? html`<span class="dot">·</span>${fmtTime(item.duration)}` : null}${note ? html`<span class="dot">·</span><span class=${cx(off && 'party-away')}>${note}</span>` : null}</span>
    </span>
    ${removable ? html`<button class="icon-btn sm" aria-label="Remove" title="Remove" onClick=${remove}><${Icon} name="x" size=${16}/></button>` : null}
  </li>`;
}

function UpNext({ room }) {
  const d = room.data;
  const list = upNext(d);
  const leader = isLeader(d);
  const firstOnline = list.findIndex((x) => x.online);
  return html`<section class="card">
    <h2 class="card-title pad-x party-card-head">Up next</h2>
    ${list.length ? html`<ul class="party-qlist">
      ${list.slice(0, 30).map((x, i) => html`<${QueueRow} key=${x.item.id} room=${room} item=${x.item} off=${!x.online}
        note=${!x.online ? t('Away — skipped') : i === firstOnline ? t('Next') : null}
        removable=${!!memberOf(d) && (x.item.addedBy === state.uid || leader)}/>`)}
    </ul>` : html`<p class="muted small-text pad-x pad-b">${d.party.mode === 'turns' ? t('Nothing queued. Everyone can add picks.') : t('Nothing queued.')}</p>`}
  </section>`;
}

function MyPicks({ room }) {
  const d = room.data;
  const mine = myQueue(d);
  return html`<section class="card">
    <h2 class="card-title pad-x party-card-head">Your picks</h2>
    ${mine.length ? html`<ul class="party-qlist">${mine.map((it) => html`<${QueueRow} key=${it.id} room=${room} item=${it} removable/>`)}</ul>`
      : html`<p class="muted small-text pad-x pad-b">You haven’t queued anything. Your picks play when your turn comes.</p>`}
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
