import { html, raw, t as tt, useState, useEffect } from '../lib.js';
import { Icon, Logo, Wordmark } from '../icons.js';
import { Avatar, UserName, cx, FollowButton, Pic, CategoryChip, withAuth } from './common.js';
import {
  me, unreadCount, sessionAccounts, switchAccount, logout, allTags, suggestedUsers,
  saveAppearance, REMOTE, isStaff,
  state, boardBySlug, subscriberCount, boardThreadCount, toggleSubscribe, getUser,
} from '../store.js';
import { useRoute, navigate, route, appPath } from '../router.js';
import { openMenu, closeLayer, toast } from '../ui.js';
import { compact, monthYear } from '../utils.js';
import { applyAppearance, loadDeviceAppearance, resolveTheme } from '../themes.js';
import { openCompose } from './PostCard.js';
import { useInbox } from '../messenger.js';

export function navSection(path) {
  if (path === '/' || path.startsWith('/post')) return 'home';
  if (path.startsWith('/threads') || path.startsWith('/b/') || path.startsWith('/boards')) return 'threads';
  if (path.startsWith('/explore')) return 'explore';
  if (path.startsWith('/notifications')) return 'notifications';
  if (path === '/chats' || path.startsWith('/chats/')) return 'chats';
  if (path.startsWith('/bookmarks')) return 'bookmarks';
  if (path.startsWith('/settings')) return 'settings';
  if (path.startsWith('/team')) return 'team';
  if (path === '/games' || path.startsWith('/games/')) return 'games';
  const u = me();
  if (u && (path === '/u/' + u.handle || path.startsWith('/u/' + u.handle + '/'))) return 'profile';
  return '';
}

const ROOTS = { home: './', threads: 'threads', explore: 'explore', notifications: 'notifications', chats: 'chats', bookmarks: 'bookmarks', settings: 'settings' };

export function requestRefresh() {
  window.dispatchEvent(new CustomEvent('app:refresh'));
}

// Tapping the tab you're already on scrolls up; tapping again at the top refreshes.
function onNavClick(e, id, href) {
  if (route().href === appPath(href)) {
    e.preventDefault();
    if (window.scrollY > 8) window.scrollTo({ top: 0, behavior: document.documentElement.dataset.motion === 'reduce' ? 'auto' : 'smooth' });
    else requestRefresh();
  }
}

function useNavItems() {
  const u = me();
  const unread = u ? unreadCount() : 0;
  const chats = useInbox().total;
  return [
    { id: 'home', label: 'Home', icon: 'home', href: './' },
    { id: 'threads', label: 'Threads', icon: 'threads', href: 'threads' },
    { id: 'explore', label: 'Explore', icon: 'search', href: 'explore' },
    { id: 'games', label: 'Games', icon: 'gamepad', href: 'games' },
    { id: 'chats', label: 'Chats', icon: 'chat', href: 'chats', badge: u ? chats : 0, auth: true },
    { id: 'notifications', label: 'Notifications', icon: 'bell', href: 'notifications', badge: unread, auth: true },
    { id: 'bookmarks', label: 'Bookmarks', icon: 'bookmark', href: 'bookmarks', auth: true },
    { id: 'profile', label: 'Profile', icon: 'user', href: u ? 'u/' + u.handle : 'login', auth: true },
    { id: 'settings', label: 'Settings', icon: 'settings', href: 'settings' },
    ...(isStaff() ? [{ id: 'team', label: 'Admin team', icon: 'shield', href: 'team' }] : []),
  ];
}

