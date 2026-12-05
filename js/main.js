import { html, render, useEffect, useState, t } from './lib.js';
import { initLanguage, onLangChange, getLang } from './i18n.js';
import { init, useStore, state, me, onError, onTitleUnlocked, setTitle, flushSave, saveAppearance } from './store.js';
import { useRoute, startRouter, navigate, route } from './router.js';
import { applyAppearance, loadDeviceAppearance, watchSystemChanges, DEFAULT_APPEARANCE } from './themes.js';
import { watchTyping } from './fontWarm.js';
import { toast, openDrawer, layerDepth } from './ui.js';
import { isTypingTarget } from './utils.js';
import { Sidebar, BottomNav, Rail, Fab, writeThread } from './components/Layout.js';
import { Overlays } from './components/Overlays.js';
import { PullToRefresh } from './components/PullToRefresh.js';
import { setDrawerOpener, Empty, PageHeader, useNow, Mascot, SuspendedBanner } from './components/common.js';
import { TeamPage } from './pages/Team.js';
import { openCompose } from './components/PostCard.js';
import { HomePage } from './pages/Home.js';
import { PostPage } from './pages/Post.js';
import { ThreadsHub, BoardPage, ThreadPage } from './pages/Threads.js';
import { WritePage } from './pages/Write.js';
import { BoardCreatePage, BoardManagePage } from './pages/Boards.js';
import { ProfilePage, FollowListPage } from './pages/Profile.js';
import { ExplorePage, NotificationsPage, BookmarksPage } from './pages/Explore.js';
import { SettingsPage } from './pages/Settings.js';
import { AuthPage } from './pages/Auth.js';
import { PartyHub, PartyRoom } from './pages/Party.js';
import { GamesHub, GameLobby, GameRoomPage, PracticePage, TablePage, isGame } from './pages/Games.js';
import { SurfHub, SurfRoom } from './pages/Surf.js';
import { ChatsPage } from './pages/Chats.js';
import { DubPage } from './pages/Dub.js';
import { DubPartyPage } from './pages/DubParty.js';
import { PartyDock } from './components/PartyDock.js';
import { VoiceDock } from './components/Voice.js';

// The page itself never zooms; only photos in the image viewer do (they
// handle pinch, double-tap and wheel themselves). The viewport tag and CSS
// cover most browsers; these cover Safari's pinch and trackpad pinch.
for (const type of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(type, (e) => e.preventDefault(), { passive: false });
document.addEventListener('touchmove', (e) => { if (e.touches.length > 1 && e.cancelable) e.preventDefault(); }, { passive: false });
window.addEventListener('wheel', (e) => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });

// Thread lists use the full width for the classic table; cards and compact
// rows leave room for the side rail (board info, your boards), like Reddit.
const tableWide = () => loadDeviceAppearance().threadView === 'table';

