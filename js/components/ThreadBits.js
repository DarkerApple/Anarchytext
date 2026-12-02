import { html, raw, t as tt, tx, useState, useRef } from '../lib.js';
import { Icon } from '../icons.js';
import { Avatar, RichText, Time, cx, withAuth, CategoryChip, TitlePill, Pic, RoleBadge, InfiniteList } from './common.js';
import {
  me, getUser, getBoard, categoryOf, voteTally, myVote, voteThread, voteComment, commentCount, isBest, isBookmarked, toggleBookmark,
  addComment, deleteComment, prefs, displayTitle, mediaSrc, threadComments, COMMENT_LIMIT, isHiddenFor, isBoardManager, canModerate,
} from '../store.js';
import { navigate } from '../router.js';
import { compact, boardDate, haptic, HOUR, normalizeTag } from '../utils.js';
import { toast, errorToast, confirmDialog, openMenu, shareLink } from '../ui.js';
import { MentionTextarea } from './Composer.js';

export function threadHref(t) {
  const b = getBoard(t.boardId);
  return `b/${b?.slug}/${t.no}`;
}

const isNew = (t) => Date.now() - t.createdAt < 2 * HOUR;

export function ThreadRow({ t, current, showBoard }) {
  const b = getBoard(t.boardId);
  if (!b) return null;
  const cat = categoryOf(b, t.categoryId);
  const a = getUser(t.authorId);
  const { up, down } = voteTally(t);
  const n = commentCount(t.id);
  const nsfwHidden = t.nsfw && prefs().nsfw !== 'show';
  const best = isBest(t);
  return html`<a class=${cx('trow', current && 'current', t.notice && 'notice')} href=${threadHref(t)}>
    <span class="tc-no">${t.notice ? html`<span class="notice-tag">Notice</span>` : current ? html`<${Icon} name="chevronRight" size=${14}/>` : t.no}</span>
    <span class="tc-cat">${showBoard ? html`<span class="board-tag"><${Pic} item=${b} size=${14}/>${b.name}</span>` : html`<${CategoryChip} cat=${cat} small/>`}</span>
    <span class="tc-title">
      <span class="tc-title-inner">
        <span class="tc-cat-inline">${showBoard ? html`<span class="board-tag"><${Pic} item=${b} size=${14}/>${b.name}</span>` : html`<${CategoryChip} cat=${cat} small/>`}</span>
        ${best ? html`<span class="best-tag" title="Best thread"><${Icon} name="star" size=${12} filled/></span>` : null}
        ${t.nsfw ? html`<span class="nsfw-tag">NSFW</span>` : null}
        <span class=${cx('tc-title-text', nsfwHidden && 'nsfw-blur')}>${raw(t.title)}</span>
        ${t.media?.length ? html`<${Icon} name="image" size=${14} class="tc-img"/>` : null}
        ${n ? html`<span class="tc-comments">[${n}]</span>` : null}
        ${isNew(t) ? html`<span class="new-tag">N</span>` : null}
      </span>
    </span>
    <span class="tc-author"><span class="tc-author-name">${a ? raw(a.name) : 'Unknown'}</span></span>
    <span class="tc-date">${boardDate(t.createdAt)}</span>
    <span class="tc-views">${compact(t.views || 0)}</span>
    <span class=${cx('tc-votes', up - down >= 10 && 'hot')}>${compact(up)}</span>
    <span class="tc-meta-mobile">
      <span>${raw(a?.name)}</span><span>${boardDate(t.createdAt)}</span>
      <span><${Icon} name="eye" size=${12}/> ${compact(t.views || 0)}</span>
      <span><${Icon} name="up" size=${12}/> ${compact(up)}</span>
    </span>
  </a>`;
}

export function ThreadTableHead() {
  return html`<div class="trow thead" aria-hidden="true">
    <span class="tc-no">No.</span><span class="tc-cat">Category</span><span class="tc-title">Title</span>
    <span class="tc-author">Author</span><span class="tc-date">Date</span><span class="tc-views">Views</span><span class="tc-votes">Votes</span>
  </div>`;
}

