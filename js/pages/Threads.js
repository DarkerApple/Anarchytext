import { html, raw, useState, useEffect } from '../lib.js';
import { t as tt } from '../i18n.js';
import { Icon } from '../icons.js';
import {
  PageHeader, Tabs, Empty, Avatar, UserName, RichText, Time, cx, withAuth, Segmented, Pic, Spinner, RoleBadge,
} from '../components/common.js';
import {
  ThreadRow, ThreadTableHead, Pagination, CommentSection, threadHref, ThreadFeed, ThreadActions, SortBar, TOP_RANGES, THREAD_SORTS,
  VIEW_OPTIONS, ThreadCompact,
} from '../components/ThreadBits.js';
import { CategoryChip } from '../components/common.js';
import { usePageRefresh } from '../components/PullToRefresh.js';
import { useRoute, setQuery, navigate } from '../router.js';
import {
  state, me, getUser, boardBySlug, threadByNo, categoryOf, boardThreadList, voteTally, commentCount, isBest,
  subscriberCount, toggleSubscribe, markViewed, prefs, toggleNotice, deleteThread, isHiddenFor, mediaSrc, isBoardManager,
  canStartThread, canModerate, saveAppearance, useEnsure, isLoaded, boardThreadCount, commit,
} from '../store.js';
import { toast, confirmDialog, errorToast, openMenu, openLightbox } from '../ui.js';
import { compact, copyText, siteUrl, fullDate, DAY, monthYear } from '../utils.js';
import { loadDeviceAppearance, applyAppearance } from '../themes.js';
import { useTitle } from './util.js';

// ---------------------------------------------------------------- shared ---
function nsfwFilter(list) {
  const mode = prefs().nsfw;
  return list.filter((t) => !(mode === 'hide' && t.nsfw) && !isHiddenFor(t, t.title + ' ' + t.body));
}

function subscribeToggle(b) {
  withAuth(() => {
    const on = toggleSubscribe(b.id);
    toast(on ? tt('Subscribed to {name}', { name: b.name }) : tt('Unsubscribed from {name}', { name: b.name }), { icon: 'bell' });
  }, 'subscribe to boards');
}

const RANGE_MS = { day: DAY, week: 7 * DAY, month: 30 * DAY, year: 365 * DAY, all: Infinity };

// Reddit's "hot": votes count on a log scale, and every 12.5 hours of age
// is worth one order of magnitude of votes.
function hotRank(t) {
  const s = voteTally(t).score + commentCount(t.id) / 3;
  const order = Math.log10(Math.max(Math.abs(s), 1));
  return Math.sign(s) * order + t.createdAt / 45e6;
}

export function sortThreads(list, sort, range = 'week') {
  const now = Date.now();
  if (sort === 'top') {
    const span = RANGE_MS[range] || RANGE_MS.week;
    return list.filter((t) => now - t.createdAt < span)
      .sort((a, b) => voteTally(b).score - voteTally(a).score || commentCount(b.id) - commentCount(a.id) || b.createdAt - a.createdAt);
  }
  if (sort === 'hot') return [...list].sort((a, b) => hotRank(b) - hotRank(a));
  if (sort === 'best') return list.filter(isBest).sort((a, b) => b.createdAt - a.createdAt);
  return [...list].sort((a, b) => b.createdAt - a.createdAt);
}

function readSort(query, fallback = 'hot') {
  const sort = THREAD_SORTS.some((s) => s.id === query.sort) ? query.sort : fallback;
  const range = TOP_RANGES.some(([id]) => id === query.t) ? query.t : 'week';
  return { sort, range };
}

// Card / compact / table, remembered per device.
function useThreadView() {
  const [, rerender] = useState(0);
  const view = loadDeviceAppearance().threadView || 'cards';
  const setView = (v) => {
    const app = { ...loadDeviceAppearance(), threadView: v, customized: true };
    applyAppearance(app);
    saveAppearance(app);
    commit(); // the page layout (with or without the side rail) depends on it
    rerender((x) => x + 1);
  };
  return [view, setView];
}

