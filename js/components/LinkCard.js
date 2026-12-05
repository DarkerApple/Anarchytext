// Preview cards for links in posts and threads.
//  - Links to Anarchytext itself (a thread, post, board or profile)
//    show that thing, from data we already have.
//  - Other web pages show their title, text and picture (see linkPreview).
import { html, raw, t, tx, useState, useEffect } from '../lib.js';
import { Icon } from '../icons.js';
import { Avatar, Pic, cx } from './common.js';
import {
  boardBySlug, threadByNo, getUser, userByHandle, voteTally, commentCount, subscriberCount,
  linkPreview, useEnsure, prefs,
} from '../store.js';
import { tokenize, compact, internalPath } from '../utils.js';
import { GAMES, isGame, peekGame, peekTable, playerAt, resultFor, tablePath } from '../games.js';
import { peekParty } from '../party.js';
import { peekSurf, pageLabel } from '../surf.js';

export { internalPath };

// The first link in some text, or null.
export function firstLink(text) {
  if (!text) return null;
  return tokenize(text).find((s) => s.t === 'url')?.v || null;
}

function ThreadLink({ slug, no }) {
  const b = boardBySlug(slug);
  useEnsure(b && 'b:' + b.id);
  const th = b ? threadByNo(b.id, no) : null;
  if (!b || !th) return null;
  const blur = th.nsfw && prefs().nsfw !== 'show';
  return html`<a class="lcard inner" href=${`b/${b.slug}/${th.no}`}>
    <span class="lcard-icon"><${Pic} item=${b} size=${40}/></span>
    <span class="lcard-text">
      <span class="lcard-site">${raw('b/' + b.slug)}</span>
      <strong class=${cx('lcard-title', blur && 'nsfw-blur')}>${raw(th.title)}</strong>
      <span class="lcard-desc">▲ ${compact(voteTally(th).score)} · ${t(commentCount(th.id) === 1 ? '{n} comment' : '{n} comments', { n: compact(commentCount(th.id)) })}</span>
    </span>
  </a>`;
}

// Games: the Games page, a game's page, a game (or its invite link), and
// Watch Parties.
function useLoad(fn, id) {
  const [data, setData] = useState(undefined); // undefined: loading, null: not found
  useEffect(() => {
    let live = true;
    setData(undefined);
    if (id) fn(id).then((d) => { if (live) setData(d || null); });
    return () => { live = false; };
  }, [id]);
  return data;
}

const who = (u) => (u ? raw('@' + u.handle) : t('Someone'));

function GameCard({ game, id }) {
  const g = GAMES[game];
  const room = useLoad(peekGame, id);
  let title = t(g.name), desc = t(g.blurb), href = id && room !== null ? `games/${game}/${id}` : g.href;
  if (id && room) {
    const [p0, p1] = [playerAt(room, 0), playerAt(room, 1)];
    const host = getUser(room.hostId);
    href = `games/${game}/${room.id}${room.status === 'waiting' ? '?join=1' : ''}`;
    if (room.status === 'waiting') { title = host ? tx('{who} wants to play', { who: who(host) }) : t('Someone wants to play'); desc = t('Waiting for a second player'); }
    else {
      title = tx('{a} vs {b}', { a: who(p0 && getUser(p0.userId)), b: who(p1 && getUser(p1.userId)) });
      if (room.status === 'playing') desc = t('In play');
      else {
        const res = resultFor(room, null);
        const w = room.result?.winner != null ? playerAt(room, room.result.winner) : null;
        desc = res === 'cancelled' ? t('Invite cancelled') : res === 'draw' ? t('It’s a draw') : w ? tx('{name} won', { name: who(getUser(w.userId)) }) : t('Game over');
      }
    }
  }
  return html`<a class="lcard inner" href=${href}>
    <span class="lcard-icon plain"><${Icon} name=${g.icon} size=${22}/></span>
    <span class="lcard-text">
      <span class="lcard-site">${id ? t(g.name) : t('Games')}</span>
      <strong class="lcard-title">${title}</strong>
      <span class="lcard-desc">${desc}</span>
    </span>
  </a>`;
}

