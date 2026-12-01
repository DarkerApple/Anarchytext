# Anarchytext

A cozy, customizable social space that runs entirely as a static site.

- **Home** – short posts like X/Bluesky: likes, reposts, quotes, replies, polls, photos, bookmarks, @mentions, #tags, pinned posts, edit (first hour), "For you" and "Following" feeds.
- **Threads** – Reddit-style boards (`b/name`): a Home feed of the boards you subscribe to, Popular across all boards, and a searchable board directory. Sort by Hot, New, Top (today → all time) or Best (개념글); vote right from the feed; card, compact or classic table layout; pinned threads; categories (말머리) as flairs; nested, collapsible comment trees (up to 8 levels) sorted by Best/Top/New/Old. Anyone can create a board; board managers add/rename/reorder/remove categories, and (if allowed) writers can create a category while posting. Default categories: SFW, NSFW, Game, Meme, Fanart, Chatting, Question.
- **Clubs** – join communities, post to a club feed, show a club badge next to your name.
- **Board & club artwork** – pick from 28 preset images (`assets/presets/`) or upload your own square picture.
- **Announcements board** – the site starts with a single *Announcements* board where only managers can start threads (everyone can still comment). Any board can be switched to "Only managers can start threads" in Manage.
- **Profiles** – creature avatar maker or photo upload, banners, bio, links, profile color, earned **titles** (or a custom one), followers/following.
- **Make it yours** – 14 themes (default: Graphite / Charcoal, light + dark or follow the system), any accent color, 4 fonts, text size, corner style, density, motion, mascot on/off.
- **12 languages** – English, 한국어, 日本語, 简体中文, 繁體中文, Español, Français, Deutsch, Português (Brasil), Русский, Bahasa Indonesia, Tiếng Việt. Follows the device language by default; change it in Settings → Language or from the log-in page. Dates and numbers use the chosen language too.
- **Feels like an app** – pull to refresh, tap the current tab to jump up / refresh, back button closes sheets and menus, scroll position restored when you go back, bottom bar hides while scrolling, installable (PWA), keyboard shortcuts on desktop (`?` to list them).

## How data works

Anarchytext uses **Supabase** (hosted Postgres + auth + file storage) as its backend, so everyone shares the same posts, threads, clubs and notifications, and new posts/threads/comments/notifications show up live.

- Accounts use email + password (Supabase Auth). Handles, profiles and everything people post are public; email, bookmarks, mutes/blocks, muted words and vote/poll choices are private.
- Every table is protected by row-level security (see `supabase/migrations/`). The key in `js/config.js` is the *publishable* key, which is meant to be in browser code.
- Images go to the `media` storage bucket (each user can only write to their own folder).
- **The first account to sign up becomes the Owner.** See *Admin team* below for the other roles.
- Built for hundreds of boards: the first load brings people, boards and posts plus only the last 30 days of threads (and your own threads/comments). A board's older threads, a thread's comments and someone's thread history load when opened; subscriber, thread and comment counts are kept on the rows by the database, so nothing has to download everything to count it.
- Add `?demo` to the URL (e.g. `https://yoursite/?demo`) to try the offline demo with fake people; it never touches the database.

### One-time Supabase dashboard settings

These two settings can't be changed from code — do them in the Supabase dashboard for the *Anarchytext* project:

1. **Authentication → URL Configuration**: set **Site URL** to your site (e.g. `https://yourdomain.com`) and add it (plus `http://localhost:8000` for local testing) under **Redirect URLs**. Email-confirmation and password-reset links go there.
2. **Email sending**: Supabase's built-in email service only sends a handful of emails per hour. Either
   - turn off **Authentication → Sign In / Providers → Email → Confirm email** (people can post right after signing up), or
   - set up your own SMTP under **Authentication → Emails → SMTP Settings** (e.g. Resend, Brevo, SES) and keep confirmation on.

### Changing the database

Schema changes live in `supabase/migrations/` (applied in filename order). To point the site at a different Supabase project, run those files in its SQL editor and update `js/config.js`.