// One button that opens Card / Compact / Table, like Reddit's view menu.
function ViewToggle({ view, setView }) {
  const cur = VIEW_OPTIONS.find((o) => o.value === view) || VIEW_OPTIONS[0];
  const open = (e) => openMenu(e.currentTarget, VIEW_OPTIONS.map((o) => ({
    label: o.value === view ? html`<span class="menu-on">${o.label}</span>` : o.label, icon: o.icon, onClick: () => setView(o.value),
  })), { align: 'right' });
  return html`<button type="button" class="view-btn" onClick=${open} aria-label=${tt('Layout: {name}', { name: tt(cur.label) })} title="Layout">
    <${Icon} name=${cur.icon} size=${18}/><${Icon} name="chevronDown" size=${14}/></button>`;
}

function writeButton(href) {
  return html`<button class="btn btn-primary btn-sm" onClick=${() => withAuth(() => navigate(href), 'write threads')}><${Icon} name="edit" size=${16}/><span class="hide-xs">Write</span></button>`;
}

const writeEmpty = (title, body) => html`<${Empty} title=${title} body=${body || 'Start one and get the conversation going.'}
  action=${html`<button class="btn btn-primary" onClick=${() => withAuth(() => navigate('#/write'), 'write threads')}>Write a thread</button>`}/>`;

// ------------------------------------------------------------ hub feeds ---
export function ThreadsHub() {
  const route = useRoute();
  const u = me();
  useTitle('Threads');
  usePageRefresh(() => null);
  const subs = u ? Object.values(state.db.boards).filter((b) => b.subscribers[u.id] || b.ownerId === u.id) : [];
  // Old links: ?tab=hot / ?tab=new
  const legacy = { hot: 'popular', new: 'popular' }[route.query.tab];
  const tab = ['home', 'popular', 'boards'].includes(route.query.tab) ? route.query.tab : legacy || (subs.length ? 'home' : 'popular');
  const { sort, range } = readSort(route.query, route.query.tab === 'new' ? 'new' : 'hot');
  const [view, setView] = useThreadView();
  // "Top" past the last month needs threads older than the first load holds.
  useEnsure(tab !== 'boards' && sort === 'top' && (range === 'year' || range === 'all') && 'top');

  const go = (t) => { setQuery({ tab: t, sort: '', t: '', page: '' }); window.scrollTo(0, 0); };
  const setSort = (s, r) => setQuery({ tab, sort: s === 'hot' ? '' : s, t: s === 'top' && r !== 'week' ? r : '' });

  let body;
  if (tab === 'boards') body = html`<${BoardDirectory}/>`;
  else {
    const ids = new Set(subs.map((b) => b.id));
    let pool = Object.values(state.db.threads).filter((t) => !t.deleted && state.db.boards[t.boardId]);
    if (tab === 'home') pool = pool.filter((t) => ids.has(t.boardId));
    const list = sortThreads(nsfwFilter(pool), sort, range);
    const empty = tab === 'home' && !subs.length
      ? html`<${Empty} icon="bell" title="Your home feed is empty" body="Subscribe to boards and their newest threads show up here."
          action=${html`<div class="row-gap center-row"><button class="btn btn-primary" onClick=${() => go('boards')}>Browse boards</button><button class="btn btn-outline" onClick=${() => go('popular')}>See popular</button></div>`}/>`
      : sort === 'top' ? html`<${Empty} title="Nothing in this time range" body="Try a longer range, like This month or All time."/>`
        : sort === 'best' ? html`<${Empty} title="No best threads yet" body="Threads with lots of upvotes land here."/>`
          : writeEmpty('No threads here yet');
    body = html`
      <${SortBar} sort=${sort} range=${range} onChange=${setSort}><${ViewToggle} view=${view} setView=${setView}/></${SortBar}>
      ${tab === 'home' && subs.length ? html`<div class="feed-note"><span>${tt(subs.length === 1 ? 'From {n} board you subscribe to' : 'From {n} boards you subscribe to', { n: subs.length })}</span>
        <button class="link-btn" onClick=${() => go('boards')}>Find more</button></div>` : null}
      ${sort === 'top' && (range === 'year' || range === 'all') && !isLoaded('top') ? html`<div class="center pad"><${Spinner}/></div>`
        : html`<${ThreadFeed} list=${list} view=${view} showBoard cacheKey=${`hub:${tab}:${sort}:${range}:${view}`} empty=${empty}/>`}`;
  }

  return html`<div class="threads-hub">
    <${PageHeader} title="Threads" sub="Boards for longer conversations" actions=${writeButton('#/write')}>
      <${Tabs} tabs=${[{ id: 'home', label: 'Home' }, { id: 'popular', label: 'Popular' }, { id: 'boards', label: 'Boards' }]} active=${tab} onChange=${go}/>
    </${PageHeader}>
    ${body}
  </div>`;
}