function PartyCard({ id }) {
  const p = useLoad(peekParty, id);
  const g = GAMES.watch;
  const host = p && getUser(p.hostId);
  const [broken, setBroken] = useState(false);
  const thumb = !broken && p?.now?.thumb;
  const href = !id || p === null ? g.href : `games/watch/${id}${p && !p.endedAt ? '?join=1' : ''}`;
  return html`<a class="lcard inner" href=${href}>
    ${thumb ? html`<span class="lcard-icon thumb"><img src=${thumb} alt="" loading="lazy" decoding="async" onError=${() => setBroken(true)}/></span>` : html`<span class="lcard-icon plain"><${Icon} name="tv" size=${22}/></span>`}
    <span class="lcard-text">
      <span class="lcard-site">${t('Watch Party')}${host ? html` · ${raw('@' + host.handle)}` : null}</span>
      <strong class="lcard-title">${p ? raw(p.name) : t(g.name)}</strong>
      <span class="lcard-desc">${!p ? t(g.blurb) : p.endedAt ? t('This party has ended')
        : html`${p.now ? raw(p.now.title) : t('Nothing playing yet')} · ${t('{n} online', { n: p.online })}`}</span>
    </span>
  </a>`;
}

function SurfCard({ id }) {
  const r = useLoad(peekSurf, id);
  const g = GAMES.surf;
  const driver = r && getUser(r.driverId);
  const href = !id || r === null ? g.href : `games/surf/${id}${r && !r.endedAt ? '?join=1' : ''}`;
  return html`<a class="lcard inner" href=${href}>
    <span class="lcard-icon plain"><${Icon} name="globe" size=${22}/></span>
    <span class="lcard-text">
      <span class="lcard-site">${t('Web Surfing')}${driver ? html` · ${tx('{who} is driving', { who: who(driver) })}` : null}</span>
      <strong class="lcard-title">${r ? raw(r.name) : t(g.name)}</strong>
      <span class="lcard-desc">${!r ? t(g.blurb) : r.endedAt ? t('This room has closed')
        : html`${r.pageUrl ? raw(pageLabel(r.pageUrl, r.pageTitle)) : t('Nothing open yet')} · ${t('{n} online', { n: r.online })}`}</span>
    </span>
  </a>`;
}

// A game table: who's there and how far they've got.
function TableCard({ game, id }) {
  const g = GAMES[game];
  const tb = useLoad(peekTable, id);
  const host = tb && getUser(tb.hostId);
  const open = tb && !tb.endedAt;
  return html`<a class="lcard inner" href=${open ? tablePath(game, id) + '?join=1' : g.href}>
    <span class="lcard-icon plain"><${Icon} name=${g.icon} size=${22}/></span>
    <span class="lcard-text">
      <span class="lcard-site">${t(g.name)}</span>
      <strong class="lcard-title">${tb ? (host ? tx('{who} wants to play', { who: who(host) }) : t('Someone wants to play')) : t(g.name)}</strong>
      <span class="lcard-desc">${!tb ? t(g.blurb) : !open ? t('This table has closed')
        : html`${t(tb.members.length === 1 ? '1 person here' : '{n} people here', { n: tb.members.length })}${tb.round ? html` · ${t('Round {n}', { n: tb.round })}` : ''}`}</span>
    </span>
  </a>`;
}

