import { html, raw, t, tx, useState } from '../lib.js';
import { Icon } from '../icons.js';
import {
  Avatar, UserName, RichText, Time, AnimatedCount, MediaGrid, cx, withAuth, Pic,
} from './common.js';
import {
  me, getUser, getPost, likeCount, repostCount, replyCount, hasLiked, hasReposted, isBookmarked,
  toggleLike, toggleRepost, toggleBookmark, votePoll, pollVoted, deletePost, togglePin, toggleFollow, toggleMute,
  toggleBlock, hidePost, isFollowing, visiblePost, prefs, quoteCount, canModerate,
} from '../store.js';
import { moderationItems } from './Moderation.js';
import { openMenu, openModal, toast, confirmDialog, errorToast } from '../ui.js';
import { LinkCard, firstLink, linkedPostId } from './LinkCard.js';
import { navigate, route } from '../router.js';
import { compact, copyText, siteUrl, haptic } from '../utils.js';
import { ComposeModal, EditPostModal } from './Composer.js';

export function openCompose(props = {}) {
  withAuth(() => openModal(ComposeModal, props, { size: 'md', full: true, label: 'Compose' }), 'post');
}

function isInteractive(e) {
  return e.target.closest('a,button,input,textarea,label,video,.poll,.no-nav');
}

export function PostCard({ postId, repostBy, pinned, thread = false, threadTop = false, main = false, hideActions = false, compact: cmp = false, showMuted = false }) {
  const p = getPost(postId);
  if (!p) return null;
  const author = getUser(p.authorId);
  if (p.deleted) {
    return html`<article class=${cx('post', 'post-deleted', thread && 'has-thread-line')}>
      <div class="post-side">${threadTop ? html`<span class="thread-line top"></span>` : null}<span class="avatar ghost"></span>${thread ? html`<span class="thread-line"></span>` : null}</div>
      <div class="post-main"><div class="tombstone">This post was deleted by its author.</div></div>
    </article>`;
  }
  const u = me();
  if (!main && !showMuted && u && (u.blocked.includes(p.authorId) || u.muted.includes(p.authorId))) {
    return html`<div class="post post-muted"><div class="tombstone">Post from a muted or blocked account</div></div>`;
  }
  const parent = p.replyTo ? getPost(p.replyTo) : null;
  const parentAuthor = parent ? getUser(parent.authorId) : null;
  const reposter = repostBy ? getUser(repostBy) : null;
  const sensitive = p.sensitive && prefs().nsfw !== 'show';

  const open = (e) => {
    if (main || isInteractive(e)) return;
    if (window.getSelection && String(window.getSelection()).length > 0) return;
    if (e.metaKey || e.ctrlKey) { window.open('post/' + p.id, '_blank'); return; }
    navigate('post/' + p.id);
  };

  return html`<article class=${cx('post', main && 'post-main-view', thread && 'has-thread-line', cmp && 'post-compact')}
    onClick=${open} tabindex=${main ? undefined : 0} onKeyDown=${(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) open(e); }}
    aria-label=${t('Post by {name}', { name: author?.name || '' })}>
    ${pinned || reposter ? html`<div class="post-context">
      ${pinned ? html`<span><${Icon} name="pin" size=${14}/> Pinned</span>` : null}
      ${reposter ? html`<span class="ctx-repost"><${Icon} name="repost" size=${14}/> ${reposter.id === u?.id ? t('You reposted') : tx('{name} reposted', { name: html`<a href=${'u/' + reposter.handle}>${raw(reposter.name)}</a>` })}</span>` : null}
    </div>` : null}
    <div class="post-body">
      <div class="post-side">
        ${threadTop ? html`<span class="thread-line top"></span>` : null}
        <${Avatar} user=${author} size=${main ? 48 : 42}/>
        ${thread ? html`<span class="thread-line"></span>` : null}
      </div>
      <div class="post-main">
        <div class="post-head">
          <${UserName} user=${author} handle=${!main}/>
          ${!main ? html`<span class="dot">·</span><a class="post-time" href=${'post/' + p.id}><${Time} ts=${p.createdAt}/></a>` : null}
          <button class="icon-btn post-more" onClick=${(e) => { e.stopPropagation(); postMenu(e.currentTarget, p); }} aria-label="More options"><${Icon} name="more" size=${18}/></button>
        </div>
        ${main ? html`<div class="post-handle">${raw('@' + (author?.handle || ''))}</div>` : null}
        ${parentAuthor && !thread && !threadTop ? html`<div class="replying">${tx('Replying to {handle}', { handle: html`<a href=${'u/' + parentAuthor.handle}>${raw('@' + parentAuthor.handle)}</a>` })}</div>` : null}
        <${RichText} text=${p.text} class=${main ? 'post-text big' : 'post-text'}/>
        ${p.media?.length ? html`<${MediaGrid} ids=${p.media} sensitive=${sensitive}/>` : null}
        ${p.poll ? html`<${Poll} post=${p}/>` : null}
        ${p.quoteOf ? html`<${QuoteEmbed} id=${p.quoteOf}/>` : null}
        ${linkCard(p, sensitive)}
        ${main ? html`<div class="post-meta">
          <${Time} ts=${p.createdAt} full/>${p.editedAt ? html`<span> · Edited</span>` : null}
          <span class="dot">·</span><span><strong>${compact(p.views || 0)}</strong> views</span>
        </div>
        ${likeCount(p) + repostCount(p) + quoteCount(p) > 0 ? html`<div class="post-stats">
          <span><strong>${compact(repostCount(p))}</strong> Reposts</span>
          <span><strong>${compact(quoteCount(p))}</strong> Quotes</span>
          <span><strong>${compact(likeCount(p))}</strong> Likes</span>
        </div>` : null}` : p.editedAt ? html`<div class="edited">Edited</div>` : null}
        ${hideActions ? null : html`<${PostActions} post=${p} big=${main}/>`}
      </div>
    </div>
  </article>`;
}

