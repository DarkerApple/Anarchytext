import { html, raw, t as tt, tx, useState, useEffect, useRef } from '../lib.js';
import { Icon } from '../icons.js';
import { PageHeader, Tabs, Empty, Avatar, InfiniteList, UserRow, cx, Time, Pic } from '../components/common.js';
import { PostCard } from '../components/PostCard.js';
import { ThreadCard } from '../components/ThreadBits.js';
import { usePageRefresh } from '../components/PullToRefresh.js';
import { useRoute, setQuery, navigate } from '../router.js';
import {
  state, me, search, allTags, suggestedUsers, hotThreads, getUser, myNotifications, markAllRead, getPost, visiblePost, likeCount, repostCount,
  getThread, getBoard, subscriberCount, clearNotifications, isBookmarked, prefs, REMOTE, useEnsure, getBadge,
} from '../store.js';
import { titleById } from '../titles.js';
import { compact } from '../utils.js';
import { confirmDialog, toast } from '../ui.js';
import { threadHref } from '../components/ThreadBits.js';
import { useTitle } from './util.js';

const RECENT_KEY = 'anarchytext:recent-searches';
const loadRecent = () => { try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); } catch { return []; } };
const saveRecent = (list) => { try { localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 8))); } catch { /* ignore */ } };

export function ExplorePage() {
  const route = useRoute();
  const q = route.query.q || '';
  const [input, setInput] = useState(q);
  const [recent, setRecent] = useState(loadRecent);
  const inputRef = useRef();
  const tab = ['top', 'posts', 'threads', 'people', 'boards'].includes(route.query.tab) ? route.query.tab : 'top';
  useTitle(q ? tt('{q} - Search', { q }) : 'Explore');
  usePageRefresh(() => null);
  useEffect(() => { setInput(q); }, [q]);
  useEffect(() => { if (route.query.focus) inputRef.current?.focus(); }, []);

  const submit = (e) => {
    e.preventDefault();
    const v = input.trim();
    if (!v) { setQuery({ q: '', tab: '' }, { replace: false }); return; }
    const next = [v, ...recent.filter((r) => r !== v)];
    setRecent(next); saveRecent(next);
    setQuery({ q: v, tab: '' }, { replace: false });
    inputRef.current?.blur();
  };

  useEnsure(q && 's:' + q.trim());
  const res = q ? search(q) : null;
  const nsfwOk = (t) => !(prefs().nsfw === 'hide' && t.nsfw);
  const tabs = [{ id: 'top', label: q ? 'Top' : 'Trending' }, { id: 'posts', label: 'Posts' }, { id: 'threads', label: 'Threads' }, { id: 'people', label: 'People' }, { id: 'boards', label: 'Boards' }];

  return html`<div class="explore">
    <${PageHeader} title=${q ? 'Search' : 'Explore'} lead=${!q} backTo=${q ? 'explore' : null}>
      <form class="search-bar" role="search" onSubmit=${submit}>
        <${Icon} name="search" size=${18}/>
        <input ref=${inputRef} class="input" type="search" value=${input} placeholder="Search posts, threads, people, #tags" aria-label="Search"
          onInput=${(e) => setInput(e.currentTarget.value)}/>
        ${input ? html`<button type="button" class="icon-btn sm" aria-label="Clear" onClick=${() => { setInput(''); inputRef.current?.focus(); }}><${Icon} name="x" size=${16}/></button>` : null}
      </form>
      <${Tabs} tabs=${tabs} active=${tab} onChange=${(t) => setQuery({ tab: t === 'top' ? '' : t })}/>
    </${PageHeader}>
    ${q ? html`<${Results} res=${res} tab=${tab} q=${q} nsfwOk=${nsfwOk}/>`
      : tab === 'top' ? html`<${Discover} recent=${recent} clearRecent=${() => { setRecent([]); saveRecent([]); }}/>`
      : html`<${Browse} tab=${tab} nsfwOk=${nsfwOk}/>`}
  </div>`;
}

