// Chats, messenger style: your chats on one side (newest first, with unread
// counts), the open chat on the other. Bubbles: yours on the right in
// yellow, others' on the left with their picture and name. Each message
// shows how many people haven't read it yet, and the time on the last one
// of the minute. Text only: no pictures or files.
import { html, raw, t, useState, useEffect, useLayoutEffect, useRef } from '../lib.js';
import { Icon } from '../icons.js';
import { Avatar, Spinner, RichText, Empty, PageHeader, Toggle, cx } from '../components/common.js';
import { state, me, getUser, isFollowing } from '../store.js';
import { getLang } from '../i18n.js';
import { navigate } from '../router.js';
import { openModal, closeLayer, openMenu, errorToast, confirmDialog, toast } from '../ui.js';
import { copyText, siteUrl } from '../utils.js';
import { useMedia, GameInvite } from '../components/Chat.js';
import { useReactions, ReactionBar, pickEmoji } from '../reactions.js';
import { VoiceButton } from '../components/Voice.js';
import { GAMES, PARTY_GAMES, inviteIn, createTable, tableInviteLink } from '../games.js';
import {
  useInbox, useTalkRoom, isSystem, openDm, startGroup, inviteTo, leaveChat, renameChat, muteChat,
  TALK_LIMIT, UNSEND_MS, MAX_PEOPLE,
} from '../messenger.js';

// ---------------------------------------------------------------- words ---
const fmt = (opts) => { try { return new Intl.DateTimeFormat(getLang(), opts); } catch { return new Intl.DateTimeFormat('en', opts); } };
const clock = (ts) => fmt({ hour: 'numeric', minute: '2-digit' }).format(ts);
const dayKey = (ts) => new Date(ts).toDateString();
function listTime(ts) {
  const now = Date.now();
  if (dayKey(ts) === dayKey(now)) return clock(ts);
  if (dayKey(ts) === dayKey(now - 864e5)) return t('Yesterday');
  if (new Date(ts).getFullYear() === new Date(now).getFullYear()) return fmt({ month: 'short', day: 'numeric' }).format(ts);
  return fmt({ year: 'numeric', month: 'numeric', day: 'numeric' }).format(ts);
}
function names(list) {
  try { return new Intl.ListFormat(getLang(), { type: 'conjunction' }).format(list); } catch { return list.join(', '); }
}
const nameOf = (id) => getUser(id)?.name || t('Someone');

// A chat's name: the one it was given, or the people in it.
export function chatTitle(chat, members) {
  if (chat.name) return chat.name;
  const ids = (members ? members.map((m) => m.userId) : chat.faces).filter((u) => u !== state.uid);
  if (!ids.length) return t('Just you');
  const shown = ids.slice(0, 4).map(nameOf);
  const more = (members ? members.length : chat.members) - 1 - shown.length;
  return shown.join(', ') + (more > 0 ? ` +${more}` : '');
}
function systemText(m) {
  const mine = m.userId === state.uid;
  const who = nameOf(m.userId);
  if (m.kind === 'i') {
    const list = names(m.body.split(',').filter(Boolean).map(nameOf));
    return mine ? t('You invited {names}.', { names: list }) : t('{name} invited {names}.', { name: who, names: list });
  }
  if (m.kind === 'l') return t('{name} left.', { name: who });
  if (m.kind === 'n') {
    if (!m.body) return mine ? t('You removed the chat name.') : t('{name} removed the chat name.', { name: who });
    return mine ? t('You named the chat “{title}”.', { title: m.body }) : t('{name} named the chat “{title}”.', { name: who, title: m.body });
  }
  return '';
}
function preview(c) {
  const m = c.last;
  if (!m) return t('No messages yet');
  if (m.kind === 'x') return t('This message was unsent.');
  if (isSystem(m)) return systemText(m);
  const inv = inviteIn(m.body);
  if (inv && GAMES[inv.game]) return t('Game invite: {game}', { game: t(GAMES[inv.game].name) });
  return m.body;
}

