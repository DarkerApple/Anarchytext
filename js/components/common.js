import { html, raw, t, tx, useState, useEffect, useRef, useLayoutEffect } from '../lib.js';
import { Icon, Wordmark } from '../icons.js';
import { Creature } from '../avatar.js';
import { BANNERS } from '../themes.js';
import { tokenize, prettyUrl, timeAgo, fullDate, compact, internalPath } from '../utils.js';
import {
  state, me, userByHandle, mediaSrc, displayTitle, isFollowing, toggleFollow, followerCount, REMOTE,
  ROLES, isBanned, BAN_FOREVER,
} from '../store.js';
import { openModal, closeLayer, openLightbox, errorToast, toast } from '../ui.js';
import { navigate, currentKey, route } from '../router.js';

export const cx = (...a) => a.filter(Boolean).join(' ');

// ------------------------------------------------------------ avatars ---
export function Avatar({ user, size = 40, link = true, ring = false, class: cls = '' }) {
  if (!user) return html`<span class=${cx('avatar', cls)} style=${{ width: size, height: size }}></span>`;
  const a = user.avatar || {};
  const src = a.type === 'img' ? mediaSrc(a.media)?.src : null;
  const inner = src
    ? html`<img src=${src} alt="" width=${size} height=${size} loading="lazy" decoding="async"/>`
    : html`<${Creature} a=${a.type === 'gen' ? a : { bg: '#eee', body: '#fff', ears: 'none', eyes: 'dot', mouth: 'smile' }} size=${size}/>`;
  const content = html`<span class=${cx('avatar', ring && 'avatar-ring', cls)} style=${{ width: size, height: size }}>${inner}</span>`;
  if (!link) return content;
  return html`<a href=${'u/' + user.handle} class="avatar-link" aria-label=${t('{name} profile', { name: user.name })} tabindex="-1">${content}</a>`;
}

