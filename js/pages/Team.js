// The admin team: who's on it, what each role can do, and (for the team)
// tools to add people, review bans and read the moderation log.
import { html, raw, t, tx, useState, useEffect } from '../lib.js';
import { Icon } from '../icons.js';
import { PageHeader, UserRow, RoleBadge, banLabel, Time, cx } from '../components/common.js';
import { moderationItems, changeRole } from '../components/Moderation.js';
import { BadgeCatalog } from '../components/Badges.js';
import {
  state, ROLES, teamMembers, isStaff, canModerate, assignableRoles, isBanned, userByHandle, modLog, unbanUser, getUser,
} from '../store.js';
import { openMenu, toast, errorToast } from '../ui.js';
import { useTitle } from './util.js';

const ROLE_INFO = {
  owner: 'Runs the site. Appoints Elder Moderators and Moderators, and has the final say.',
  elder: 'Manages every board, appoints Moderators, and moderates everyone below them.',
  moderator: 'Keeps things friendly: removes posts, threads and comments, bans people and wipes spam accounts.',
};

const LOG_TEXT = {
  delete_post: '{actor} deleted a post by {target}',
  delete_thread: '{actor} deleted a thread by {target}',
  delete_comment: '{actor} deleted a comment by {target}',
  ban: '{actor} banned {target}',
  unban: '{actor} unbanned {target}',
  wipe: '{actor} wiped {target}',
  set_role: '{actor} changed the role of {target}',
  give_badge: '{actor} gave {target} a badge',
  take_badge: '{actor} took a badge from {target}',
};
const LOG_ICON = { ban: 'ban', unban: 'userCheck', set_role: 'shield', give_badge: 'award', take_badge: 'award' };

const BAN_SPANS = { '1h': '1 hour', '24h': '1 day', '72h': '3 days', '168h': '7 days', '720h': '30 days' };

function who(id, handle) {
  const u = id ? getUser(id) : null;
  const h = u ? u.handle : handle || '?';
  return u ? html`<a class="link" href=${'u/' + h}><strong>${raw('@' + h)}</strong></a>` : html`<strong>${raw('@' + h)}</strong>`;
}

function logDetail(e) {
  if (e.action === 'set_role') return ROLES[e.detail] ? t(ROLES[e.detail].label) : t('Member');
  if (e.action === 'ban') {
    const [len, ...rest] = e.detail.split(' · ');
    const span = len === 'forever' ? t('Forever') : BAN_SPANS[len] ? t(BAN_SPANS[len]) : len;
    return [span, ...rest].join(' · ');
  }
  return e.detail;
}

function AddMember({ onDone }) {
  const roles = assignableRoles();
  const [handle, setHandle] = useState('');
  const [role, setRole] = useState(roles[roles.length - 1] || 'moderator');
  const [error, setError] = useState(null);
  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    const u = userByHandle(handle.trim().replace(/^@/, '').toLowerCase());
    if (!u) { setError(t('No one has the handle @{handle}', { handle: handle.trim().replace(/^@/, '') })); return; }
    if (u.role === role) { setError(t('@{handle} is already {role}', { handle: u.handle, role: t(ROLES[role].label) })); return; }
    if (!canModerate(u)) { setError(t('You can only moderate people ranked below you')); return; }
    await changeRole(u, role);
    if (u.role === role) { setHandle(''); onDone && onDone(); }
  };
  return html`<form class="card pad team-add" onSubmit=${submit}>
    <h2 class="card-title"><${Icon} name="userPlus" size=${18}/> Add to the team</h2>
    <div class="team-add-row">
      <div class="input-prefix"><span>@</span><input class="input" value=${handle} placeholder="handle" autocapitalize="none" spellcheck="false" aria-label="Handle" onInput=${(e) => setHandle(e.currentTarget.value)}/></div>
      <select class="select" value=${role} onChange=${(e) => setRole(e.currentTarget.value)} aria-label="Role">
        ${roles.map((r) => html`<option value=${r}>${ROLES[r].label}</option>`)}
      </select>
      <button class="btn btn-primary" disabled=${!handle.trim()}>Add</button>
    </div>
    ${error ? html`<span class="field-error" role="alert">${error}</span>` : html`<span class="field-hint">You can give roles below your own. They can be changed or removed any time.</span>`}
  </form>`;
}

