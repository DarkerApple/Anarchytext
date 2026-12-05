// The Watch Party player that stays with you around the site. On the party
// page it sits in the page's player spot; anywhere else it floats in a corner
// (drag it to another corner). It's the same player all along, so nothing
// restarts as you move between pages. On computers it can also pop out into
// the browser's own picture-in-picture window, which stays on top of other
// tabs and apps.
import { html, raw, t, h, render, useState, useEffect, useLayoutEffect, useRef } from '../lib.js';
import { Icon } from '../icons.js';
import { cx } from './common.js';
import { PartyStage } from './PartyPlayer.js';
import { usePartyRoom, memberOf } from '../party.js';
import { useDock, undockParty, setPipWindow } from '../partyDock.js';
import { errorToast } from '../ui.js';
import { useRoute, navigate } from '../router.js';

const CORNER_KEY = 'anarchytext.partyDockCorner';
const loadCorner = () => { try { const c = localStorage.getItem(CORNER_KEY); return ['tl', 'tr', 'bl', 'br'].includes(c) ? c : 'br'; } catch { return 'br'; } };

export function PartyDock() {
  const { id, slot, pip } = useDock();
  const route = useRoute();
  if (!id) return null;
  return html`<${DockedParty} key=${id} id=${id} slot=${slot} pip=${pip} onPage=${route.path === '/games/watch/' + id}/>`;
}

// ------------------------------------------------------- picture-in-picture ---
// Chrome and Edge can show any part of a page in an always-on-top window
// (Document Picture-in-Picture). The party player moves there: a fresh player
// in that window, kept in step like any other, while the page's one stands aside.
export const canPopOut = () => typeof window !== 'undefined' && 'documentPictureInPicture' in window;

let opening = false;
export async function popOut(id) {
  const open = window.documentPictureInPicture?.window;
  if (open) { try { open.focus(); } catch { /* fine */ } return; }
  if (opening) return;
  opening = true;
  try {
    const win = await window.documentPictureInPicture.requestWindow({ width: 480, height: 270 });
    const doc = win.document;
    // Same look: the page's styles, theme and language.
    for (const a of document.documentElement.attributes) doc.documentElement.setAttribute(a.name, a.value);
    for (const n of document.querySelectorAll('link[rel="stylesheet"], style')) {
      const c = n.cloneNode(true);
      if (n.tagName === 'LINK') c.href = n.href;
      doc.head.appendChild(c);
    }
    doc.title = document.title;
    doc.body.className = 'pip-body';
    const root = doc.createElement('div');
    doc.body.appendChild(root);
    win.addEventListener('pagehide', () => { render(null, root); setPipWindow(null); }, { once: true });
    render(h(PipPlayer, { id, win }), root);
    setPipWindow(win);
  } finally { opening = false; }
}

function PipPlayer({ id, win }) {
  const room = usePartyRoom(id);
  const d = room.data;
  // Left the party, or it ended: nothing to show.
  useEffect(() => { if (d === null || d?.party.endedAt || (d && !memberOf(d))) win.close(); }, [d, d && memberOf(d)]);
  if (!d || !memberOf(d)) return html`<div class="pip-root"></div>`;
  const back = () => {
    try { window.focus(); } catch { /* the browser decides */ }
    navigate('games/watch/' + id);
    win.close();
  };
  return html`<div class="pip-root"><${PartyStage} room=${room} mini pip onExpand=${back}/></div>`;
}

