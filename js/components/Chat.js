// The chat of a game or Watch Party: a panel beside the game on wide screens,
// and its own full-screen page (opened from the header) on phones.
import { html, raw, t, useState, useEffect, useLayoutEffect, useRef, useReducer } from '../lib.js';
import { Icon } from '../icons.js';
import { Avatar, Spinner, RichText, Time, cx } from './common.js';
import { getUser, state, isHiddenFor } from '../store.js';
import { openModal, closeLayer, openMenu, errorToast, confirmDialog } from '../ui.js';
import { CHAT_LIMIT } from '../chat.js';
import { GAMES, PARTY_GAMES, inviteIn } from '../games.js';
import { navigate } from '../router.js';
import { useReactions, ReactionBar, pickEmoji } from '../reactions.js';

const GROUP_MS = 5 * 60 * 1000;

// Matches a media query, live.
export function useMedia(query) {
  const [on, setOn] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const fn = () => setOn(mq.matches);
    mq.addEventListener('change', fn);
    fn();
    return () => mq.removeEventListener('change', fn);
  }, [query]);
  return on;
}
// Wide enough to show the chat next to the game.
export const useSideChat = () => useMedia('(min-width: 1100px)');

// Re-render when any of these (a chat, a room…) changes.
function useWatch(...things) {
  const [, force] = useReducer((x) => x + 1, 0);
  useEffect(() => {
    const list = things.filter(Boolean);
    list.forEach((x) => x.fns.add(force));
    return () => list.forEach((x) => x.fns.delete(force));
  }, things);
}

// The header button that opens the chat page, with how many messages you haven't seen.
// `games` (a Watch Party): { start(game) } to invite people to a game from the
// message box, and { open(game, id) } to open an invite where you are.
export function ChatButton({ chat, title, sub, note, canRemove, games }) {
  if (!chat) return null;
  const n = chat.unread;
  const open = () => openModal(ChatDialog, { chat, title, sub, note, canRemove, games }, { full: true, size: 'sm', label: t('Chat') });
  return html`<button class="icon-btn chat-btn" aria-label=${n ? t('Chat ({n} new)', { n }) : t('Chat')} title="Chat" onClick=${open}>
    <${Icon} name="chat" size=${20}/>${n ? html`<span class="chat-badge">${n > 9 ? '9+' : n}</span>` : null}
  </button>`;
}

// The chat page (a full-screen layer on phones, a window on bigger screens).
function ChatDialog({ chat, title, sub, note, canRemove, games, layerId }) {
  // Opening a game from here: close the chat first, so the game is in view.
  const g = games && { ...games, open: (game, id, table) => { closeLayer(layerId); games.open(game, id, table); }, start: (game) => { closeLayer(layerId); games.start(game); } };
  useWatch(chat, sub?.room);
  const ref = useRef();
  // Phones: keep the message box above the on-screen keyboard.
  useEffect(() => {
    const vv = window.visualViewport;
    const el = ref.current;
    if (!vv || !el || !el.closest('.as-full')) return undefined;
    const fit = () => { el.style.height = vv.height + 'px'; el.style.transform = `translateY(${vv.offsetTop}px)`; };
    fit();
    vv.addEventListener('resize', fit);
    vv.addEventListener('scroll', fit);
    return () => { vv.removeEventListener('resize', fit); vv.removeEventListener('scroll', fit); };
  }, []);
  const status = sub?.text?.();
  return html`<div class="chat-dialog" ref=${ref}>
    <header class="chat-dialog-head">
      <button class="icon-btn" aria-label="Back" title="Back" onClick=${() => closeLayer(layerId)}><${Icon} name="arrowLeft" size=${20}/></button>
      <span class="chat-dialog-titles">
        <strong>${title}</strong>
        ${status ? html`<span class=${cx('small-text', sub.hot?.() ? 'games-yours' : 'muted')}>${status}</span>` : null}
      </span>
    </header>
    <${ChatBody} chat=${chat} note=${note} canRemove=${canRemove} games=${g} autoFocus/>
  </div>`;
}

