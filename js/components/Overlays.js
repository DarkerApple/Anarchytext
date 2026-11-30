import { html, useEffect, useRef, useState, useLayoutEffect } from '../lib.js';
import { Icon } from '../icons.js';
import { useUI, closeLayer, dismissToast, updateLayer, ui } from '../ui.js';
import { cx, Pic } from './common.js';
import { DrawerContent } from './Layout.js';

const isMobile = () => window.matchMedia('(max-width: 699px)').matches;

function useFocusTrap(ref, active = true) {
  useEffect(() => {
    if (!active) return;
    const el = ref.current;
    if (!el) return;
    const prev = document.activeElement;
    const focusables = () => [...el.querySelectorAll('button,[href],input,select,textarea,[tabindex]:not([tabindex="-1"])')].filter((x) => !x.disabled && x.offsetParent !== null);
    if (!el.contains(document.activeElement)) {
      const auto = el.querySelector('[autofocus]');
      (auto || el).focus({ preventScroll: true });
    }
    const onKey = (e) => {
      if (e.key !== 'Tab') return;
      const f = focusables();
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    el.addEventListener('keydown', onKey);
    return () => { el.removeEventListener('keydown', onKey); if (prev && prev.focus) prev.focus({ preventScroll: true }); };
  }, [active]);
}

// Drag-down-to-dismiss for bottom sheets on touch screens.
function useSheetDrag(ref, onClose, enabled) {
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    let startY = 0, dy = 0, dragging = false, scroller = null;
    const down = (e) => {
      const t = e.touches[0];
      scroller = e.target.closest('.sheet-scroll');
      if (scroller && scroller.scrollTop > 0) return;
      if (e.target.closest('textarea,input,select,.no-drag')) return;
      startY = t.clientY; dy = 0; dragging = true;
      el.style.transition = 'none';
    };
    const move = (e) => {
      if (!dragging) return;
      dy = Math.max(0, e.touches[0].clientY - startY);
      if (dy > 4) { el.style.transform = `translateY(${dy}px)`; if (e.cancelable) e.preventDefault(); }
    };
    const up = () => {
      if (!dragging) return;
      dragging = false;
      el.style.transition = '';
      if (dy > 110) { el.style.transform = 'translateY(100%)'; onClose(); }
      else el.style.transform = '';
    };
    el.addEventListener('touchstart', down, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', up);
    el.addEventListener('touchcancel', up);
    return () => {
      el.removeEventListener('touchstart', down);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', up);
      el.removeEventListener('touchcancel', up);
    };
  }, [enabled]);
}

function ModalLayer({ layer, top }) {
  const ref = useRef();
  const sheet = layer.sheet && isMobile() && !layer.full;
  const full = layer.full && isMobile();
  useFocusTrap(ref, top);
  useSheetDrag(ref, () => closeLayer(layer.id), sheet);
  const C = layer.Component;
  return html`<div class=${cx('layer', 'modal-layer', layer.closing && 'closing')} onKeyDown=${(e) => { if (e.key === 'Escape' && top) { e.stopPropagation(); closeLayer(layer.id); } }}>
    <div class="backdrop" onClick=${() => closeLayer(layer.id)}></div>
    <div ref=${ref} class=${cx('modal', 'modal-' + layer.size, sheet && 'as-sheet', full && 'as-full')} role="dialog" aria-modal="true" aria-label=${layer.label} tabindex="-1">
      ${sheet ? html`<div class="sheet-handle" aria-hidden="true"></div>` : null}
      <div class="modal-body sheet-scroll"><${C} ...${layer.props} layerId=${layer.id}/></div>
    </div>
  </div>`;
}