// --------------------------------------------------------------- faces ---
// One picture, or up to four tucked together for a group.
function ChatFace({ ids, size = 48 }) {
  const users = ids.map(getUser).filter(Boolean).slice(0, 4);
  if (users.length <= 1) {
    return html`<span class="talk-face" style=${{ width: size, height: size }}>
      ${users[0] ? html`<${Avatar} user=${users[0]} size=${size} link=${false}/>` : html`<span class="talk-face-blank"><${Icon} name="users" size=${Math.round(size / 2.2)}/></span>`}
    </span>`;
  }
  const s = Math.round(size * (users.length === 2 ? 0.64 : 0.52));
  return html`<span class=${'talk-face talk-face-' + users.length} style=${{ width: size, height: size }}>
    ${users.map((u) => html`<${Avatar} key=${u.id} user=${u} size=${s} link=${false}/>`)}
  </span>`;
}

// ---------------------------------------------------------------- pages ---
export function ChatsPage({ id }) {
  const u = me();
  const wide = useMedia('(min-width: 1000px)');
  useInbox();
  if (!u) {
    return html`<div><${PageHeader} title="Chats"/>
      <${Empty} icon="chat" title="Chat with people here" body="Log in to send messages to one person or a group." action=${html`<a class="btn btn-primary" href="login?next=chats">Log in</a>`}/></div>`;
  }
  if (id && !wide) return html`<${RoomView} key=${id} id=${id} full/>`;
  return html`<div class=${cx('talk-page', wide && 'two')}>
    <${ChatList} current=${id}/>
    ${wide ? html`<div class="talk-main">${id ? html`<${RoomView} key=${id} id=${id}/>`
      : html`<div class="talk-pick"><${Icon} name="chat" size=${40}/><strong>Pick a chat</strong><span class="muted small-text">Or start a new one.</span>
        <button class="btn btn-primary" onClick=${newChat}><${Icon} name="chatPlus" size=${18}/> New chat</button></div>`}</div>` : null}
  </div>`;
}

function ChatList({ current }) {
  const box = useInbox();
  const [q, setQ] = useState('');
  const list = box.list;
  const term = q.trim().toLowerCase();
  const shown = (list || []).filter((c) => !term || chatTitle(c).toLowerCase().includes(term));
  return html`<section class="talk-list">
    <${PageHeader} title="Chats" actions=${html`<button class="icon-btn" aria-label="New chat" title="New chat" onClick=${newChat}><${Icon} name="chatPlus"/></button>`}/>
    ${list && list.length > 4 ? html`<label class="talk-search">
      <${Icon} name="search" size=${17}/>
      <input class="input" type="search" value=${q} placeholder="Search chats" aria-label="Search chats" onInput=${(e) => setQ(e.currentTarget.value)}/>
    </label>` : null}
    ${list === null ? html`<div class="center pad"><${Spinner}/></div>`
      : box.error && !list.length ? html`<p class="muted small-text center pad">${t('Can’t load your chats. Check your connection.')}</p>`
        : !list.length ? html`<${Empty} icon="chat" title="No chats yet" body="Message one person, or start a group with a few." action=${html`<button class="btn btn-primary" onClick=${newChat}>New chat</button>`}/>`
          : shown.length ? html`<div class="talk-rows">${shown.map((c) => html`<${ChatRow} key=${c.id} c=${c} active=${c.id === current}/>`)}</div>`
            : html`<p class="muted small-text center pad">${t('No chats match.')}</p>`}
  </section>`;
}

function ChatRow({ c, active }) {
  const title = chatTitle(c);
  return html`<a href=${'chats/' + c.id} class=${cx('talk-row', active && 'active', c.unread && 'has-unread')} aria-current=${active ? 'page' : undefined}>
    <${ChatFace} ids=${c.faces}/>
    <span class="talk-row-main">
      <span class="talk-row-top">
        <strong class="talk-row-name">${raw(title)}</strong>
        ${c.isGroup ? html`<span class="talk-row-count">${raw(String(c.members))}</span>` : null}
        ${c.muted ? html`<span class="talk-row-muted" title=${t('Muted')}><${Icon} name="mute" size=${13}/></span>` : null}
        <span class="talk-row-time">${raw(listTime(c.last?.createdAt || c.createdAt))}</span>
      </span>
      <span class="talk-row-bottom">
        <span class="talk-row-last">${raw(preview(c))}</span>
        ${c.unread ? html`<span class="talk-unread" aria-label=${t('{n} unread', { n: c.unread })}>${raw(c.unread > 300 ? '300+' : String(c.unread))}</span>` : null}
      </span>
    </span>
  </a>`;
}