// The site mascot: the logo's A wearing a gray ribbon blindfold, with the
// crossbar as its mouth. Colours follow the logo, so it flips in dark mode.
const MASCOT_MOUTH = { happy: 'M32.5 62 Q50 75 67.5 62', sad: 'M32.5 65 Q50 57 67.5 65', sleepy: 'M32.5 65.5 H67.5' };
const BAND = '#71717a', BAND_DARK = '#52525b';
const STITCH = 'stroke:#fff;stroke-opacity:.38;fill:none';
export function Mascot({ size = 96, mood = 'happy' }) {
  const mouth = MASCOT_MOUTH[mood] || MASCOT_MOUTH.happy;
  const ink = { stroke: 'var(--brand-ink, var(--surface))', fill: 'none' };
  return html`<div class=${'mascot mascot-' + mood} style=${{ width: size, height: size }} aria-hidden="true">
    <svg width=${size} height=${size} viewBox="0 0 100 100">
      <circle cx="50" cy="52" r="44" style="fill:var(--brand, var(--text))"/>
      <path d="M24 80 L50 24 L76 80" style=${ink} stroke-width="9.5" stroke-linecap="round" stroke-linejoin="round"/>
      <path d=${mouth} style=${ink} stroke-width="8.5" stroke-linecap="round"/>
      <g opacity=".9">
        <path d="M70.5 51 Q73.8 57.5 74.6 67 L77 64.6 L79.6 67.4 Q78.6 57 74 50Z" fill=${BAND_DARK}/>
        <path d="M73.6 47.6 Q79.6 46.8 85.6 50.4 L82.6 52 L84 55.6 Q78.8 51.6 73.4 50.6Z" fill=${BAND_DARK}/>
        <path d="M33.5 43 Q50 47 66.5 43 L71.5 54.5 Q50 58.5 28.5 54.5Z" fill=${BAND} stroke=${BAND} stroke-width="1.6" stroke-linejoin="round"/>
        <path d="M28.5 54.5 L33.5 43 L36.2 43.6 L31.4 55.1Z" fill=${BAND_DARK}/>
        <path d="M37.4 45.4 Q50 48.7 63 45.4" style=${STITCH} stroke-width=".8" stroke-dasharray="1.6 1.4" stroke-linecap="round"/>
        <path d="M32.6 52.7 Q50 56.4 67.6 52.7" style=${STITCH} stroke-width=".8" stroke-dasharray="1.6 1.4" stroke-linecap="round"/>
        <ellipse cx="72.3" cy="49.2" rx="3.6" ry="4.3" fill=${BAND_DARK}/>
        <path d="M70.6 47.6 Q72.3 46.6 74 47.6" style="stroke:#fff;stroke-opacity:.3;fill:none" stroke-width=".9" stroke-linecap="round"/>
      </g>
      ${mood === 'sad' ? html`<path d="M25 55.5 q-2.4 3.6 0 5.4 q2.4-1.8 0-5.4z" fill="#7cc4f5"/>` : null}
      ${mood === 'sleepy' ? html`<path class="mascot-z" d="M80 8h6l-6 6h6M89 0h4.5l-4.5 4.5h4.5" style="stroke:var(--text-2);fill:none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>` : null}
    </svg>
  </div>`;
}

export function Banner({ user, class: cls = '' }) {
  const b = user?.banner || { type: 'grad', value: 0 };
  let style = {};
  if (b.type === 'img' && mediaSrc(b.media)) style = { backgroundImage: `url("${mediaSrc(b.media).src}")` };
  else if (b.type === 'color') style = { background: b.value };
  else style = { background: BANNERS[b.value] || BANNERS[0] };
  return html`<div class=${cx('banner', cls)} style=${style}></div>`;
}

// ------------------------------------------------------------ names ---
const TITLE_CLASS = { accent: 't-accent', rose: 't-rose', peach: 't-peach', gold: 't-gold', mint: 't-mint', sky: 't-sky', grape: 't-grape', ink: 't-ink' };

export function TitlePill({ title, small }) {
  if (!title || !title.text) return null;
  return html`<span class=${cx('title-pill', TITLE_CLASS[title.color] || 't-accent', small && 'small')}>${title.text}</span>`;
}

// Admin team role: a small pill, or just the icon where space is tight.
export function RoleBadge({ user, compact = false }) {
  const r = ROLES[user?.role];
  if (!r) return null;
  return html`<span class=${cx('role-badge', 'role-' + user.role, compact && 'compact')} title=${r.label} aria-label=${r.label} role="img">
    <${Icon} name=${r.icon} size=${compact ? 11 : 12} stroke=${2.4}/>${compact ? null : html`<span>${r.label}</span>`}</span>`;
}

export function banLabel(u) {
  if (!isBanned(u)) return '';
  return u.bannedUntil >= BAN_FOREVER ? t('Banned forever') : t('Banned until {date}', { date: fullDate(u.bannedUntil) });
}

// Shown on every page while the signed-in account is banned.
export function SuspendedBanner() {
  const u = me();
  if (!isBanned(u)) return null;
  return html`<div class="suspended-banner" role="status">
    <${Icon} name="ban" size=${20}/>
    <div>
      <strong>${u.bannedUntil >= BAN_FOREVER ? t('Your account is suspended') : t('Your account is suspended until {date}', { date: fullDate(u.bannedUntil) })}</strong>
      ${u.banReason ? html`<span>${t('Reason: {reason}', { reason: u.banReason })}</span>` : null}
      <span class="muted">You can still read, but you can’t post, comment, vote or follow.</span>
    </div>
  </div>`;
}

export function Verified() {
  return html`<svg class="verified" width="16" height="16" viewBox="0 0 24 24" aria-label="Official account" role="img">
    <path style="fill:var(--accent)" d="M12 1.8l2.4 1.9 3-.3 1.1 2.9 2.7 1.4-.6 3 1.4 2.7-2.2 2.1-.3 3-3 .5-1.8 2.4-2.7-1.3-2.8 1.3-1.8-2.4-3-.5-.3-3L1.9 13.8l1.4-2.7-.6-3 2.7-1.4 1.1-2.9 3 .3z"/>
    <path d="m8 12.3 2.6 2.6L16.2 9.3" fill="none" style="stroke:var(--on-accent)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

export function UserName({ user, title = true, handle = true, link = true, class: cls = '' }) {
  if (!user) return html`<span class="muted">Unknown</span>`;
  const t = title ? displayTitle(user) : null;
  const name = html`<span class="uname-name">${raw(user.name)}</span>`;
  return html`<span class=${cx('uname', cls)}>
    ${link ? html`<a href=${'u/' + user.handle} class="uname-link">${name}</a>` : name}
    ${user.verified ? html`<${Verified}/>` : null}
    <${RoleBadge} user=${user} compact/>
    ${t ? html`<${TitlePill} title=${t} small/>` : null}
    ${handle ? html`<span class="uname-handle">${raw('@' + user.handle)}</span>` : null}
  </span>`;
}

// ------------------------------------------------------------ text ---
export function RichText({ text, class: cls = '' }) {
  if (!text) return null;
  const segs = tokenize(text);
  return html`<div class=${cx('rich', cls)} dir="auto">${segs.map((s) => {
    if (s.t === 'url') {
      const inside = internalPath(s.v);
      const label = html`${prettyUrl(s.v)}${s.v.replace(/^https?:\/\/(www\.)?/, '').length > 40 ? '…' : ''}`;
      // Links to Anarchytext open right here; other sites in a new tab.
      return inside ? html`<a href=${inside.slice(1)} class="link">${label}</a>`
        : html`<a href=${s.v} class="link" target="_blank" rel="noopener noreferrer nofollow ugc">${label}</a>`;
    }
    if (s.t === 'mention') {
      const u = userByHandle(s.v);
      return u ? html`<a href=${'u/' + u.handle} class="link">${raw('@' + s.v)}</a>` : raw('@' + s.v);
    }
    if (s.t === 'tag') return html`<a href=${'explore?q=' + encodeURIComponent('#' + s.v)} class="link">${raw('#' + s.v)}</a>`;
    return raw(s.v);
  })}</div>`;
}

export function Time({ ts, full = false }) {
  return html`<time datetime=${new Date(ts).toISOString()} title=${fullDate(ts)}>${full ? fullDate(ts) : timeAgo(ts)}</time>`;
}

export function AnimatedCount({ value, hideZero = true }) {
  const prev = useRef(value);
  const dir = value > prev.current ? 'up' : value < prev.current ? 'down' : '';
  useEffect(() => { prev.current = value; }, [value]);
  return html`<span class="count" aria-hidden="true"><span key=${value} class=${cx('count-num', dir && 'roll-' + dir)}>${hideZero && !value ? '' : compact(value)}</span></span>`;
}

// ------------------------------------------------------------ media ---
export function MediaGrid({ ids, sensitive = false, small = false, interactive = true }) {
  const [reveal, setReveal] = useState(!sensitive);
  const items = (ids || []).map((id) => ({ id, m: mediaSrc(id) })).filter((x) => x.m);
  if (!items.length) return null;
  const open = (i, e) => { e.stopPropagation(); if (!reveal) { setReveal(true); return; } openLightbox(items.map((x) => x.m), i); };
  const single = items.length === 1 ? items[0].m : null;
  const ratio = single ? Math.max(0.6, Math.min(1.9, (single.w || 4) / (single.h || 3))) : null;
  const Cell = interactive ? 'button' : 'div';
  return html`<div class=${cx('media-grid', 'n' + Math.min(items.length, 4), small && 'small', !reveal && 'is-blurred')} style=${ratio ? { aspectRatio: String(ratio) } : null}>
    ${items.slice(0, 4).map((x, i) => html`<${Cell} type=${interactive ? 'button' : undefined} class="media-cell" onClick=${interactive ? (e) => open(i, e) : undefined} aria-label=${interactive ? t('Open image {n}', { n: i + 1 }) : undefined}>
      <img src=${x.m.src} alt="" loading="lazy" decoding="async" draggable="false"/>
      ${i === 3 && items.length > 4 ? html`<span class="media-more">+${items.length - 4}</span>` : null}
    </${Cell}>`)}
    ${!reveal && interactive ? html`<button type="button" class="sensitive-cover" onClick=${(e) => { e.stopPropagation(); setReveal(true); }}>
      <${Icon} name="eyeOff" size=${22}/><strong>Sensitive content</strong><span>Tap to view</span></button>` : null}
    ${!reveal && !interactive ? html`<div class="sensitive-cover"><${Icon} name="eyeOff" size=${18}/><span>Sensitive</span></div>` : null}
  </div>`;
}

// ------------------------------------------------------------ chrome ---
export function Spinner({ size = 22 }) {
  return html`<span class="spinner" style=${{ width: size, height: size }} role="status" aria-label="Loading"></span>`;
}

export function Empty({ title, body, action, mood = 'happy', icon }) {
  const cute = document.documentElement.dataset.cute !== 'off';
  return html`<div class="empty">
    ${icon && !cute ? html`<div class="empty-icon"><${Icon} name=${icon} size=${28}/></div>` : html`<${Mascot} size=${84} mood=${mood}/>`}
    <h3>${title}</h3>
    ${body ? html`<p>${body}</p>` : null}
    ${action || null}
  </div>`;
}

export function PageHeader({ title, sub, backTo, actions, children, lead = true, class: cls = '', brand = false }) {
  const u = me();
  return html`<header class=${cx('page-header', cls)}>
    <div class="ph-row">
      ${backTo ? html`<button class="icon-btn ph-back" onClick=${() => goBack(backTo)} aria-label="Back"><${Icon} name="arrowLeft"/></button>`
        : lead ? html`<button class="ph-avatar mobile-only" onClick=${openNavDrawer} aria-label="Open menu">
            ${u ? html`<${Avatar} user=${u} size=${32} link=${false}/>` : html`<span class="icon-btn"><${Icon} name="menu"/></span>`}</button>` : null}
      <div class=${cx('ph-titles', brand && 'has-brand')}>
        ${brand ? html`<a class="ph-brand mobile-only" href="./" aria-label="Anarchytext"><${Wordmark} size=${26}/></a>` : null}
        <h1 class="ph-title">${title}</h1>
        ${sub ? html`<div class="ph-sub">${sub}</div>` : null}
      </div>
      ${actions ? html`<div class="ph-actions">${actions}</div>` : null}
    </div>
    ${children}
  </header>`;
}

let drawerOpener = () => {};
export const setDrawerOpener = (fn) => { drawerOpener = fn; };
const openNavDrawer = () => drawerOpener();

import { back } from '../router.js';
export const goBack = (fallback) => back(fallback);

export function Tabs({ tabs, active, onChange, class: cls = '', sticky = false }) {
  const ref = useRef();
  const [ind, setInd] = useState(null);
  useLayoutEffect(() => {
    const el = ref.current?.querySelector('.tab.active');
    if (el) setInd({ left: el.offsetLeft, width: el.offsetWidth });
    else setInd(null);
  }, [active, tabs.length]);
  useEffect(() => {
    const el = ref.current?.querySelector('.tab.active');
    if (el && el.scrollIntoView && ref.current.scrollWidth > ref.current.clientWidth) el.scrollIntoView({ block: 'nearest', inline: 'center' });
    const onResize = () => { const a = ref.current?.querySelector('.tab.active'); if (a) setInd({ left: a.offsetLeft, width: a.offsetWidth }); };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [active]);
  return html`<div class=${cx('tabs', sticky && 'tabs-sticky', cls)} role="tablist" ref=${ref}>
    ${tabs.map((t) => html`<button role="tab" type="button" aria-selected=${t.id === active} class=${cx('tab', t.id === active && 'active')} onClick=${() => onChange(t.id)}>
      <span>${t.label}</span>${t.badge ? html`<span class="tab-badge">${t.badge}</span>` : null}
    </button>`)}
    ${ind ? html`<span class="tab-ind" style=${{ transform: `translateX(${ind.left}px)`, width: ind.width + 'px' }}></span>` : null}
  </div>`;
}

export function Segmented({ options, value, onChange, small, label }) {
  return html`<div class=${cx('segmented', small && 'small')} role="radiogroup" aria-label=${label}>
    ${options.map((o) => html`<button type="button" role="radio" aria-checked=${o.value === value} class=${cx('seg', o.value === value && 'on')} onClick=${() => onChange(o.value)}>
      ${o.icon ? html`<${Icon} name=${o.icon} size=${16}/>` : null}<span>${o.label}</span></button>`)}
  </div>`;
}

export function Toggle({ checked, onChange, label, desc, disabled }) {
  return html`<label class=${cx('toggle-row', disabled && 'disabled')}>
    <span class="toggle-text"><span class="toggle-label">${label}</span>${desc ? html`<span class="toggle-desc">${desc}</span>` : null}</span>
    <span class="switch"><input type="checkbox" role="switch" checked=${checked} disabled=${disabled} onChange=${(e) => onChange(e.currentTarget.checked)}/><span class="switch-track"><span class="switch-thumb"></span></span></span>
  </label>`;
}

export function Field({ label, hint, error, children, count, max }) {
  return html`<label class=${cx('field', error && 'has-error')}>
    ${label ? html`<span class="field-label">${label}${max ? html`<span class=${cx('field-count', count > max && 'over')}>${count}/${max}</span>` : null}</span>` : null}
    ${children}
    ${error ? html`<span class="field-error" role="alert">${error}</span>` : hint ? html`<span class="field-hint">${hint}</span>` : null}
  </label>`;
}

export function CharRing({ count, max }) {
  const r = 9, c = 2 * Math.PI * r;
  const pct = Math.min(1, count / max);
  const left = max - count;
  const warn = left <= 20;
  if (count === 0) return html`<span class="char-ring"></span>`;
  return html`<span class=${cx('char-ring', warn && 'warn', left < 0 && 'over')} title=${t('{n} characters left', { n: left })}>
    <svg width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="12" r=${r} class="ring-bg"/><circle cx="12" cy="12" r=${r} class="ring-fg" stroke-dasharray=${c} stroke-dashoffset=${c * (1 - pct)} transform="rotate(-90 12 12)"/></svg>
    ${warn ? html`<span class="ring-num">${left}</span>` : null}
  </span>`;
}

// Auto-growing textarea.
export function AutoTextarea({ value, onInput, minRows = 2, maxHeight = 420, inputRef, ...rest }) {
  const local = useRef();
  const ref = inputRef || local;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(maxHeight, el.scrollHeight + 2) + 'px';
    el.style.overflowY = el.scrollHeight > maxHeight ? 'auto' : 'hidden';
  }, [value]);
  return html`<textarea ref=${ref} rows=${minRows} value=${value} onInput=${onInput} ...${rest}></textarea>`;
}