function Discover({ recent, clearRecent }) {
  const tags = allTags().slice(0, 10);
  const who = suggestedUsers(4);
  const hot = hotThreads(5).filter((t) => !(prefs().nsfw === 'hide' && t.nsfw));
  const boards = popularBoards(4);
  return html`<div class="discover">
    ${recent.length ? html`<section class="section">
      <div class="section-head"><h2 class="section-title">Recent searches</h2><button class="link-btn small-text" onClick=${clearRecent}>Clear</button></div>
      <div class="chip-row wrap">${recent.map((r) => html`<a class="chip" href=${'explore?q=' + encodeURIComponent(r)}><${Icon} name="clock" size=${14}/> ${raw(r)}</a>`)}</div>
    </section>` : null}
    <section class="section">
      <h2 class="section-title"><${Icon} name="hash" size=${18}/> Trending tags</h2>
      <div class="trend-list">${tags.map(([t, n], i) => html`<a class="trend-row" href=${'explore?q=' + encodeURIComponent('#' + t)}>
        <span class="trend-num">${i + 1}</span><span class="trend-main"><span class="trend-tag">${raw('#' + t)}</span><span class="muted small-text">${tt(n === 1 ? '{n} post' : '{n} posts', { n })}</span></span><${Icon} name="chevronRight" size=${18}/></a>`)}</div>
    </section>
    <section class="section">
      <div class="section-head"><h2 class="section-title"><${Icon} name="flame" size=${18}/> Hot threads</h2><a class="link small-text" href="threads?tab=popular">More</a></div>
      <div class="tcards">${hot.map((t) => html`<${ThreadCard} key=${t.id} t=${t} showBoard/>`)}</div>
    </section>
    <section class="section">
      <div class="section-head"><h2 class="section-title"><${Icon} name="sparkle" size=${18}/> Who to follow</h2><a class="link small-text" href="explore?tab=people">More</a></div>
      <div class="list">${who.map((p) => html`<${UserRow} key=${p.id} user=${p}/>`)}</div>
    </section>
    ${boards.length ? html`<section class="section">
      <div class="section-head"><h2 class="section-title"><${Icon} name="threads" size=${18}/> Popular boards</h2><a class="link small-text" href="explore?tab=boards">More</a></div>
      <${BoardList} boards=${boards}/>
    </section>` : null}
  </div>`;
}

const popularBoards = (n) => Object.values(state.db.boards).sort((a, b) => subscriberCount(b) - subscriberCount(a)).slice(0, n);

function BoardList({ boards }) {
  return html`<div class="mini-clubs">${boards.map((b) => html`<a class="mini-club" href=${'b/' + b.slug} style=${{ '--club': b.color }}>
    <${Pic} item=${b} size=${40}/><span><strong>${raw(b.name)}</strong><span class="muted small-text">${raw('b/' + b.slug)} · ${tt(subscriberCount(b) === 1 ? '{n} subscriber' : '{n} subscribers', { n: compact(subscriberCount(b)) })}</span></span></a>`)}</div>`;
}

// Explore's tabs without a search: what's popular right now.
function Browse({ tab, nsfwOk }) {
  if (tab === 'people') return html`<div class="list">${suggestedUsers(30).map((p) => html`<${UserRow} key=${p.id} user=${p}/>`)}</div>`;
  if (tab === 'threads') {
    const hot = hotThreads(30, 30 * 864e5).filter(nsfwOk);
    return hot.length ? html`<div class="tcards">${hot.map((t) => html`<${ThreadCard} key=${t.id} t=${t} showBoard/>`)}</div>` : html`<${Empty} title="No threads yet"/>`;
  }
  if (tab === 'boards') {
    const boards = popularBoards(60);
    return boards.length ? html`<div class="pad-x"><${BoardList} boards=${boards}/></div>` : html`<${Empty} title="No boards yet"/>`;
  }
  // Posts people liked most this week.
  const since = Date.now() - 7 * 864e5;
  const posts = Object.values(state.db.posts).filter((p) => !p.replyTo && p.createdAt > since && visiblePost(p))
    .sort((a, b) => likeCount(b) + repostCount(b) * 2 - likeCount(a) - repostCount(a) * 2).map((p) => ({ key: p.id, postId: p.id }));
  return html`<${InfiniteList} items=${posts} cacheKey="explore-posts" render=${(it) => html`<${PostCard} key=${it.key} postId=${it.postId}/>`}
    empty=${html`<${Empty} title="No posts this week"/>`}/>`;
}