function matchRoute(parts) {
  const [a, b, c, d] = parts;
  switch (a) {
    case undefined: return { page: html`<${HomePage}/>` };
    case 'post': return b ? { page: html`<${PostPage} id=${b}/>` } : null;
    case 'threads': return { page: html`<${ThreadsHub}/>`, wide: tableWide() };
    case 'write': return { page: html`<${WritePage}/>`, wide: true };
    case 'boards': return b === 'new' ? { page: html`<${BoardCreatePage}/>`, wide: true } : null;
    case 'b':
      if (!b) return null;
      if (!c) return { page: html`<${BoardPage} slug=${b}/>`, wide: tableWide() };
      if (c === 'write') return { page: html`<${WritePage} slug=${b}/>`, wide: true };
      if (c === 'manage') return { page: html`<${BoardManagePage} slug=${b}/>`, wide: true };
      if (/^\d+$/.test(c) && !d) return { page: html`<${ThreadPage} slug=${b} no=${c}/>` };
      if (/^\d+$/.test(c) && d === 'edit') return { page: html`<${WritePage} slug=${b} no=${c}/>`, wide: true };
      return null;
    case 'u':
      if (!b) return null;
      if (c === 'followers' || c === 'following') return { page: html`<${FollowListPage} handle=${b} which=${c}/>` };
      return c ? null : { page: html`<${ProfilePage} handle=${b}/>` };
    case 'explore': return { page: html`<${ExplorePage}/>` };
    case 'notifications': return { page: html`<${NotificationsPage}/>` };
    case 'bookmarks': return { page: html`<${BookmarksPage}/>` };
    case 'settings': return { page: html`<${SettingsPage} section=${b}/>` };
    case 'team': return { page: html`<${TeamPage}/>` };
    case 'chats': return c ? null : { page: html`<${ChatsPage} id=${b}/>`, wide: true };
    case 'games':
      if (!b) return { page: html`<${GamesHub}/>`, wide: true };
      if (c === 'join' && !d && (b === 'watch' || b === 'surf' || isGame(b))) return { page: html`<${Invite} to=${'games/' + b}/>` };
      if (b === 'dub') return d ? null : c ? { page: html`<${DubPartyPage} key=${c} id=${c}/>`, wide: true } : { page: html`<${DubPage}/>`, wide: true };
      if (b === 'surf') {
        if (!c) return { page: html`<${SurfHub}/>` };
        return d ? null : { page: html`<${SurfRoom} key=${c} id=${c}/>`, wide: true };
      }
      if (b === 'watch') {
        if (!c) return { page: html`<${PartyHub}/>` };
        return d ? null : { page: html`<${PartyRoom} id=${c}/>`, wide: true };
      }
      if (isGame(b) && c === 'table') return d ? { page: html`<${TablePage} key=${d} game=${b} id=${d}/>`, wide: true } : null;
      if (!isGame(b) || d) return null;
      if (!c) return { page: html`<${GameLobby} game=${b}/>` };
      if (c === 'practice') return { page: html`<${PracticePage} game=${b}/>` };
      return { page: html`<${GameRoomPage} key=${c} game=${b} id=${c}/>`, wide: true }; // room for the chat beside the game
    case 'party': return { page: html`<${Redirect} to=${'games/watch' + (b && !c ? '/' + b : '')}/>` };
    case 'login': return { auth: true, page: html`<${AuthPage} mode="login"/>` };
    case 'signup': return { auth: true, page: html`<${AuthPage} mode="signup"/>` };
    default: return null;
  }
}

// Old addresses (Watch Party lived at /party): go to the new one, keeping the query.
function Redirect({ to }) {
  useEffect(() => {
    const q = route().href.split('?')[1];
    navigate(to + (q ? '?' + q : ''), { replace: true });
  }, []);
  return null;
}

// Invite links (games/chess/join?id=…) are real pages so they preview well
// when shared; here they go on to the game or party and join it.
function Invite({ to }) {
  useEffect(() => {
    const { id, table } = route().query;
    const ok = (v) => /^[\w-]{6,64}$/.test(v || '');
    navigate(ok(table) ? `${to}/table/${encodeURIComponent(table)}?join=1` : ok(id) ? `${to}/${encodeURIComponent(id)}?join=1` : to, { replace: true });
  }, []);
  return null;
}

function NotFound() {
  return html`<div><${PageHeader} title="Not found" backTo="./"/>
    <${Empty} mood="sad" title="This page wandered off" body="The link might be broken, or the page may have been removed." action=${html`<a class="btn btn-primary" href="./">Go home</a>`}/></div>`;
}

function Splash() {
  return html`<div class="splash"><${Mascot} size=${96} mood="sleepy"/><span class="spinner"></span></div>`;
}

function App() {
  useStore();
  const route = useRoute();
  useNow(60000);
  const uid = state.uid;

  // Each account carries its own look.
  useEffect(() => {
    const u = me();
    if (!u) return;
    if (u.appearance?.customized) applyAppearance(u.appearance);
    else if (loadDeviceAppearance().customized) saveAppearance(loadDeviceAppearance());
  }, [uid]);

  if (!state.ready) return html`<${Splash}/>`;
  const m = matchRoute(route.parts) || { page: html`<${NotFound}/>` };
  if (m.auth) return html`<div class="auth-root">${m.page}</div><${Overlays}/>`;
  return html`
    <a class="skip-link" href="#main" onClick=${(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>Skip to content</a>
    <div class=${'app' + (m.wide ? ' is-wide' : '')}>
      <${Sidebar}/>
      <main class="main" id="main" tabindex="-1">
        <${SuspendedBanner}/>
        <div class="page" key=${route.path}>${m.page}</div>
      </main>
      ${m.wide ? null : html`<${Rail}/>`}
    </div>
    <${PartyDock}/>
    <${VoiceDock}/>
    <${BottomNav}/>
    <${Fab}/>
    <${PullToRefresh}/>
    <${Overlays}/>`;
}

