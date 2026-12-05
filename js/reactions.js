// Reactions: emoji people put under a chat message, counted, with yours
// highlighted. Works in Chats and in game, party, Wander and table chats.
// A room is named "<kind>:<id>" (chat:…, game:…, party:…, surf:…, table:…).
import { html, render, raw, t, useEffect, useReducer, useState } from './lib.js';
import * as R from './remote.js';
import { state, REMOTE, commit, getUser, ActionError, me, isBanned } from './store.js';

export const QUICK = ['👍', '❤️', '😂', '😮', '😢', '🔥', '🎉', '👀'];
export const EMOJI = [
  '👍', '👎', '❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '💖', '💯',
  '😂', '🤣', '😊', '😍', '🥰', '😘', '😎', '🤩', '🥳', '😇', '🙂', '😉',
  '😮', '😲', '🤯', '😳', '🥺', '😢', '😭', '😤', '😡', '🤔', '🙄', '😴',
  '🔥', '✨', '🎉', '🎊', '👏', '🙌', '🙏', '💪', '👀', '👋', '🤝', '✅',
  '❌', '⭐', '🌈', '☀️', '🌙', '⚡', '💀', '👻', '🤖', '👑', '🎮', '🏆',
  '🍕', '🍔', '🍩', '☕', '🍿', '🎵', '📚', '💡', '🐱', '🐶', '🐰', '🐸',
];
const fail = (msg) => { throw new ActionError(msg); };

// ---------------------------------------------------------------- remote ---
const remoteApi = {
  async load(room, ids) {
    if (!ids.length) return [];
    const { data, error } = await R.sb.from('reactions').select('message_id,user_id,emojis').eq('room', room).in('message_id', ids.slice(-150));
    if (error) throw new R.RemoteError(R.friendly(error));
    return data.map((r) => ({ messageId: r.message_id, userId: r.user_id, emojis: r.emojis || [] }));
  },
  set: (room, messageId, emoji, on) => R.W.rpc('react', { p_room: room, p_message: String(messageId), p_emoji: emoji, p_on: on }),
};

// ----------------------------------------------------------------- demo ---
const demoBus = new Set();
function demoStore(room) {
  if (!state.db.reactions) state.db.reactions = {};
  if (!state.db.reactions[room]) state.db.reactions[room] = {};
  return state.db.reactions[room];
}
// A demo person reacts (used by the demo chats when you send something).
export function demoReact(room, messageId, userId, emoji) {
  if (REMOTE) return;
  const s = demoStore(room);
  const m = (s[messageId] = s[messageId] || {});
  const list = (m[userId] = m[userId] || []);
  if (!list.includes(emoji)) list.push(emoji);
  commit();
  demoBus.forEach((fn) => fn(room));
}
const demoApi = {
  async load(room, ids) {
    const s = demoStore(room);
    return ids.flatMap((id) => Object.entries(s[id] || {}).map(([userId, emojis]) => ({ messageId: String(id), userId, emojis })));
  },
  async set(room, messageId, emoji, on) {
    const u = me();
    if (!u) fail('Log in first');
    if (isBanned(u)) fail('You can’t do that while you’re banned');
    const s = demoStore(room);
    const m = (s[messageId] = s[messageId] || {});
    const list = m[u.id] || [];
    if (on && !list.includes(emoji) && list.length >= 10) fail('That’s enough reactions on one message');
    m[u.id] = on ? [...new Set([...list, emoji])] : list.filter((e) => e !== emoji);
    commit();
    demoBus.forEach((fn) => fn(room));
  },
};
const api = () => (REMOTE ? remoteApi : demoApi);

// ----------------------------------------------------------------- room ---
class Reactions {
  constructor(room) {
    this.room = room;
    this.rows = new Map(); // messageId -> Map(userId -> emojis)
    this.ids = [];
    this.fns = new Set();
  }
  emit() { this.fns.forEach((fn) => fn()); }
  put(r) {
    const id = String(r.messageId);
    if (!this.rows.has(id)) this.rows.set(id, new Map());
    this.rows.get(id).set(r.userId, r.emojis);
  }
  async load(ids) {
    this.ids = ids.map(String);
    try {
      const rows = await api().load(this.room, this.ids);
      if (this.stopped) return;
      this.rows = new Map();
      rows.forEach((r) => this.put(r));
      this.emit();
    } catch (e) { console.warn('[reactions]', e); }
  }
  start() {
    if (REMOTE) {
      const ch = R.sb.channel(`rx-${this.room}-${Math.random().toString(36).slice(2, 8)}`);
      const on = (p) => { const r = p.new; if (!r?.message_id) return; this.put({ messageId: r.message_id, userId: r.user_id, emojis: r.emojis || [] }); this.emit(); };
      ch.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'reactions', filter: `room=eq.${this.room}` }, on);
      ch.on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'reactions', filter: `room=eq.${this.room}` }, on);
      ch.subscribe();
      this.channel = ch;
    } else {
      this.bus = (room) => { if (room === this.room) this.load(this.ids); };
      demoBus.add(this.bus);
    }
  }
  stop() {
    this.stopped = true;
    if (this.channel) R.sb.removeChannel(this.channel);
    if (this.bus) demoBus.delete(this.bus);
  }
  // [{ emoji, count, mine, who: [userId] }] in the order they were first used.
  of(messageId) {
    const m = this.rows.get(String(messageId));
    if (!m) return [];
    const out = new Map();
    for (const [userId, emojis] of m) for (const e of emojis) {
      if (!out.has(e)) out.set(e, { emoji: e, count: 0, mine: false, who: [] });
      const x = out.get(e);
      x.count++;
      x.who.push(userId);
      if (userId === state.uid) x.mine = true;
    }
    return [...out.values()];
  }
  async toggle(messageId, emoji) {
    const id = String(messageId);
    const mineNow = (this.rows.get(id)?.get(state.uid) || []).includes(emoji);
    const before = this.rows.get(id)?.get(state.uid) || [];
    this.put({ messageId: id, userId: state.uid, emojis: mineNow ? before.filter((e) => e !== emoji) : [...before, emoji] });
    this.emit();
    try { await api().set(this.room, id, emoji, !mineNow); } catch (e) { this.put({ messageId: id, userId: state.uid, emojis: before }); this.emit(); throw e; }
  }
}

