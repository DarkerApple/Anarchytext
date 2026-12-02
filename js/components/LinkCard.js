// Preview cards for links in posts and threads.
//  - Links to Anarchytext itself (a thread, post, board or profile)
//    show that thing, from data we already have.
//  - Other web pages show their title, text and picture (see linkPreview).
import { html, raw, t, useState, useEffect } from '../lib.js';
import { Icon } from '../icons.js';
import { Avatar, Pic, cx } from './common.js';
import {
  boardBySlug, threadByNo, getUser, userByHandle, voteTally, commentCount, subscriberCount,
  linkPreview, useEnsure, prefs,
} from '../store.js';
import { tokenize, compact, internalPath } from '../utils.js';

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

function InternalCard({ path }) {
  const [, kind, a, b] = path.split('/');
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
  if (path) return path.startsWith('/post/') ? null : html`<${InternalCard} path=${path}/>`;
  return html`<${WebCard} url=${url} hideImage=${hideImage}/>`;
}

// Post-to-post links show the linked post like a quote.
export function linkedPostId(url) {
  const p = url && internalPath(url);
  const m = p && p.match(/^\/post\/([\w-]+)$/);
  return m ? m[1] : null;
}