// Renders a growing slice of `items`, loading more as you approach the end.
const limitCache = new Map();
export function InfiniteList({ items, render, step = 20, cacheKey, empty, footer }) {
  const key = (cacheKey || '') + '|' + currentKey();
  const [limit, setLimit] = useState(() => limitCache.get(key) || step);
  const sentinel = useRef();
  useEffect(() => { limitCache.set(key, limit); }, [limit, key]);
  useEffect(() => { setLimit(limitCache.get(key) || step); }, [cacheKey]);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || limit >= items.length) return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) setLimit((l) => Math.min(items.length, l + step));
    }, { rootMargin: '900px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [limit, items.length]);
  if (!items.length) return empty || null;
  return html`<div class="list">
    ${items.slice(0, limit).map(render)}
    ${limit < items.length ? html`<div ref=${sentinel} class="list-more"><${Spinner}/></div>` : footer || html`<div class="list-end"><span></span></div>`}
  </div>`;
}

export function FollowButton({ user, small }) {
  const u = me();
  if (u && u.id === user.id) return null;
  const following = isFollowing(u?.id, user.id);
  const [hover, setHover] = useState(false);
  const onClick = (e) => {
    e.stopPropagation();
    e.preventDefault();
    setHover(false); // don't flash "Unfollow" under the cursor right after following
    withAuth(() => {
      const on = toggleFollow(user.id);
      if (on) toast(t('Following {name}', { name: user.name }), { icon: 'userCheck' });
      else toast(t('Unfollowed {name}', { name: user.name }), { icon: 'user', action: 'Undo', onAction: () => toggleFollow(user.id) });
    }, 'follow people');
  };
  return html`<button type="button" class=${cx('btn', following ? 'btn-outline' : 'btn-primary', small && 'btn-sm', following && hover && 'btn-danger-outline')}
    onClick=${onClick} onMouseEnter=${() => setHover(true)} onMouseLeave=${() => setHover(false)} aria-pressed=${following}>
    ${following ? (hover ? 'Unfollow' : 'Following') : u && isFollowing(user.id, u.id) ? 'Follow back' : 'Follow'}
  </button>`;
}

