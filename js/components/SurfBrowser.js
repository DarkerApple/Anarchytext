// The article a Wander room is on. It sits in a sandboxed frame (no
// scripts) in the site's colours; only links to other articles can be
// clicked, and only by the person whose turn it is. Everyone else follows
// their scrolling, unless they scroll on their own.
import { html, raw, t, tx, useState, useEffect, useRef } from '../lib.js';
import { Icon } from '../icons.js';
import { Spinner, cx } from './common.js';
import { toast } from '../ui.js';
import { getUser } from '../store.js';
import { isDriver, racing } from '../surf.js';
import { linkTitle, sameArticle, articleUrl } from '../wiki.js';

const at = (u) => (u ? '@' + u.handle : t('Someone'));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// The frame's page: the article, styled with the site's colours.
function articleDoc(page) {
  const css = getComputedStyle(document.documentElement);
  const v = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
  const c = { text: v('--text', '#1f1f23'), text2: v('--text-2', '#666'), bg: v('--surface', '#fff'), sunken: v('--sunken', '#f2f2f4'), border: v('--border', '#e4e4e7'), link: v('--accent-text', v('--accent', '#2563eb')) };
  return `<!doctype html><html lang="${esc(page.wiki)}"><head><meta charset="utf-8"><base href="https://${esc(page.wiki)}.wikipedia.org/">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
html{color-scheme:${document.documentElement.dataset.scheme === 'dark' ? 'dark' : 'light'}}
body{margin:0;padding:18px 20px 60px;font:15.5px/1.6 ${css.getPropertyValue('--font') || 'system-ui,sans-serif'};color:${c.text};background:${c.bg};overflow-wrap:anywhere}
h1.title{font-size:1.7em;line-height:1.2;margin:0 0 14px;font-weight:800}
h2,h3,h4{line-height:1.3;margin:1.3em 0 .4em}h2{font-size:1.3em;border-bottom:1px solid ${c.border};padding-bottom:4px}
a{color:${c.link};text-decoration:none}a.go{cursor:pointer;font-weight:600;text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:2px}a.go:hover{text-decoration-thickness:2px}
a.dead{color:inherit;cursor:text;font-weight:inherit}
a.off.go{cursor:not-allowed}
img{max-width:100%;height:auto}
table{border-collapse:collapse;max-width:100%;font-size:.92em}td,th{border:1px solid ${c.border};padding:3px 6px;vertical-align:top}
.infobox{float:right;clear:right;width:290px;max-width:46%;margin:0 0 12px 16px;background:${c.sunken}}
.infobox td,.infobox th{border:0;border-top:1px solid ${c.border}}
figure,.thumb{margin:10px 0;max-width:100%}figcaption,.thumbcaption{font-size:.85em;color:${c.text2}}
.navbox,.vertical-navbox{font-size:.85em;margin:10px 0;width:100%}.navbox th{background:${c.sunken}}
.hatnote{font-style:italic;color:${c.text2};margin:0 0 8px}
.mw-editsection,sup.reference,.reflist,.mw-references-wrap,ol.references,.mw-empty-elt,.noprint,.metadata,.sistersitebox,.ambox,.mbox-small,.navbar,style+link{display:none!important}
@media (max-width:600px){body{padding:14px 14px 50px;font-size:15px}.infobox{float:none;width:auto;max-width:none;margin:0 0 12px}}
</style></head><body><h1 class="title">${page.displayTitle || esc(page.title)}</h1>${page.html}</body></html>`;
}