## Run locally

Any static file server works (ES modules don't load from `file://`):

```sh
python3 -m http.server 8000
# open http://localhost:8000
```

No build step, no dependencies to install. Preact and htm are vendored in `js/vendor/`.

## Deploy to GitHub Pages

Live at **https://darkerapple.github.io/Anarchytext/**.

1. Repo **Settings → Pages → Build and deployment**: Source = **Deploy from a branch**, Branch = `main`, folder = `/ (root)`. Save.
2. Every push to `main` redeploys in about a minute (watch it under the repo's **Actions** tab, "pages build and deployment").
3. In Supabase, **Authentication → URL Configuration**: Site URL = `https://darkerapple.github.io/Anarchytext/` (and the same under Redirect URLs), so sign-up and password-reset emails link back to the site.

The `.nojekyll` file makes Pages serve files as-is (without it, Pages runs Jekyll and shows this README instead of the app). `404.html` sends unknown paths back into the app.

If a deploy sits at "Deploy to GitHub Pages" for many minutes and then fails with "Timeout reached", that's a GitHub-side hiccup: push any new commit (or re-run the job from the Actions tab) to try again.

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
js/config.js          Supabase URL + publishable key (empty URL = offline demo)
js/remote.js          Supabase client: loading, writes, uploads, live updates, auth
css/base.css          tokens, reset, buttons, form controls
css/app.css           layout and components
js/main.js            routes, keyboard shortcuts, boot
js/store.js           all data + actions (optimistic UI, then syncs to Supabase)
js/seed.js            demo community
js/themes.js          theme presets and appearance settings
js/i18n.js            language setting, lookup and formatting locale
js/locales/           one file per language (English text → translation)
assets/presets/       preset board/club artwork
js/components/        shared UI (post card, composer, overlays, layout…)
js/pages/             one file per section
sw.js                 network-first service worker (offline + installable)
supabase/migrations/  database schema, security rules, triggers, default boards/clubs
```

## Admin team

Three ranks: **Owner > Elder Moderator > Moderator**. Manage them on the **Admin team** page (`#/team`) or from the ⋯ menu on anyone's profile.

| | Owner | Elder Moderator | Moderator |
|---|:-:|:-:|:-:|
| Post in Announcements | ✓ | ✓ | ✓ |
| Delete posts, threads and comments | ✓ | ✓ | ✓ |
| Ban (1 hour – 30 days, or forever) and unban | ✓ | ✓ | ✓ |
| Wipe an account and everything it posted | ✓ | ✓ | ✓ |
| Manage every board and club | ✓ | ✓ | |
| Appoint Moderators | ✓ | ✓ | |
| Appoint Elder Moderators | ✓ | | |

- Team members can only act on people ranked **below** them, never on themselves or their own rank.
- Banned people can still read, but can't post, comment, vote, follow or edit their profile; the database enforces this, not just the app.
- Every team action is written to a moderation log that only the team can read (shown on the Admin team page).
- Only the admin team can start threads in Announcements. Any board can be switched to "Only the admin team can start threads" in Manage.
- To hand the Owner role to someone else, run in the SQL editor: `update profiles set role = 'owner' where handle = 'new_owner'; update profiles set role = 'elder' where handle = 'old_owner';`

## Translations

UI text in the code is plain English. In templates (`html\`…\``) fixed text is translated automatically; sentences that contain a value use `t('Hello {name}', { name })`, or `tx()` when the value is markup. Wrap anything people wrote in `raw()` so it is never translated.

To add or fix a translation, edit the matching file in `js/locales/` — each entry maps the exact English string to the translated one. Missing entries simply show in English. To list untranslated text while browsing, run `window.__i18nMiss = new Set()` in the console, click around, then inspect the set.

## Credits

Preact & htm (MIT / Apache-2.0), supabase-js (MIT), icons adapted from Lucide (ISC), fonts from Google Fonts and Pretendard (OFL).