function ConfirmLayer({ layer, top }) {
  const ref = useRef();
  useFocusTrap(ref, top);
  return html`<div class=${cx('layer', 'modal-layer', 'confirm-layer', layer.closing && 'closing')} onKeyDown=${(e) => { if (e.key === 'Escape') { e.stopPropagation(); layer.onAnswer(false); } }}>
    <div class="backdrop" onClick=${() => layer.onAnswer(false)}></div>
    <div ref=${ref} class="modal modal-xs confirm" role="alertdialog" aria-modal="true" aria-label=${layer.title} tabindex="-1">
      <h2>${layer.title}</h2>
      ${layer.body ? html`<p>${layer.body}</p>` : null}
      <div class="confirm-actions">
        <button class=${cx('btn btn-lg btn-block', layer.danger ? 'btn-danger' : 'btn-primary')} onClick=${() => layer.onAnswer(true)} autofocus>${layer.confirm}</button>
        <button class="btn btn-outline btn-lg btn-block" onClick=${() => layer.onAnswer(false)}>${layer.cancel}</button>
      </div>
    </div>
  </div>`;
}

function MenuLayer({ layer, top }) {
  const ref = useRef();
  const mobile = isMobile();
  const [pos, setPos] = useState(null);
  useLayoutEffect(() => {
    if (mobile || !ref.current) return;
    const m = ref.current.getBoundingClientRect();
    const r = layer.rect;
    let topPx = r.bottom + 6;
    if (topPx + m.height > window.innerHeight - 8) topPx = Math.max(8, r.top - m.height - 6);
    let left = layer.align === 'left' ? r.left : r.right - m.width;
    left = Math.max(8, Math.min(left, window.innerWidth - m.width - 8));
    setPos({ top: topPx, left });
  }, []);
  useEffect(() => {
    if (!top) return;
    const first = ref.current?.querySelector('.menu-item');
    first && first.focus({ preventScroll: true });
    const onScroll = () => { if (!mobile) closeLayer(layer.id); };
    const onResize = () => closeLayer(layer.id);
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize);
    return () => { window.removeEventListener('scroll', onScroll); window.removeEventListener('resize', onResize); };
  }, [top]);
  useSheetDrag(ref, () => closeLayer(layer.id), mobile);
  const run = (item) => {
    closeLayer(layer.id);
    // Run after the history step so new layers stack correctly.
    setTimeout(() => item.onClick && item.onClick(), 30);
  };
  const onKey = (e) => {
    const items = [...ref.current.querySelectorAll('.menu-item')];
    const i = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); closeLayer(layer.id); }
  };
  return html`<div class=${cx('layer', 'menu-layer', mobile && 'menu-sheet', layer.closing && 'closing')} onKeyDown=${onKey}>
    <div class="backdrop" onClick=${() => closeLayer(layer.id)}></div>
    <div ref=${ref} class=${cx('menu', mobile && 'as-sheet')} role="menu" style=${!mobile ? (pos ? { top: pos.top + 'px', left: pos.left + 'px' } : { visibility: 'hidden' }) : null}>
      ${mobile ? html`<div class="sheet-handle" aria-hidden="true"></div>` : null}
      ${layer.title ? html`<div class="menu-title">${layer.title}</div>` : null}
      ${layer.items.map((it) => it.divider ? html`<div class="menu-divider"></div>` : html`<button role="menuitem" class=${cx('menu-item', it.danger && 'danger')} onClick=${() => run(it)}>
        ${it.pic ? html`<${Pic} item=${it.pic} size=${20}/>` : it.emoji ? html`<span class="menu-emoji">${it.emoji}</span>` : it.icon ? html`<${Icon} name=${it.icon} size=${18}/>` : null}
        <span class="menu-label">${it.label}</span>
        ${it.checked ? html`<${Icon} name="check" size=${18} class="menu-check"/>` : null}
      </button>`)}
      ${mobile ? html`<button class="menu-item menu-cancel" onClick=${() => closeLayer(layer.id)}><span class="menu-label">Cancel</span></button>` : null}
    </div>
  </div>`;
}

