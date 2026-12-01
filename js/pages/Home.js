import { html, t, useState, useMemo } from '../lib.js';
import { Icon } from '../icons.js';
import { PageHeader, Tabs, InfiniteList, Empty, Avatar, Mascot } from '../components/common.js';
import { PostCard } from '../components/PostCard.js';
import { Composer } from '../components/Composer.js';
import { usePageRefresh } from '../components/PullToRefresh.js';
import { useRoute, setQuery, navigate } from '../router.js';
import { me, getPost, visiblePost, forYouFeed, followingFeed, state, getUser, followingCount, isBanned } from '../store.js';
import { useTitle } from './util.js';

// Kept outside the component so the feed order survives navigating away and back.
const feedState = { seed: (Math.random() * 1e9) | 0, snapshot: Date.now() };

export function HomePage() {
  const route = useRoute();
  const u = me();
  const tab = route.query.tab === 'following' && u ? 'following' : 'foryou';
  const [, bump] = useState(0);
  useTitle('Home');

  const order = useMemo(() => {
    // Anything already in a freshly built feed isn't "new" anymore.
    feedState.snapshot = Date.now();
    return tab === 'following' ? followingFeed() : forYouFeed(feedState.seed);
  }, [tab, feedState.seed, u?.id]);

  // Fresh posts: mine show up instantly at the top, others wait behind a pill.
  const fresh = Object.values(state.db.posts).filter((p) => p.createdAt > feedState.snapshot && !p.replyTo && visiblePost(p));
  const mineNew = fresh.filter((p) => p.authorId === u?.id).sort((a, b) => b.createdAt - a.createdAt);
  const othersNew = fresh.filter((p) => p.authorId !== u?.id && (tab === 'foryou' || u?.following[p.authorId]));
  const seen = new Set(mineNew.map((p) => p.id));
  const items = [
    ...mineNew.map((p) => ({ key: p.id, postId: p.id })),
    ...order.filter((it) => !seen.has(it.postId) || it.repostBy),
  ].filter((it) => visiblePost(getPost(it.postId)));

  const refresh = () => {
    const n = othersNew.length;
    feedState.seed = (Math.random() * 1e9) | 0;
    feedState.snapshot = Date.now();
    bump((x) => x + 1);
    return n ? t(n === 1 ? '{n} new post' : '{n} new posts', { n }) : null;
  };
  usePageRefresh(refresh);

  const showNew = () => {
    refresh();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return html`<div class="home">
    <${PageHeader} title="Home" class="home-header" brand>
      ${u ? html`<${Tabs} tabs=${[{ id: 'foryou', label: 'For you' }, { id: 'following', label: 'Following' }]} active=${tab}
        onChange=${(t) => { setQuery({ tab: t === 'foryou' ? '' : t }); window.scrollTo(0, 0); }}/>` : null}
    </${PageHeader}>
    ${othersNew.length ? html`<button class="new-pill" onClick=${showNew}>
      <${Icon} name="arrowUp" size=${16}/>
      <span class="new-pill-avatars">${[...new Set(othersNew.map((p) => p.authorId))].slice(0, 3).map((id) => html`<${Avatar} user=${getUser(id)} size=${22} link=${false}/>`)}</span>
      ${t(othersNew.length === 1 ? '{n} new post' : '{n} new posts', { n: othersNew.length })}
    </button>` : null}
    ${u ? (isBanned(u) ? null : html`<div class="home-composer desktop-only"><${Composer} inline draftKey="post"/></div>`) : html`<${WelcomeCard}/>`}
    <${InfiniteList} items=${items} cacheKey=${'home-' + tab}
      render=${(it) => html`<${PostCard} key=${it.key} postId=${it.postId} repostBy=${it.repostBy}/>`}
      empty=${tab === 'following'
        ? html`<${Empty} title=${followingCount(u.id) ? 'Nothing new yet' : 'Your Following feed is empty'}
            body=${followingCount(u.id) ? 'People you follow haven’t posted recently.' : 'Follow people and their posts will show up here, newest first.'}
            action=${html`<a class="btn btn-primary" href="#/explore?tab=people">Find people</a>`}/>`
        : html`<${Empty} title="It’s quiet here" body="Be the first to post something."/>`}/>
  </div>`;
}

function WelcomeCard() {
  return html`<section class="welcome-card">
    <${Mascot} size=${72}/>
    <div>
      <h2>Welcome to Anarchytext</h2>
      <p>Short posts on Home, long talks in Threads, and clubs for your people. Make an account to join in — it takes a few seconds.</p>
      <div class="row-gap">
        <a class="btn btn-primary" href="#/signup">Create account</a>
        <a class="btn btn-outline" href="#/login">Log in</a>
      </div>
    </div>
  </section>`;
}