export function SurfBrowser({ room }) {
  const d = room.data;
  const page = room.page;
  const driving = isDriver(d);
  const live = racing(d);
  const driver = getUser(d.room.driverId);
  const frame = useRef(null);
  const [follow, setFollow] = useState(true);
  const current = useRef({});
  current.current = { room, page, driving, follow, driver, live };

  // A new article: everyone follows along again.
  useEffect(() => { setFollow(true); }, [page.url]);
  // Who can click changed: update which links look clickable.
  useEffect(() => { frame.current?.contentDocument?.body?.classList.toggle('mine', driving && live); markLinks(); }, [driving, live, page.status]);

  function markLinks() {
    const doc = frame.current?.contentDocument;
    const { page: pg, driving: dr, live: lv } = current.current;
    if (!doc || !pg.ns) return;
    for (const a of doc.querySelectorAll('a')) {
      const href = a.getAttribute('href') || '';
      const title = href.startsWith('#') ? null : linkTitle(href, pg.ns);
      a.classList.toggle('go', !!title && !sameArticle(title, pg.title));
      a.classList.toggle('dead', !title || sameArticle(title, pg.title));
      a.classList.toggle('off', !(dr && lv));
      if (title) a.dataset.title = title;
      a.removeAttribute('target');
    }
  }

  const applyScroll = () => {
    const { room: rm, driving: dr, follow: fo } = current.current;
    const s = rm.scroll;
    const win = frame.current?.contentWindow;
    const doc = frame.current?.contentDocument;
    if (!s || dr || !fo || !win || !doc || s.url !== rm.page.url) return;
    const max = Math.max(0, doc.documentElement.scrollHeight - win.innerHeight);
    win.scrollTo({ top: s.y * max, behavior: 'smooth' });
  };
  useEffect(applyScroll, [room.scroll?.at, follow]);

  const onLoad = () => {
    const doc = frame.current?.contentDocument;
    const win = frame.current?.contentWindow;
    if (!doc || !win) return;
    markLinks();
    doc.addEventListener('click', (e) => {
      const a = e.target?.closest?.('a');
      if (!a) return;
      e.preventDefault();
      e.stopPropagation();
      const href = a.getAttribute('href') || '';
      // A link to a spot on the same page: just scroll there.
      if (href.startsWith('#')) {
        const id = decodeURIComponent(href.slice(1));
        (doc.getElementById(id) || doc.getElementsByName(id)[0])?.scrollIntoView({ behavior: 'smooth' });
        return;
      }
      if (!a.classList.contains('go')) return;
      const { room: rm, driving: dr, live: lv, driver: who } = current.current;
      if (!lv) return;
      if (!dr) { toast(tx('It’s {who}’s turn to click', { who: raw(at(who)) }), { icon: 'globe' }); return; }
      rm.click(a.dataset.title).catch((err) => toast(err.message, { kind: 'error', icon: 'alert' }));
    }, true);
    // The clicker's scrolling, a few times a second.
    let last = 0;
    let pending = null;
    win.addEventListener('scroll', () => {
      if (!current.current.driving) return;
      const send = () => {
        last = Date.now();
        pending = null;
        const max = Math.max(1, doc.documentElement.scrollHeight - win.innerHeight);
        current.current.room.sendScroll(current.current.page.url, win.scrollY / max);
      };
      if (Date.now() - last > 150) send();
      else if (!pending) pending = setTimeout(send, 150);
    }, { passive: true });
    // Scrolling yourself stops following (until you tap Follow).
    const stop = () => { if (!current.current.driving && current.current.follow) setFollow(false); };
    win.addEventListener('wheel', stop, { passive: true });
    win.addEventListener('touchmove', stop, { passive: true });
    doc.addEventListener('keydown', (e) => { if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', ' ', 'Home', 'End'].includes(e.key)) stop(); });
    applyScroll();
  };

  let body;
  if (!d.room.pageTitle) {
    body = html`<div class="surf-empty"><${Icon} name="globe" size=${36}/><span>${t('No race yet. Start one above.')}</span></div>`;
  } else if (page.status === 'error') {
    body = html`<div class="surf-empty">
      <${Icon} name="alert" size=${32}/>
      <strong>${t(page.error || 'That article didn’t load')}</strong>
      <a class="btn btn-outline btn-sm" href=${articleUrl(d.room.wiki, d.room.pageTitle)} target="_blank" rel="noopener noreferrer"><${Icon} name="external" size=${15}/> ${t('Open it on Wikipedia')}</a>
    </div>`;
  } else if (page.status === 'done' && page.html) {
    body = html`<iframe key=${page.url} ref=${frame} class="surf-frame" title=${page.title} srcdoc=${articleDoc(page)}
      sandbox="allow-same-origin" referrerpolicy="no-referrer" onLoad=${onLoad}></iframe>`;
  } else {
    body = html`<div class="surf-empty"><${Spinner}/></div>`;
  }

  return html`<div class=${cx('surf-stage', page.status === 'loading' && 'loading')}>
    ${body}
    ${!driving && !follow && page.status === 'done' ? html`<button type="button" class="surf-follow" onClick=${() => setFollow(true)}>
      <${Icon} name="eye" size=${15}/> ${tx('Follow {who}', { who: raw(at(driver)) })}</button>` : null}
  </div>`;
}