export function UserRow({ user, sub, action, onClick }) {
  if (!user) return null;
  const u = me();
  const followsYou = u && user.id !== u.id && isFollowing(user.id, u.id);
  return html`<div class="user-row" onClick=${(e) => { if (e.target.closest('a,button')) return; onClick ? onClick() : navigate('u/' + user.handle); }}>
    <${Avatar} user=${user} size=${44}/>
    <div class="user-row-main">
      <div class="user-row-top"><${UserName} user=${user} handle=${false}/></div>
      <div class="user-row-handle">${raw('@' + user.handle)}${followsYou ? html`<span class="follows-you">Follows you</span>` : null}</div>
      ${sub !== undefined ? sub : user.bio ? html`<div class="user-row-bio">${raw(user.bio)}</div>` : null}
    </div>
    ${action !== undefined ? action : html`<${FollowButton} user=${user} small/>`}
  </div>`;
}

export function CategoryChip({ cat, small, active, onClick, count }) {
  if (!cat) return null;
  const Tag = onClick ? 'button' : 'span';
  return html`<${Tag} type=${onClick ? 'button' : undefined} class=${cx('cat-chip', small && 'small', active && 'active')} style=${{ '--cat': cat.color }} onClick=${onClick}>
    <span class="cat-dot"></span>${cat.name}${count != null ? html`<span class="cat-count">${count}</span>` : null}
  </${Tag}>`;
}