function LightboxLayer({ layer, top }) {
  const [i, setI] = useState(layer.index);
  const n = layer.images.length;
  const go = (d) => setI((x) => (x + d + n) % n);
  const startX = useRef(null);
  const dx = useRef(0);
  const imgRef = useRef();
  useEffect(() => {
    if (!top) return;
    const onKey = (e) => {
      if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === 'Escape') closeLayer(layer.id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [top, n]);
  const img = layer.images[i];
  const ts = (e) => { startX.current = e.touches[0].clientX; dx.current = 0; };
  const tm = (e) => {
    if (startX.current == null || e.touches.length > 1) return;
    dx.current = e.touches[0].clientX - startX.current;
    if (imgRef.current) imgRef.current.style.transform = `translateX(${dx.current}px)`;
  };
  const te = () => {
    if (imgRef.current) imgRef.current.style.transform = '';
    if (Math.abs(dx.current) > 60 && n > 1) go(dx.current < 0 ? 1 : -1);
    startX.current = null;
  };
  return html`<div class=${cx('layer', 'lightbox', layer.closing && 'closing')} role="dialog" aria-modal="true" aria-label="Image viewer">
    <div class="lb-backdrop" onClick=${() => closeLayer(layer.id)}></div>
    <button class="lb-btn lb-close" onClick=${() => closeLayer(layer.id)} aria-label="Close"><${Icon} name="x"/></button>
    ${n > 1 ? html`<button class="lb-btn lb-prev" onClick=${() => go(-1)} aria-label="Previous image"><${Icon} name="chevronLeft"/></button>
      <button class="lb-btn lb-next" onClick=${() => go(1)} aria-label="Next image"><${Icon} name="chevronRight"/></button>
      <div class="lb-count">${i + 1} / ${n}</div>` : null}
    <img ref=${imgRef} key=${i} class="lb-img" src=${img.src} alt="" onTouchStart=${ts} onTouchMove=${tm} onTouchEnd=${te} onClick=${(e) => e.stopPropagation()}/>
  </div>`;
}

function DrawerLayer({ layer, top }) {
  const ref = useRef();
  useFocusTrap(ref, top);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let sx = 0, dx = 0, on = false;
    const s = (e) => { sx = e.touches[0].clientX; dx = 0; on = true; el.style.transition = 'none'; };
    const m = (e) => { if (!on) return; dx = Math.min(0, e.touches[0].clientX - sx); el.style.transform = `translateX(${dx}px)`; };
    const en = () => { if (!on) return; on = false; el.style.transition = ''; if (dx < -80) closeLayer(layer.id); else el.style.transform = ''; };
    el.addEventListener('touchstart', s, { passive: true });
    el.addEventListener('touchmove', m, { passive: true });
    el.addEventListener('touchend', en);
    return () => { el.removeEventListener('touchstart', s); el.removeEventListener('touchmove', m); el.removeEventListener('touchend', en); };
  }, []);
  return html`<div class=${cx('layer', 'drawer-layer', layer.closing && 'closing')} onKeyDown=${(e) => { if (e.key === 'Escape') closeLayer(layer.id); }}>
    <div class="backdrop" onClick=${() => closeLayer(layer.id)}></div>
    <nav ref=${ref} class="drawer" aria-label="Menu" tabindex="-1"><${DrawerContent} layerId=${layer.id}/></nav>
  </div>`;
}

function Toasts() {
  return html`<div class="toasts" aria-live="polite">
    ${ui.toasts.map((t) => html`<div key=${t.id} class=${cx('toast', 'toast-' + t.kind, t.leaving && 'leaving')} role=${t.kind === 'error' ? 'alert' : 'status'}>
      ${t.icon ? html`<${Icon} name=${t.icon} size=${18}/>` : null}
      <span class="toast-msg">${t.message}</span>
      ${t.action ? html`<button class="toast-action" onClick=${() => { dismissToast(t.id); t.onAction && t.onAction(); }}>${t.action}</button>` : null}
    </div>`)}
  </div>`;
}

export function Overlays() {
  useUI();
  const layers = [...ui.layers, ...ui.exiting];
  return html`<div class="overlays">
    ${layers.map((l, i) => {
      const top = i === ui.layers.length - 1 && !l.closing;
      const props = { key: l.id, layer: l, top };
      if (l.kind === 'modal') return html`<${ModalLayer} ...${props}/>`;
      if (l.kind === 'confirm') return html`<${ConfirmLayer} ...${props}/>`;
      if (l.kind === 'menu') return html`<${MenuLayer} ...${props}/>`;
      if (l.kind === 'lightbox') return html`<${LightboxLayer} ...${props}/>`;
      if (l.kind === 'drawer') return html`<${DrawerLayer} ...${props}/>`;
      return null;
    })}
    <${Toasts}/>
  </div>`;
}

export { updateLayer };