// The panel beside a game or party.
export function ChatPanel({ chat, note, canRemove, games }) {
  useWatch(chat);
  if (!chat) return null;
  return html`<section class="card chat-panel">
    <h2 class="card-title pad-x chat-panel-head"><${Icon} name="chat" size=${18}/> Chat</h2>
    <${ChatBody} chat=${chat} note=${note} canRemove=${canRemove} games=${games}/>
  </section>`;
}

function ChatBody({ chat, note, canRemove, games, autoFocus }) {
  useWatch(chat);
  const listRef = useRef();
  const stick = useRef(true); // keep scrolled to the newest message
  const list = (chat.list || []).filter((m) => m.userId === state.uid || !isHiddenFor({ authorId: m.userId }, m.body));
  const last = list[list.length - 1];

  useLayoutEffect(() => {
    const el = listRef.current;
    if (el && (stick.current || last?.userId === state.uid)) el.scrollTop = el.scrollHeight;
  }, [list.length, last?.id]);
  // What's on screen counts as read.
  useEffect(() => { if (document.visibilityState === 'visible') chat.markSeen(); }, [last?.id]);

  const onScroll = (e) => {
    const el = e.currentTarget;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
  };

  const rx = useReactions(chat.kind + ':' + chat.id, list.filter((m) => !m.pending).map((m) => m.id));
  const groups = [];
  for (const m of list) {
    const g = groups[groups.length - 1];
    if (g && g.userId === m.userId && m.createdAt - g.last < GROUP_MS) { g.msgs.push(m); g.last = m.createdAt; } else groups.push({ userId: m.userId, msgs: [m], last: m.createdAt });
  }

  const manage = (e, m) => {
    openMenu(e.currentTarget, [{
      label: m.userId === state.uid ? 'Delete message' : 'Remove message', icon: 'trash', danger: true,
      onClick: async () => {
        if (!(await confirmDialog({ title: m.userId === state.uid ? 'Delete this message?' : 'Remove this message?', body: 'It’s removed for everyone in the chat.', confirm: m.userId === state.uid ? 'Delete' : 'Remove', danger: true }))) return;
        chat.remove(m.id).catch(errorToast);
      },
    }]);
  };

  return html`<div class="chat-body">
    <div class="chat-list" ref=${listRef} onScroll=${onScroll} role="log" aria-live="polite" aria-label=${t('Messages')}>
      ${chat.list === null ? html`<div class="center pad"><${Spinner}/></div>`
        : chat.error && !list.length ? html`<p class="muted small-text center pad">${t('Can’t load the chat. Check your connection.')}</p>`
          : !list.length ? html`<div class="chat-empty">
            <${Icon} name="chat" size=${28}/>
            <strong>No messages yet</strong>
            <span class="muted small-text">${note}</span>
          </div>`
            : groups.map((g) => html`<${Group} key=${g.msgs[0].id} g=${g} canRemove=${canRemove} manage=${manage} games=${games} rx=${rx}/>`)}
    </div>
    ${list.length ? html`<p class="chat-note muted">${note}</p>` : null}
    <${Composer} chat=${chat} autoFocus=${autoFocus} games=${games}/>
  </div>`;
}

function Group({ g, canRemove, manage, games, rx }) {
  const mine = g.userId === state.uid;
  const u = getUser(g.userId);
  return html`<div class=${cx('chat-group', mine && 'mine')}>
    ${mine ? null : html`<span class="chat-av">${u ? html`<${Avatar} user=${u} size=${30}/>` : html`<span class="chat-av-blank"><${Icon} name="user" size=${16}/></span>`}</span>`}
    <div class="chat-group-body">
      <div class="chat-meta">${mine ? null : html`<strong>${u ? raw(u.name) : t('Someone')}</strong>`}<${Time} ts=${g.msgs[0].createdAt}/></div>
      ${g.msgs.map((m) => { const inv = inviteIn(m.body); return html`<div key=${m.id} class=${cx('chat-msg', m.pending && 'pending', inv && 'has-invite')}>
        ${inv ? html`${inv.rest ? html`<${RichText} text=${inv.rest} class="chat-text"/>` : null}<${GameInvite} inv=${inv} mine=${mine} user=${u} games=${games}/>`
          : html`<${RichText} text=${m.body} class="chat-text"/>`}
        ${!m.pending && rx ? html`<button class="chat-react" aria-label=${t('Add a reaction')} title=${t('Add a reaction')} onClick=${(e) => pickEmoji(e.currentTarget, (em) => { if (!rx.of(m.id).find((x) => x.emoji === em)?.mine) rx.toggle(m.id, em).catch(errorToast); })}><${Icon} name="smile" size=${16}/></button>` : null}
        ${!m.pending && canRemove?.(m) ? html`<button class="chat-more" aria-label="More" title="More" onClick=${(e) => manage(e, m)}><${Icon} name="more" size=${16}/></button>` : null}
        <${ReactionBar} rx=${rx} id=${m.id} compact/>
      </div>`; })}
    </div>
  </div>`;
}