export function PostActions({ post: p, big }) {
  const liked = hasLiked(p);
  const reposted = hasReposted(p);
  const saved = isBookmarked('post', p.id);
  const [burst, setBurst] = useState(0);
  const like = (e) => {
    e.stopPropagation();
    withAuth(() => {
      const on = toggleLike(p.id);
      if (on) { setBurst((b) => b + 1); haptic(); }
    }, 'like posts');
  };
  const reply = (e) => { e.stopPropagation(); openCompose({ replyTo: p.id }); };
  const repost = (e) => {
    e.stopPropagation();
    const anchor = e.currentTarget;
    withAuth(() => openMenu(anchor, [
      { label: reposted ? 'Undo repost' : 'Repost', icon: 'repost', onClick: () => { const on = toggleRepost(p.id); if (on) { haptic(); toast('Reposted', { icon: 'repost' }); } } },
      { label: 'Quote', icon: 'edit', onClick: () => openCompose({ quoteOf: p.id }) },
    ], { align: 'left' }), 'repost');
  };
  const bookmark = (e) => {
    e.stopPropagation();
    withAuth(() => {
      const on = toggleBookmark('post', p.id);
      toast(on ? 'Added to bookmarks' : 'Removed from bookmarks', { icon: 'bookmark', action: on ? 'View' : null, onAction: () => navigate('bookmarks') });
    }, 'save posts');
  };
  const share = (e) => { e.stopPropagation(); sharePost(p, e.currentTarget); };
  return html`<div class=${cx('post-actions', big && 'big')} role="group" aria-label="Post actions">
    <button class="pa pa-reply" onClick=${reply} aria-label=${t('Reply ({n})', { n: replyCount(p) })} title="Reply">
      <span class="pa-icon"><${Icon} name="reply" size=${big ? 22 : 18}/></span><${AnimatedCount} value=${replyCount(p)}/>
    </button>
    <button class=${cx('pa pa-repost', reposted && 'on')} onClick=${repost} aria-label=${t('Repost ({n})', { n: repostCount(p) })} aria-pressed=${reposted} title="Repost">
      <span class="pa-icon"><${Icon} name="repost" size=${big ? 22 : 18}/></span><${AnimatedCount} value=${repostCount(p)}/>
    </button>
    <button class=${cx('pa pa-like', liked && 'on')} onClick=${like} aria-label=${t('Like ({n})', { n: likeCount(p) })} aria-pressed=${liked} title="Like">
      <span class="pa-icon" key=${'b' + burst}>${burst && liked ? html`<span class="burst"></span>` : null}<${Icon} name="heart" size=${big ? 22 : 18} filled=${liked} class=${burst && liked ? 'pop' : ''}/></span><${AnimatedCount} value=${likeCount(p)}/>
    </button>
    ${big ? null : html`<span class="pa pa-views" title="Views" aria-label=${t('{n} views', { n: p.views || 0 })}><span class="pa-icon"><${Icon} name="chart" size=${18}/></span><span class="count">${p.views ? compact(p.views) : ''}</span></span>`}
    <span class="pa-right">
      <button class=${cx('pa pa-bookmark', saved && 'on')} onClick=${bookmark} aria-label="Bookmark" aria-pressed=${saved} title="Bookmark">
        <span class="pa-icon"><${Icon} name="bookmark" size=${big ? 22 : 18} filled=${saved}/></span>
      </button>
      <button class="pa pa-share" onClick=${share} aria-label="Share" title="Share"><span class="pa-icon"><${Icon} name="share" size=${big ? 22 : 18}/></span></button>
    </span>
  </div>`;
}