// ----------------------------------------------------------------- room ---
function RoomView({ id, full }) {
  const room = useTalkRoom(id);
  const box = useInbox();
  const ref = useRef();
  // Phones: the chat fills the screen and stays above the on-screen keyboard.
  useEffect(() => {
    if (!full) return undefined;
    const root = document.documentElement;
    root.classList.add('talk-open');
    const vv = window.visualViewport;
    const el = ref.current;
    const fit = () => { if (!vv || !el) return; el.style.height = vv.height + 'px'; el.style.transform = `translateY(${vv.offsetTop}px)`; };
    fit();
    vv?.addEventListener('resize', fit);
    vv?.addEventListener('scroll', fit);
    return () => { root.classList.remove('talk-open'); vv?.removeEventListener('resize', fit); vv?.removeEventListener('scroll', fit); };
  }, [full]);

  const info = room?.info;
  const summary = box.chat(id);
  const title = info ? chatTitle(info, info.members) : summary ? chatTitle(summary) : '';
  const back = () => navigate('chats');
  const menu = () => info && openModal(RoomMenu, { room }, { size: 'sm', label: t('Chat settings') });
  useEffect(() => { document.title = (title || t('Chats')) + ' · Anarchytext'; }, [title]);

  return html`<section class=${cx('talk-room', 'no-ptr', full && 'full')} ref=${ref}>
    <header class="talk-head">
      <button class="icon-btn talk-back" aria-label="Back" title="Back" onClick=${back}><${Icon} name="arrowLeft" size=${20}/></button>
      <span class="talk-head-title">
        <strong>${raw(title)}</strong>
        ${info?.isGroup ? html`<span class="talk-head-count">${raw(String(info.members.length))}</span>` : null}
        ${room?.mine?.muted ? html`<span class="talk-row-muted" title=${t('Muted')}><${Icon} name="mute" size=${14}/></span>` : null}
      </span>
      ${info ? html`<${VoiceButton} room=${'chat:' + id} title=${title} href=${'chats/' + id}/>` : null}
      <button class="icon-btn" aria-label="Chat settings" title="Chat settings" onClick=${menu} disabled=${!info}><${Icon} name="menu" size=${20}/></button>
    </header>
    ${!room || room.list === null ? html`<div class="talk-scroll center pad"><${Spinner}/></div>`
      : room.missing ? html`<div class="talk-scroll"><${Empty} icon="chat" title="This chat isn’t here" body="It may have ended, or you left it." action=${html`<a class="btn btn-primary" href="chats">Back to chats</a>`}/></div>`
        : room.error && !room.list.length ? html`<p class="talk-scroll muted small-text center pad">${t('Can’t load the chat. Check your connection.')}</p>`
          : html`<${Messages} room=${room}/><${TalkComposer} room=${room}/>`}
  </section>`;
}

// What's in the chat, as rows: day lines, notes (joined, left…) and bubbles.
function rowsOf(list) {
  const rows = [];
  let day = null;
  let prev = null;
  for (const m of list) {
    const d = dayKey(m.createdAt);
    if (d !== day) { rows.push({ type: 'day', key: 'd' + d, ts: m.createdAt }); day = d; prev = null; }
    if (isSystem(m)) { rows.push({ type: 'note', key: 'n' + m.id, m }); prev = null; continue; }
    const minute = Math.floor(m.createdAt / 60000);
    const first = !prev || prev.m.userId !== m.userId || prev.minute !== minute;
    if (!first) prev.last = false;
    prev = { type: 'msg', key: String(m.id), m, minute, first, last: true };
    rows.push(prev);
  }
  return rows;
}

