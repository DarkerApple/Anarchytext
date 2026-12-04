// Badges: designed and handed out by the Owner and Elder Moderators, shown
// on people's profiles.
import { html, raw, t, tx, useState } from '../lib.js';
import { Icon } from '../icons.js';
import { cx, Field, Time, Avatar } from './common.js';
import {
  getUser, getBadge, allBadges, badgesOf, hasBadge, badgeHolders, canGiveBadges, giveBadge, takeBadge,
  createBadge, updateBadge, deleteBadge, badgeEmoji, BADGE_COLORS, BADGE_NAME_LIMIT, BADGE_DESC_LIMIT,
} from '../store.js';
import { openModal, openMenu, closeLayer, toast, errorToast, confirmDialog } from '../ui.js';

function ColorPicker({ value, onChange, choices }) {
  return html`<div class="swatches">
    ${choices.map((c) => html`<button type="button" class=${cx('swatch', value === c && 'on')} style=${{ background: c }} onClick=${() => onChange(c)} aria-label=${t('Color {c}', { c })}></button>`)}
    <label class="swatch custom" title="Custom color" style=${{ background: choices.includes(value) ? undefined : value }}>
      <input type="color" value=${value} onInput=${(e) => onChange(e.currentTarget.value)} aria-label="Custom color"/>
      ${choices.includes(value) ? html`<${Icon} name="plus" size=${14}/>` : null}
    </label>
  </div>`;
}

const SUGGESTED = ['🏆', '⭐', '👑', '💎', '🔥', '💖', '🎨', '🎮', '📚', '💡', '🤝', '🐣', '🌙', '🎉', '🍀', '🛠️'];

export function BadgePill({ badge, onClick, small = false }) {
  if (!badge) return null;
  const inner = html`<span class="badge-emoji" aria-hidden="true">${raw(badge.emoji)}</span><span class="badge-name">${raw(badge.name)}</span>`;
  const style = { '--badge': badge.color };
  return onClick
    ? html`<button type="button" class=${cx('badge-pill', small && 'small')} style=${style} onClick=${onClick}>${inner}</button>`
    : html`<span class=${cx('badge-pill', small && 'small')} style=${style}>${inner}</span>`;
}

// The badges row on a profile.
export function ProfileBadges({ user }) {
  const list = badgesOf(user);
  if (!list.length) return null;
  return html`<div class="profile-awards" aria-label="Badges">
    ${list.map((a) => html`<${BadgePill} key=${a.id} badge=${a.badge}
      onClick=${() => openModal(BadgeSheet, { userId: user.id, badgeId: a.id }, { size: 'xs', label: 'Badge' })}/>`)}
  </div>`;
}

// What a badge is, who gave it and when.
function BadgeSheet({ userId, badgeId, layerId }) {
  const user = getUser(userId);
  const award = user && badgesOf(user).find((a) => a.id === badgeId);
  if (!award) return html`<div class="badge-sheet"><p class="muted">This badge was taken away.</p>
    <button class="btn btn-outline btn-block" onClick=${() => closeLayer(layerId)}>Close</button></div>`;
  const b = award.badge;
  const giver = award.by ? getUser(award.by) : null;
  const take = async () => {
    const hv = { handle: user.handle, badge: b.name };
    if (!(await confirmDialog({ title: t('Take “{badge}” from @{handle}?', hv), confirm: 'Take away', danger: true }))) return;
    try { takeBadge(user.id, b.id); closeLayer(layerId); toast(t('Took “{badge}” from @{handle}', hv), { icon: 'award' }); } catch (e) { errorToast(e); }
  };
  return html`<div class="badge-sheet">
    <span class="badge-big" style=${{ '--badge': b.color }} aria-hidden="true">${raw(b.emoji)}</span>
    <h2>${raw(b.name)}</h2>
    ${b.description ? html`<p class="badge-desc">${raw(b.description)}</p>` : null}
    <p class="muted small-text"><span>${giver ? tx('Given by {name}', { name: html`<a class="link" href=${'u/' + giver.handle}><strong>${raw('@' + giver.handle)}</strong></a>` }) : t('Given by the admin team')}</span> · <${Time} ts=${award.at}/></p>
    <div class="stack-sm">
      ${canGiveBadges() ? html`<button class="btn btn-danger-outline btn-block" onClick=${take}><${Icon} name="trash" size=${16}/> Take this badge away</button>` : null}
      <button class="btn btn-outline btn-block" onClick=${() => closeLayer(layerId)}>Close</button>
    </div>
  </div>`;
}

