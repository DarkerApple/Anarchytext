// The Watch Party player that stays with you around the site. On the party
// page it sits in the page's player spot; anywhere else it floats in a corner
// (drag it to another corner). It's the same player all along, so nothing
// restarts as you move between pages.
import { html, raw, t, useState, useEffect, useLayoutEffect, useRef } from '../lib.js';
import { cx } from './common.js';
import { PartyStage } from './PartyPlayer.js';
import { usePartyRoom, memberOf } from '../party.js';
import { useDock, undockParty } from '../partyDock.js';
import { useRoute, navigate } from '../router.js';

const CORNER_KEY = 'anarchytext.partyDockCorner';
const loadCorner = () => { try { const c = localStorage.getItem(CORNER_KEY); return ['tl', 'tr', 'bl', 'br'].includes(c) ? c : 'br'; } catch { return 'br'; } };

export function PartyDock() {
  const { id, slot } = useDock();
  const route = useRoute();
  if (!id) return null;
  return html`<${DockedParty} key=${id} id=${id} slot=${slot} onPage=${route.path === '/games/watch/' + id}/>`;
}

function DockedParty({ id, slot, onPage }) {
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
    <${PartyStage} room=${room} mini=${mini}
      onExpand=${() => navigate('games/watch/' + id)}
      onClose=${() => undockParty(id)}/>
  </div>`;
}