// ------------------------------------------------------- board directory ---
// Built for hundreds of boards: search, sort, your boards first, and a
// list that grows as you ask for more.
const DIR_STEP = 30;

function BoardRow({ b, rank }) {
  const u = me();
  const subbed = !!(u && b.subscribers[u.id]);
  return html`<a class="board-row" href=${'#/b/' + b.slug}>
    ${rank ? html`<span class="board-rank">${rank}</span>` : null}
    <${Pic} item=${b} size=${40}/>
    <span class="board-row-main">
      <span class="board-row-name">${raw(b.name)}${b.postPolicy === 'managers' || b.postPolicy === 'staff' ? html` <${Icon} name="shield" size=${13} class="muted"/>` : null}</span>
      <span class="board-row-slug">${raw('b/' + b.slug)} · ${tt(subscriberCount(b) === 1 ? '{n} subscriber' : '{n} subscribers', { n: compact(subscriberCount(b)) })} · ${tt(boardThreadCount(b) === 1 ? '{n} thread' : '{n} threads', { n: compact(boardThreadCount(b)) })}</span>
      ${b.description ? html`<span class="board-row-desc">${raw(b.description)}</span>` : null}
    </span>
    <button class=${cx('btn btn-xs', subbed ? 'btn-outline' : 'btn-primary')} onClick=${(e) => { e.preventDefault(); e.stopPropagation(); subscribeToggle(b); }}>${subbed ? 'Subscribed' : 'Subscribe'}</button>
  </a>`;
}