function Messages({ room }) {
  const ref = useRef();
  const stick = useRef(true); // keep scrolled to the newest message
  const keep = useRef(null); // keep your place when earlier messages load
  const list = room.list;
  const last = list[list.length - 1];

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (keep.current != null) { el.scrollTop = el.scrollHeight - keep.current; keep.current = null; return; }
    if (stick.current || last?.userId === state.uid) el.scrollTop = el.scrollHeight;
  }, [list.length, last?.id, list[0]?.id]);
  useEffect(() => { room.markRead(); }, [last?.id, room.info]);

  const onScroll = (e) => {
    const el = e.currentTarget;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (el.scrollTop < 120 && room.more && !room.loadingOlder) { keep.current = el.scrollHeight - el.scrollTop; room.older(); }
  };

  const rows = rowsOf(list);
  const rx = useReactions('chat:' + room.id, list.filter((m) => m.kind === 't' && !m.pending).map((m) => m.id));
  return html`<div class="talk-scroll" ref=${ref} onScroll=${onScroll} role="log" aria-live="polite" aria-label=${t('Messages')}>
    ${room.loadingOlder ? html`<div class="center pad-sm"><${Spinner} size=${18}/></div>` : null}
    ${!list.length ? html`<div class="talk-empty"><${Icon} name="chat" size=${28}/><span>Say hi 👋</span></div>` : null}
    ${rows.map((r) => (r.type === 'day' ? html`<div key=${r.key} class="talk-day"><span>${raw(fmt({ dateStyle: 'full' }).format(r.ts))}</span></div>`
      : r.type === 'note' ? html`<div key=${r.key} class="talk-note"><span>${raw(systemText(r.m))}</span></div>`
        : html`<${Bubble} key=${r.key} r=${r} room=${room} rx=${rx}/>`))}
  </div>`;
}

function Bubble({ r, room, rx }) {
  const { m, first, last } = r;
  const mine = m.userId === state.uid;
  const u = getUser(m.userId);
  const unread = room.unreadBy(m);
  const inv = m.kind === 't' ? inviteIn(m.body) : null;
  const press = useRef(0);

  const actions = (anchor) => {
    if (m.pending || m.kind === 'x') return;
    const items = [
      rx ? { label: 'Add a reaction', icon: 'smile', onClick: () => setTimeout(() => react(anchor), 0) } : null,
      { label: 'Copy', icon: 'copy', onClick: () => copyText(m.body).then(() => toast('Copied', { icon: 'check' })).catch(errorToast) },
      mine && Date.now() - m.createdAt < UNSEND_MS ? {
        label: 'Unsend', icon: 'trash', danger: true,
        onClick: async () => {
          if (!(await confirmDialog({ title: 'Unsend this message?', body: 'It’s taken back for everyone in the chat.', confirm: 'Unsend', danger: true }))) return;
          room.unsend(m.id).catch(errorToast);
        },
      } : null,
    ].filter(Boolean);
    openMenu(anchor, items, { align: mine ? 'right' : 'left' });
  };
  const react = (anchor) => pickEmoji(anchor, (e) => { if (!rx.of(m.id).find((x) => x.emoji === e)?.mine) rx.toggle(m.id, e).catch(errorToast); });
  const onContext = (e) => { e.preventDefault(); actions(e.currentTarget); };
  // Phones: press and hold.
  const onTouchStart = (e) => { const el = e.currentTarget; clearTimeout(press.current); press.current = setTimeout(() => actions(el), 500); };
  const cancel = () => clearTimeout(press.current);

  return html`<div class=${cx('talk-msg', mine ? 'mine' : 'theirs', first && 'first', last && 'last')}>
    ${mine ? null : html`<span class="talk-av">${first ? (u ? html`<${Avatar} user=${u} size=${38}/>` : html`<span class="talk-face-blank"><${Icon} name="user" size=${18}/></span>`) : null}</span>`}
    <div class="talk-col">
      ${!mine && first ? html`<span class="talk-name">${raw(u ? u.name : t('Someone'))}</span>` : null}
      <div class="talk-line">
        <div class=${cx('talk-bubble', m.kind === 'x' && 'gone', m.pending && 'pending', inv && 'has-invite')} tabindex="0"
          onContextMenu=${onContext} onTouchStart=${onTouchStart} onTouchEnd=${cancel} onTouchMove=${cancel}>
          ${m.kind === 'x' ? html`<span class="talk-gone"><${Icon} name="info" size=${14}/> ${t('This message was unsent.')}</span>`
            : inv && GAMES[inv.game] ? html`${inv.rest ? html`<${RichText} text=${inv.rest} class="talk-text"/>` : null}<${GameInvite} inv=${inv} mine=${mine} user=${u}/>`
              : html`<${RichText} text=${m.body} class="talk-text"/>`}
        </div>
        ${rx && m.kind === 't' && !m.pending ? html`<button type="button" class="talk-react" aria-label=${t('Add a reaction')} title=${t('Add a reaction')} onClick=${(e) => react(e.currentTarget)}><${Icon} name="smile" size=${16}/></button>` : null}
        <span class="talk-meta">
          ${unread ? html`<span class="talk-count" title=${t('{n} haven’t read it', { n: unread })}>${raw(String(unread))}</span>` : null}
          ${last ? html`<span class="talk-time">${m.pending ? html`<${Spinner} size=${10}/>` : raw(clock(m.createdAt))}</span>` : null}
        </span>
      </div>
      ${m.kind === 't' ? html`<${ReactionBar} rx=${rx} id=${m.id} compact/>` : null}
    </div>
  </div>`;
}

