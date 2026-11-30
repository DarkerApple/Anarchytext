import { html, useState, useEffect, useRef } from '../lib.js';
import { Icon } from '../icons.js';
import { layerDepth, toast } from '../ui.js';
import { reloadFromStorage } from '../store.js';
import { haptic } from '../utils.js';

// One refresh handler at a time: the page that is currently on screen.
let handler = null;
export function usePageRefresh(fn) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    const h = () => ref.current();
    handler = h;
    return () => { if (handler === h) handler = null; };
  }, []);
}

async function runRefresh() {
  await reloadFromStorage();
  const r = handler ? await handler() : null;
  return r;
}

const THRESHOLD = 72;
const MAX = 130;

export function PullToRefresh() {
  const [pull, setPull] = useState(0);
  const [phase, setPhase] = useState('idle'); // idle | pull | ready | refreshing | done
  const st = useRef({ startY: null, startX: 0, active: false, pull: 0, busy: false });

  const doRefresh = async () => {
    const s = st.current;
    if (s.busy) return;
    s.busy = true;
    setPhase('refreshing');
    setPull(56);
    const started = Date.now();
    let msg = null;
    try { msg = await runRefresh(); } catch (e) { console.warn(e); }
    const wait = Math.max(0, 650 - (Date.now() - started));
    setTimeout(() => {
      setPhase('done');
      setPull(0);
      s.busy = false;
      setTimeout(() => setPhase('idle'), 250);
      toast(typeof msg === 'string' ? msg : 'You’re all caught up', { icon: 'check', duration: 1800 });
    }, wait);
  };

  useEffect(() => {
    const onRefreshEvent = () => doRefresh();
    window.addEventListener('app:refresh', onRefreshEvent);
    const s = st.current;
    const root = document.documentElement;
    const ts = (e) => {
      if (s.busy || layerDepth() > 0 || window.scrollY > 0 || e.touches.length > 1 || root.classList.contains('scroll-locked')) { s.startY = null; return; }
      if (e.target.closest && e.target.closest('textarea,input,select,.no-ptr,.h-scroll')) { s.startY = null; return; }
      s.startY = e.touches[0].clientY; s.startX = e.touches[0].clientX; s.active = false;
    };
    const tm = (e) => {
      if (s.startY == null) return;
      const dy = e.touches[0].clientY - s.startY;
      const dx = e.touches[0].clientX - s.startX;
      if (!s.active) {
        if (dy > 8 && dy > Math.abs(dx) * 1.2 && window.scrollY <= 0) s.active = true;
        else if (dy < -4 || Math.abs(dx) > 12) { s.startY = null; return; } else return;
      }
      if (e.cancelable) e.preventDefault();
      const d = Math.min(MAX, Math.pow(Math.max(0, dy - 8), 0.82) * 1.1);
      if (s.pull < THRESHOLD && d >= THRESHOLD) haptic(10);
      s.pull = d;
      setPull(d);
      setPhase(d >= THRESHOLD ? 'ready' : 'pull');
    };
    const te = () => {
      if (s.startY == null) return;
      const was = s.active;
      s.startY = null; s.active = false;
      if (!was) return;
      if (s.pull >= THRESHOLD) doRefresh();
      else { setPull(0); setPhase('idle'); }
      s.pull = 0;
    };
    window.addEventListener('touchstart', ts, { passive: true });
    window.addEventListener('touchmove', tm, { passive: false });
    window.addEventListener('touchend', te);
    window.addEventListener('touchcancel', te);
    return () => {
      window.removeEventListener('app:refresh', onRefreshEvent);
      window.removeEventListener('touchstart', ts);
      window.removeEventListener('touchmove', tm);
      window.removeEventListener('touchend', te);
      window.removeEventListener('touchcancel', te);
    };
  }, []);

  useEffect(() => {
    document.documentElement.style.setProperty('--ptr', phase === 'idle' || phase === 'done' ? '0px' : Math.round(pull * 0.45) + 'px');
    document.documentElement.classList.toggle('ptr-active', phase === 'pull' || phase === 'ready');
  }, [pull, phase]);

  const visible = phase !== 'idle';
  const rot = Math.min(1, pull / THRESHOLD) * 270;
  return html`<div class=${'ptr ptr-' + phase} style=${{ transform: `translate(-50%, ${visible ? pull - 44 : -60}px)`, opacity: visible ? Math.min(1, pull / 40) : 0 }} aria-hidden=${!visible}>
    <div class="ptr-bubble">
      ${phase === 'refreshing' ? html`<span class="spinner small"></span>` : html`<span style=${{ transform: `rotate(${rot}deg)`, display: 'inline-flex' }}><${Icon} name="refresh" size=${20}/></span>`}
    </div>
  </div>`;
}
