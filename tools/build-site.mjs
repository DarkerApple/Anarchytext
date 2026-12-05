// Builds the deployable site into a folder (default: _site).
//
// The app is a single page, but link previews (KakaoTalk, Discord, iMessage,
// Slack, X…) never run JavaScript: they read the <meta> tags of whatever page
// the link points at. So for every board, thread, post and profile this
// writes a copy of index.html at its real address (b/lounge/12/index.html)
// with its own title, description and picture. The page is still the full
// app — opening it shows the thread directly, no redirect.
//
//   node tools/build-site.mjs [outDir]
//
// Needs Node 20+ (built-in fetch). Reads only public data, with the same
// publishable key the browser uses. Set GITHUB_OUTPUT (as GitHub Actions does)
// to report whether anything changed since the last deploy.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.resolve(process.argv[2] || path.join(ROOT, '_site'));
const LIMIT = Number(process.env.SHARE_PAGE_LIMIT || 20000); // newest threads/posts that get their own page

const SKIP = new Set(['.git', '.github', '.claude', '.gitignore', 'supabase', 'tools', '_site', 'node_modules', 'server.log']);
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

// ---------------------------------------------------------------- config ---
const config = read('js/config.js');
const SUPABASE_URL = (config.match(/SUPABASE_URL\s*=\s*'([^']*)'/) || [])[1] || '';
const SUPABASE_KEY = (config.match(/SUPABASE_KEY\s*=\s*'([^']*)'/) || [])[1] || '';
const domain = fs.existsSync(path.join(ROOT, 'CNAME')) ? read('CNAME').trim() : '';
const SITE = (process.env.SITE_URL || (domain ? 'https://' + domain : '')).replace(/\/+$/, '');
const MEDIA = `${SUPABASE_URL}/storage/v1/object/public/media/`;

// ----------------------------------------------------------------- utils ---
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const SAFE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/; // slugs and handles we're willing to turn into folders
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function excerpt(text, max = 200) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  return cut.slice(0, Math.max(cut.lastIndexOf(' '), max - 20)).replace(/[\s.,;:!?-]+$/, '') + '…';
}
const ownImage = (m) => (m && typeof m.src === 'string' && m.src.startsWith(MEDIA) ? m : null);
const firstImage = (media) => (Array.isArray(media) ? media.map(ownImage).find(Boolean) : null);
const avatarImage = (a) => (a && a.type === 'img' ? ownImage(a.media) : null);
const pictureUrl = (v) => (typeof v === 'string' && v.startsWith(MEDIA) ? { src: v, w: 256, h: 256 } : null);
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

async function rest(table, query) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?${query}`, {
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, Range: `${from}-${from + 999}`, 'Range-Unit': 'items' },
    });
    if (!res.ok) throw new Error(`${table}: ${res.status} ${await res.text()}`);
    const rows = await res.json();
    out.push(...rows);
    if (rows.length < 1000 || out.length >= LIMIT) return out.slice(0, LIMIT);
  }
}

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const name of fs.readdirSync(src)) {
    if (SKIP.has(name) || name.endsWith('.md')) continue;
    const s = path.join(src, name), d = path.join(dst, name);
    if (fs.statSync(s).isDirectory()) copyDir(s, d); else fs.copyFileSync(s, d);
  }
}

// ------------------------------------------------------------- the pages ---
const shell = read('index.html');
const START = shell.indexOf('<!-- share:start');
const END = shell.indexOf('<!-- share:end -->');
if (START < 0 || END < 0) throw new Error('index.html is missing the share:start / share:end markers');
const before = shell.slice(0, START), after = shell.slice(END + '<!-- share:end -->'.length);
const DEFAULT_IMAGE = { src: (SITE || '') + '/assets/og.jpg', w: 1200, h: 630 };

// One page: the app shell with its own share tags.
function page({ route, title, description, image, type = 'website', large = false, published }) {
  const url = SITE + '/' + route.replace(/^\/+/, '');
  const img = image || DEFAULT_IMAGE;
  const big = large || img === DEFAULT_IMAGE;
  const tags = [
    `<title>${esc(title)}</title>`,
    `<meta name="description" content="${esc(description)}">`,
    `<link rel="canonical" href="${esc(url)}">`,
    `<meta property="og:site_name" content="Anarchytext">`,
    `<meta property="og:type" content="${type}">`,
    `<meta property="og:url" content="${esc(url)}">`,
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(description)}">`,
    `<meta property="og:image" content="${esc(img.src)}">`,
    img.w && img.h ? `<meta property="og:image:width" content="${img.w}">\n  <meta property="og:image:height" content="${img.h}">` : '',
    published ? `<meta property="article:published_time" content="${esc(published)}">` : '',
    `<meta name="twitter:card" content="${big ? 'summary_large_image' : 'summary'}">`,
    `<meta name="twitter:title" content="${esc(title)}">`,
    `<meta name="twitter:description" content="${esc(description)}">`,
    `<meta name="twitter:image" content="${esc(img.src)}">`,
  ].filter(Boolean).join('\n  ');
  return before + tags + after;
}