// Picture for a board: preset artwork, an uploaded image, or (older
// data) an emoji on the item's color.
export function picSrc(item) {
  const v = item && item.image;
  if (!v || typeof v !== 'string') return null;
  if (v.startsWith('preset:')) return 'assets/presets/' + v.slice(7) + '.svg';
  if (v.startsWith('media:')) return mediaSrc(v.slice(6))?.src || null;
  return v;
}

export function Pic({ item, size = 40, class: cls = '', title }) {
  const src = picSrc(item);
  const style = { width: size + 'px', height: size + 'px', borderRadius: Math.max(4, Math.round(size * 0.26)) + 'px' };
  if (src) return html`<span class=${cx('pic', cls)} style=${style} title=${title}><img src=${src} alt="" loading="lazy" decoding="async" draggable="false"/></span>`;
  return html`<span class=${cx('pic pic-emoji', cls)} style=${{ ...style, background: item?.color, fontSize: Math.round(size * 0.52) + 'px' }} title=${title}>${item?.icon || '💬'}</span>`;
}


// ------------------------------------------------------------ auth gate ---
export function withAuth(fn, reason = 'do that') {
  if (me()) {
    try { return fn(); } catch (e) { errorToast(e); }
    return undefined;
  }
  openModal(AuthPrompt, { reason }, { size: 'sm', label: 'Log in required' });
  return undefined;
}

// After logging in, come back to this page.
const backHere = () => {
  const here = route().href;
  return here && here !== '/' ? '?next=' + encodeURIComponent(here) : '';
};

function AuthPrompt({ reason, layerId }) {
  return html`<div class="auth-prompt">
    <${Mascot} size=${88}/>
    <h2>Join the fun</h2>
    <p>${t(REMOTE ? 'Create an account to {reason}. It only takes a few seconds.' : 'Create an account to {reason}. It only takes a few seconds, and everything stays in this browser.', { reason: t(reason) })}</p>
    <div class="stack-sm">
      <button class="btn btn-primary btn-lg btn-block" onClick=${() => navigate('signup' + backHere())}>Create account</button>
      <button class="btn btn-outline btn-lg btn-block" onClick=${() => navigate('login' + backHere())}>Log in</button>
      <button class="btn btn-ghost btn-block" onClick=${() => closeLayer(layerId)}>Not now</button>
    </div>
  </div>`;
}

export function followerLabel(uid) {
  return compact(followerCount(uid));
}

export function useNow(ms = 60000) {
  const [, setT] = useState(0);
  useEffect(() => { const t = setInterval(() => setT((x) => x + 1), ms); return () => clearInterval(t); }, [ms]);
}

export { state };
