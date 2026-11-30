import { html, useState, useEffect, useMemo } from '../lib.js';
import { Icon } from '../icons.js';
import {
  PageHeader, Tabs, Empty, Avatar, UserName, RichText, Time, cx, withAuth, CategoryChip, MediaGrid, Segmented,
} from '../components/common.js';
import {
  ThreadRow, ThreadTableHead, ThreadCard, Pagination, VoteBox, CommentSection, threadHref,
} from '../components/ThreadBits.js';
import { usePageRefresh } from '../components/PullToRefresh.js';
import { useRoute, setQuery, navigate } from '../router.js';
import {
  state, me, getUser, boardBySlug, threadByNo, categoryOf, boardThreadList, voteTally, commentCount, isBest, hotThreads,
  subscriberCount, toggleSubscribe, markViewed, prefs, isBookmarked, toggleBookmark, deleteThread, toggleNotice,
  isHiddenFor, getBoard, updatePrefs, mediaSrc, isBoardManager,
} from '../store.js';
import { toast, confirmDialog, errorToast, openMenu, openLightbox } from '../ui.js';
import { compact, copyText, siteUrl, fullDate } from '../utils.js';
import { loadDeviceAppearance, applyAppearance } from '../themes.js';
import { saveAppearance } from '../store.js';
import { useTitle } from './util.js';

function nsfwFilter(list) {
  const mode = prefs().nsfw;
  return list.filter((t) => !(mode === 'hide' && t.nsfw) && !isHiddenFor(t, t.title + ' ' + t.body));
}

function BoardCard({ b }) {
  const u = me();
  const subbed = !!(u && b.subscribers[u.id]);
  const count = boardThreadList(b.id).length;
  return html`<a class="board-card" href=${'#/b/' + b.slug} style=${{ '--board': b.color }}>
    <span class="board-card-top">
      <span class="board-icon">${b.icon}</span>
      <span class="board-card-main">
        <span class="board-card-name">${b.name}</span>
        <span class="board-card-desc">${b.description}</span>
      </span>
    </span>
    <span class="board-card-foot">
    <span class="board-card-meta">${compact(count)} threads · ${compact(subscriberCount(b))} subscribers</span>
    <button class=${cx('btn btn-sm', subbed ? 'btn-outline' : 'btn-soft')} onClick=${(e) => {
      e.preventDefault(); e.stopPropagation();
      withAuth(() => { const on = toggleSubscribe(b.id); toast(on ? `Subscribed to ${b.name}` : `Unsubscribed from ${b.name}`, { icon: 'bell' }); }, 'subscribe to boards');
    }}>${subbed ? 'Subscribed' : 'Subscribe'}</button>
    </span>
  </a>`;
}

export function ThreadsHub() {
  const route = useRoute();
  const tab = ['boards', 'hot', 'new'].includes(route.query.tab) ? route.query.tab : 'boards';
  const page = Math.max(1, Number(route.query.page) || 1);
  const u = me();
  useTitle('Threads');
  usePageRefresh(() => null);
  const boards = Object.values(state.db.boards).sort((a, b) => subscriberCount(b) - subscriberCount(a));
  const mine = u ? boards.filter((b) => b.subscribers[u.id] || b.ownerId === u.id) : [];
  const view = loadDeviceAppearance().boardView;
  const all = nsfwFilter(Object.values(state.db.threads)).sort((a, b) => b.createdAt - a.createdAt);
  const per = prefs().pageSize || 20;
  const pages = Math.max(1, Math.ceil(all.length / per));
  const hot = nsfwFilter(hotThreads(40, 30 * 864e5));

  return html`<div class="threads-hub">
    <${PageHeader} title="Threads" sub="Boards for longer conversations"
      actions=${html`<button class="btn btn-primary btn-sm desktop-only" onClick=${() => withAuth(() => navigate('#/write'), 'write threads')}><${Icon} name="edit" size=${16}/> Write</button>`}>
      <${Tabs} tabs=${[{ id: 'boards', label: 'Boards' }, { id: 'hot', label: 'Hot' }, { id: 'new', label: 'Latest' }]} active=${tab}
        onChange=${(t) => { setQuery({ tab: t === 'boards' ? '' : t, page: '' }); window.scrollTo(0, 0); }}/>
    </${PageHeader}>
    ${tab === 'boards' ? html`
      ${mine.length ? html`<section class="section">
        <h2 class="section-title">Your boards</h2>
        <div class="chip-row h-scroll">${mine.map((b) => html`<a class="board-chip" href=${'#/b/' + b.slug} style=${{ '--board': b.color }}><span>${b.icon}</span>${b.name}</a>`)}</div>
      </section>` : null}
      <section class="section">
        <div class="section-head"><h2 class="section-title">All boards</h2>
          <button class="btn btn-soft btn-sm" onClick=${() => withAuth(() => navigate('#/boards/new'), 'create boards')}><${Icon} name="plus" size=${16}/> New board</button></div>
        <div class="board-grid">${boards.map((b) => html`<${BoardCard} key=${b.id} b=${b}/>`)}</div>
      </section>
      <section class="section">
        <div class="section-head"><h2 class="section-title"><${Icon} name="flame" size=${18}/> Hot right now</h2><a class="link small-text" href="#/threads?tab=hot">See all</a></div>
        <${ThreadList} list=${hot.slice(0, 8)} showBoard view=${view}/>
      </section>` : null}
    ${tab === 'hot' ? html`<${ThreadList} list=${hot} showBoard view=${view} empty="Nothing hot yet"/>` : null}
    ${tab === 'new' ? html`
      <${ThreadList} list=${all.slice((page - 1) * per, page * per)} showBoard view=${view}/>
      <${Pagination} page=${page} pages=${pages} onPage=${(p) => { setQuery({ page: p === 1 ? '' : p }, { replace: false }); }}/>` : null}
  </div>`;
}