function TalkComposer({ room }) {
  const [text, setText] = useState('');
  const ref = useRef();
  const coarse = useMedia('(pointer: coarse)');
  const grow = () => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 140) + 'px';
  };
  useEffect(() => { if (!coarse) ref.current?.focus(); }, []);
  useLayoutEffect(grow, [text]);
  const len = [...text].length;
  const send = () => {
    const body = text.trim();
    if (!body || len > TALK_LIMIT) return;
    setText('');
    room.send(body).catch((e) => { errorToast(e); setText((cur) => cur || body); });
    ref.current?.focus();
  };
  const onKey = (e) => {
    // Enter sends (on a keyboard); Shift+Enter is a new line. Not while an input method is composing (Korean, Japanese…).
    if (e.key === 'Enter' && !e.shiftKey && !coarse && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); send(); }
  };
  const playGame = (e) => openMenu(e.currentTarget, PARTY_GAMES.map((g) => ({
    label: t('Play {game}', { game: t(GAMES[g].name) }), icon: GAMES[g].icon,
    onClick: async () => {
      try {
        const tid = await createTable(g, { listed: false, level: g === 'runner' ? 'normal' : null });
        await room.send(siteUrl(tableInviteLink(g, tid)));
        navigate(`games/${g}/table/${tid}`);
      } catch (err) { errorToast(err); }
    },
  })), { title: t('Invite the chat to a game'), align: 'left' });
  return html`<form class="talk-compose" onSubmit=${(e) => { e.preventDefault(); send(); }}>
    <button type="button" class="icon-btn talk-game" aria-label="Invite the chat to a game" title="Invite the chat to a game" onClick=${playGame}><${Icon} name="gamepad" size=${20}/></button>
    <textarea ref=${ref} class="talk-input" rows="1" value=${text} placeholder="Write a message" aria-label="Write a message" enterkeyhint=${coarse ? 'enter' : 'send'}
      maxLength=${TALK_LIMIT * 2} onInput=${(e) => setText(e.currentTarget.value)} onKeyDown=${onKey}></textarea>
    ${len > TALK_LIMIT - 100 ? html`<span class=${cx('chat-count', len > TALK_LIMIT && 'over')}>${raw(String(TALK_LIMIT - len))}</span>` : null}
    <button type="submit" class="talk-send" aria-label="Send" title="Send" disabled=${!text.trim() || len > TALK_LIMIT}><${Icon} name="send" size=${18}/></button>
  </form>`;
}

