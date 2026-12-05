import { html, raw, t } from '../lib.js';
import { Icon } from '../icons.js';
import {
  PageHeader, Tabs, Empty, Avatar, Banner, RichText, TitlePill, Verified, FollowButton, InfiniteList, UserRow, cx, Pic,
  RoleBadge, banLabel,
} from '../components/common.js';
import { moderationItems } from '../components/Moderation.js';
import { ProfileBadges, badgeMenuItems } from '../components/Badges.js';
import { PostCard } from '../components/PostCard.js';
import { ThreadCard } from '../components/ThreadBits.js';
import { ProfileEditor } from '../components/ProfileEditor.js';
import { usePageRefresh } from '../components/PullToRefresh.js';
import { useRoute, setQuery, navigate } from '../router.js';
import {
  state, me, userByHandle, profileItems, displayTitle, followerCount, followingCount, isFollowing,
  toggleMute, toggleBlock, getPost, mediaSrc, followersOf, isHiddenFor, prefs, isStaff, isBanned, useEnsure,
} from '../store.js';
import { openModal, openMenu, toast, confirmDialog, shareLink } from '../ui.js';
import { compact, monthYear, safeUrl, prettyUrl, copyText, siteUrl } from '../utils.js';
import { themeVars, resolveTheme, loadDeviceAppearance } from '../themes.js';
import { useTitle } from './util.js';
import { messageUser } from './Chats.js';

export function accentStyle(accent) {
  if (!accent) return null;
  const { theme } = resolveTheme(loadDeviceAppearance());
  const v = themeVars(theme, accent);
  const keys = ['--accent', '--accent-hover', '--accent-text', '--accent-soft', '--accent-softer', '--on-accent'];
  return Object.fromEntries(keys.map((k) => [k, v[k]]));
}

const TABS = [{ id: 'posts', label: 'Posts' }, { id: 'replies', label: 'Replies' }, { id: 'threads', label: 'Threads' }, { id: 'media', label: 'Media' }, { id: 'likes', label: 'Likes' }];