export function Sidebar() {
  const route = useRoute();
  const active = navSection(route.path);
  const u = me();
  const items = useNavItems().filter((i) => !i.auth || u);
  const inThreads = active === 'threads';
  return html`<aside class="sidebar">
    <div class="sidebar-inner">
      <a href="./" class="brand" aria-label="Anarchytext home" onClick=${(e) => onNavClick(e, 'home', './')}>
        <span class="brand-full"><${Wordmark} size=${32}/></span><span class="brand-mark"><${Logo} size=${34}/></span>
      </a>
      <nav class="side-nav" aria-label="Main">
        ${items.map((it) => html`<a href=${it.href} class=${cx('side-link', active === it.id && 'active')} aria-current=${active === it.id ? 'page' : undefined}
          onClick=${(e) => onNavClick(e, it.id, it.href)} title=${it.label}>
          <span class="side-icon"><${Icon} name=${it.icon} size=${24} stroke=${active === it.id ? 2.4 : 2} filled=${active === it.id && ['home', 'bell', 'bookmark', 'user'].includes(it.icon)}/>
            ${it.badge ? html`<span class="badge">${it.badge > 99 ? '99+' : it.badge}</span>` : null}</span>
          <span class="side-label">${it.label}</span>
        </a>`)}
      </nav>
      ${u ? html`<button class="btn btn-primary btn-lg side-cta" onClick=${() => (inThreads ? writeThread() : openCompose())} aria-label=${inThreads ? 'Write thread' : 'New post'}>
        <span class="side-cta-icon"><${Icon} name=${inThreads ? 'edit' : 'feather'} size=${22}/></span><span class="side-cta-label">${inThreads ? 'Write thread' : 'Post'}</span>
      </button>` : html`<div class="side-auth">
        <a class="btn btn-primary btn-lg btn-block" href="signup">Sign up</a>
        <a class="btn btn-outline btn-lg btn-block" href="login">Log in</a>
      </div>`}
      <div class="side-spacer"></div>
      ${u ? html`<button class="account-chip" onClick=${(e) => accountMenu(e.currentTarget)} aria-label="Account menu">
        <${Avatar} user=${u} size=${40} link=${false}/>
        <span class="account-chip-text"><span class="account-chip-name">${raw(u.name)}</span><span class="account-chip-handle">${raw('@' + u.handle)}</span></span>
        <${Icon} name="more" size=${18}/>
      </button>` : null}
    </div>
  </aside>`;
}

export function writeThread() {
  const r = route().path.match(/^\/b\/([^/]+)/);
  navigate(r ? `b/${r[1]}/write` : 'write');
}

// One place to flip light/dark quickly (account menu, phone menu); the full
// options live in Settings → Appearance.
function isDark() { return resolveTheme(loadDeviceAppearance()).theme.dark; }
function toggleDark() {
  const app = loadDeviceAppearance();
  const dark = resolveTheme(app).theme.dark;
  const next = { ...app, mode: dark ? 'light' : 'dark', customized: true };
  applyAppearance(next);
  saveAppearance(next);
  toast(dark ? 'Light mode' : 'Dark mode', { icon: dark ? 'sun' : 'moon' });
}

export function accountMenu(anchor) {
  const u = me();
  const others = sessionAccounts().filter((a) => a.id !== u?.id);
  openMenu(anchor, [
    ...others.map((a) => ({ label: tt('Switch to @{handle}', { handle: a.handle }), icon: 'user', onClick: () => { switchAccount(a.id); toast(tt('Switched to @{handle}', { handle: a.handle }), { icon: 'userCheck' }); } })),
    { label: isDark() ? 'Light mode' : 'Dark mode', icon: isDark() ? 'sun' : 'moon', onClick: toggleDark },
    REMOTE ? null : { label: 'Add another account', icon: 'userPlus', onClick: () => navigate('login?add=1') },
    { label: tt('Log out @{handle}', { handle: u.handle }), icon: 'logout', onClick: () => { logout(); toast('Logged out', { icon: 'logout' }); navigate('./', { replace: true }); } },
  ].filter(Boolean), { align: 'left' });
}

export function BottomNav() {
  const route = useRoute();
  const active = navSection(route.path);
  const u = me();
  const unread = u ? unreadCount() : 0;
  const chats = useInbox().total;
  const items = [
    { id: 'home', label: 'Home', icon: 'home', href: './' },
    { id: 'threads', label: 'Threads', icon: 'threads', href: 'threads' },
    { id: 'explore', label: 'Explore', icon: 'search', href: 'explore' },
    { id: 'games', label: 'Games', icon: 'gamepad', href: 'games' },
    u ? { id: 'chats', label: 'Chats', icon: 'chat', href: 'chats', badge: chats } : null,
    u ? { id: 'notifications', label: 'Alerts', icon: 'bell', href: 'notifications', badge: unread } : { id: 'login', label: 'Log in', icon: 'key', href: 'login' },
  ].filter(Boolean);
  return html`<nav class="bottom-nav" aria-label="Main">
    ${items.map((it) => html`<a href=${it.href} class=${cx('bn-item', active === it.id && 'active')} aria-current=${active === it.id ? 'page' : undefined}
      onClick=${(e) => onNavClick(e, it.id, it.href)} aria-label=${it.label}>
      <span class="bn-icon">
        ${it.id === 'profile' && u ? html`<${Avatar} user=${u} size=${26} link=${false} ring=${active === 'profile'}/>` : html`<${Icon} name=${it.icon} size=${24} stroke=${active === it.id ? 2.4 : 2} filled=${active === it.id && ['home', 'bell'].includes(it.icon)}/>`}
        ${it.badge ? html`<span class="badge">${it.badge > 99 ? '99+' : it.badge}</span>` : null}
      </span>
      <span class="bn-label">${it.label}</span>
    </a>`)}
  </nav>`;
}