// Clicking anywhere on a card opens the thread, except on its links and buttons
// (and not when someone is selecting text).
function openCard(e, href) {
  if (e.defaultPrevented || e.target.closest('a, button, input, select, textarea, label')) return;
  if (String(window.getSelection?.() || '')) return;
  navigate(href);
}

function shareThread(t) {
  const b = getBoard(t.boardId);
  return shareLink(threadHref(t), { title: t.nsfw ? 'b/' + (b?.slug || '') : t.title, text: t.nsfw ? '' : t.body.slice(0, 120) });
}

function saveThread(t) {
  withAuth(() => {
    const on = toggleBookmark('thread', t.id);
    toast(on ? 'Saved to bookmarks' : 'Removed from bookmarks', { icon: 'bookmark' });
  }, 'save threads');
}

function Flairs({ t, cat, pinned = true }) {
  return html`${pinned && t.notice ? html`<span class="pin-tag"><${Icon} name="pin" size=${12}/> Pinned</span>` : null}
    ${cat ? html`<${CategoryChip} cat=${cat} small/>` : null}
    ${isBest(t) ? html`<span class="best-tag"><${Icon} name="star" size=${12} filled/> Best</span>` : null}
    ${t.nsfw ? html`<span class="nsfw-tag">NSFW</span>` : null}`;
}

// The action row under a card: vote, comments, share, save.
export function ThreadActions({ t, comments = true }) {
  const n = commentCount(t.id);
  const saved = isBookmarked('thread', t.id);
  return html`<div class="ractions">
    <${VoteBar} item=${t}/>
    ${comments ? html`<a class="rbtn" href=${threadHref(t) + '?to=comments'} aria-label=${tt(n === 1 ? '{n} comment' : '{n} comments', { n })}>
      <${Icon} name="reply" size=${18}/><span>${compact(n)}</span></a>` : null}
    <button class="rbtn" onClick=${() => shareThread(t)} aria-label="Copy link" title="Copy link"><${Icon} name="share" size=${18}/><span class="rbtn-label">Share</span></button>
    <button class=${cx('rbtn', saved && 'on')} aria-pressed=${saved} onClick=${() => saveThread(t)} aria-label=${saved ? 'Saved' : 'Save'} title=${saved ? 'Saved' : 'Save'}>
      <${Icon} name="bookmark" size=${18} filled=${saved}/><span class="rbtn-label">${saved ? 'Saved' : 'Save'}</span></button>
  </div>`;
}

// Reddit-style card: where it's from, the title, a preview, then the actions.
export function ThreadCard({ t, showBoard }) {
  const b = getBoard(t.boardId);
  if (!b) return null;
  const cat = categoryOf(b, t.categoryId);
  const a = getUser(t.authorId);
  const img = t.media?.[0] ? mediaSrc(t.media[0]) : null;
  const blur = t.nsfw && prefs().nsfw !== 'show';
  const href = threadHref(t);
  return html`<article class=${cx('rcard', t.notice && 'pinned')} onClick=${(e) => openCard(e, href)}>
    <div class="rcard-head">
      ${showBoard
        ? html`<a class="rcard-src" href=${'b/' + b.slug}><${Pic} item=${b} size=${22}/><span class="rcard-board">${raw('b/' + b.slug)}</span></a>`
        : html`<a class="rcard-src" href=${'u/' + (a?.handle || '')}><${Avatar} user=${a} size=${22} link=${false}/><span class="rcard-author">${raw(a?.name || '?')}</span></a>`}
      ${showBoard && a ? html`<span class="rcard-sep">·</span><a class="rcard-by" href=${'u/' + a.handle}>${raw(a.name)}</a>` : null}
      <span class="rcard-sep">·</span><span class="rcard-time"><${Time} ts=${t.createdAt}/></span>
      ${showBoard ? null : html`<${RoleBadge} user=${a} compact/>`}
    </div>
    <h3 class=${cx('rcard-title', blur && 'nsfw-blur')} dir="auto"><a href=${href}>${raw(t.title)}</a></h3>
    <div class="rcard-flairs"><${Flairs} t=${t} cat=${cat}/></div>
    ${img ? html`<div class=${cx('rcard-media', blur && 'nsfw-blur-img')}>
        <img src=${img.src} alt="" loading="lazy" style=${img.w && img.h ? { aspectRatio: `${img.w} / ${img.h}` } : null}/>
        ${t.media.length > 1 ? html`<span class="rcard-count"><${Icon} name="image" size=${13}/> ${t.media.length}</span>` : null}
      </div>`
      : t.body ? html`<p class=${cx('rcard-body', blur && 'nsfw-blur')} dir="auto">${raw(t.body.slice(0, 400))}</p>` : null}
    <${ThreadActions} t=${t}/>
  </article>`;
}