function ThreadList({ list, pinned = [], showBoard, view, current, empty = 'No threads here yet' }) {
  if (pinned.length) list = [...pinned, ...list];
  if (!list.length) return html`<${Empty} title=${empty} body="Start one and get the conversation going." action=${html`<button class="btn btn-primary" onClick=${() => withAuth(() => navigate('#/write'), 'write threads')}>Write a thread</button>`}/>`;
  if (view === 'cards') return html`<div class="tcards">${list.map((t) => html`<${ThreadCard} key=${t.id} t=${t} showBoard=${showBoard}/>`)}</div>`;
  return html`<div class=${cx('ttable', showBoard && 'with-board')}>
    <${ThreadTableHead}/>
    ${list.map((t) => html`<${ThreadRow} key=${t.id} t=${t} showBoard=${showBoard} current=${current === t.id}/>`)}
  </div>`;
}

const SORTS = [['new', 'Latest'], ['top', 'Most upvoted'], ['views', 'Most viewed'], ['comments', 'Most comments']];

function sortThreads(list, sort) {
  const s = [...list];
  if (sort === 'top') s.sort((a, b) => voteTally(b).score - voteTally(a).score || b.createdAt - a.createdAt);
  else if (sort === 'views') s.sort((a, b) => (b.views || 0) - (a.views || 0));
  else if (sort === 'comments') s.sort((a, b) => commentCount(b.id) - commentCount(a.id) || b.createdAt - a.createdAt);
  else s.sort((a, b) => b.no - a.no);
  return s;
}