export function Fab() {
  const route = useRoute();
  const sec = navSection(route.path);
  const u = me();
  if (!u) return null;
  const p = route.path;
  if (/\/(write|edit|manage)$/.test(p) || p.startsWith('/settings') || p.startsWith('/chats') || p.startsWith('/notifications') || p.startsWith('/explore') || p.startsWith('/bookmarks') || p === '/write' || p.startsWith('/boards/new')) return null;
  if (/^\/b\/[^/]+\/\d+$/.test(p) || p.startsWith('/post/')) return null;
  if (sec === 'games') return null; // games and parties have their own buttons where it would sit
  const thread = sec === 'threads';
  return html`<button class="fab" onClick=${() => (thread ? writeThread() : openCompose())} aria-label=${thread ? 'Write thread' : 'New post'}>
    <${Icon} name=${thread ? 'edit' : 'feather'} size=${24}/>
  </button>`;
}

export function DrawerContent({ layerId }) {
  const u = me();
  const others = sessionAccounts().filter((a) => a.id !== u?.id);
  const here = navSection(route().path);
  const link = (href, icon, label, id) => html`<a href=${href} class=${cx('drawer-link', here === id && 'active')} aria-current=${here === id ? 'page' : undefined}><${Icon} name=${icon} size=${22}/><span>${label}</span></a>`;
  const dark = isDark();
  return html`<div class="drawer-inner">
    ${u ? html`<div class="drawer-head">
      <div class="drawer-head-row">
        <a href=${'u/' + u.handle}><${Avatar} user=${u} size=${48} link=${false}/></a>
        <div class="drawer-accounts">
          ${others.map((a) => html`<button class="drawer-mini" onClick=${() => { switchAccount(a.id); closeLayer(layerId); toast(tt('Switched to @{handle}', { handle: a.handle }), { icon: 'userCheck' }); }} aria-label=${tt('Switch to @{handle}', { handle: a.handle })}><${Avatar} user=${a} size=${30} link=${false}/></button>`)}
        </div>
      </div>
      <a class="drawer-name" href=${'u/' + u.handle}><${UserName} user=${u} handle=${false} link=${false}/></a>
      <div class="muted">${raw('@' + u.handle)}</div>
    </div>` : html`<div class="drawer-head"><${Wordmark} size=${34}/><div class="drawer-name">Welcome!</div><div class="muted">Join to post, vote and make it yours.</div></div>`}
    <div class="drawer-links">
      ${u ? link('u/' + u.handle, 'user', 'Profile', 'profile') : null}
      ${u ? link('bookmarks', 'bookmark', 'Bookmarks', 'bookmarks') : null}
      ${link('settings', 'settings', 'Settings', 'settings')}
      ${isStaff() ? link('team', 'shield', 'Admin team', 'team') : null}
      <button class="drawer-link" onClick=${() => { toggleDark(); closeLayer(layerId); }}>
        <${Icon} name=${dark ? 'sun' : 'moon'} size=${22}/><span>${dark ? 'Light mode' : 'Dark mode'}</span></button>
    </div>
    <div class="drawer-foot">
      ${u ? html`
        ${REMOTE ? null : html`<a href="login?add=1" class="drawer-link small"><${Icon} name="userPlus" size=${20}/><span>Add account</span></a>`}
        <button class="drawer-link small" onClick=${() => { closeLayer(layerId); setTimeout(() => { logout(); toast('Logged out', { icon: 'logout' }); navigate('./', { replace: true }); }, 50); }}><${Icon} name="logout" size=${20}/><span>Log out</span></button>`
        : html`<a href="signup" class="btn btn-primary btn-block">Sign up</a><a href="login" class="btn btn-outline btn-block">Log in</a>`}
    </div>
  </div>`;
}

// Desktop side cards for the threads section: what a board is about, or
// your boards and the popular ones.
function BoardAboutCard({ b }) {
  const u = me();
  const subbed = !!(u && b.subscribers[u.id]);
  const owner = b.ownerId ? getUser(b.ownerId) : null;
  const toggle = () => withAuth(() => {
    const on = toggleSubscribe(b.id);
    toast(on ? tt('Subscribed to {name}', { name: b.name }) : tt('Unsubscribed from {name}', { name: b.name }), { icon: 'bell' });
  }, 'subscribe to boards');
  return html`<section class="card rail-card rail-about" style=${{ '--board': b.color }}>
    <h2 class="card-title"><${Pic} item=${b} size=${22}/> ${raw('b/' + b.slug)}</h2>
    ${b.description ? html`<p class="rail-about-desc">${raw(b.description)}</p>` : null}
    <div class="rail-about-stats">
      <div><strong>${compact(subscriberCount(b))}</strong><span>Subscribers</span></div>
      <div><strong>${compact(boardThreadCount(b))}</strong><span>Threads</span></div>
    </div>
    <div class="rail-about-rows">
      <span><${Icon} name="crown" size=${14}/> ${owner ? html`<a class="link" href=${'u/' + owner.handle}>${raw(owner.name)}</a>` : 'Official'}</span>
      ${b.createdAt ? html`<span><${Icon} name="calendar" size=${14}/> ${tt('Since {date}', { date: monthYear(b.createdAt) })}</span>` : null}
    </div>
    ${b.categories.length ? html`<div class="rail-about-flairs">${b.categories.map((c) => html`<a href=${`b/${b.slug}?cat=${c.id}`}><${CategoryChip} cat=${c} small/></a>`)}</div>` : null}
    <button class=${cx('btn btn-sm btn-block', subbed ? 'btn-outline' : 'btn-primary')} onClick=${toggle}>${subbed ? 'Subscribed' : 'Subscribe'}</button>
  </section>`;
}