// Reddit "compact" row: votes on the left, a small thumbnail, title and meta.
export function ThreadCompact({ t, showBoard, current }) {
  const b = getBoard(t.boardId);
  if (!b) return null;
  const cat = categoryOf(b, t.categoryId);
  const a = getUser(t.authorId);
  const n = commentCount(t.id);
  const img = t.media?.[0] ? mediaSrc(t.media[0]) : null;
  const blur = t.nsfw && prefs().nsfw !== 'show';
  const href = threadHref(t);
  return html`<article class=${cx('rrow', current && 'current', t.notice && 'pinned')} onClick=${(e) => openCard(e, href)}>
    <${VoteBar} item=${t} vertical small/>
    <a class=${cx('rrow-thumb', img && blur && 'nsfw-blur-img')} href=${href} tabindex="-1" aria-hidden="true">
      ${img ? html`<img src=${img.src} alt="" loading="lazy"/>` : html`<${Icon} name=${t.notice ? 'pin' : 'threads'} size=${20}/>`}
    </a>
    <div class="rrow-main">
      <div class="rrow-title-line">
        <a class=${cx('rrow-title', blur && 'nsfw-blur')} href=${href} dir="auto">${raw(t.title)}</a>
        <${Flairs} t=${t} cat=${cat} pinned=${false}/>
        ${isNew(t) ? html`<span class="new-tag">N</span>` : null}
      </div>
      <div class="rrow-meta">
        ${showBoard ? html`<a class="rrow-board" href=${'b/' + b.slug}>${raw('b/' + b.slug)}</a><span>·</span>` : null}
        <span class="rrow-author">${raw(a?.name || '?')}</span><span>·</span><${Time} ts=${t.createdAt}/>
        <span>·</span><a href=${href + '?to=comments'}>${tt(n === 1 ? '{n} comment' : '{n} comments', { n: compact(n) })}</a>
      </div>
    </div>
  </article>`;
}

// One list of threads in the reader's chosen layout.
export function ThreadFeed({ list, view, showBoard, current, cacheKey, empty }) {
  if (!list.length) return empty || null;
  if (view === 'table') {
    return html`<div class=${cx('ttable', showBoard && 'with-board')}>
      <${ThreadTableHead}/>
      ${list.map((t) => html`<${ThreadRow} key=${t.id} t=${t} showBoard=${showBoard} current=${current === t.id}/>`)}
    </div>`;
  }
  const Item = view === 'compact' ? ThreadCompact : ThreadCard;
  return html`<div class=${cx('tcards', view === 'compact' && 'compact')}>
    <${InfiniteList} items=${list} step=${15} cacheKey=${cacheKey}
      render=${(t) => html`<${Item} key=${t.id} t=${t} showBoard=${showBoard} current=${current === t.id}/>`}/>
  </div>`;
}

