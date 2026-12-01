// Admin team tools: menu items, ban and wipe dialogs.
import { html, t, useState } from '../lib.js';
import { Icon } from '../icons.js';
import { cx, Field } from './common.js';
import {
  ROLES, canModerate, assignableRoles, banUser, unbanUser, wipeAccount, setTeamRole, isBanned, getUser,
} from '../store.js';
import { openModal, closeLayer, toast, errorToast, confirmDialog } from '../ui.js';

const DURATIONS = [[1, '1 hour'], [24, '1 day'], [72, '3 days'], [168, '7 days'], [720, '30 days'], [0, 'Forever']];

export async function changeRole(user, role) {
  const hv = { handle: user.handle, role: role ? t(ROLES[role].label) : '' };
  const ok = await confirmDialog(role
    ? { title: t('Make @{handle} {role}?', hv), body: 'They’ll get the powers of that role right away. You can change it any time.', confirm: 'Confirm' }
    : { title: t('Remove @{handle} from the admin team?', hv), body: 'They’ll go back to being a regular member.', confirm: 'Remove', danger: true });
  if (!ok) return;
  try {
    setTeamRole(user.id, role);
    toast(role ? t('@{handle} is now {role}', hv) : t('Removed @{handle} from the admin team', hv), { icon: 'shield' });
  } catch (e) { errorToast(e); }
}

// Items for any menu about a person: ban/unban, roles, wipe. Empty if you can't act on them.
export function moderationItems(user) {
  if (!user || !canModerate(user)) return [];
  const hv = { handle: user.handle };
  const items = [{ divider: true }];
  if (isBanned(user)) {
    items.push({ label: t('Unban @{handle}', hv), icon: 'userCheck', onClick: () => {
      try { unbanUser(user.id); toast(t('Unbanned @{handle}', hv), { icon: 'userCheck' }); } catch (e) { errorToast(e); }
    } });
  } else {
    items.push({ label: t('Ban @{handle}…', hv), icon: 'ban', danger: true, onClick: () => openModal(BanDialog, { userId: user.id }, { size: 'sm', label: 'Ban' }) });
  }
  for (const r of assignableRoles()) {
    if (user.role !== r) items.push({ label: t('Make {role}', { role: t(ROLES[r].label) }), icon: 'shield', onClick: () => changeRole(user, r) });
  }
  if (user.role) items.push({ label: 'Remove from the admin team', icon: 'user', onClick: () => changeRole(user, null) });
  items.push({ label: t('Wipe @{handle}…', hv), icon: 'trash', danger: true, onClick: () => openModal(WipeDialog, { userId: user.id }, { size: 'sm', label: 'Wipe account' }) });
  return items;
}

export function BanDialog({ userId, layerId }) {
  const user = getUser(userId);
  const [hours, setHours] = useState(24);
  const [reason, setReason] = useState('');
  if (!user) return null;
  const hv = { handle: user.handle };
  const submit = (e) => {
    e.preventDefault();
    try {
      banUser(user.id, hours, reason);
      closeLayer(layerId);
      const label = DURATIONS.find(([h]) => h === hours)[1];
      toast(hours ? t('Banned @{handle} for {time}', { ...hv, time: t(label) }) : t('Banned @{handle} forever', hv), { icon: 'ban' });
    } catch (err) { errorToast(err); }
  };
  return html`<form class="mod-dialog" onSubmit=${submit}>
    <h2>${t('Ban @{handle}', hv)}</h2>
    <p class="muted">They can still read, but can’t post, comment, vote, follow or edit their profile until the ban ends.</p>
    <span class="field-label">How long</span>
    <div class="ban-durations" role="radiogroup" aria-label="How long">
      ${DURATIONS.map(([h, l]) => html`<button type="button" role="radio" aria-checked=${hours === h} class=${cx('chip', hours === h && 'on')} onClick=${() => setHours(h)}>${l}</button>`)}
    </div>
    <${Field} label="Reason (optional)" count=${reason.length} max=${200}>
      <input class="input" value=${reason} maxLength="200" placeholder="They’ll see this while the ban lasts" onInput=${(e) => setReason(e.currentTarget.value)}/>
    </${Field}>
    <div class="mod-actions">
      <button type="button" class="btn btn-ghost" onClick=${() => closeLayer(layerId)}>Cancel</button>
      <button class="btn btn-danger"><${Icon} name="ban" size=${16}/> ${hours ? 'Ban' : 'Ban forever'}</button>
    </div>
  </form>`;
}

export function WipeDialog({ userId, layerId }) {
  const user = getUser(userId);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  if (!user) return null;
  const hv = { handle: user.handle };
  const ok = typed.trim().replace(/^@/, '').toLowerCase() === user.handle;
  const submit = async (e) => {
    e.preventDefault();
    if (!ok || busy) return;
    setBusy(true);
    try {
      await wipeAccount(user.id);
      closeLayer(layerId);
      toast(t('Wiped @{handle}', hv), { icon: 'trash' });
    } catch (err) { errorToast(err); setBusy(false); }
  };
  return html`<form class="mod-dialog" onSubmit=${submit}>
    <h2>${t('Wipe @{handle}?', hv)}</h2>
    <p class="muted">This deletes the account and everything it posted: posts, threads, comments, likes and follows. Boards and clubs it ran stay up, run by the site. This can’t be undone.</p>
    <${Field} label=${t('Type {handle} to confirm', hv)}>
      <input class="input" value=${typed} autocapitalize="none" autocomplete="off" spellcheck="false" placeholder=${user.handle} onInput=${(e) => setTyped(e.currentTarget.value)}/>
    </${Field}>
    <div class="mod-actions">
      <button type="button" class="btn btn-ghost" onClick=${() => closeLayer(layerId)}>Cancel</button>
      <button class="btn btn-danger" disabled=${!ok || busy}><${Icon} name="trash" size=${16}/> ${busy ? 'Wiping…' : 'Wipe account'}</button>
    </div>
  </form>`;
}
