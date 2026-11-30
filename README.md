# Anarchytext

A cozy, customizable social space that runs entirely as a static site.

- **Home** – short posts like X/Bluesky: likes, reposts, quotes, replies, polls, photos, bookmarks, @mentions, #tags, pinned posts, edit (first hour), "For you" and "Following" feeds.
- **Threads** – board-style discussions inspired by DC Inside galleries: boards with categories (말머리), numbered threads, Best tab (개념글), notices, up/downvotes, nested comments with votes, tags, search, pagination, table or card layout. Anyone can create a board; board managers add/rename/reorder/remove categories, and (if allowed) writers can create a category while posting. Default categories: SFW, NSFW, Game, Meme, Fanart, Chatting, Question.
- **Clubs** – join communities, post to a club feed, show a club badge next to your name.
- **Profiles** – creature avatar maker or photo upload, banners, bio, links, profile color, earned **titles** (or a custom one), followers/following.
- **Make it yours** – 12 themes (light + dark, or follow the system), any accent color, 4 fonts, text size, corner style, density, motion, mascot on/off.
- **Feels like an app** – pull to refresh, tap the current tab to jump up / refresh, back button closes sheets and menus, scroll position restored when you go back, bottom bar hides while scrolling, installable (PWA), keyboard shortcuts on desktop (`?` to list them).

## How data works

There is no server. Accounts, posts, threads and images are stored in the visitor's browser (IndexedDB). That means:

- Each browser is its own little world. Demo accounts make it feel lived in; you can create several real accounts on one device and switch between them.
- Changes made in another tab appear when you refresh (pull down or re-tap the tab).
- **Settings → Your data** exports/imports a JSON backup.

When you want real multi-user sync, every read and write goes through `js/store.js`, so its functions can be pointed at a hosted backend (e.g. Supabase or Firebase) without rewriting the UI.

## Run locally

Any static file server works (ES modules don't load from `file://`):

```sh
python3 -m http.server 8000
# open http://localhost:8000
```

No build step, no dependencies to install. Preact and htm are vendored in `js/vendor/`.

## Deploy to GitHub Pages

1. Merge this branch into `main` (or pick this branch in step 2).
2. Repo **Settings → Pages → Build and deployment**: Source = **Deploy from a branch**, Branch = `main`, folder = `/ (root)`. Save.
3. After a minute the site is live at `https://<user>.github.io/<repo>/`.

The `.nojekyll` file makes Pages serve files as-is. `404.html` sends unknown paths back into the app.

## Use your own domain

1. In **Settings → Pages → Custom domain**, enter your domain (e.g. `anarchytext.com` or `www.anarchytext.com`) and save. GitHub commits a `CNAME` file for you (or add one at the repo root containing just the domain).
2. At your domain registrar's DNS settings:
   - **Apex domain** (`example.com`): add four `A` records pointing to `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153` (optionally `AAAA` records `2606:50c0:8000::153`, `2606:50c0:8001::153`, `2606:50c0:8002::153`, `2606:50c0:8003::153`).
   - **Subdomain** (`www.example.com`): add a `CNAME` record pointing to `<user>.github.io`.
3. Wait for DNS to propagate (minutes to a few hours), then tick **Enforce HTTPS** in the Pages settings.

All paths in the app are relative, so it works both at a domain root and under `/<repo>/`.

## Project layout

```
index.html            app shell
css/base.css          tokens, reset, buttons, form controls
css/app.css           layout and components
js/main.js            routes, keyboard shortcuts, boot
js/store.js           all data + actions (swap this for a backend later)
js/seed.js            demo community
js/themes.js          theme presets and appearance settings
js/components/        shared UI (post card, composer, overlays, layout…)
js/pages/             one file per section
sw.js                 network-first service worker (offline + installable)
```

## Credits

Preact & htm (MIT / Apache-2.0), icons adapted from Lucide (ISC), fonts from Google Fonts and Pretendard (OFL).