function searchThreads(list, q, field) {
  const term = q.trim().toLowerCase().replace(/^#/, '');
  if (!term) return list;
  return list.filter((t) => {
    if (field === 'title') return t.title.toLowerCase().includes(term);
    if (field === 'author') { const a = getUser(t.authorId); return a && (a.name.toLowerCase().includes(term) || a.handle.includes(term)); }
    if (field === 'tag') return t.tags.some((x) => x.includes(term));
    return (t.title + ' ' + t.body).toLowerCase().includes(term);
  });
}

export function BoardPage({ slug }) {
  const route = useRoute();
  const b = boardBySlug(slug);
  const u = me();
  const [searchOpen, setSearchOpen] = useState(!!route.query.q);
  const [q, setQ] = useState(route.query.q || '');
  const [field, setField] = useState(route.query.field || 'all');
  const [, rerender] = useState(0);
  useTitle(b ? b.name : 'Board');
  usePageRefresh(() => null);
  useEffect(() => { setQ(route.query.q || ''); }, [route.query.q]);
  if (!b) return html`<div><${PageHeader} title="Board" backTo="#/threads"/><${Empty} mood="sad" title="Board not found" body="It may have been deleted or renamed." action=${html`<a class="btn btn-primary" href="#/threads">All boards</a>`}/></div>`;

  const tab = ['all', 'best', 'notice'].includes(route.query.tab) ? route.query.tab : 'all';
  const cat = route.query.cat || '';
  const sort = SORTS.some(([k]) => k === route.query.sort) ? route.query.sort : 'new';
  const page = Math.max(1, Number(route.query.page) || 1);
  const per = prefs().pageSize || 20;
  const view = loadDeviceAppearance().boardView;

  const base = nsfwFilter(boardThreadList(b.id));
  let list = base;
  if (tab === 'best') list = list.filter(isBest);
  if (tab === 'notice') list = list.filter((t) => t.notice);
  if (cat) list = list.filter((t) => t.categoryId === cat);
  list = searchThreads(list, route.query.q || '', route.query.field || 'all');
  list = sortThreads(list, sort);
  const notices = tab === 'all' && !cat && !route.query.q && page === 1 ? sortThreads(base.filter((t) => t.notice), 'new').slice(0, 3) : [];
  const rest = tab === 'all' && notices.length ? list.filter((t) => !notices.includes(t)) : list;
  const pages = Math.max(1, Math.ceil(rest.length / per));
  const shown = rest.slice((page - 1) * per, page * per);
  const subbed = !!(u && b.subscribers[u.id]);
  const owner = b.ownerId ? getUser(b.ownerId) : null;
  const counts = {};
  for (const t of base) counts[t.categoryId] = (counts[t.categoryId] || 0) + 1;

  const setView = (v) => { const app = { ...loadDeviceAppearance(), boardView: v }; applyAppearance(app); saveAppearance(app); rerender((x) => x + 1); };
  const runSearch = (e) => { e.preventDefault(); setQuery({ q: q.trim(), field: field === 'all' ? '' : field, page: '' }, { replace: false }); };

  return html`<div class="board-page" style=${{ '--board': b.color }}>
    <${PageHeader} title=${b.name} sub=${compact(base.length) + (base.length === 1 ? ' thread' : ' threads')} backTo="#/threads"
      actions=${html`
        <button class=${cx('icon-btn', searchOpen && 'on')} onClick=${() => setSearchOpen(!searchOpen)} aria-label="Search this board"><${Icon} name="search"/></button>
        <button class="btn btn-primary btn-sm" onClick=${() => withAuth(() => navigate(`#/b/${b.slug}/write`), 'write threads')}><${Icon} name="edit" size=${16}/><span class="hide-xs">Write</span></button>`}/>
    <section class="board-hero">
      <span class="board-icon big">${b.icon}</span>
      <div class="board-hero-main">
        <h2>${b.name}</h2>
        <p>${b.description}</p>
        <div class="board-hero-meta">
          <span><${Icon} name="crown" size=${14}/> ${owner ? html`Managed by <a href=${'#/u/' + owner.handle}>${owner.name}</a>` : 'Official board'}</span>
          <span>${compact(subscriberCount(b))} subscribers</span>
        </div>
      </div>
      <div class="board-hero-actions">
        <button class=${cx('btn btn-sm', subbed ? 'btn-outline' : 'btn-primary')} onClick=${() => withAuth(() => { const on = toggleSubscribe(b.id); toast(on ? `Subscribed to ${b.name}` : 'Unsubscribed', { icon: 'bell' }); }, 'subscribe')}>${subbed ? 'Subscribed' : 'Subscribe'}</button>
        ${isBoardManager(b) ? html`<a class="btn btn-outline btn-sm" href=${`#/b/${b.slug}/manage`}><${Icon} name="settings" size=${16}/> Manage</a>` : null}
      </div>
    </section>
    ${searchOpen ? html`<form class="board-search" onSubmit=${runSearch}>
      <select class="select" value=${field} onChange=${(e) => setField(e.currentTarget.value)} aria-label="Search in">
        <option value="all">Title + body</option><option value="title">Title</option><option value="author">Author</option><option value="tag">Tag</option>
      </select>
      <input class="input" type="search" value=${q} onInput=${(e) => setQ(e.currentTarget.value)} placeholder=${'Search ' + b.name} autofocus/>
      <button class="btn btn-primary btn-sm" type="submit">Search</button>
    </form>` : null}
    <${Tabs} tabs=${[{ id: 'all', label: 'All' }, { id: 'best', label: 'Best' }, { id: 'notice', label: 'Notices' }]} active=${tab}
      onChange=${(t) => setQuery({ tab: t === 'all' ? '' : t, page: '' })}/>
    <div class="cat-bar h-scroll" role="toolbar" aria-label="Categories">
      <button class=${cx('cat-chip', !cat && 'active')} style=${{ '--cat': 'var(--accent)' }} onClick=${() => setQuery({ cat: '', page: '' })}><span class="cat-dot"></span>All<span class="cat-count">${base.length}</span></button>
      ${b.categories.map((c) => html`<${CategoryChip} key=${c.id} cat=${c} active=${cat === c.id} count=${counts[c.id] || 0} onClick=${() => setQuery({ cat: cat === c.id ? '' : c.id, page: '' })}/>`)}
    </div>
    <div class="board-toolbar">
      <span class="muted small-text">${route.query.q ? html`Results for “${route.query.q}” · <button class="link-btn" onClick=${() => { setQ(''); setQuery({ q: '', field: '', page: '' }); }}>Clear</button>` : `${rest.length + notices.length} ${rest.length + notices.length === 1 ? 'thread' : 'threads'}`}</span>
      <div class="row-gap">
        <label class="sort-select"><${Icon} name="sort" size=${16}/>
          <select class="select bare" value=${sort} onChange=${(e) => setQuery({ sort: e.currentTarget.value === 'new' ? '' : e.currentTarget.value, page: '' })} aria-label="Sort threads">
            ${SORTS.map(([k, l]) => html`<option value=${k}>${l}</option>`)}
          </select>
        </label>
        <${Segmented} small value=${view} onChange=${setView} label="Layout" options=${[{ value: 'table', icon: 'list', label: 'List' }, { value: 'cards', icon: 'grid', label: 'Cards' }]}/>
      </div>
    </div>
    <${ThreadList} list=${shown} pinned=${notices} view=${view} empty=${route.query.q ? 'No matching threads' : tab === 'best' ? 'No best threads yet' : tab === 'notice' ? 'No notices' : 'No threads here yet'}/>
    <${Pagination} page=${page} pages=${pages} onPage=${(p) => setQuery({ page: p === 1 ? '' : p }, { replace: false })}/>
    ${tab === 'best' ? html`<p class="muted center small-text pad">Threads with ${b.bestThreshold}+ upvotes (and far more ups than downs) land in Best.</p>` : null}
  </div>`;
}

export function ThreadPage({ slug, no }) {
  const b = boardBySlug(slug);
  const t = b ? threadByNo(b.id, no) : null;
  const u = me();
  const [reveal, setReveal] = useState(false);
  useTitle(t ? t.title : 'Thread');
  usePageRefresh(() => null);
  useEffect(() => { if (t) markViewed('thread', t.id); setReveal(false); }, [t?.id]);
  if (!b || !t) {
    return html`<div><${PageHeader} title=${b ? b.name : 'Thread'} backTo=${b ? '#/b/' + b.slug : '#/threads'}/>
      <${Empty} mood="sad" title="Thread not found" body="It may have been deleted." action=${html`<a class="btn btn-primary" href=${b ? '#/b/' + b.slug : '#/threads'}>Back to board</a>`}/></div>`;
  }
  const a = getUser(t.authorId);
  const cat = categoryOf(b, t.categoryId);
  const { up, down } = voteTally(t);
  const saved = isBookmarked('thread', t.id);
  const gate = t.nsfw && prefs().nsfw !== 'show' && !reveal;
  const mine = u && u.id === t.authorId;
  const manager = isBoardManager(b);

  const all = sortThreads(nsfwFilter(boardThreadList(b.id)), 'new');
  const idx = all.findIndex((x) => x.id === t.id);
  const newer = idx > 0 ? all[idx - 1] : null;
  const older = idx >= 0 && idx < all.length - 1 ? all[idx + 1] : null;
  const around = all.slice(Math.max(0, idx - 4), Math.max(0, idx - 4) + 10);

  const share = async () => { if (await copyText(siteUrl(threadHref(t)))) toast('Link copied', { icon: 'link' }); };
  const more = (e) => {
    const items = [];
    if (mine) items.push({ label: 'Edit thread', icon: 'edit', onClick: () => navigate(`#/b/${b.slug}/${t.no}/edit`) });
    if (manager) items.push({ label: t.notice ? 'Remove from notices' : 'Pin as notice', icon: 'pin', onClick: () => { const on = toggleNotice(t.id); toast(on ? 'Pinned as notice' : 'Removed from notices', { icon: 'pin' }); } });
    items.push({ label: 'Copy link', icon: 'link', onClick: share });
    if (mine || manager) items.push({ label: 'Delete thread', icon: 'trash', danger: true, onClick: async () => {
      if (await confirmDialog({ title: 'Delete this thread?', body: 'The thread and all of its comments will be removed.', confirm: 'Delete', danger: true })) {
        try { deleteThread(t.id); toast('Thread deleted', { icon: 'trash' }); navigate('#/b/' + b.slug, { replace: true }); } catch (err) { errorToast(err); }
      }
    } });
    openMenu(e.currentTarget, items);
  };

  return html`<div class="thread-page" style=${{ '--board': b.color }}>
    <${PageHeader} title=${b.name} sub=${'No. ' + t.no} backTo=${'#/b/' + b.slug}
      actions=${html`<button class="icon-btn" onClick=${more} aria-label="Thread options"><${Icon} name="more"/></button>`}/>
    <article class="thread">
      <div class="thread-top">
        <${CategoryChip} cat=${cat}/>
        ${t.notice ? html`<span class="notice-tag">Notice</span>` : null}
        ${isBest(t) ? html`<span class="best-tag"><${Icon} name="star" size=${12} filled/> Best</span>` : null}
        ${t.nsfw ? html`<span class="nsfw-tag">NSFW</span>` : null}
      </div>
      <h1 class="thread-title" dir="auto">${t.title}</h1>
      <div class="thread-author">
        <${Avatar} user=${a} size=${40}/>
        <div class="thread-author-main">
          <${UserName} user=${a} handle=${false}/>
          <div class="thread-meta muted">
            <span title=${fullDate(t.createdAt)}><${Time} ts=${t.createdAt}/></span>${t.editedAt ? html`<span>· edited</span>` : null}
            <span>· <${Icon} name="eye" size=${13}/> ${compact(t.views || 0)}</span>
            <span>· <${Icon} name="up" size=${13}/> ${compact(up)}</span>
            <span>· <a href="#comments" onClick=${(e) => { e.preventDefault(); document.getElementById('comments')?.scrollIntoView({ behavior: 'smooth' }); }}><${Icon} name="reply" size=${13}/> ${commentCount(t.id)}</a></span>
          </div>
        </div>
      </div>
      ${gate ? html`<div class="nsfw-gate">
        <${Icon} name="eyeOff" size=${28}/>
        <strong>This thread is marked NSFW</strong>
        <p>It may contain content that isn’t suitable for everyone.</p>
        <div class="row-gap"><button class="btn btn-primary btn-sm" onClick=${() => setReveal(true)}>Show anyway</button>
        <a class="btn btn-outline btn-sm" href="#/settings/content">Content settings</a></div>
      </div>` : html`
        <${RichText} text=${t.body} class="thread-body"/>
        ${t.media?.length ? html`<div class="thread-media">${t.media.map((id, i) => {
          const m = mediaSrc(id);
          return m ? html`<button class="thread-img" onClick=${() => openLightbox(t.media.map(mediaSrc).filter(Boolean), i)} aria-label="Open image"><img src=${m.src} alt="" loading="lazy"/></button>` : null;
        })}</div>` : null}`}
      ${t.tags.length ? html`<div class="thread-tags">${t.tags.map((x) => html`<a class="tag-chip link" href=${`#/b/${b.slug}?q=${encodeURIComponent(x)}&field=tag`}>#${x}</a>`)}</div>` : null}
      <${VoteBox} t=${t}/>
      <div class="thread-actions">
        <button class=${cx('btn btn-ghost btn-sm', saved && 'on')} onClick=${() => withAuth(() => { const on = toggleBookmark('thread', t.id); toast(on ? 'Saved to bookmarks' : 'Removed from bookmarks', { icon: 'bookmark' }); }, 'save threads')}>
          <${Icon} name="bookmark" size=${16} filled=${saved}/> ${saved ? 'Saved' : 'Save'}</button>
        <button class="btn btn-ghost btn-sm" onClick=${share}><${Icon} name="link" size=${16}/> Copy link</button>
        ${mine ? html`<a class="btn btn-ghost btn-sm" href=${`#/b/${b.slug}/${t.no}/edit`}><${Icon} name="edit" size=${16}/> Edit</a>` : null}
      </div>
    </article>
    <${CommentSection} thread=${t} board=${b}/>
    <nav class="thread-nav">
      ${newer ? html`<a href=${threadHref(newer)} class="thread-nav-link"><span class="muted small-text"><${Icon} name="chevronUp" size=${14}/> Newer</span><span class="thread-nav-title">${newer.title}</span></a>` : html`<span></span>`}
      ${older ? html`<a href=${threadHref(older)} class="thread-nav-link right"><span class="muted small-text">Older <${Icon} name="chevronDown" size=${14}/></span><span class="thread-nav-title">${older.title}</span></a>` : html`<span></span>`}
    </nav>
    <section class="section">
      <div class="section-head"><h2 class="section-title">More in ${b.name}</h2><a class="link small-text" href=${'#/b/' + b.slug}>View board</a></div>
      <${ThreadList} list=${around} view="table" current=${t.id}/>
    </section>
  </div>`;
}

export { ThreadList };