export const THREAD_SORTS = [
  { id: 'hot', label: 'Hot', icon: 'flame' },
  { id: 'new', label: 'New', icon: 'sparkle' },
  { id: 'top', label: 'Top', icon: 'trophy' },
  { id: 'best', label: 'Best', icon: 'star' },
];
export const TOP_RANGES = [['day', 'Today'], ['week', 'This week'], ['month', 'This month'], ['year', 'This year'], ['all', 'All time']];

export const VIEW_OPTIONS = [
  { value: 'cards', icon: 'layers', label: 'Card' },
  { value: 'compact', icon: 'list', label: 'Compact' },
  { value: 'table', icon: 'grid', label: 'Table' },
];

// Hot / New / Top (+ time range) / Best, with room for tools on the right.
export function SortBar({ sort, range, onChange, children }) {
  return html`<div class="sortbar">
    <div class="sortbar-chips h-scroll" role="group" aria-label="Sort threads">
      ${THREAD_SORTS.map((s) => html`<button type="button" class=${cx('sort-chip', sort === s.id && 'on')} aria-pressed=${sort === s.id}
        onClick=${() => onChange(s.id, range)}><${Icon} name=${s.icon} size=${16} filled=${sort === s.id && s.icon === 'star'}/>${s.label}</button>`)}
      ${sort === 'top' ? html`<select class="select bare sort-range" value=${range} aria-label="Time range" onChange=${(e) => onChange('top', e.currentTarget.value)}>
        ${TOP_RANGES.map(([id, label]) => html`<option value=${id}>${label}</option>`)}
      </select>` : null}
    </div>
    ${children ? html`<div class="sortbar-tools">${children}</div>` : null}
  </div>`;
}

export function Pagination({ page, pages, onPage }) {
  if (pages <= 1) return null;
  const win = 5;
  let start = Math.max(1, page - Math.floor(win / 2));
  const end = Math.min(pages, start + win - 1);
  start = Math.max(1, end - win + 1);
  const nums = [];
  for (let i = start; i <= end; i++) nums.push(i);
  return html`<nav class="pagination" aria-label="Pages">
    <button class="pg-btn" disabled=${page <= 1} onClick=${() => onPage(1)} aria-label="First page"><${Icon} name="chevronLeft" size=${16}/><${Icon} name="chevronLeft" size=${16} class="overlap"/></button>
    <button class="pg-btn" disabled=${page <= 1} onClick=${() => onPage(page - 1)} aria-label="Previous page"><${Icon} name="chevronLeft" size=${16}/></button>
    ${nums.map((n) => html`<button class=${cx('pg-btn pg-num', n === page && 'on')} aria-current=${n === page ? 'page' : undefined} onClick=${() => onPage(n)}>${n}</button>`)}
    <button class="pg-btn" disabled=${page >= pages} onClick=${() => onPage(page + 1)} aria-label="Next page"><${Icon} name="chevronRight" size=${16}/></button>
    <button class="pg-btn" disabled=${page >= pages} onClick=${() => onPage(pages)} aria-label="Last page"><${Icon} name="chevronRight" size=${16}/><${Icon} name="chevronRight" size=${16} class="overlap"/></button>
  </nav>`;
}

// Reddit-style vote pill: up, score, down. Works for threads and comments.
export function VoteBar({ item, kind = 'thread', small, vertical }) {
  const { score } = voteTally(item);
  const mine = myVote(item);
  const [pop, setPop] = useState(0);
  const vote = (e, dir) => {
    e.preventDefault();
    e.stopPropagation();
    withAuth(() => {
      const next = kind === 'comment' ? voteComment(item.id, dir) : voteThread(item.id, dir);
      if (next) { haptic(); setPop((p) => p + 1); }
    }, kind === 'comment' ? 'vote on comments' : 'vote on threads');
  };
  const size = small ? 16 : 18;
  return html`<span class=${cx('vbar', small && 'small', vertical && 'vertical', mine === 1 && 'is-up', mine === -1 && 'is-down')} role="group" aria-label="Vote">
    <button type="button" class="vbar-btn up" aria-pressed=${mine === 1} aria-label="Upvote" title="Upvote" onClick=${(e) => vote(e, 1)}>
      <${Icon} name="up" size=${size} filled=${mine === 1}/></button>
    <span class=${cx('vbar-score', pop && 'pop')} key=${pop}>${score < 0 ? '-' + compact(-score) : compact(score)}</span>
    <button type="button" class="vbar-btn down" aria-pressed=${mine === -1} aria-label="Downvote" title="Downvote" onClick=${(e) => vote(e, -1)}>
      <${Icon} name="down" size=${size} filled=${mine === -1}/></button>
  </span>`;
}

