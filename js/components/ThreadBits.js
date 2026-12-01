import { html, raw, t as tt, tx, useState, useRef } from '../lib.js';
import { Icon } from '../icons.js';
import { Avatar, UserName, RichText, Time, cx, withAuth, CategoryChip, AnimatedCount, TitlePill, Pic, RoleBadge } from './common.js';
import {
  me, getUser, getBoard, categoryOf, voteTally, myVote, voteThread, voteComment, commentCount, isBest,
  addComment, deleteComment, prefs, displayTitle, mediaSrc, threadComments, COMMENT_LIMIT, isHiddenFor, isBoardManager, canModerate,
} from '../store.js';
import { navigate } from '../router.js';
import { compact, boardDate, haptic, HOUR, normalizeTag } from '../utils.js';
import { toast, errorToast, confirmDialog, openMenu } from '../ui.js';
import { MentionTextarea } from './Composer.js';

export function threadHref(t) {
  const b = getBoard(t.boardId);
  return `#/b/${b?.slug}/${t.no}`;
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

export function ThreadCard({ t, showBoard }) {
  const b = getBoard(t.boardId);
  if (!b) return null;
  const cat = categoryOf(b, t.categoryId);
  const a = getUser(t.authorId);
  const { up, down } = voteTally(t);
  const n = commentCount(t.id);
  const img = t.media?.[0] ? mediaSrc(t.media[0]) : null;
  const blur = t.nsfw && prefs().nsfw !== 'show';
  return html`<a class=${cx('tcard', t.notice && 'notice')} href=${threadHref(t)}>
    <div class="tcard-main">
      <div class="tcard-top">
        ${t.notice ? html`<span class="notice-tag">Notice</span>` : null}
        ${showBoard ? html`<span class="board-tag"><${Pic} item=${b} size=${14}/>${b.name}</span>` : null}
        <${CategoryChip} cat=${cat} small/>
        ${isBest(t) ? html`<span class="best-tag"><${Icon} name="star" size=${12} filled/> Best</span>` : null}
        ${t.nsfw ? html`<span class="nsfw-tag">NSFW</span>` : null}
      </div>
      <h3 class=${cx('tcard-title', blur && 'nsfw-blur')}>${raw(t.title)}</h3>
      ${t.body ? html`<p class=${cx('tcard-body', blur && 'nsfw-blur')}>${raw(t.body.slice(0, 160))}</p>` : null}
      <div class="tcard-meta">
        <${Avatar} user=${a} size=${20} link=${false}/><span>${raw(a?.name)}</span><span>·</span><${Time} ts=${t.createdAt}/>
        <span class="tcard-stats"><span><${Icon} name="up" size=${14}/> ${compact(up - down)}</span><span><${Icon} name="reply" size=${14}/> ${n}</span><span><${Icon} name="eye" size=${14}/> ${compact(t.views || 0)}</span></span>
      </div>
    </div>
    ${img ? html`<div class=${cx('tcard-thumb', blur && 'nsfw-blur-img')}><img src=${img.src} alt="" loading="lazy"/></div>` : null}
  </a>`;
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

export function VoteBox({ t }) {
  const { up, down } = voteTally(t);
  const mine = myVote(t);
  const [pop, setPop] = useState(null);
  const vote = (dir) => withAuth(() => {
    const next = voteThread(t.id, dir);
    if (next) { haptic(); setPop(dir + ':' + Date.now()); }
  }, 'vote on threads');
  const btn = (dir, cls, icon, label, n) => html`<button class=${cx('vote-pill', cls, mine === dir && 'on', pop?.startsWith(dir + ':') && 'pop')}
    key=${cls + (pop?.startsWith(dir + ':') ? pop : '')} onClick=${() => vote(dir)} aria-pressed=${mine === dir} aria-label=${label} title=${label}>
    <span class="vote-icon"><${Icon} name=${icon} size=${18} filled=${mine === dir}/></span>
    <span class="vote-num"><${AnimatedCount} value=${n} hideZero=${false}/></span>
    <span class="vote-label">${label}</span>
  </button>`;
  return html`<div class="votebox" role="group" aria-label="Vote">
    ${btn(1, 'up', 'up', 'Upvote', up)}
    ${btn(-1, 'down', 'down', 'Downvote', down)}
  </div>`;
}

function MiniVote({ c }) {
  const { score } = voteTally(c);
  const mine = myVote(c);
  const vote = (dir) => withAuth(() => { voteComment(c.id, dir); }, 'vote on comments');
  return html`<span class="minivote">
    <button class=${cx('mv up', mine === 1 && 'on')} onClick=${() => vote(1)} aria-label="Upvote comment" aria-pressed=${mine === 1}><${Icon} name="up" size=${15} filled=${mine === 1}/></button>
    <span class=${cx('mv-score', mine === 1 && 'up', mine === -1 && 'down')}>${score}</span>
    <button class=${cx('mv down', mine === -1 && 'on')} onClick=${() => vote(-1)} aria-label="Downvote comment" aria-pressed=${mine === -1}><${Icon} name="down" size=${15} filled=${mine === -1}/></button>
  </span>`;
}

export function CommentBox({ threadId, parentId, onDone, autoFocus, placeholder }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const u = me();
  if (!u) {
    return html`<div class="comment-login">
      <span>Log in to join the conversation.</span>
      <a class="btn btn-primary btn-sm" href="#/login">Log in</a><a class="btn btn-outline btn-sm" href="#/signup">Sign up</a>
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

export function CommentItem({ c, thread, board, replying, setReplying }) {
  const a = getUser(c.authorId);
  const u = me();
  const isOp = c.authorId === thread.authorId;
  const canDelete = u && (u.id === c.authorId || isBoardManager(board) || canModerate(a));
  const hidden = !c.deleted && isHiddenFor(c, c.body);
  const [show, setShow] = useState(false);
  const del = async () => {
    if (await confirmDialog({ title: 'Delete comment?', body: 'This can’t be undone.', confirm: 'Delete', danger: true })) {
      try { deleteComment(c.id); toast('Comment deleted', { icon: 'trash' }); } catch (e) { errorToast(e); }
    }
  };
  const t = displayTitle(a);
  return html`<div class=${cx('comment', c.parentId && 'reply')} id=${'c-' + c.id}>
    ${c.parentId ? html`<span class="reply-arrow" aria-hidden="true">↳</span>` : null}
    ${c.deleted ? html`<div class="comment-deleted">This comment was deleted.</div>` : html`
    <${Avatar} user=${a} size=${c.parentId ? 28 : 34}/>
    <div class="comment-main">
      <div class="comment-head">
        <a href=${'#/u/' + a?.handle} class="comment-name">${raw(a?.name)}</a>
        <${RoleBadge} user=${a} compact/>
        ${t ? html`<${TitlePill} title=${t} small/>` : null}
        ${isOp ? html`<span class="op-tag">OP</span>` : null}
        ${a && board.ownerId === a.id ? html`<span class="mod-tag" title="Board manager"><${Icon} name="crown" size=${12}/></span>` : null}
        <span class="muted">·</span><span class="muted"><${Time} ts=${c.createdAt}/></span>
      </div>
      ${hidden && !show ? html`<button class="link-btn muted" onClick=${() => setShow(true)}>Comment hidden by your filters · Show</button>` : html`<${RichText} text=${c.body} class="comment-body"/>`}
      <div class="comment-actions">
        <${MiniVote} c=${c}/>
        <button class="link-btn" onClick=${() => withAuth(() => setReplying(replying === c.id ? null : c.id), 'reply')}><${Icon} name="reply" size=${14}/> Reply</button>
        ${canDelete ? html`<button class="link-btn danger-text" onClick=${del}><${Icon} name="trash" size=${14}/> Delete</button>` : null}
      </div>
    </div>`}
  </div>`;
}

export function CommentSection({ thread, board }) {
  const [sort, setSort] = useState('old');
  const [replying, setReplying] = useState(null);
  const all = threadComments(thread.id);
  const top = all.filter((c) => !c.parentId);
  const kids = (id) => all.filter((c) => c.parentId === id).sort((a, b) => a.createdAt - b.createdAt);
  top.sort((a, b) => {
    if (sort === 'new') return b.createdAt - a.createdAt;
    if (sort === 'top') return voteTally(b).score - voteTally(a).score || a.createdAt - b.createdAt;
    return a.createdAt - b.createdAt;
  });
  const visibleTop = top.filter((c) => !c.deleted || kids(c.id).some((k) => !k.deleted));
  const n = all.filter((c) => !c.deleted).length;
  return html`<section class="comments" id="comments">
    <div class="comments-head">
      <h2>Comments <span class="muted">${n}</span></h2>
      <div class="seg-mini">
        ${[['old', 'Oldest'], ['new', 'Newest'], ['top', 'Top']].map(([v, l]) => html`<button class=${cx('chip', sort === v && 'on')} onClick=${() => setSort(v)}>${l}</button>`)}
      </div>
    </div>
    <${CommentBox} threadId=${thread.id}/>
    <div class="comment-list">
      ${visibleTop.map((c) => html`<div class="comment-group" key=${c.id}>
        <${CommentItem} c=${c} thread=${thread} board=${board} replying=${replying} setReplying=${setReplying}/>
        ${kids(c.id).map((k) => html`<${CommentItem} key=${k.id} c=${k} thread=${thread} board=${board} replying=${replying} setReplying=${setReplying}/>`)}
        ${replying && (replying === c.id || kids(c.id).some((k) => k.id === replying)) ? html`<div class="reply-box">
          <${CommentBox} threadId=${thread.id} parentId=${replying} autoFocus placeholder=${tt('Reply to {name}…', { name: getUser(all.find((x) => x.id === replying)?.authorId)?.name || '' })}
            onDone=${() => setReplying(null)}/>
        </div>` : null}
      </div>`)}
      ${!visibleTop.length ? html`<div class="muted center pad-lg">No comments yet. Say hi!</div>` : null}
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