// A game invite in the chat: tap to join (right here, in a Watch Party).
export function GameInvite({ inv, mine, user, games }) {
  const g = GAMES[inv.game];
  const open = () => (games && games.open ? games.open(inv.game, inv.id, inv.table) : navigate(`games/${inv.game}/join?${inv.table ? 'table' : 'id'}=${encodeURIComponent(inv.id)}`));
  return html`<div class="chat-invite">
    <span class="chat-invite-icon"><${Icon} name=${g.icon} size=${20}/></span>
    <span class="chat-invite-text">
      <strong>${mine ? t('You invited everyone to {game}', { game: t(g.name) }) : t('{name} wants to play {game}', { name: user ? user.name : t('Someone'), game: t(g.name) })}</strong>
      <span class="small-text muted">${mine ? t('It starts when someone joins.') : t('Tap Join to play.')}</span>
    </span>
    <button type="button" class="btn btn-primary btn-sm" onClick=${open}>${mine ? t('Open') : t('Join')}</button>
  </div>`;
}

function Composer({ chat, autoFocus, games }) {
  const [text, setText] = useState('');
  const ref = useRef();
  const grow = () => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 120) + 'px';
  };
  useEffect(() => { if (autoFocus && window.matchMedia('(min-width: 700px)').matches) ref.current?.focus(); }, []);
  useLayoutEffect(grow, [text]);
  const len = [...text].length;
  const send = () => {
    const body = text.trim();
    if (!body || len > CHAT_LIMIT) return;
    setText('');
    chat.send(body).catch((e) => { errorToast(e); setText((cur) => cur || body); });
    ref.current?.focus();
  };
  const onKey = (e) => {
    // Enter sends; Shift+Enter is a new line. (Not while an input method is composing, e.g. Korean or Japanese.)
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); send(); }
  };
  const pickGame = (e) => openMenu(e.currentTarget, PARTY_GAMES.map((id) => ({ label: t('Play {game}', { game: t(GAMES[id].name) }), icon: GAMES[id].icon, onClick: () => games.start(id) })), { title: t('Invite everyone to a game'), align: 'left' });
  return html`<form class="chat-compose" onSubmit=${(e) => { e.preventDefault(); send(); }}>
    ${games && games.start ? html`<button type="button" class="icon-btn chat-game-btn" aria-label="Invite everyone to a game" title="Invite everyone to a game" onClick=${pickGame}><${Icon} name="gamepad" size=${20}/></button>` : null}
    <textarea ref=${ref} class="input chat-input" rows="1" value=${text} placeholder="Write a message…" aria-label="Write a message"
      maxLength=${CHAT_LIMIT * 2} onInput=${(e) => setText(e.currentTarget.value)} onKeyDown=${onKey}></textarea>
    ${len > CHAT_LIMIT - 100 ? html`<span class=${cx('chat-count', len > CHAT_LIMIT && 'over')}>${CHAT_LIMIT - len}</span>` : null}
    <button type="submit" class="btn btn-primary chat-send" aria-label="Send" title="Send" disabled=${!text.trim() || len > CHAT_LIMIT}><${Icon} name="send" size=${18}/></button>
  </form>`;
}