export function CommentBox({ threadId, parentId, onDone, autoFocus, placeholder }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const u = me();
  if (!u) {
    return html`<div class="comment-login">
      <span>Log in to join the conversation.</span>
      <a class="btn btn-primary btn-sm" href="login">Log in</a><a class="btn btn-outline btn-sm" href="signup">Sign up</a>
    </div>`;
  }
  const submit = () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    try {
      const c = addComment({ threadId, parentId, body: text });
      setText('');
      onDone && onDone(c);
      requestAnimationFrame(() => {
        const el = document.getElementById('c-' + c.id);
        if (el) { el.classList.add('flash'); el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
      });
    } catch (e) { errorToast(e); }
    setBusy(false);
  };
  return html`<div class=${cx('comment-box', parentId && 'is-reply')}>
    <${Avatar} user=${u} size=${32} link=${false}/>
    <div class="comment-box-main">
      <${MentionTextarea} value=${text} setValue=${setText} placeholder=${placeholder || 'Add a comment…'} minRows=${parentId ? 1 : 2} maxLength=${COMMENT_LIMIT}
        onSubmit=${submit} autoFocus=${autoFocus} aria-label="Comment" class="comment-input"/>
      <div class="comment-box-foot">
        <span class="muted small-text">${text.length > COMMENT_LIMIT * 0.8 ? `${text.length}/${COMMENT_LIMIT}` : tx('{keys} to send', { keys: html`<kbd>Ctrl</kbd> + <kbd>Enter</kbd>` })}</span>
        <div class="row-gap">
          ${parentId ? html`<button class="btn btn-ghost btn-sm" onClick=${() => onDone && onDone(null)}>Cancel</button>` : null}
          <button class="btn btn-primary btn-sm" disabled=${!text.trim() || busy} onClick=${submit}>${parentId ? 'Reply' : 'Comment'}</button>
        </div>
      </div>
    </div>
  </div>`;
}

// Comment ordering. "Best" ranks by how sure we are that people like it
// (lower bound of the Wilson score), so one early upvote doesn't beat 40 to 2.
function wilson(up, down) {
  const n = up + down;
  if (!n) return 0;
  const z = 1.281551565545;
  const p = up / n;
  return (p + z * z / (2 * n) - z * Math.sqrt((p * (1 - p) + z * z / (4 * n)) / n)) / (1 + z * z / n);
}
const COMMENT_SORTS = [['best', 'Best'], ['top', 'Top'], ['new', 'New'], ['old', 'Old']];
function sortComments(list, sort) {
  const s = [...list];
  if (sort === 'new') return s.sort((a, b) => b.createdAt - a.createdAt);
  if (sort === 'old') return s.sort((a, b) => a.createdAt - b.createdAt);
  if (sort === 'top') return s.sort((a, b) => voteTally(b).score - voteTally(a).score || a.createdAt - b.createdAt);
  return s.sort((a, b) => {
    const x = voteTally(a), y = voteTally(b);
    return wilson(y.up, y.down) - wilson(x.up, x.down) || y.score - x.score || a.createdAt - b.createdAt;
  });
}