export function ProfilePage({ handle }) {
  const route = useRoute();
  const user = userByHandle(handle);
  const u = me();
  const tab = TABS.some((t) => t.id === route.query.tab) ? route.query.tab : 'posts';
  useTitle(user ? `${user.name} (@${user.handle})` : 'Profile');
  usePageRefresh(() => null);
  useEnsure(user && tab === 'threads' && 'u:' + user.id);
  const items = user && tab !== 'threads' ? profileItems(user.id, tab) : [];

  if (!user) {
    return html`<div><${PageHeader} title="Profile" backTo="./"/>
      <${Empty} mood="sad" title="This account doesn’t exist" body="Try searching for another." action=${html`<a class="btn btn-primary" href="explore">Search</a>`}/></div>`;
  }
  const mine = u && u.id === user.id;
  const blockedByMe = u && u.blocked.includes(user.id);
  const mutedByMe = u && u.muted.includes(user.id);
  const title = displayTitle(user);
  const followsYou = u && !mine && isFollowing(user.id, u.id);
  const postCount = Object.values(state.db.posts).filter((p) => p.authorId === user.id && !p.deleted).length;
  const threads = Object.values(state.db.threads).filter((t) => t.authorId === user.id && !(prefs().nsfw === 'hide' && t.nsfw)).sort((a, b) => b.createdAt - a.createdAt);
  const site = safeUrl(user.website);

  const more = (e) => {
    const items = [
      { label: 'Copy profile link', icon: 'link', onClick: async () => { if (await copyText(siteUrl('u/' + user.handle))) toast('Link copied', { icon: 'link' }); } },
      navigator.share ? { label: 'Share profile…', icon: 'share', onClick: () => shareLink('u/' + user.handle, { title: `${user.name} (@${user.handle})`, text: user.bio || '' }) } : null,
    ];
    const badges = badgeMenuItems(user);
    if (badges.length) items.push({ divider: true }, ...badges);
    if (u && !mine) {
      const hv = { handle: user.handle };
      items.push(...moderationItems(user));
      items.push({ label: t(mutedByMe ? 'Unmute @{handle}' : 'Mute @{handle}', hv), icon: 'mute', onClick: () => { const on = toggleMute(user.id); toast(t(on ? 'Muted @{handle}' : 'Unmuted @{handle}', hv), { icon: 'mute' }); } });
      items.push({ label: t(blockedByMe ? 'Unblock @{handle}' : 'Block @{handle}', hv), icon: 'ban', danger: !blockedByMe, onClick: async () => {
        if (blockedByMe || await confirmDialog({ title: t('Block @{handle}?', hv), body: 'They won’t be able to follow you and you won’t see their content.', confirm: 'Block', danger: true })) {
          const on = toggleBlock(user.id); toast(t(on ? 'Blocked @{handle}' : 'Unblocked @{handle}', hv), { icon: 'ban' });
        }
      } });
    }
    openMenu(e.currentTarget, items.filter(Boolean));
  };

  const mediaItems = tab === 'media' ? items.flatMap((it) => (getPost(it.postId)?.media || []).map((m) => ({ m, postId: it.postId }))) : [];

  return html`<div class="profile-page" style=${accentStyle(user.accent)}>
    <${PageHeader} title=${raw(user.name)} sub=${t(postCount === 1 ? '{n} post' : '{n} posts', { n: compact(postCount) })} backTo="./"/>
    <section class="profile-head">
      <${Banner} user=${user} class="profile-banner"/>
      <div class="profile-top">
        <div class="profile-avatar"><${Avatar} user=${user} size=${112} link=${false} ring/></div>
        <div class="profile-actions">
          <button class="icon-btn outlined" onClick=${more} aria-label="More"><${Icon} name="more"/></button>
          ${mine ? html`<button class="btn btn-outline" onClick=${() => openModal(ProfileEditor, {}, { size: 'lg', full: true, label: 'Edit profile' })}>Edit profile</button>`
            : blockedByMe ? html`<button class="btn btn-danger-outline" onClick=${() => toggleBlock(user.id)}>Blocked</button>` : html`${me() && !user.blocked?.includes(me().id) ? html`<button class="icon-btn outlined" onClick=${() => messageUser(user.id)} aria-label="Message" title="Message"><${Icon} name="chat"/></button>` : null}<${FollowButton} user=${user}/>`}
        </div>
      </div>
      <div class="profile-info">
        <h2 class="profile-name">${raw(user.name)}${user.verified ? html`<${Verified}/>` : null}</h2>
        <div class="profile-handle">${raw('@' + user.handle)}${followsYou ? html`<span class="follows-you">Follows you</span>` : null}${mutedByMe ? html`<span class="follows-you">Muted</span>` : null}</div>
        ${(mine || isStaff()) && isBanned(user) ? html`<div class="ban-note"><${Icon} name="ban" size=${15}/> ${banLabel(user)}${user.banReason ? html` · ${raw(user.banReason)}` : null}</div>` : null}
        ${title || user.role ? html`<div class="profile-badges">
          <${RoleBadge} user=${user}/>
          ${title ? html`<${TitlePill} title=${title}/>` : null}
        </div>` : null}
        <${ProfileBadges} user=${user}/>
        ${user.bio ? html`<${RichText} text=${user.bio} class="profile-bio"/>` : mine ? html`<button class="link-btn muted" onClick=${() => openModal(ProfileEditor, {}, { size: 'lg', full: true, label: 'Edit profile' })}>+ Add a bio</button>` : null}
        <div class="profile-meta">
          ${user.pronouns ? html`<span><${Icon} name="user" size=${16}/> ${raw(user.pronouns)}</span>` : null}
          ${user.location ? html`<span><${Icon} name="mapPin" size=${16}/> ${raw(user.location)}</span>` : null}
          ${site ? html`<a class="link" href=${site} target="_blank" rel="noopener noreferrer nofollow"><${Icon} name="link" size=${16}/> ${raw(prettyUrl(user.website))}</a>` : null}
          <span><${Icon} name="calendar" size=${16}/> ${t('Joined {date}', { date: monthYear(user.createdAt) })}</span>
        </div>
        <div class="profile-follow">
          <a href=${'u/' + user.handle + '/following'}><strong>${compact(followingCount(user.id))}</strong> Following</a>
          <a href=${'u/' + user.handle + '/followers'}><strong>${compact(followerCount(user.id))}</strong> Followers</a>
        </div>
      </div>
    </section>
    <${Tabs} tabs=${TABS} active=${tab} onChange=${(t) => setQuery({ tab: t === 'posts' ? '' : t })} sticky/>
    ${blockedByMe ? html`<${Empty} title=${t('You blocked @{handle}', { handle: user.handle })} body="Unblock them to see their posts." action=${html`<button class="btn btn-outline" onClick=${() => toggleBlock(user.id)}>Unblock</button>`}/>`
      : tab === 'threads' ? (threads.length ? html`<div class="tcards">${threads.map((t) => html`<${ThreadCard} key=${t.id} t=${t} showBoard/>`)}</div>` : html`<${Empty} title="No threads yet" body=${mine ? 'Start one in any board.' : t('@{handle} hasn’t started any threads.', { handle: user.handle })} action=${mine ? html`<a class="btn btn-primary" href="write">Write a thread</a>` : null}/>`)
      : tab === 'media' ? (mediaItems.length ? html`<div class="media-wall">${mediaItems.map((x) => { const m = mediaSrc(x.m); return m ? html`<a class="media-tile" href=${'post/' + x.postId}><img src=${m.src} alt="" loading="lazy"/></a>` : null; })}</div>` : html`<${Empty} title="No media yet"/>`)
      : html`<${InfiniteList} items=${items} cacheKey=${'profile-' + user.id + tab}
          render=${(it) => html`<${PostCard} key=${it.key} postId=${it.postId} repostBy=${it.repostBy} pinned=${it.pinned} showMuted=${getPost(it.postId)?.authorId === user.id}/>`}
          empty=${html`<${Empty} title=${tab === 'likes' ? 'No likes yet' : tab === 'replies' ? 'No replies yet' : 'No posts yet'}
            body=${mine ? (tab === 'likes' ? 'Tap the heart on posts you love.' : 'Say hello to everyone!') : null}/>`}/>`}
  </div>`;
}