// ------------------------------------------------------- chat settings ---
function RoomMenu({ room, layerId }) {
  const [, setTick] = useState(0);
  useEffect(() => { const f = () => setTick((x) => x + 1); room.fns.add(f); return () => room.fns.delete(f); }, []);
  const info = room.info;
  if (!info) return null;
  const mine = room.mine;
  const people = [...info.members].sort((a, b) => (b.userId === state.uid) - (a.userId === state.uid) || a.joinedAt - b.joinedAt);
  const others = info.members.filter((m) => m.userId !== state.uid).map((m) => m.userId);

  const invite = () => {
    closeLayer(layerId);
    setTimeout(() => openModal(PeoplePicker, info.isGroup ? {
      title: t('Invite people'), exclude: info.members.map((m) => m.userId), action: 'Invite', max: MAX_PEOPLE - info.members.length,
      onPick: async (ids) => { await inviteTo(info.id, ids); room.loadInfo(); },
    } : {
      // A one-to-one chat stays as it is: inviting someone starts a new group with all of you.
      title: t('Start a group'), exclude: [state.uid, ...others], keep: others, askName: true, action: 'Start group chat',
      note: t('This starts a new group chat. Your chat with {name} stays as it is.', { name: nameOf(others[0]) }),
      onPick: async (ids, name) => { const id = await startGroup([...others, ...ids], name); navigate('chats/' + id); },
    }, { size: 'sm', full: window.matchMedia('(max-width: 699px)').matches, label: t('Invite people') }), 60);
  };
  const rename = () => {
    closeLayer(layerId);
    setTimeout(() => openModal(RenameChat, { room }, { size: 'xs', label: t('Name this chat') }), 60);
  };
  const leave = async () => {
    const ok = await confirmDialog(info.isGroup
      ? { title: 'Leave this group?', body: 'You won’t see its messages any more. To come back, someone has to invite you.', confirm: 'Leave', danger: true }
      : { title: 'Leave this chat?', body: 'Its messages are cleared for you. It comes back if a new message arrives.', confirm: 'Leave', danger: true });
    if (!ok) return;
    try { await leaveChat(info.id); closeLayer(layerId); setTimeout(() => navigate('chats', { replace: true }), 60); } catch (e) { errorToast(e); }
  };

  return html`<div class="talk-menu">
    <div class="modal-top">
      <strong>${raw(chatTitle(info, info.members))}</strong>
      <button class="icon-btn" aria-label="Close" onClick=${() => closeLayer(layerId)}><${Icon} name="x"/></button>
    </div>
    <div class="talk-menu-body">
      ${info.isGroup ? html`<button class="talk-menu-item" onClick=${rename}><${Icon} name="edit" size=${18}/><span>${info.name ? t('Rename the chat') : t('Name the chat')}</span></button>` : null}
      <div class="talk-menu-toggle"><${Toggle} checked=${!!mine?.muted} label=${t('Mute')} desc=${t('No unread count on the Chats button for this chat.')}
        onChange=${(on) => muteChat(info.id, on).then(() => room.loadInfo()).catch(errorToast)}/></div>
      <h3 class="talk-menu-head">${t('People')} <span class="muted">${raw(String(info.members.length))}</span></h3>
      <button class="talk-menu-item" onClick=${invite}><span class="talk-menu-plus"><${Icon} name="userPlus" size=${18}/></span><span>Invite people</span></button>
      ${people.map((m) => { const u = getUser(m.userId); return u ? html`<a key=${m.userId} class="talk-person" href=${'u/' + u.handle} onClick=${() => closeLayer(layerId)}>
        <span class="talk-face"><${Avatar} user=${u} size=${38} link=${false}/></span>
        <span class="talk-person-name">${raw(u.name)}${m.userId === state.uid ? html` <span class="talk-me">${t('Me')}</span>` : null}</span>
        <span class="muted small-text">${raw('@' + u.handle)}</span>
      </a>` : null; })}
    </div>
    <div class="talk-menu-foot">
      <button class="btn btn-danger-outline btn-block" onClick=${leave}><${Icon} name="logout" size=${17}/> ${info.isGroup ? t('Leave the group') : t('Leave the chat')}</button>
    </div>
  </div>`;
}

function RenameChat({ room, layerId }) {
  const [name, setName] = useState(room.info?.name || '');
  const [busy, setBusy] = useState(false);
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try { await renameChat(room.id, name); await room.loadInfo(); closeLayer(layerId); } catch (err) { errorToast(err); setBusy(false); }
  };
  return html`<form class="talk-rename" onSubmit=${save}>
    <h2>Name this chat</h2>
    <p class="muted small-text">Everyone in the chat sees the new name. Leave it empty to show the people’s names.</p>
    <input class="input" value=${name} maxLength="50" placeholder=${chatTitle({ ...room.info, name: '' }, room.info?.members)} aria-label="Chat name" onInput=${(e) => setName(e.currentTarget.value)} autoFocus/>
    <div class="talk-rename-actions">
      <button type="button" class="btn btn-ghost" onClick=${() => closeLayer(layerId)}>Cancel</button>
      <button type="submit" class="btn btn-primary" disabled=${busy}>Save</button>
    </div>
  </form>`;
}