function CommentNode({ c, ctx }) {
  const { thread, board, kids, sort, replying, setReplying } = ctx;
  const [collapsed, setCollapsed] = useState(false);
  const [show, setShow] = useState(false);
  const a = getUser(c.authorId);
  const u = me();
  const children = sortComments(kids(c.id), sort);
  const isOp = c.authorId === thread.authorId;
  const canDelete = !c.deleted && u && (u.id === c.authorId || isBoardManager(board) || canModerate(a));
  const hidden = !c.deleted && isHiddenFor(c, c.body);
  const title = displayTitle(a);
  const del = async () => {
    if (await confirmDialog({ title: 'Delete comment?', body: 'This can’t be undone.', confirm: 'Delete', danger: true })) {
      try { deleteComment(c.id); toast('Comment deleted', { icon: 'trash' }); } catch (e) { errorToast(e); }
    }
  };
  const countAll = (id) => kids(id).reduce((n, k) => n + 1 + countAll(k.id), 0);
  // Tapping the empty part of a comment's header folds it, like on Reddit.
  const onHead = (e) => { if (!e.target.closest('a, button')) setCollapsed(!collapsed); };

  return html`<div class=${cx('cnode', collapsed && 'collapsed', c.deleted && 'deleted')} id=${'c-' + c.id}>
    <div class="cnode-gutter">
      ${c.deleted ? html`<span class="cnode-ghost" aria-hidden="true"></span>` : html`<${Avatar} user=${a} size=${24}/>`}
      ${collapsed ? null : html`<button type="button" class="cline" aria-label="Collapse comment" title="Collapse" onClick=${() => setCollapsed(true)}><span></span></button>`}
    </div>
    <div class="cnode-main">
      <div class="cnode-head" onClick=${onHead}>
        ${c.deleted ? html`<span class="muted">Deleted</span>` : html`
          <a href=${'u/' + a?.handle} class="comment-name">${raw(a?.name || '?')}</a>
          <${RoleBadge} user=${a} compact/>
          ${title ? html`<${TitlePill} title=${title} small/>` : null}
          ${isOp ? html`<span class="op-tag">OP</span>` : null}
          ${a && board.ownerId === a.id ? html`<span class="mod-tag" title="Board manager"><${Icon} name="crown" size=${12}/></span>` : null}`}
        <span class="muted">·</span><span class="muted"><${Time} ts=${c.createdAt}/></span>
        ${collapsed ? html`<button type="button" class="cnode-expand" onClick=${() => setCollapsed(false)} aria-expanded="false" aria-label="Expand comment">
          <${Icon} name="plus" size=${14}/>${countAll(c.id) ? html`<span>${tt(countAll(c.id) === 1 ? '{n} reply' : '{n} replies', { n: countAll(c.id) })}</span>` : null}</button>` : null}
      </div>
      ${collapsed ? null : html`
        ${c.deleted ? html`<div class="comment-deleted">This comment was deleted.</div>`
          : hidden && !show ? html`<button class="link-btn muted" onClick=${() => setShow(true)}>Comment hidden by your filters · Show</button>`
          : html`<${RichText} text=${c.body} class="comment-body"/>`}
        ${c.deleted ? null : html`<div class="comment-actions">
          <${VoteBar} item=${c} kind="comment" small/>
          <button class="cbtn" onClick=${() => withAuth(() => setReplying(replying === c.id ? null : c.id), 'reply')}><${Icon} name="reply" size=${16}/> Reply</button>
          ${canDelete ? html`<button class="cbtn danger-text" onClick=${del}><${Icon} name="trash" size=${15}/> Delete</button>` : null}
        </div>`}
        ${replying === c.id ? html`<div class="reply-box">
          <${CommentBox} threadId=${thread.id} parentId=${c.id} autoFocus placeholder=${tt('Reply to {name}…', { name: a?.name || '' })} onDone=${() => setReplying(null)}/>
        </div>` : null}
        ${children.length ? html`<div class="cchildren">${children.map((k) => html`<${CommentNode} key=${k.id} c=${k} ctx=${ctx}/>`)}</div>` : null}`}
    </div>
  </div>`;
}