function DockedParty({ id, slot, pip, onPage }) {
  const room = usePartyRoom(id);
  const d = room.data;
  const box = useRef(null);
  const [place, setPlace] = useState(null); // where the slot is on the page
  const [corner, setCorner] = useState(loadCorner);
  const [drag, setDrag] = useState(null);

  // Not in the party any more (left, removed, or it ended): stop.
  useEffect(() => {
    if (d === null || d?.party.endedAt || (d && !memberOf(d))) undockParty(id);
  }, [d, d && memberOf(d)]);

  // Chrome can pop the player out by itself when you switch to another tab.
  useEffect(() => {
    if (!canPopOut() || !navigator.mediaSession) return undefined;
    try { navigator.mediaSession.setActionHandler('enterpictureinpicture', () => { popOut(id).catch(() => {}); }); } catch { return undefined; }
    return () => { try { navigator.mediaSession.setActionHandler('enterpictureinpicture', null); } catch { /* not supported */ } };
  }, [id]);
  const onPopOut = canPopOut() ? () => popOut(id).catch(errorToast) : null;

  // On the party page: follow the slot, and make the slot as tall as the player.
  const inline = onPage && !!slot;
  useLayoutEffect(() => {
    if (!inline) { setPlace(null); return undefined; }
    const measure = () => {
      const r = slot.getBoundingClientRect();
      const next = { left: r.left + window.scrollX, top: r.top + window.scrollY, width: r.width };
      setPlace((p) => (p && p.left === next.left && p.top === next.top && p.width === next.width ? p : next));
      const h = box.current?.offsetHeight;
      if (h && slot.style.height !== h + 'px') slot.style.height = h + 'px';
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(slot);
    if (box.current) ro.observe(box.current);
    ro.observe(document.body);
    window.addEventListener('resize', measure);
    const timer = setInterval(measure, 300);
    return () => { ro.disconnect(); window.removeEventListener('resize', measure); clearInterval(timer); };
  }, [inline, slot]);

  if (!d || !memberOf(d) || d.party.endedAt) return null;
  // On the party page but its spot isn't there yet: keep playing, out of sight.
  const hidden = onPage && !place;
  const mini = !onPage;
  // Popped out: the window plays it. The page keeps a note where the player was.
  if (pip) {
    if (mini) return null;
    return html`<div class=${cx('party-dock', 'inline', hidden && 'hidden')} ref=${box} style=${place ? { left: place.left + 'px', top: place.top + 'px', width: place.width + 'px' } : null}>
      <div class="party-popped">
        <${Icon} name="pip" size=${28}/>
        <strong>${t('Playing in a pop-out window')}</strong>
        <span class="small-text">${t('It stays on top while you use other tabs and apps.')}</span>
        <button type="button" class="btn btn-outline btn-sm" onClick=${() => { try { pip.close(); } catch { /* already closed */ } }}>${t('Bring it back')}</button>
      </div>
    </div>`;
  }

  const startDrag = (e) => {
    if (e.button || e.target.closest('button, a, input')) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const r = box.current.getBoundingClientRect();
    setDrag({ dx: e.clientX - r.left, dy: e.clientY - r.top, x: r.left, y: r.top, w: r.width, h: r.height, moved: false });
  };
  const moveDrag = (e) => { if (drag) setDrag({ ...drag, x: e.clientX - drag.dx, y: e.clientY - drag.dy, moved: true }); };
  const endDrag = () => {
    if (!drag) return;
    if (drag.moved) {
      const cx = drag.x + drag.w / 2, cy = drag.y + drag.h / 2;
      const c = (cy < window.innerHeight / 2 ? 't' : 'b') + (cx < window.innerWidth / 2 ? 'l' : 'r');
      setCorner(c);
      try { localStorage.setItem(CORNER_KEY, c); } catch { /* private window */ }
    }
    setDrag(null);
  };

  const style = mini
    ? (drag ? { left: drag.x + 'px', top: drag.y + 'px', right: 'auto', bottom: 'auto', transition: 'none' } : null)
    : place ? { left: place.left + 'px', top: place.top + 'px', width: place.width + 'px' } : null;
  return html`<div class=${cx('party-dock', mini ? 'mini corner-' + corner : 'inline', hidden && 'hidden', drag && 'dragging')} ref=${box} style=${style}
    onPointerDown=${mini ? startDrag : undefined} onPointerMove=${mini ? moveDrag : undefined} onPointerUp=${mini ? endDrag : undefined} onPointerCancel=${mini ? endDrag : undefined}>
    <${PartyStage} room=${room} mini=${mini} onPopOut=${onPopOut}
      onExpand=${() => navigate('games/watch/' + id)}
      onClose=${() => undockParty(id)}/>
  </div>`;
}
