// The shared browser of a Web Surfing room. The page (fetched and cleaned by
// the server) sits in a sandboxed frame with scripts off; this catches clicks
// and searches in it, so when the driver follows a link the whole room goes
// along, and it mirrors the driver's scrolling for everyone else.
import { html, raw, t, tx, useState, useEffect, useRef } from '../lib.js';
import { Icon } from '../icons.js';
import { Spinner, cx } from './common.js';
import { toast } from '../ui.js';
import { getUser } from '../store.js';
import { isDriver, START_PAGES, isSearch, hostOf } from '../surf.js';

const at = (u) => (u ? '@' + u.handle : t('Someone'));

export function SurfBrowser({ room }) {
  const d = room.data;
  const page = room.page;
  const driving = isDriver(d);
  const driver = getUser(d.room.driverId);
  const frame = useRef(null);
  const [follow, setFollow] = useState(true);
  const live = useRef({});
  live.current = { room, page, driving, follow, driver };

  // A new page: everyone follows along again.
  useEffect(() => { setFollow(true); }, [page.url]);

  const applyScroll = () => {
    const { room: rm, driving: dr, follow: fo } = live.current;
    const s = rm.scroll;
    const win = frame.current?.contentWindow;
    const doc = frame.current?.contentDocument;
    if (!s || dr || !fo || !win || !doc || s.url !== rm.page.url) return;
    const max = Math.max(0, doc.documentElement.scrollHeight - win.innerHeight);
    win.scrollTo({ top: s.y * max, behavior: 'smooth' });
  };
  useEffect(applyScroll, [room.scroll?.at, follow]);

  const onLoad = () => {
    const f = frame.current;
    const doc = f?.contentDocument;
    const win = f?.contentWindow;
    if (!doc || !win) return;
    const base = () => live.current.page.finalUrl || live.current.page.url;
    const notYours = () => toast(tx('It’s {who}’s turn to drive', { who: raw(at(live.current.driver)) }), { icon: 'globe' });
    doc.addEventListener('click', (e) => {
      const a = e.target?.closest?.('a[href]');
      if (!a) return;
      e.preventDefault();
      e.stopPropagation();
      let u;
      try { u = new URL(a.getAttribute('href'), base()); } catch { return; }
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return;
      // A link to a spot on the same page: just scroll there.
      if (u.hash && u.href.split('#')[0] === String(base()).split('#')[0]) {
        const id = decodeURIComponent(u.hash.slice(1));
        (doc.getElementById(id) || doc.getElementsByName(id)[0])?.scrollIntoView({ behavior: 'smooth' });
        return;
      }
      if (!live.current.driving) { notYours(); return; }
      live.current.room.go(u.href).catch((err) => toast(err.message, { kind: 'error', icon: 'alert' }));
    }, true);
    doc.addEventListener('submit', (e) => {
      e.preventDefault();
      const form = e.target;
      if (!live.current.driving) { notYours(); return; }
      if ((form.getAttribute('method') || 'get').toLowerCase() === 'post') { toast(t('This form sends something, so it can’t be used here'), { icon: 'alert' }); return; }
      let u;
      try { u = new URL(form.getAttribute('action') || base(), base()); } catch { return; }
      const params = new URLSearchParams();
      for (const el of form.elements) {
        const type = (el.type || '').toLowerCase();
        if (!el.name || el.disabled || ['submit', 'button', 'file', 'password', 'reset', 'image'].includes(type)) continue;
        if ((type === 'checkbox' || type === 'radio') && !el.checked) continue;
        params.append(el.name, el.value);
      }
      if (e.submitter?.name) params.append(e.submitter.name, e.submitter.value || '');
      u.search = params.toString();
      u.hash = '';
      live.current.room.go(u.href).catch((err) => toast(err.message, { kind: 'error', icon: 'alert' }));
    }, true);
    // The driver's scrolling, a few times a second.
    let last = 0;
    let pending = null;
    win.addEventListener('scroll', () => {
      if (!live.current.driving) return;
      const send = () => {
        last = Date.now();
        pending = null;
        const max = Math.max(1, doc.documentElement.scrollHeight - win.innerHeight);
        live.current.room.sendScroll(live.current.page.url, win.scrollY / max);
      };
      if (Date.now() - last > 150) send();
      else if (!pending) pending = setTimeout(send, 150);
    }, { passive: true });
    // Scrolling yourself stops following the driver (until you tap Follow).
    const stop = () => { if (!live.current.driving && live.current.follow) setFollow(false); };
    win.addEventListener('wheel', stop, { passive: true });
    win.addEventListener('touchmove', stop, { passive: true });
    doc.addEventListener('keydown', (e) => { if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', ' ', 'Home', 'End'].includes(e.key)) stop(); });
    applyScroll();
  };

  let body;
  if (!d.room.pageUrl) {
    body = driving ? html`<div class="surf-start">
        <strong>${t('Where to?')}</strong>
        <span class="muted small-text">${t('Type an address or some words above, or start here:')}</span>
        <div class="surf-start-grid">${START_PAGES().map((s) => html`<button type="button" class="surf-start-btn" onClick=${() => room.go(s.url, s.label === 'Random Wikipedia article' ? '' : s.label).catch((e) => toast(e.message, { kind: 'error', icon: 'alert' }))}>
          <${Icon} name=${s.icon} size=${18}/><span>${t(s.label)}</span></button>`)}</div>
      </div>`
      : html`<div class="surf-empty"><${Icon} name="globe" size=${36}/><span>${tx('Waiting for {who} to open a page', { who: raw(at(driver)) })}</span></div>`;
  } else if (page.status === 'error') {
    body = html`<div class="surf-empty">
      <${Icon} name="alert" size=${32}/>
      <strong>${t(page.error || 'That page didn’t load')}</strong>
      ${!isSearch(page.url) ? html`<a class="btn btn-outline btn-sm" href=${page.url} target="_blank" rel="noopener noreferrer"><${Icon} name="external" size=${15}/> ${t('Open it in a new tab')}</a>` : null}
    </div>`;
  } else if (page.status === 'done' && page.html) {
    body = html`<iframe key=${page.url} ref=${frame} class="surf-frame" title=${page.title || hostOf(page.url)} srcdoc=${page.html}
      sandbox="allow-same-origin allow-forms" referrerpolicy="no-referrer" onLoad=${onLoad}></iframe>`;
  } else {
    body = html`<div class="surf-empty"><${Spinner}/></div>`;
  }

  return html`<div class=${cx('surf-stage', page.status === 'loading' && 'loading')}>
    ${body}
    ${page.status === 'loading' && page.html ? html`<div class="surf-loading"><${Spinner}/></div>` : null}
    ${!driving && !follow && page.status === 'done' ? html`<button type="button" class="surf-follow" onClick=${() => setFollow(true)}>
      <${Icon} name="eye" size=${15}/> ${tx('Follow {who}', { who: raw(at(driver)) })}</button>` : null}
  </div>`;
}