// b/lounge/12 -> b/lounge/12.html. GitHub Pages serves that at /b/lounge/12
// directly; a folder with index.html would first redirect to /b/lounge/12/.
function write(route, html) {
  const file = path.join(OUT, route + '.html');
  if (!file.startsWith(OUT + path.sep)) throw new Error('bad route ' + route);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, html);
}

// The Games pages, and the invite links people send each other
// (games/chess/join?id=…). A game itself changes every few seconds and
// lives only a short while, so an invite gets the game's own page and
// picture, and the app takes it from there.
const GAME_PAGES = {
  games: {
    title: 'Games', image: 'games',
    description: 'Popcorn, Wander, Overdub, Gambit, Zoomies, Blockade and Trio — watch, race, dub and play with people here or the computer.',
  },
  'games/watch': {
    title: 'Popcorn', image: 'watch',
    description: 'Watch YouTube and listen to music together, in sync — take turns picking, or let the party leader choose.',
    invite: ['Join my Popcorn party', 'Watch and listen together, in sync, on Anarchytext. Open the link to join.'],
  },
  'games/dub': {
    title: 'Overdub', image: 'dub',
    description: 'Dub a scene with your own voice: record every line of a Dub Mode pack, solo or passing the mic around, then watch your dub.',
  },
  'games/surf': {
    title: 'Wander', image: 'surf',
    description: 'A Wikipedia race together: get from one article to another in as few clicks as you can, taking turns, one click each.',
    invite: ['Race me through Wikipedia', 'You’re invited to a Wikipedia race on Anarchytext. Take turns clicking links to reach the goal in as few clicks as you can. Open the link to join.'],
  },
  'games/chess': {
    title: 'Gambit', image: 'chess',
    description: 'Chess, head to head. Checkmate the other king — play people here or the computer.',
    invite: ['Let’s play Gambit', 'You’re invited to a game of chess on Anarchytext. Open the link to get in line.'],
  },
  'games/runner': {
    title: 'Zoomies', image: 'runner',
    description: 'Jump, fly and flip through the same course, side by side. Whoever gets farther wins.',
    invite: ['Let’s race in Zoomies', 'You’re invited to Zoomies on Anarchytext. Open the link to get in line for the course.'],
  },
  'games/walls': {
    title: 'Blockade', image: 'walls',
    description: 'Get your pawn across first. Walls slow the other one down.',
    invite: ['Let’s play Blockade', 'You’re invited to a game of Blockade on Anarchytext. Open the link to get in line.'],
  },
  'games/tictactoe': {
    title: 'Trio', image: 'tictactoe',
    description: 'Tic-tac-toe, fast. Three in a row wins.',
    invite: ['Let’s play Trio', 'You’re invited to a game of tic-tac-toe on Anarchytext. Open the link to get in line.'],
  },
};

function writeGames() {
  for (const [route, g] of Object.entries(GAME_PAGES)) {
    const image = { src: SITE + '/assets/og/' + g.image + '.jpg', w: 1200, h: 630 };
    write(route, page({ route, title: `${g.title} · Anarchytext`, description: g.description, image, large: true }));
    if (g.invite) write(route + '/join', page({ route: route + '/join', title: g.invite[0], description: g.invite[1], image, large: true }));
  }
  // The old address of Watch Party.
  const watch = GAME_PAGES['games/watch'];
  write('party', page({ route: 'party', title: `${watch.title} · Anarchytext`, description: watch.description, image: { src: SITE + '/assets/og/watch.jpg', w: 1200, h: 630 }, large: true }));
}