// Profile menu item for the Owner and Elder Moderators.
export function badgeMenuItems(user) {
  if (!user || !canGiveBadges()) return [];
  return [{ label: t('Badges for @{handle}…', { handle: user.handle }), icon: 'award', onClick: () => openGiveBadges(user.id) }];
}

export const openGiveBadges = (userId) => openModal(GiveBadgeDialog, { userId }, { size: 'sm', label: 'Badges' });

// Tap a badge to give it, tap again to take it back.
function GiveBadgeDialog({ userId, layerId }) {
  const user = getUser(userId);
  const badges = allBadges();
  const [creating, setCreating] = useState(!badges.length);
  if (!user) return null;
  const hv = { handle: user.handle };
  const toggle = (b) => {
    try {
      if (hasBadge(user, b.id)) { takeBadge(user.id, b.id); toast(t('Took “{badge}” from @{handle}', { ...hv, badge: b.name }), { icon: 'award' }); }
      else { giveBadge(user.id, b.id); toast(t('Gave @{handle} “{badge}”', { ...hv, badge: b.name }), { icon: 'award' }); }
    } catch (e) { errorToast(e); }
  };
  return html`<div class="badge-dialog">
    <h2>${t('Badges for @{handle}', hv)}</h2>
    <p class="muted small-text">${t('Tap a badge to give it to @{handle}, or tap again to take it back. Badges show on their profile.', hv)}</p>
    ${badges.length ? html`<div class="badge-picks" role="group" aria-label="Badges">
      ${badges.map((b) => { const on = hasBadge(user, b.id); return html`<button type="button" key=${b.id} class=${cx('badge-pick', on && 'on')} aria-pressed=${on} style=${{ '--badge': b.color }} onClick=${() => toggle(b)}>
        <span class="badge-pick-emoji" aria-hidden="true">${raw(b.emoji)}</span>
        <span class="badge-pick-text"><strong>${raw(b.name)}</strong>${b.description ? html`<span class="muted small-text">${raw(b.description)}</span>` : null}</span>
        <span class="badge-pick-state">${on ? html`<${Icon} name="check" size=${18}/>` : html`<${Icon} name="plus" size=${18}/>`}</span>
      </button>`; })}
    </div>` : null}
    ${creating
      ? html`<${BadgeForm} onDone=${() => setCreating(false)} onCancel=${badges.length ? () => setCreating(false) : null}/>`
      : html`<button type="button" class="btn btn-soft btn-block" onClick=${() => setCreating(true)}><${Icon} name="plus" size=${16}/> New badge</button>`}
    <div class="mod-actions">
      <a class="btn btn-ghost" href="team">All badges</a>
      <button type="button" class="btn btn-primary" onClick=${() => closeLayer(layerId)}>Done</button>
    </div>
  </div>`;
}

// Create or edit a badge.
export function BadgeForm({ badge = null, onDone, onCancel }) {
  const [emoji, setEmoji] = useState(badge?.emoji || '🏆');
  const [name, setName] = useState(badge?.name || '');
  const [color, setColor] = useState(badge?.color || BADGE_COLORS[3]);
  const [description, setDescription] = useState(badge?.description || '');
  const [error, setError] = useState(null);
  const submit = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setError(null);
    try {
      const fields = { emoji, name, color, description };
      const b = badge ? (updateBadge(badge.id, fields), getBadge(badge.id)) : createBadge(fields);
      toast(badge ? 'Badge saved' : t('Made the “{badge}” badge', { badge: b.name }), { icon: 'award' });
      onDone && onDone(b);
    } catch (err) { setError(err.message || String(err)); }
  };
  const preview = { emoji: badgeEmoji(emoji) || '?', name: name.trim() || t('Badge name'), color };
  return html`<form class="badge-form" onSubmit=${submit}>
    <h3>${badge ? 'Edit badge' : 'New badge'}</h3>
    <div class="badge-form-top">
      <label class="badge-emoji-input" style=${{ '--badge': color }}>
        <span class="sr-only">Emoji</span>
        <input value=${emoji} maxLength="16" autocomplete="off" aria-label="Emoji" onInput=${(e) => setEmoji(e.currentTarget.value)} onBlur=${() => setEmoji(badgeEmoji(emoji))}/>
      </label>
      <${Field} label="Name" count=${name.length} max=${BADGE_NAME_LIMIT}>
        <input class="input" value=${name} maxLength=${BADGE_NAME_LIMIT} placeholder="e.g. Helping Hand" onInput=${(e) => setName(e.currentTarget.value)}/>
      </${Field}>
    </div>
    <div class="emoji-suggest" aria-label="Suggested emoji">
      ${SUGGESTED.map((x) => html`<button type="button" class=${cx('emoji-choice', badgeEmoji(emoji) === x && 'on')} onClick=${() => setEmoji(x)}>${raw(x)}</button>`)}
    </div>
    <span class="field-label">Color</span>
    <${ColorPicker} value=${color} onChange=${setColor} choices=${BADGE_COLORS}/>
    <${Field} label="What it’s for (optional)" count=${description.length} max=${BADGE_DESC_LIMIT}>
      <input class="input" value=${description} maxLength=${BADGE_DESC_LIMIT} placeholder="Shown when someone taps the badge" onInput=${(e) => setDescription(e.currentTarget.value)}/>
    </${Field}>
    <div class="badge-preview"><span class="muted small-text">Preview</span><${BadgePill} badge=${preview}/></div>
    ${error ? html`<span class="field-error" role="alert">${error}</span>` : null}
    <div class="mod-actions">
      ${onCancel ? html`<button type="button" class="btn btn-ghost" onClick=${onCancel}>Cancel</button>` : null}
      <button class="btn btn-primary" disabled=${!name.trim() || !badgeEmoji(emoji)}>${badge ? 'Save' : 'Create badge'}</button>
    </div>
  </form>`;
}