function BoardListCard({ title, icon, boards, more }) {
  if (!boards.length) return null;
  return html`<section class="card rail-card">
    <h2 class="card-title"><${Icon} name=${icon} size=${18}/> ${title}</h2>
    ${boards.map((b) => html`<a class="rail-board" href=${'b/' + b.slug}>
      <${Pic} item=${b} size=${30}/>
      <span class="rail-board-text"><span class="rail-board-name">${raw(b.name)}</span><span class="muted">${tt(subscriberCount(b) === 1 ? '{n} subscriber' : '{n} subscribers', { n: compact(subscriberCount(b)) })}</span></span>
    </a>`)}
    ${more ? html`<a class="card-more" href=${more}>See all boards</a>` : null}
  </section>`;
}

export function Rail() {
  const route = useRoute();
  const [q, setQ] = useState('');
  const tags = allTags().slice(0, 6);
  const who = suggestedUsers(3);
  const onExplore = route.path.startsWith('/explore');
  const inThreads = navSection(route.path) === 'threads';
  const onDirectory = route.path === '/threads' && route.query.tab === 'boards';
  const boardSlug = route.path.match(/^\/b\/([^/]+)/)?.[1];
  const board = boardSlug ? boardBySlug(decodeURIComponent(boardSlug)) : null;
  const u = me();
  const allBoards = inThreads && !board && !onDirectory ? Object.values(state.db.boards) : [];
  const yours = u ? allBoards.filter((b) => b.subscribers[u.id] || b.ownerId === u.id).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 8) : [];
  const popular = allBoards.filter((b) => !yours.includes(b)).sort((a, b) => subscriberCount(b) - subscriberCount(a)).slice(0, 5);
  return html`<aside class="rail">
    <div class="rail-inner">
      ${onExplore ? null : html`<form class="rail-search" role="search" onSubmit=${(e) => { e.preventDefault(); if (q.trim()) navigate('explore?q=' + encodeURIComponent(q.trim())); }}>
        <${Icon} name="search" size=${18}/>
        <input class="input" type="search" placeholder="Search Anarchytext" value=${q} onInput=${(e) => setQ(e.currentTarget.value)} aria-label="Search"/>
      </form>`}
      ${board ? html`<${BoardAboutCard} b=${board}/>` : null}
      <${BoardListCard} title="Your boards" icon="bookmark" boards=${yours} more=${null}/>
      <${BoardListCard} title="Popular boards" icon="trophy" boards=${popular} more="threads?tab=boards"/>
      ${tags.length && !onExplore && !inThreads ? html`<section class="card rail-card">
        <h2 class="card-title"><${Icon} name="hash" size=${18}/> Trending</h2>
        ${tags.map(([t, n], i) => html`<a class="trend" href=${'explore?q=' + encodeURIComponent('#' + t)}>
          <span class="trend-rank">${i + 1} · Trending</span><span class="trend-tag">${raw('#' + t)}</span><span class="trend-count">${tt(n === 1 ? '{n} post' : '{n} posts', { n })}</span></a>`)}
      </section>` : null}
      ${who.length && !onExplore && !inThreads ? html`<section class="card rail-card">
        <h2 class="card-title"><${Icon} name="sparkle" size=${18}/> Who to follow</h2>
        ${who.map((u) => html`<div class="rail-user">
          <${Avatar} user=${u} size=${40}/>
          <div class="rail-user-text"><${UserName} user=${u} handle=${false}/><span class="muted">${raw('@' + u.handle)}</span></div>
          <${FollowButton} user=${u} small/>
        </div>`)}
        <a class="card-more" href="explore?tab=people">Show more</a>
      </section>` : null}
      <footer class="rail-foot">
        <span>Made with care · ${new Date().getFullYear()}</span>
      </footer>
    </div>
  </aside>`;
}
