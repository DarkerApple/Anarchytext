import { html, t, useEffect, useState } from '../lib.js';
import { PageHeader, Empty, Segmented } from '../components/common.js';
import { PostCard } from '../components/PostCard.js';
import { Composer } from '../components/Composer.js';
import { usePageRefresh } from '../components/PullToRefresh.js';
import { getPost, getIndex, getUser, likeCount, markViewed, me, visiblePost, state } from '../store.js';
import { useTitle } from './util.js';

export function PostPage({ id }) {
  const p = getPost(id);
  const author = p ? getUser(p.authorId) : null;
  const [sort, setSort] = useState('top');
  useTitle(p && author ? `${author.name}: “${(p.text || t('Post')).slice(0, 40)}”` : 'Post');
  useEffect(() => { if (p && !p.deleted) markViewed('post', id); }, [id]);
  usePageRefresh(() => null);

  if (!p) {
    return html`<div><${PageHeader} title="Post" backTo="#/"/>
      <${Empty} mood="sad" title="This post doesn’t exist" body="It may have been deleted, or the link is wrong." action=${html`<a class="btn btn-primary" href="#/">Back home</a>`}/></div>`;
  }

  // Walk up the reply chain.
  const ancestors = [];
  let cur = p.replyTo ? getPost(p.replyTo) : null;
  const guard = new Set();
  while (cur && !guard.has(cur.id) && ancestors.length < 30) {
    guard.add(cur.id);
    ancestors.unshift(cur);
    cur = cur.replyTo ? getPost(cur.replyTo) : null;
  }

  const u = me();
  const replies = (getIndex().replies[p.id] || []).map(getPost).filter((r) => r && (visiblePost(r) || (r.deleted && (getIndex().replies[r.id] || []).length)));
  replies.sort((a, b) => {
    if (sort === 'new') return b.createdAt - a.createdAt;
    if (sort === 'old') return a.createdAt - b.createdAt;
    const mine = (x) => (u && x.authorId === u.id ? 1 : 0);
    const op = (x) => (x.authorId === p.authorId ? 1 : 0);
    return mine(b) - mine(a) || op(b) - op(a) || likeCount(b) - likeCount(a) || a.createdAt - b.createdAt;
  });

  return html`<div class="post-page">
    <${PageHeader} title=${p.replyTo ? 'Reply' : 'Post'} backTo="#/"/>
    ${ancestors.map((a, i) => html`<${PostCard} key=${a.id} postId=${a.id} thread threadTop=${i > 0}/>`)}
    <${PostCard} postId=${p.id} main threadTop=${ancestors.length > 0}/>
    ${!p.deleted && u ? html`<div class="reply-composer"><${Composer} replyTo=${p.id} inline placeholder="Post your reply"/></div>` : null}
    ${replies.length > 1 ? html`<div class="reply-sort"><span class="muted">Replies</span><${Segmented} small value=${sort} onChange=${setSort}
      options=${[{ value: 'top', label: 'Top' }, { value: 'new', label: 'Newest' }, { value: 'old', label: 'Oldest' }]}/></div>` : null}
    <div class="replies">
      ${replies.map((r) => html`<${PostCard} key=${r.id} postId=${r.id}/>`)}
    </div>
    ${!replies.length && !p.deleted ? html`<div class="muted center pad-lg">No replies yet. Start the conversation!</div>` : null}
  </div>`;
}