export function TeamPage() {
  useTitle('Admin team');
  const staff = isStaff();
  const members = teamMembers();
  const banned = staff ? Object.values(state.db.users).filter(isBanned) : [];
  const [log, setLog] = useState(null);
  const [tick, setTick] = useState(0);
  // Re-read the log whenever the team, a role or a ban changes.
  const sig = members.map((m) => m.id + m.role).join() + '|' + banned.map((b) => b.id + b.bannedUntil).join();
  useEffect(() => {
    if (!staff) return;
    let live = true;
    modLog().then((l) => { if (live) setLog(l); }).catch(() => { if (live) setLog([]); });
    return () => { live = false; };
  }, [staff, sig, tick]);

  const manage = (e, u) => openMenu(e.currentTarget, moderationItems(u).filter((i) => !i.divider));

  return html`<div class="team-page">
    <${PageHeader} title="Admin team"/>
    <div class="settings-body stack">
      <section class="card pad">
        <div class="role-list">
          ${Object.entries(ROLES).map(([id, r]) => html`<div class="role-row">
            <span class=${cx('role-icon', 'role-' + id)}><${Icon} name=${r.icon} size=${18}/></span>
            <div><strong>${r.label}</strong><p class="muted small-text">${ROLE_INFO[id]}</p></div>
          </div>`)}
        </div>
        <p class="field-hint">Everyone on the team can post in Announcements, and can only act on people ranked below them.</p>
      </section>

      <section class="card">
        <h2 class="card-title pad-x">Members</h2>
        <div class="list">${members.map((m) => html`<${UserRow} key=${m.id} user=${m}
          sub=${html`<div class="team-sub"><${RoleBadge} user=${m}/>${staff && isBanned(m) ? html`<span class="ban-pill">${banLabel(m)}</span>` : null}</div>`}
          action=${canModerate(m) ? html`<button class="icon-btn" aria-label="Manage" title="Manage" onClick=${(e) => manage(e, m)}><${Icon} name="more" size=${18}/></button>` : null}/>`)}
        </div>
      </section>

      ${staff && assignableRoles().length ? html`<${AddMember} onDone=${() => setTick((x) => x + 1)}/>` : null}

      <${BadgeCatalog}/>

      ${staff ? html`<section class="card">
        <h2 class="card-title pad-x">Banned accounts</h2>
        ${banned.length ? html`<div class="list">${banned.map((b) => html`<${UserRow} key=${b.id} user=${b}
          sub=${html`<div class="team-sub"><span class="ban-pill">${banLabel(b)}</span>${b.banReason ? html`<span class="muted small-text">${raw(b.banReason)}</span>` : null}</div>`}
          action=${canModerate(b) ? html`<button class="btn btn-outline btn-sm" onClick=${() => { try { unbanUser(b.id); toast(t('Unbanned @{handle}', { handle: b.handle }), { icon: 'userCheck' }); } catch (err) { errorToast(err); } }}>Unban</button>` : null}/>`)}</div>`
          : html`<p class="muted small-text pad-x pad-b">No one is banned right now.</p>`}
      </section>` : null}

      ${staff ? html`<section class="card">
        <div class="section-head pad-x"><h2 class="card-title">Moderation log</h2><button class="link-btn small-text" onClick=${() => setTick((x) => x + 1)}>Refresh</button></div>
        ${log === null ? html`<div class="center pad"><span class="spinner small"></span></div>`
          : log.length ? html`<ul class="mod-log">${log.map((e) => html`<li key=${e.id}>
            <span class=${cx('mod-log-icon', e.action)}><${Icon} name=${LOG_ICON[e.action] || 'trash'} size=${15}/></span>
            <div><p>${tx(LOG_TEXT[e.action] || '{actor} · {target}', { actor: who(e.actor, e.actorHandle), target: who(e.target, e.targetHandle) })}</p>
              <p class="muted small-text">${e.detail ? html`<span>${raw(logDetail(e))}</span> · ` : null}<${Time} ts=${e.at}/></p></div>
          </li>`)}</ul>`
            : html`<p class="muted small-text pad-x pad-b">Nothing yet. Bans, role changes, wipes and removed content show up here.</p>`}
      </section>` : null}
    </div>
  </div>`;
}