// Remounts the app when the language changes so every label is redrawn.
function Root() {
  const [lang, setLang] = useState(getLang());
  useEffect(() => onLangChange((l) => setLang(l)), []);
  return html`<${App} key=${lang}/>`;
}

// ---- keyboard shortcuts ----
let gPending = 0;
function onKey(e) {
  if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(document.activeElement) || layerDepth() > 0) return;
  const k = e.key;
  if (gPending && Date.now() - gPending < 1200) {
    gPending = 0;
    const u = me();
    const map = { h: './', t: 'threads', n: 'notifications', e: 'explore', b: 'bookmarks', s: 'settings', p: u ? 'u/' + u.handle : 'login' };
    if (map[k]) { e.preventDefault(); navigate(map[k]); }
    return;
  }
  if (k === 'g') { gPending = Date.now(); return; }
  if (k === 'n') { e.preventDefault(); openCompose(); }
  else if (k === 't') { e.preventDefault(); if (me()) writeThread(); else navigate('login'); }
  else if (k === '/') { e.preventDefault(); navigate('explore?focus=1'); }
  else if (k === '?') { e.preventDefault(); navigate('settings/shortcuts'); }
}

// ---- hide the bottom bar while scrolling down on phones ----
function watchScrollDirection() {
  let last = window.scrollY;
  let ticking = false;
  const root = document.documentElement;
  window.addEventListener('scroll', () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      const y = window.scrollY;
      const dy = y - last;
      if (Math.abs(dy) > 6) {
        root.classList.toggle('nav-hidden', dy > 0 && y > 120 && !root.classList.contains('scroll-locked'));
        last = y;
      }
      root.classList.toggle('scrolled', y > 4);
      ticking = false;
    });
  }, { passive: true });
}

async function boot() {
  const app = applyAppearance(loadDeviceAppearance());
  document.documentElement.dataset.cute = app.cute === false ? 'off' : 'on';
  watchSystemChanges(() => loadDeviceAppearance());
  watchTyping();
  startRouter();
  setDrawerOpener(() => openDrawer());
  await initLanguage();
  const root = document.getElementById('app');
  root.textContent = '';
  render(html`<${Root}/>`, root);
  onError((msg) => toast(msg, { kind: 'error', icon: 'alert' }));
  onTitleUnlocked((ti) => toast(t('Title unlocked: {name}', { name: t(ti.name) }), { icon: 'award', action: 'Wear it', onAction: () => { setTitle({ kind: 'badge', id: ti.id }); toast(t('You’re now “{name}”', { name: t(ti.name) }), { icon: 'award' }); } }));
  try {
    await init();
  } catch (e) {
    console.error(e);
    render(null, root);
    root.innerHTML = '<div class="boot-error"><h1></h1><p></p><p><button class="btn btn-primary" onclick="location.reload()"></button></p></div>';
    root.querySelector('h1').textContent = t('Can’t reach Anarchytext');
    root.querySelector('p').textContent = t('Check your internet connection and try again.');
    root.querySelector('button').textContent = t('Try again');
    return;
  }
  // Start page preference for fresh visits.
  const u = me();
  if (u && u.prefs?.startPage === 'threads' && route().path === '/') navigate('threads', { replace: true });
  window.addEventListener('keydown', onKey);
  watchScrollDirection();
  window.addEventListener('pagehide', () => flushSave());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushSave(); });
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register(new URL('sw.js', document.baseURI).href).catch(() => {});
  }
}

boot();

export { DEFAULT_APPEARANCE };