async function sharePost(p, anchor) {
  const url = siteUrl('post/' + p.id);
  const author = getUser(p.authorId);
  openMenu(anchor, [
    { label: 'Copy link', icon: 'link', onClick: async () => { if (await copyText(url)) toast('Link copied', { icon: 'link' }); } },
    navigator.share ? { label: 'Share via…', icon: 'share', onClick: () => navigator.share({ title: t('{name} on Anarchytext', { name: author?.name || '' }), text: p.text.slice(0, 100), url }).catch(() => {}) } : null,
    { label: 'Copy text', icon: 'copy', onClick: async () => { if (await copyText(p.text)) toast('Text copied', { icon: 'copy' }); } },
  ].filter(Boolean));
}

function postMenu(anchor, p) {
  const u = me();
  const author = getUser(p.authorId);
  const mine = u && u.id === p.authorId;
  const items = [];
  if (mine) {
    items.push({ label: u.pinnedPost === p.id ? 'Unpin from profile' : 'Pin to profile', icon: 'pin', onClick: () => { const on = togglePin(p.id); toast(on ? 'Pinned to your profile' : 'Unpinned', { icon: 'pin' }); } });
    if (Date.now() - p.createdAt < 60 * 60 * 1000 && p.text) items.push({ label: 'Edit post', icon: 'edit', onClick: () => openModal(EditPostModal, { postId: p.id }, { size: 'md', label: 'Edit post' }) });
    items.push({ label: 'Delete', icon: 'trash', danger: true, onClick: async () => {
      if (await confirmDialog({ title: 'Delete post?', body: 'This can’t be undone and it will disappear from your profile and the timeline.', confirm: 'Delete', danger: true })) {
        try { deletePost(p.id); toast('Post deleted', { icon: 'trash' }); if (route().path === '/post/' + p.id) history.back(); } catch (e) { errorToast(e); }
      }
    } });
  } else if (u) {
    const f = isFollowing(u.id, p.authorId);
    items.push({ label: t(f ? 'Unfollow @{handle}' : 'Follow @{handle}', { handle: author.handle }), icon: f ? 'userCheck' : 'userPlus', onClick: () => toggleFollow(p.authorId) });
    items.push({ label: 'Not interested in this post', icon: 'eyeOff', onClick: () => { hidePost(p.id); toast('Got it. You’ll see less like this.', { icon: 'eyeOff' }); } });
    if (canModerate(author)) {
      items.push({ divider: true }, { label: 'Delete post (admin team)', icon: 'trash', danger: true, onClick: async () => {
        if (await confirmDialog({ title: 'Delete this post?', body: 'It will be removed for everyone. This is logged for the admin team.', confirm: 'Delete', danger: true })) {
          try { deletePost(p.id); toast('Post deleted', { icon: 'trash' }); if (route().path === '/post/' + p.id) history.back(); } catch (e) { errorToast(e); }
        }
      } });
      items.push(...moderationItems(author).filter((i) => !i.divider));
    }
    items.push({ label: t('Mute @{handle}', { handle: author.handle }), icon: 'mute', onClick: () => { toggleMute(p.authorId); toast(t('Muted @{handle}', { handle: author.handle }), { icon: 'mute', action: 'Undo', onAction: () => toggleMute(p.authorId) }); } });
    items.push({ label: t('Block @{handle}', { handle: author.handle }), icon: 'ban', danger: true, onClick: async () => {
      if (await confirmDialog({ title: t('Block @{handle}?', { handle: author.handle }), body: 'They won’t be able to follow you, and you won’t see their posts or threads.', confirm: 'Block', danger: true })) {
        toggleBlock(p.authorId); toast(t('Blocked @{handle}', { handle: author.handle }), { icon: 'ban' });
      }
    } });
  }
  items.push({ label: 'Copy link', icon: 'link', onClick: async () => { if (await copyText(siteUrl('post/' + p.id))) toast('Link copied', { icon: 'link' }); } });
  openMenu(anchor, items);
}