function GamesLink({ path, url }) {
  const [, , game, c, d] = path.split('/');
  let id = null;
  let table = null;
  if (c === 'join') { try { const q = new URL(url).searchParams; id = q.get('id'); table = q.get('table'); } catch { /* not a URL */ } }
  else if (c === 'table') table = d || null;
  else if (c && c !== 'practice') id = c;
  if (table && isGame(game)) return html`<${TableCard} game=${game} id=${table}/>`;
  if (!game) {
    return html`<a class="lcard inner" href="games">
      <span class="lcard-icon plain"><${Icon} name="gamepad" size=${22}/></span>
      <span class="lcard-text"><span class="lcard-site">Anarchytext</span><strong class="lcard-title">${t('Games')}</strong>
        <span class="lcard-desc">${t('Play and hang out with people here')}</span></span>
    </a>`;
  }
  if (game === 'watch') return html`<${PartyCard} id=${id}/>`;
  if (game === 'surf') return html`<${SurfCard} id=${id}/>`;
  return isGame(game) ? html`<${GameCard} game=${game} id=${id}/>` : null;
}

function InternalCard({ path, url }) {
  const [, kind, a, b] = path.split('/');
  if (kind === 'games' || kind === 'party') return html`<${GamesLink} path=${kind === 'party' ? '/games/watch' + (a ? '/' + a : '') : path} url=${url}/>`;
  if (kind === 'b' && a && /^\d+$/.test(b || '')) return html`<${ThreadLink} slug=${a} no=${Number(b)}/>`;
  if (kind === 'b' && a && !b) {
    const board = boardBySlug(a);
    return board ? html`<a class="lcard inner" href=${'b/' + board.slug}>
      <span class="lcard-icon"><${Pic} item=${board} size=${40}/></span>
      <span class="lcard-text"><span class="lcard-site">${raw('b/' + board.slug)}</span><strong class="lcard-title">${raw(board.name)}</strong>
        <span class="lcard-desc">${board.description ? raw(board.description) : t(subscriberCount(board) === 1 ? '{n} subscriber' : '{n} subscribers', { n: compact(subscriberCount(board)) })}</span></span>
    </a>` : null;
  }
  if (kind === 'u' && a && !b) {
    const u = userByHandle(a);
    return u ? html`<a class="lcard inner" href=${'u/' + u.handle}>
      <span class="lcard-icon"><${Avatar} user=${u} size=${40} link=${false}/></span>
      <span class="lcard-text"><span class="lcard-site">${raw('@' + u.handle)}</span><strong class="lcard-title">${raw(u.name)}</strong>
        ${u.bio ? html`<span class="lcard-desc">${raw(u.bio)}</span>` : null}</span>
    </a>` : null;
  }
  return null;
}

function WebCard({ url, hideImage }) {
  const [data, setData] = useState(null);
  useEffect(() => {
    let live = true;
    setData(null);
    linkPreview(url).then((d) => { if (live) setData(d); });
    return () => { live = false; };
  }, [url]);
  if (!data) return null;
  const img = hideImage ? null : data.image;
  const wide = img && (!img.w || img.w / Math.max(1, img.h) > 1.3);
  return html`<a class=${cx('lcard web', wide ? 'wide' : 'side')} href=${url} target="_blank" rel="noopener noreferrer nofollow ugc">
    ${img ? html`<span class="lcard-img"><img src=${img.src} alt="" loading="lazy" decoding="async"/></span>` : html`<span class="lcard-icon plain"><${Icon} name="link" size=${20}/></span>`}
    <span class="lcard-text">
      <span class="lcard-site">${raw(data.site)}</span>
      ${data.title ? html`<strong class="lcard-title">${raw(data.title)}</strong>` : null}
      ${data.description ? html`<span class="lcard-desc">${raw(data.description)}</span>` : null}
    </span>
  </a>`;
}

// A card for `url`. Posts linking to another post already embed it as a quote.
export function LinkCard({ url, hideImage = false }) {
  if (!url) return null;
  const path = internalPath(url);
  if (path) return path.startsWith('/post/') ? null : html`<${InternalCard} path=${path} url=${url}/>`;
  return html`<${WebCard} url=${url} hideImage=${hideImage}/>`;
}

// Post-to-post links show the linked post like a quote.
export function linkedPostId(url) {
  const p = url && internalPath(url);
  const m = p && p.match(/^\/post\/([\w-]+)$/);
  return m ? m[1] : null;
}