function Results({ res, tab, q, nsfwOk }) {
  const threads = res.threads.filter(nsfwOk);
  const none = !res.posts.length && !threads.length && !res.users.length && !res.boards.length;
  if (none) return html`<${Empty} mood="sad" title=${tt('No results for “{q}”', { q })} body="Try a different word, or check the spelling."/>`;
  if (tab === 'posts') return html`<${InfiniteList} items=${res.posts.map((p) => ({ key: p.id, postId: p.id }))} cacheKey=${'s-posts-' + q} render=${(it) => html`<${PostCard} key=${it.key} postId=${it.postId}/>`} empty=${html`<${Empty} title="No posts match"/>`}/>`;
  if (tab === 'threads') return threads.length ? html`<div class="tcards">${threads.map((t) => html`<${ThreadCard} key=${t.id} t=${t} showBoard/>`)}</div>` : html`<${Empty} title="No threads match"/>`;
  if (tab === 'people') return res.users.length ? html`<div class="list">${res.users.map((u) => html`<${UserRow} key=${u.id} user=${u}/>`)}</div>` : html`<${Empty} title="No people match"/>`;
  if (tab === 'boards') return res.boards.length ? html`<div class="pad-x"><${BoardList} boards=${res.boards}/></div>` : html`<${Empty} title="No boards match"/>`;
  return html`<div>
    ${res.users.length ? html`<section class="section"><div class="section-head"><h2 class="section-title">People</h2>${res.users.length > 3 ? html`<button class="link-btn small-text" onClick=${() => setQuery({ tab: 'people' })}>View all</button>` : null}</div>
      <div class="list">${res.users.slice(0, 3).map((u) => html`<${UserRow} key=${u.id} user=${u}/>`)}</div></section>` : null}
    ${threads.length ? html`<section class="section"><div class="section-head"><h2 class="section-title">Threads</h2>${threads.length > 3 ? html`<button class="link-btn small-text" onClick=${() => setQuery({ tab: 'threads' })}>View all</button>` : null}</div>
      <div class="tcards">${threads.slice(0, 3).map((t) => html`<${ThreadCard} key=${t.id} t=${t} showBoard/>`)}</div></section>` : null}
    ${res.posts.length ? html`<section class="section"><h2 class="section-title">Posts</h2></section>
      <${InfiniteList} items=${res.posts.map((p) => ({ key: p.id, postId: p.id }))} cacheKey=${'s-top-' + q} render=${(it) => html`<${PostCard} key=${it.key} postId=${it.postId}/>`}/>` : null}
  </div>`;
}

// ------------------------------------------------------------ notifications ---
const N_META = {
  like: { icon: 'heart', cls: 'like', text: '{who} liked your post' },
  repost: { icon: 'repost', cls: 'repost', text: '{who} reposted your post' },
  reply: { icon: 'reply', cls: 'accent', text: '{who} replied to your post' },
  quote: { icon: 'quote', cls: 'accent', text: '{who} quoted your post' },
  mention: { icon: 'at', cls: 'accent', text: '{who} mentioned you' },
  follow: { icon: 'userPlus', cls: 'accent', text: '{who} followed you' },
  comment: { icon: 'reply', cls: 'accent', text: '{who} commented on your thread' },
  comment_reply: { icon: 'reply', cls: 'accent', text: '{who} replied to your comment' },
  thread_vote: { icon: 'up', cls: 'up', text: '{who} upvoted your thread' },
  board_sub: { icon: 'bell', cls: 'accent', text: '{who} subscribed to your board' },
  badge: { icon: 'award', cls: 'gold', text: '{who} gave you a badge' },
};