export function Poll({ post: p }) {
  const poll = p.poll;
  const voted = pollVoted(p);
  const ended = Date.now() > poll.endsAt;
  const show = voted || ended || (me() && me().id === p.authorId);
  const totals = poll.options.map((o) => o.votes.length + (o.base || 0));
  const total = totals.reduce((a, b) => a + b, 0);
  const max = Math.max(...totals);
  const left = poll.endsAt - Date.now();
  const leftLabel = ended ? 'Final results' : left > 86400000 ? t('{n} days left', { n: Math.ceil(left / 86400000) }) : left > 3600000 ? t('{n} hours left', { n: Math.ceil(left / 3600000) }) : t('{n} minutes left', { n: Math.max(1, Math.ceil(left / 60000)) });
  const vote = (i) => withAuth(() => { votePoll(p.id, i); haptic(); }, 'vote in polls');
  return html`<div class="poll" onClick=${(e) => e.stopPropagation()}>
    ${poll.options.map((o, i) => {
      const pct = total ? Math.round((totals[i] / total) * 100) : 0;
      const mine = me() && o.votes.includes(me().id);
      return show
        ? html`<div class=${cx('poll-result', totals[i] === max && max > 0 && 'lead')}>
            <span class="poll-bar" style=${{ width: pct + '%' }}></span>
            <span class="poll-label">${raw(o.text)}${mine ? html` <${Icon} name="check" size=${14}/>` : null}</span>
            <span class="poll-pct">${pct}%</span>
          </div>`
        : html`<button type="button" class="poll-option" onClick=${() => vote(i)}>${raw(o.text)}</button>`;
    })}
    <div class="poll-meta">${t(total === 1 ? '{n} vote' : '{n} votes', { n: compact(total) })} · ${leftLabel}</div>
  </div>`;
}

// The first link in a post gets a preview card (a linked post shows like a
// quote), unless the post already has pictures, a poll or a quote.
function linkCard(p, sensitive) {
  if (p.media?.length || p.poll || p.quoteOf) return null;
  const url = firstLink(p.text);
  if (!url) return null;
  const pid = linkedPostId(url);
  if (pid) return pid === p.id ? null : html`<${QuoteEmbed} id=${pid}/>`;
  return html`<${LinkCard} url=${url} hideImage=${sensitive}/>`;
}

export function QuoteEmbed({ id }) {
  const q = getPost(id);
  if (!q || q.deleted || !visiblePost(q)) return html`<div class="quote-embed unavailable">This post is unavailable.</div>`;
  const a = getUser(q.authorId);
  const go = (e) => { e.stopPropagation(); if (e.target.closest('a')) return; navigate('post/' + q.id); };
  return html`<div class="quote-embed" role="link" tabindex="0" onClick=${go} onKeyDown=${(e) => { if (e.key === 'Enter') go(e); }}>
    <div class="quote-head"><${Avatar} user=${a} size=${20} link=${false}/><${UserName} user=${a} link=${false}/><span class="dot">·</span><${Time} ts=${q.createdAt}/></div>
    ${q.text ? html`<div class="quote-text">${raw(q.text.length > 220 ? q.text.slice(0, 220) + '…' : q.text)}</div>` : null}
    ${q.media?.length ? html`<${MediaGrid} ids=${q.media} small interactive=${false} sensitive=${q.sensitive && prefs().nsfw !== 'show'}/>` : null}
  </div>`;
}