async function main() {
  fs.rmSync(OUT, { recursive: true, force: true });
  copyDir(ROOT, OUT);
  // The front page and the "page not found" fallback are both the app.
  const home = page({ route: '', title: 'Anarchytext', description: 'Quick posts and board-style threads — cute, cozy and fully customizable.' });
  fs.writeFileSync(path.join(OUT, 'index.html'), home);
  fs.writeFileSync(path.join(OUT, '404.html'), home);
  // Sections get a real page too, so their links preview (and return 200).
  // (games.html next to a games/ folder is fine on GitHub Pages: /games serves
  // games.html and /games/chess serves games/chess.html.)
  const sections = { threads: 'Threads', explore: 'Explore', login: 'Log in', signup: 'Sign up' };
  for (const [r, name] of Object.entries(sections)) write(r, page({ route: r, title: `${name} · Anarchytext`, description: 'Quick posts and board-style threads — cute, cozy and fully customizable.' }));
  write('chats', page({ route: 'chats', title: 'Chats · Anarchytext', description: 'Message people on Anarchytext, one to one or in a group.' }));
  writeGames();

  if (!SUPABASE_URL || !SUPABASE_KEY || !SITE) {
    console.log('No Supabase config or site address: built the app shell only.');
    return report('shell');
  }

  const [profiles, boards, threads, posts] = await Promise.all([
    rest('profiles', 'select=id,handle,name,bio,avatar&order=created_at.desc'),
    rest('boards', 'select=id,slug,name,description,image,subscriber_count,thread_count,created_at&order=created_at.desc'),
    rest('threads', 'select=id,board_id,no,author_id,title,body,media,nsfw,up_count,comment_count,created_at,edited_at&order=created_at.desc'),
    rest('posts', 'select=id,author_id,text,media,sensitive,deleted,reply_to,created_at,edited_at&deleted=eq.false&order=created_at.desc'),
  ]);
  const users = new Map(profiles.map((u) => [u.id, u]));
  const boardById = new Map(boards.map((b) => [b.id, b]));
  let n = 0;

  for (const b of boards) {
    if (!SAFE.test(b.slug)) continue;
    write(`b/${b.slug}`, page({
      route: `b/${b.slug}`,
      title: `${b.name} (b/${b.slug})`,
      description: excerpt(b.description) || `${count(b.subscriber_count || 0, 'subscriber', 'subscribers')} · ${count(b.thread_count || 0, 'thread', 'threads')} on Anarchytext`,
      image: pictureUrl(b.image),
    }));
    n++;
  }
  for (const t of threads) {
    const b = boardById.get(t.board_id);
    if (!b || !SAFE.test(b.slug) || !Number.isInteger(t.no)) continue;
    const a = users.get(t.author_id);
    const stats = `▲ ${t.up_count || 0} · ${count(t.comment_count || 0, 'comment', 'comments')}`;
    write(`b/${b.slug}/${t.no}`, page({
      route: `b/${b.slug}/${t.no}`,
      title: t.nsfw ? `NSFW thread in b/${b.slug}` : `${t.title} · b/${b.slug}`,
      description: t.nsfw ? 'Marked NSFW. Open Anarchytext to view it.' : `${excerpt(t.body, 180) || stats}${a ? ` — ${a.name}` : ''}`,
      image: t.nsfw ? null : firstImage(t.media),
      large: true,
      type: 'article',
      published: t.created_at,
    }));
    n++;
  }
  for (const p of posts) {
    if (!UUID.test(p.id)) continue;
    const a = users.get(p.author_id);
    if (!a) continue;
    const img = p.sensitive ? null : firstImage(p.media);
    write(`post/${p.id}`, page({
      route: `post/${p.id}`,
      title: `${a.name} (@${a.handle})`,
      description: p.sensitive ? 'Marked sensitive. Open Anarchytext to view it.' : excerpt(p.text, 280) || (img ? 'Photo on Anarchytext' : 'Post on Anarchytext'),
      image: img || avatarImage(a),
      large: !!img,
      type: 'article',
      published: p.created_at,
    }));
    n++;
  }
  for (const u of profiles) {
    if (!SAFE.test(u.handle)) continue;
    write(`u/${u.handle}`, page({
      route: `u/${u.handle}`,
      title: `${u.name} (@${u.handle})`,
      description: excerpt(u.bio) || `@${u.handle} on Anarchytext`,
      image: avatarImage(u),
      type: 'profile',
    }));
    n++;
  }
  console.log(`Wrote ${n} share pages (${boards.length} boards, ${threads.length} threads, ${posts.length} posts, ${profiles.length} profiles).`);
  // What the previews depend on; unchanged data means nothing to redeploy.
  const stamp = crypto.createHash('sha256').update(JSON.stringify([profiles, boards, threads, posts])).digest('hex').slice(0, 16);
  return report(stamp);
}

// Writes build.json and tells the workflow whether a deploy is worth it:
// pushes always deploy; scheduled runs only when the content changed.
async function report(stamp) {
  fs.writeFileSync(path.join(OUT, 'build.json'), JSON.stringify({ stamp, at: new Date().toISOString() }) + '\n');
  let changed = true;
  if (process.env.GITHUB_EVENT_NAME === 'schedule' && SITE) {
    try {
      const live = await (await fetch(`${SITE}/build.json`, { cache: 'no-store' })).json();
      changed = live.stamp !== stamp;
    } catch { /* no previous build: deploy */ }
  }
  console.log(changed ? 'Changes to deploy.' : 'Nothing changed since the last deploy.');
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `changed=${changed}\n`);
}

main().catch((e) => { console.error(e); process.exit(1); });