function groupNotifs(list) {
  const groups = [];
  const byKey = new Map();
  for (const n of list) {
    const groupable = ['like', 'repost', 'thread_vote', 'follow', 'board_sub'].includes(n.type);
    const key = groupable ? `${n.type}:${n.target}` : n.id;
    const g = byKey.get(key);
    if (g && n.at > g.at - 2 * 864e5) { g.from.push(n.from); g.unread = g.unread || !n.read; continue; }
    const ng = { ...n, from: n.from ? [n.from] : [], unread: !n.read, key };
    byKey.set(key, ng);
    groups.push(ng);
  }
  return groups;
}

function targetInfo(n) {
  if (n.kind === 'post') { const p = getPost(n.target); return p ? { href: 'post/' + p.id, snippet: p.text || (p.media?.length ? tt('Photo') : '') } : null; }
  if (n.kind === 'thread') { const t = getThread(n.target); if (!t) return null; const c = n.extra ? state.db.comments[n.extra] : null; return { href: threadHref(t) + (c ? '' : ''), snippet: c ? c.body : t.title, sub: c ? t.title : null }; }
  if (n.kind === 'board') { const b = getBoard(n.target); return b ? { href: 'b/' + b.slug, snippet: b.name } : null; }
  if (n.kind === 'badge') { const b = getBadge(n.target); return b ? { href: 'u/' + (me()?.handle || ''), snippet: b.emoji + ' ' + b.name } : null; }
  return null;
}

function NotifItem({ g }) {
  if (g.type === 'welcome') {
    return html`<div class=${cx('notif', g.unread && 'unread')}><span class="notif-icon accent"><${Icon} name="sparkle" size=${22}/></span>
      <div class="notif-main"><strong>Welcome to Anarchytext!</strong><p class="muted">Pick a theme in Settings, find a board you like, and say hi on Home.${REMOTE ? '' : ' Everything you do is saved in this browser.'}</p>
      <div class="row-gap mt-sm"><a class="btn btn-soft btn-sm" href="settings/appearance">Pick a theme</a><a class="btn btn-soft btn-sm" href="threads?tab=boards">Find boards</a></div></div></div>`;
  }
  if (g.type === 'title') {
    const t = titleById(g.target);
    return html`<a class=${cx('notif', g.unread && 'unread')} href=${'u/' + me()?.handle}><span class="notif-icon gold"><${Icon} name="award" size=${22}/></span>
      <div class="notif-main"><strong>${tt('New title unlocked: {name}', { name: tt(t?.name || '') })}</strong><p class="muted">${tt('{desc}. Wear it from Edit profile → Title.', { desc: tt(t?.desc || '') })}</p></div></a>`;
  }
  const meta = N_META[g.type];
  if (!meta) return null; // e.g. notifications from removed features
  const users = g.from.map(getUser).filter(Boolean);
  if (!users.length) return null;
  const info = targetInfo(g);
  const first = users[0];
  const href = g.type === 'follow' ? 'u/' + first.handle : info?.href || 'notifications';
  const others = users.length - 1;
  return html`<a class=${cx('notif', g.unread && 'unread')} href=${href}>
    <span class=${'notif-icon ' + meta.cls}><${Icon} name=${meta.icon} size=${22} filled=${g.type === 'like'}/></span>
    <div class="notif-main">
      <div class="notif-avatars">${users.slice(0, 6).map((u) => html`<${Avatar} user=${u} size=${30} link=${false}/>`)}</div>
      <p>${tx(meta.text, { who: others ? tx(others === 1 ? '{name} and 1 other' : '{name} and {n} others', { name: html`<strong>${raw(first.name)}</strong>`, n: others }) : tx('{name}', { name: html`<strong>${raw(first.name)}</strong>` }) })} <span class="muted">· <${Time} ts=${g.at}/></span></p>
      ${info?.snippet ? html`<p class="notif-snippet">${raw(info.snippet.length > 140 ? info.snippet.slice(0, 140) + '…' : info.snippet)}</p>` : null}
    </div>
  </a>`;
}