// The reactions of the messages on screen in a room, kept live.
export function useReactions(room, ids, enabled = true) {
  const [rx, setRx] = useState(null);
  const [, force] = useReducer((x) => x + 1, 0);
  useEffect(() => {
    if (!room || !enabled || !state.uid) { setRx(null); return undefined; }
    const r = new Reactions(room);
    r.fns.add(force);
    r.start();
    setRx(r);
    return () => r.stop();
  }, [room, enabled, state.uid]);
  const key = ids.join(',');
  useEffect(() => { if (rx) rx.load(ids.filter((id) => !String(id).startsWith('tmp-'))); }, [rx, key]);
  return rx;
}

// --------------------------------------------------------------- picker ---
// A small emoji picker that opens next to a button.
let openPicker = null;
export function pickEmoji(anchor, onPick) {
  if (openPicker) openPicker();
  const host = document.createElement('div');
  host.className = 'rx-pop-host';
  document.body.appendChild(host);
  const r = anchor.getBoundingClientRect();
  const W = 300, H = 260;
  const left = Math.max(8, Math.min(window.innerWidth - W - 8, r.left + r.width / 2 - W / 2));
  const top = r.top - H - 8 > 8 ? r.top - H - 8 : Math.min(window.innerHeight - H - 8, r.bottom + 8);
  const close = () => {
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('keydown', esc, true);
    render(null, host);
    host.remove();
    if (openPicker === close) openPicker = null;
  };
  const outside = (e) => { if (!host.contains(e.target) && e.target !== anchor && !anchor.contains(e.target)) close(); };
  const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('keydown', esc, true);
  openPicker = close;
  render(html`<div class="rx-pop" role="dialog" aria-label=${t('Add a reaction')} style=${{ left: left + 'px', top: top + 'px', width: W + 'px' }}>
    <div class="rx-pop-quick">${QUICK.map((e) => html`<button type="button" class="rx-pop-e big" onClick=${() => { close(); onPick(e); }}>${raw(e)}</button>`)}</div>
    <div class="rx-pop-grid">${EMOJI.map((e) => html`<button type="button" class="rx-pop-e" onClick=${() => { close(); onPick(e); }}>${raw(e)}</button>`)}</div>
  </div>`, host);
  host.querySelector('.rx-pop-e')?.focus();
}

// The reactions under a message, and a button to add one.
export function ReactionBar({ rx, id, compact }) {
  if (!rx) return null;
  const list = rx.of(id);
  const toggle = (e) => rx.toggle(id, e).catch((err) => import('./ui.js').then((m) => m.errorToast(err)));
  const names = (who) => who.map((u) => (u === state.uid ? t('You') : getUser(u)?.name || t('Someone'))).join(', ');
  if (!list.length && compact) return null;
  return html`<div class="rx-bar">
    ${list.map((r) => html`<button type="button" class=${'rx-pill' + (r.mine ? ' mine' : '')} onClick=${() => toggle(r.emoji)}
      title=${names(r.who)} aria-pressed=${r.mine} aria-label=${t('{emoji} by {names}', { emoji: r.emoji, names: names(r.who) })}>
      <span class="rx-e">${raw(r.emoji)}</span><span class="rx-n">${raw(String(r.count))}</span></button>`)}
    ${list.length ? html`<button type="button" class="rx-pill rx-add" aria-label=${t('Add a reaction')} title=${t('Add a reaction')} onClick=${(e) => pickEmoji(e.currentTarget, toggleOn)}>${raw('＋')}</button>` : null}
  </div>`;
  function toggleOn(e) { if (!list.find((r) => r.emoji === e)?.mine) toggle(e); }
}