function EditBadgeDialog({ badgeId, layerId }) {
  const b = getBadge(badgeId);
  if (!b) return null;
  return html`<${BadgeForm} badge=${b} onDone=${() => closeLayer(layerId)} onCancel=${() => closeLayer(layerId)}/>`;
}

function NewBadgeDialog({ layerId }) {
  return html`<${BadgeForm} onDone=${() => closeLayer(layerId)} onCancel=${() => closeLayer(layerId)}/>`;
}

// The badges section of the admin team page: every badge and who has it.
export function BadgeCatalog() {
  const badges = allBadges();
  const admin = canGiveBadges();
  const manage = (e, b) => openMenu(e.currentTarget, [
    { label: 'Edit badge', icon: 'edit', onClick: () => openModal(EditBadgeDialog, { badgeId: b.id }, { size: 'sm', label: 'Edit badge' }) },
    { label: 'Delete badge', icon: 'trash', danger: true, onClick: async () => {
      const n = badgeHolders(b.id).length;
      if (await confirmDialog({
        title: t('Delete “{badge}”?', { badge: b.name }),
        body: n ? t(n === 1 ? 'It will be taken from the {n} person who has it.' : 'It will be taken from the {n} people who have it.', { n }) : 'No one has it yet.',
        confirm: 'Delete', danger: true,
      })) {
        try { deleteBadge(b.id); toast('Badge deleted', { icon: 'trash' }); } catch (err) { errorToast(err); }
      }
    } },
  ]);
  return html`<section class="card" id="badges">
    <div class="section-head pad-x">
      <h2 class="card-title"><${Icon} name="award" size=${18}/> Badges</h2>
      ${admin ? html`<button class="btn btn-soft btn-sm" onClick=${() => openModal(NewBadgeDialog, {}, { size: 'sm', label: 'New badge' })}><${Icon} name="plus" size=${15}/> New badge</button>` : null}
    </div>
    <p class="muted small-text pad-x">${admin ? 'Give badges from someone’s profile: open the ⋯ menu and choose Badges.' : 'The Owner and Elder Moderators hand these out. They show on people’s profiles.'}</p>
    ${badges.length ? html`<ul class="badge-catalog">${badges.map((b) => {
      const holders = badgeHolders(b.id);
      return html`<li key=${b.id}>
        <span class="badge-big sm" style=${{ '--badge': b.color }} aria-hidden="true">${raw(b.emoji)}</span>
        <div class="badge-cat-main">
          <strong>${raw(b.name)}</strong>
          ${b.description ? html`<span class="muted small-text">${raw(b.description)}</span>` : null}
          <span class="badge-holders">
            ${holders.slice(0, 6).map((u) => html`<${Avatar} key=${u.id} user=${u} size=${22}/>`)}
            <span class="muted small-text">${t(holders.length === 1 ? '{n} person' : '{n} people', { n: holders.length })}</span>
          </span>
        </div>
        ${admin ? html`<button class="icon-btn" aria-label="Manage" title="Manage" onClick=${(e) => manage(e, b)}><${Icon} name="more" size=${18}/></button>` : null}
      </li>`;
    })}</ul>` : html`<p class="muted small-text pad-x pad-b">${admin ? 'No badges yet. Make the first one!' : 'No badges yet.'}</p>`}
  </section>`;
}