export function NotificationsPage() {
  const route = useRoute();
  const u = me();
  const tab = route.query.tab === 'mentions' ? 'mentions' : 'all';
  useTitle('Notifications');
  usePageRefresh(() => null);
  useEffect(() => {
    if (!u) return;
    const t = setTimeout(markAllRead, 1200);
    return () => { clearTimeout(t); markAllRead(); };
  }, [u?.id]);
  if (!u) return html`<div><${PageHeader} title="Notifications"/><${Empty} title="Log in to see notifications" action=${html`<a class="btn btn-primary" href="login">Log in</a>`}/></div>`;
  let list = myNotifications();
  if (tab === 'mentions') list = list.filter((n) => ['mention', 'reply', 'comment_reply', 'quote'].includes(n.type));
  const groups = groupNotifs(list);
  return html`<div>
    <${PageHeader} title="Notifications" actions=${groups.length ? html`<button class="icon-btn" aria-label="Clear notifications" title="Clear all" onClick=${async () => { if (await confirmDialog({ title: 'Clear all notifications?', confirm: 'Clear', danger: true })) { clearNotifications(); toast('Notifications cleared', { icon: 'check' }); } }}><${Icon} name="trash"/></button>` : null}>
      <${Tabs} tabs=${[{ id: 'all', label: 'All' }, { id: 'mentions', label: 'Mentions' }]} active=${tab} onChange=${(t) => setQuery({ tab: t === 'all' ? '' : t })}/>
    </${PageHeader}>
    <${InfiniteList} items=${groups} cacheKey=${'notifs-' + tab} render=${(g) => html`<${NotifItem} key=${g.key} g=${g}/>`}
      empty=${html`<${Empty} title=${tab === 'mentions' ? 'No mentions yet' : 'Nothing to see here — yet'} body="Likes, replies, follows and votes will show up here."/>`}/>
  </div>`;
}

// ------------------------------------------------------------ bookmarks ---
export function BookmarksPage() {
  const route = useRoute();
  const u = me();
  const tab = route.query.tab === 'threads' ? 'threads' : 'posts';
  useTitle('Bookmarks');
  usePageRefresh(() => null);
  if (!u) return html`<div><${PageHeader} title="Bookmarks"/><${Empty} title="Log in to save things" action=${html`<a class="btn btn-primary" href="login">Log in</a>`}/></div>`;
  const posts = u.bookmarks.filter((b) => b.k === 'post' && getPost(b.id) && !getPost(b.id).deleted).map((b) => ({ key: b.id, postId: b.id }));
  const threads = u.bookmarks.filter((b) => b.k === 'thread' && getThread(b.id)).map((b) => getThread(b.id));
  return html`<div>
    <${PageHeader} title="Bookmarks">
      <${Tabs} tabs=${[{ id: 'posts', label: tt('Posts') + (posts.length ? ' · ' + posts.length : '') }, { id: 'threads', label: tt('Threads') + (threads.length ? ' · ' + threads.length : '') }]} active=${tab} onChange=${(t) => setQuery({ tab: t === 'posts' ? '' : t })}/>
    </${PageHeader}>
    ${tab === 'posts'
      ? html`<${InfiniteList} items=${posts} cacheKey="bm-posts" render=${(it) => html`<${PostCard} key=${it.key} postId=${it.postId}/>`}
          empty=${html`<${Empty} title="Save posts for later" body="Tap the bookmark icon on any post to keep it here. Only you can see your bookmarks."/>`}/>`
      : threads.length ? html`<div class="tcards">${threads.map((t) => html`<${ThreadCard} key=${t.id} t=${t} showBoard/>`)}</div>`
        : html`<${Empty} title="No saved threads" body="Use Save on a thread to keep it here."/>`}
  </div>`;
}