export function CommentSection({ thread, board }) {
  const [sort, setSort] = useState('best');
  const [replying, setReplying] = useState(null);
  const all = threadComments(thread.id);
  const ids = new Set(all.map((c) => c.id));
  const byParent = new Map();
  for (const c of all) {
    const key = c.parentId && ids.has(c.parentId) ? c.parentId : '';
    if (!byParent.has(key)) byParent.set(key, []);
    byParent.get(key).push(c);
  }
  // A deleted comment stays only while something under it is still there.
  const visible = (c) => !c.deleted || (byParent.get(c.id) || []).some(visible);
  const kids = (id) => (byParent.get(id) || []).filter(visible);
  const top = sortComments(kids(''), sort);
  const n = all.filter((c) => !c.deleted).length;
  const ctx = { thread, board, kids, sort, replying, setReplying };
  return html`<section class="comments" id="comments">
    <${CommentBox} threadId=${thread.id} placeholder="Join the conversation"/>
    <div class="comments-bar">
      <label class="sort-select"><span class="muted">Sort by:</span>
        <select class="select bare" value=${sort} onChange=${(e) => setSort(e.currentTarget.value)} aria-label="Sort comments">
          ${COMMENT_SORTS.map(([v, l]) => html`<option value=${v}>${l}</option>`)}
        </select>
      </label>
      <span class="muted small-text">${tt(n === 1 ? '{n} comment' : '{n} comments', { n })}</span>
    </div>
    <div class="ctree">
      ${top.map((c) => html`<${CommentNode} key=${c.id} c=${c} ctx=${ctx}/>`)}
      ${!top.length ? html`<div class="muted center pad-lg">No comments yet. Say hi!</div>` : null}
    </div>
  </section>`;
}

export function TagInput({ tags, setTags, max = 10, suggestions = [] }) {
  const [v, setV] = useState('');
  const ref = useRef();
  const add = (raw) => {
    const parts = raw.split(/[,\s]+/).map(normalizeTag).filter(Boolean);
    if (!parts.length) return;
    const next = [...tags];
    for (const p of parts) if (!next.includes(p) && next.length < max) next.push(p);
    if (next.length >= max && parts.length) toast(tt('Up to {n} tags', { n: max }), { icon: 'tag' });
    setTags(next);
    setV('');
  };
  const sug = v.trim() ? suggestions.filter((s) => s.startsWith(normalizeTag(v)) && !tags.includes(s)).slice(0, 5) : [];
  return html`<div class="tag-input" onClick=${() => ref.current && ref.current.focus()}>
    ${tags.map((t) => html`<span class="tag-chip">${raw('#' + t)}<button type="button" aria-label=${tt('Remove tag {tag}', { tag: t })} onClick=${(e) => { e.stopPropagation(); setTags(tags.filter((x) => x !== t)); }}><${Icon} name="x" size=${12}/></button></span>`)}
    <input ref=${ref} class="tag-field" value=${v} placeholder=${tags.length ? '' : 'Add tags (press Enter)'} disabled=${tags.length >= max}
      onInput=${(e) => { const val = e.currentTarget.value; if (/[,\s]$/.test(val)) add(val); else setV(val); }}
      onKeyDown=${(e) => {
        if (e.key === 'Enter') { e.preventDefault(); add(v); }
        else if (e.key === 'Backspace' && !v && tags.length) setTags(tags.slice(0, -1));
      }}
      onBlur=${() => v.trim() && add(v)} aria-label="Tags"/>
    ${sug.length ? html`<div class="suggest tag-suggest">${sug.map((s) => html`<button type="button" class="suggest-item" onMouseDown=${(e) => { e.preventDefault(); add(s); }}><span class="suggest-hash">#</span>${s}</button>`)}</div>` : null}
  </div>`;
}