// ------------------------------------------------------- picking people ---
function newChat() {
  if (!me()) { navigate('login?next=chats'); return; }
  openModal(PeoplePicker, {
    title: t('New chat'), askName: true,
    onPick: async (ids, name) => {
      const id = ids.length === 1 && !name.trim() ? await openDm(ids[0]) : await startGroup(ids, name);
      navigate('chats/' + id);
    },
  }, { size: 'sm', full: window.matchMedia('(max-width: 699px)').matches, label: t('New chat') });
}

// Message someone from their profile.
export async function messageUser(userId) {
  if (!me()) { navigate('login'); return; }
  try { navigate('chats/' + await openDm(userId)); } catch (e) { errorToast(e); }
}

function PeoplePicker({ layerId, title, exclude = [], keep = [], askName, action, note, max = MAX_PEOPLE - 1, onPick }) {
  const u = me();
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState([]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  if (!u) return null;
  const skip = new Set([u.id, ...exclude, ...(u.blocked || [])]);
  const term = q.trim().toLowerCase().replace(/^@/, '');
  const follows = (x) => (isFollowing(u.id, x.id) ? 1 : 0);
  const people = Object.values(state.db.users)
    .filter((x) => !skip.has(x.id) && !x.blocked?.includes(u.id) && (!term || (x.name + ' ' + x.handle).toLowerCase().includes(term)))
    .sort((a, b) => follows(b) - follows(a) || a.name.localeCompare(b.name))
    .slice(0, 80);
  const toggle = (id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= max ? p : [...p, id]));
  const group = picked.length + keep.length > 1;
  const label = action ? t(action) : picked.length > 1 ? t('Start group chat') : t('Chat');
  const go = async () => {
    if (!picked.length || busy) return;
    setBusy(true);
    try { await onPick(picked, name); closeLayer(layerId); } catch (e) { errorToast(e); setBusy(false); }
  };
  return html`<div class="talk-picker">
    <div class="modal-top sticky">
      <button class="icon-btn" aria-label="Close" onClick=${() => closeLayer(layerId)}><${Icon} name="x"/></button>
      <strong>${raw(title)}${picked.length ? html` <span class="muted">${raw(String(picked.length))}</span>` : null}</strong>
      <button class="btn btn-primary btn-sm" disabled=${!picked.length || busy} onClick=${go}>${raw(label)}</button>
    </div>
    ${note ? html`<p class="talk-picker-note muted small-text">${raw(note)}</p>` : null}
    ${picked.length ? html`<div class="talk-chips">${picked.map((id) => html`<button key=${id} class="talk-chip" onClick=${() => toggle(id)} aria-label=${t('Remove {name}', { name: nameOf(id) })}>
      <${Avatar} user=${getUser(id)} size=${22} link=${false}/><span>${raw(nameOf(id))}</span><${Icon} name="x" size=${13}/>
    </button>`)}</div>` : null}
    ${askName && group ? html`<label class="talk-picker-name"><input class="input" value=${name} maxLength="50" placeholder=${t('Group name (optional)')} aria-label=${t('Group name')} onInput=${(e) => setName(e.currentTarget.value)}/></label>` : null}
    <label class="talk-search"><${Icon} name="search" size=${17}/>
      <input class="input" type="search" value=${q} placeholder="Search people" aria-label="Search people" onInput=${(e) => setQ(e.currentTarget.value)} autoFocus=${!window.matchMedia('(pointer: coarse)').matches}/></label>
    <div class="talk-people" role="listbox" aria-multiselectable="true">
      ${people.length ? people.map((x) => { const on = picked.includes(x.id); return html`<button key=${x.id} class=${cx('talk-pick-row', on && 'on')} role="option" aria-selected=${on} onClick=${() => toggle(x.id)}>
        <span class="talk-face"><${Avatar} user=${x} size=${40} link=${false}/></span>
        <span class="talk-pick-text"><strong>${raw(x.name)}</strong><span class="muted small-text">${raw('@' + x.handle)}${follows(x) ? html` · ${t('Following')}` : null}</span></span>
        <span class=${cx('talk-check', on && 'on')}>${on ? html`<${Icon} name="check" size=${15}/>` : null}</span>
      </button>`; }) : html`<p class="muted small-text center pad">${t('No one found.')}</p>`}
    </div>
  </div>`;
}