export function FollowListPage({ handle, which }) {
  const user = userByHandle(handle);
  useTitle(user ? `${t(which === 'followers' ? 'Followers' : 'Following')} · @${user.handle}` : 'People');
  if (!user) return html`<div><${PageHeader} title="People" backTo="./"/><${Empty} mood="sad" title="This account doesn’t exist"/></div>`;
  const ids = which === 'followers' ? followersOf(user.id) : Object.keys(user.following || {});
  const people = ids.map((id) => state.db.users[id]).filter(Boolean).sort((a, b) => followerCount(b.id) - followerCount(a.id));
  const extra = which === 'followers' ? (user.baseFollowers || 0) : 0;
  return html`<div>
    <${PageHeader} title=${raw(user.name)} sub=${raw('@' + user.handle)} backTo=${'u/' + user.handle}>
      <${Tabs} tabs=${[{ id: 'followers', label: 'Followers' }, { id: 'following', label: 'Following' }]} active=${which}
        onChange=${(t) => navigate(`u/${user.handle}/${t}`, { replace: true })}/>
    </${PageHeader}>
    ${people.length ? html`<div class="list">${people.map((p) => html`<${UserRow} key=${p.id} user=${p}/>`)}</div>` : null}
    ${extra ? html`<p class="muted center small-text pad">${t('+ {n} more from before you joined', { n: compact(extra) })}</p>` : null}
    ${!people.length && !extra ? html`<${Empty} title=${which === 'followers' ? 'No followers yet' : 'Not following anyone yet'}/>` : null}
  </div>`;
}