function BoardDirectory() {
  const route = useRoute();
  const u = me();
  const [q, setQ] = useState(route.query.bq || '');
  const [limit, setLimit] = useState(DIR_STEP);
  const sort = ['popular', 'new', 'az'].includes(route.query.bsort) ? route.query.bsort : 'popular';
  useEffect(() => { setLimit(DIR_STEP); }, [sort, q]);
  const all = Object.values(state.db.boards);
  const mine = u ? all.filter((b) => b.subscribers[u.id] || b.ownerId === u.id).sort((a, b) => a.name.localeCompare(b.name)) : [];
  const term = q.trim().toLowerCase().replace(/^b\//, '');
  let list = term ? all.filter((b) => (b.name + ' ' + b.slug + ' ' + (b.description || '')).toLowerCase().includes(term)) : all;
  if (sort === 'new') list = [...list].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  else if (sort === 'az') list = [...list].sort((a, b) => a.name.localeCompare(b.name));
  else list = [...list].sort((a, b) => subscriberCount(b) - subscriberCount(a) || boardThreadCount(b) - boardThreadCount(a));
  if (term) {
    // Names that start with the search come first.
    const starts = (b) => (b.name.toLowerCase().startsWith(term) || b.slug.startsWith(term) ? 0 : 1);
    list.sort((a, b) => starts(a) - starts(b));
  }

  return html`<div class="board-dir">
    <div class="board-dir-top">
      <label class="board-dir-search">
        <${Icon} name="search" size=${18}/>
        <input class="input" type="search" value=${q} placeholder="Search boards" aria-label="Search boards"
          onInput=${(e) => setQ(e.currentTarget.value)} onKeyDown=${(e) => { if (e.key === 'Enter' && list[0]) navigate('#/b/' + list[0].slug); }}/>
      </label>
      <button class="btn btn-soft btn-sm" onClick=${() => withAuth(() => navigate('#/boards/new'), 'create boards')}><${Icon} name="plus" size=${16}/><span class="hide-xs">New board</span></button>
    </div>
    ${!term && mine.length ? html`<section class="board-dir-mine">
      <h2 class="section-title">Your boards <span class="muted small-text">${mine.length}</span></h2>
      <div class="chip-row h-scroll">${mine.map((b) => html`<a class="board-chip" href=${'#/b/' + b.slug} style=${{ '--board': b.color }}><${Pic} item=${b} size=${22}/>${raw(b.name)}</a>`)}</div>
    </section>` : null}
    <div class="board-dir-head">
      <h2 class="section-title">${term ? tt('Boards matching “{q}”', { q: q.trim() }) : 'All boards'} <span class="muted small-text">${compact(list.length)}</span></h2>
      <div class="seg-mini" role="group" aria-label="Sort boards">
        ${[['popular', 'Popular'], ['new', 'New'], ['az', 'A–Z']].map(([v, l]) => html`<button class=${cx('chip', sort === v && 'on')} aria-pressed=${sort === v}
          onClick=${() => setQuery({ bsort: v === 'popular' ? '' : v })}>${l}</button>`)}
      </div>
    </div>
    ${list.length ? html`<div class="board-list">${list.slice(0, limit).map((b, i) => html`<${BoardRow} key=${b.id} b=${b} rank=${!term && sort === 'popular' ? i + 1 : 0}/>`)}</div>`
      : html`<${Empty} title=${tt('No boards match “{q}”', { q: q.trim() })} body="Check the spelling, or start it yourself."
          action=${html`<button class="btn btn-primary" onClick=${() => withAuth(() => navigate('#/boards/new'), 'create boards')}>Create a board</button>`}/>`}
    ${list.length > limit ? html`<div class="center pad"><button class="btn btn-outline" onClick=${() => setLimit((l) => l + DIR_STEP * 2)}>
      ${tt('Show more boards ({n} left)', { n: list.length - limit })}</button></div>` : null}
  </div>`;
}

// ------------------------------------------------------------ board page ---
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

export function BoardHero({ b }) {
  const u = me();
  const subbed = !!(u && b.subscribers[u.id]);
  const owner = b.ownerId ? getUser(b.ownerId) : null;
  return html`<section class="rboard-hero">
    <div class="rboard-banner" aria-hidden="true"></div>
    <div class="rboard-id">
      <span class="rboard-pic"><${Pic} item=${b} size=${64}/></span>
      <div class="rboard-names">
        <h2>${raw(b.name)}</h2>
        <span class="muted">${raw('b/' + b.slug)}</span>
      </div>
      <div class="rboard-actions">
        ${isBoardManager(b) ? html`<a class="icon-btn outlined sm" href=${`#/b/${b.slug}/manage`} aria-label="Manage board" title="Manage board"><${Icon} name="settings" size=${16}/></a>` : null}
        <button class=${cx('btn btn-sm', subbed ? 'btn-outline' : 'btn-primary')} onClick=${() => subscribeToggle(b)}>${subbed ? 'Subscribed' : 'Subscribe'}</button>
      </div>
    </div>
    ${b.description ? html`<p class="rboard-desc">${raw(b.description)}</p>` : null}
    <div class="rboard-meta">
      <span><strong>${compact(subscriberCount(b))}</strong> ${subscriberCount(b) === 1 ? 'subscriber' : 'subscribers'}</span>
      <span><strong>${compact(boardThreadCount(b))}</strong> ${boardThreadCount(b) === 1 ? 'thread' : 'threads'}</span>
      <span><${Icon} name="crown" size=${13}/> ${owner ? html`<a href=${'#/u/' + owner.handle}>${raw(owner.name)}</a>` : 'Official'}</span>
      ${b.createdAt ? html`<span><${Icon} name="calendar" size=${13}/> ${tt('Since {date}', { date: monthYear(b.createdAt) })}</span>` : null}
      ${b.postPolicy === 'managers' ? html`<span><${Icon} name="shield" size=${13}/> Managers post</span>` : null}
      ${b.postPolicy === 'staff' ? html`<span><${Icon} name="shield" size=${13}/> Admin team posts</span>` : null}
    </div>
  </section>`;
}

export function BoardPage({ slug }) {
  const route = useRoute();
  const b = boardBySlug(slug);
  const u = me();
  const [searchOpen, setSearchOpen] = useState(!!route.query.q);
  const [q, setQ] = useState(route.query.q || '');
  const [field, setField] = useState(route.query.field || 'all');
  const [view, setView] = useThreadView();
  const ready = useEnsure(b && 'b:' + b.id);
  useTitle(b ? b.name : 'Board');
  usePageRefresh(() => null);
  useEffect(() => { setQ(route.query.q || ''); }, [route.query.q]);
  if (!b) return html`<div><${PageHeader} title="Board" backTo="#/threads"/><${Empty} mood="sad" title="Board not found" body="It may have been deleted or renamed." action=${html`<a class="btn btn-primary" href="#/threads?tab=boards">All boards</a>`}/></div>`;

  const { sort, range } = readSort(route.query);
  const cat = route.query.cat || '';
  const page = Math.max(1, Number(route.query.page) || 1);
  const per = prefs().pageSize || 20;

  const base = nsfwFilter(boardThreadList(b.id));
  let list = base;
  if (cat) list = list.filter((t) => t.categoryId === cat);
  list = searchThreads(list, route.query.q || '', route.query.field || 'all');
  list = sortThreads(list, sort, range);
  // Pinned notices sit on top of Hot and New, like stickied posts.
  const pins = (sort === 'hot' || sort === 'new') && !cat && !route.query.q ? base.filter((t) => t.notice).sort((a, c) => c.createdAt - a.createdAt).slice(0, 3) : [];
  const rest = pins.length ? list.filter((t) => !pins.includes(t)) : list;
  const counts = {};
  for (const t of base) counts[t.categoryId] = (counts[t.categoryId] || 0) + 1;

  const runSearch = (e) => { e.preventDefault(); setQuery({ q: q.trim(), field: field === 'all' ? '' : field, page: '' }, { replace: false }); };
  const setSort = (s, r) => setQuery({ sort: s === 'hot' ? '' : s, t: s === 'top' && r !== 'week' ? r : '', page: '' });
  const empty = route.query.q ? html`<${Empty} title="No matching threads"/>`
    : sort === 'best' ? html`<${Empty} title="No best threads yet" body=${tt('Threads with {n}+ upvotes (and far more ups than downs) land in Best.', { n: b.bestThreshold })}/>`
      : sort === 'top' && base.length ? html`<${Empty} title="Nothing in this time range" body="Try a longer range, like This month or All time."/>`
        : writeEmpty('No threads here yet');
  const pages = Math.max(1, Math.ceil(rest.length / per));

  return html`<div class="board-page" style=${{ '--board': b.color }}>
    <${PageHeader} title=${raw(b.name)} sub=${raw('b/' + b.slug)} backTo="#/threads"
      actions=${html`
        <button class=${cx('icon-btn', searchOpen && 'on')} onClick=${() => setSearchOpen(!searchOpen)} aria-label="Search this board"><${Icon} name="search"/></button>
        ${!u || canStartThread(b) ? writeButton(`#/b/${b.slug}/write`) : null}`}/>
    <${BoardHero} b=${b}/>
    ${searchOpen ? html`<form class="board-search" onSubmit=${runSearch}>
      <select class="select" value=${field} onChange=${(e) => setField(e.currentTarget.value)} aria-label="Search in">
        <option value="all">Title + body</option><option value="title">Title</option><option value="author">Author</option><option value="tag">Tag</option>
      </select>
      <input class="input" type="search" value=${q} onInput=${(e) => setQ(e.currentTarget.value)} placeholder=${tt('Search {name}', { name: b.name })} autofocus/>
      <button class="btn btn-primary btn-sm" type="submit">Search</button>
    </form>` : null}
    <${SortBar} sort=${sort} range=${range} onChange=${setSort}><${ViewToggle} view=${view} setView=${setView}/></${SortBar}>
    ${b.categories.length ? html`<div class="cat-bar h-scroll" role="toolbar" aria-label="Categories">
      <button class=${cx('cat-chip', !cat && 'active')} style=${{ '--cat': 'var(--accent)' }} onClick=${() => setQuery({ cat: '', page: '' })}><span class="cat-dot"></span>All<span class="cat-count">${base.length}</span></button>
      ${b.categories.map((c) => html`<${CategoryChip} key=${c.id} cat=${c} active=${cat === c.id} count=${counts[c.id] || 0} onClick=${() => setQuery({ cat: cat === c.id ? '' : c.id, page: '' })}/>`)}
    </div>` : null}
    ${route.query.q ? html`<div class="feed-note"><span>${tt('Results for “{q}”', { q: route.query.q })}</span>
      <button class="link-btn" onClick=${() => { setQ(''); setQuery({ q: '', field: '', page: '' }); }}>Clear</button></div>` : null}
    ${!ready && !base.length ? html`<div class="center pad-lg"><${Spinner}/></div>` : html`
      ${pins.length ? html`<section class="pinned-list" aria-label="Pinned">
        <h2 class="pinned-head"><${Icon} name="pin" size=${15}/> Pinned</h2>
        ${pins.map((t) => html`<${ThreadCompact} key=${t.id} t=${t}/>`)}
      </section>` : null}
      ${view === 'table'
        ? html`${rest.length ? html`<div class="ttable"><${ThreadTableHead}/>${rest.slice((page - 1) * per, page * per).map((t) => html`<${ThreadRow} key=${t.id} t=${t}/>`)}</div>` : pins.length ? null : empty}
          <${Pagination} page=${page} pages=${pages} onPage=${(p) => setQuery({ page: p === 1 ? '' : p }, { replace: false })}/>`
        : html`<${ThreadFeed} list=${rest} view=${view} cacheKey=${`board:${b.id}:${sort}:${range}:${cat}:${route.query.q || ''}:${view}`} empty=${pins.length ? null : empty}/>`}`}
  </div>`;
}

// ----------------------------------------------------------- thread page ---
export function ThreadPage({ slug, no }) {
  const route = useRoute();
  const b = boardBySlug(slug);
  const t = b ? threadByNo(b.id, no) : null;
  const u = me();
  const [reveal, setReveal] = useState(false);
  const boardReady = useEnsure(b && 'b:' + b.id);
  const commentsReady = useEnsure(t && 't:' + t.id);
  useTitle(t ? t.title : 'Thread');
  usePageRefresh(() => null);
  useEffect(() => { if (t) markViewed('thread', t.id); setReveal(false); }, [t?.id]);
  // Coming from a card's comment button: jump to the comments once they're in.
  useEffect(() => {
    if (t && commentsReady && route.query.to === 'comments') requestAnimationFrame(() => document.getElementById('comments')?.scrollIntoView({ block: 'start' }));
  }, [t?.id, commentsReady]);
  if (b && !t && !boardReady) return html`<div><${PageHeader} title=${raw(b.name)} backTo=${'#/b/' + b.slug}/><div class="center pad-lg"><${Spinner}/></div></div>`;
  if (!b || !t) {
    return html`<div><${PageHeader} title=${b ? raw(b.name) : 'Thread'} backTo=${b ? '#/b/' + b.slug : '#/threads'}/>
      <${Empty} mood="sad" title="Thread not found" body="It may have been deleted." action=${html`<a class="btn btn-primary" href=${b ? '#/b/' + b.slug : '#/threads'}>Back to board</a>`}/></div>`;
  }
  const a = getUser(t.authorId);
  const cat = categoryOf(b, t.categoryId);
  const gate = t.nsfw && prefs().nsfw !== 'show' && !reveal;
  const mine = u && u.id === t.authorId;
  const manager = isBoardManager(b);

  // Neighbours in the board, for "More in b/…"
  const all = sortThreads(nsfwFilter(boardThreadList(b.id)), 'new');
  const idx = all.findIndex((x) => x.id === t.id);
  const around = all.slice(Math.max(0, idx - 2), Math.max(0, idx - 2) + 6);

  const share = async () => { if (await copyText(siteUrl(threadHref(t)))) toast('Link copied', { icon: 'link' }); };
  const more = (e) => {
    const items = [];
    if (mine) items.push({ label: 'Edit thread', icon: 'edit', onClick: () => navigate(`#/b/${b.slug}/${t.no}/edit`) });
    if (manager) items.push({ label: t.notice ? 'Unpin' : 'Pin to the top of the board', icon: 'pin', onClick: () => { const on = toggleNotice(t.id); toast(on ? 'Pinned to the board' : 'Unpinned', { icon: 'pin' }); } });
    items.push({ label: 'Copy link', icon: 'link', onClick: share });
    if (mine || manager || canModerate(a)) items.push({ label: mine || manager ? 'Delete thread' : 'Delete thread (admin team)', icon: 'trash', danger: true, onClick: async () => {
      if (await confirmDialog({ title: 'Delete this thread?', body: 'The thread and all of its comments will be removed.', confirm: 'Delete', danger: true })) {
        try { deleteThread(t.id); toast('Thread deleted', { icon: 'trash' }); navigate('#/b/' + b.slug, { replace: true }); } catch (err) { errorToast(err); }
      }
    } });
    openMenu(e.currentTarget, items);
  };

  return html`<div class="thread-page" style=${{ '--board': b.color }}>
    <${PageHeader} title=${raw(b.name)} sub=${raw('b/' + b.slug)} backTo=${'#/b/' + b.slug}
      actions=${html`<button class="icon-btn" onClick=${more} aria-label="Thread options"><${Icon} name="more"/></button>`}/>
    <article class="rthread">
      <div class="rthread-head">
        <a href=${'#/b/' + b.slug} class="rthread-board-pic"><${Pic} item=${b} size=${36}/></a>
        <div class="rthread-src">
          <div><a class="rthread-board" href=${'#/b/' + b.slug}>${raw('b/' + b.slug)}</a><span class="muted"> · </span><span class="muted" title=${fullDate(t.createdAt)}><${Time} ts=${t.createdAt}/></span>
            ${t.editedAt ? html`<span class="muted"> · edited</span>` : null}</div>
          <div class="rthread-author"><a href=${'#/u/' + (a?.handle || '')}>${raw(a?.name || '?')}</a><${RoleBadge} user=${a} compact/>
            <span class="muted small-text"><${Icon} name="eye" size=${12}/> ${compact(t.views || 0)}</span></div>
        </div>
      </div>
      <h1 class="thread-title" dir="auto">${raw(t.title)}</h1>
      <div class="rcard-flairs">
        ${t.notice ? html`<span class="pin-tag"><${Icon} name="pin" size=${12}/> Pinned</span>` : null}
        <${CategoryChip} cat=${cat} small/>
        ${isBest(t) ? html`<span class="best-tag"><${Icon} name="star" size=${12} filled/> Best</span>` : null}
        ${t.nsfw ? html`<span class="nsfw-tag">NSFW</span>` : null}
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
      ${t.tags.length ? html`<div class="thread-tags">${t.tags.map((x) => html`<a class="tag-chip link" href=${`#/b/${b.slug}?q=${encodeURIComponent(x)}&field=tag`}>${raw('#' + x)}</a>`)}</div>` : null}
      <${ThreadActions} t=${t} comments=${false}/>
    </article>
    ${commentsReady ? html`<${CommentSection} thread=${t} board=${b}/>` : html`<div class="center pad-lg"><${Spinner}/></div>`}
    ${around.length > 1 ? html`<section class="section more-in">
      <div class="section-head"><h2 class="section-title">${tt('More in {name}', { name: 'b/' + b.slug })}</h2><a class="link small-text" href=${'#/b/' + b.slug}>View board</a></div>
      <div class="tcards compact">${around.map((x) => html`<${ThreadCompact} key=${x.id} t=${x} current=${x.id === t.id}/>`)}</div>
    </section>` : null}
  </div>`;
}
