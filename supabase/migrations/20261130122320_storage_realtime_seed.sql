-- Image uploads: public bucket, each user writes only inside their own folder
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media', 'media', true, 6291456, array['image/jpeg', 'image/png', 'image/gif', 'image/webp'])
on conflict (id) do nothing;

create policy "upload to own media folder" on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "delete own media" on storage.objects for delete to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Live updates for new posts, threads, comments and notifications
alter publication supabase_realtime add table public.posts, public.threads, public.comments, public.notifications;

-- Default boards (owned by the site; admins manage them)
with b as (
  insert into public.boards (slug, name, description, icon, color, best_threshold) values
    ('lounge',  'Lounge',           'Talk about anything. Be kind, tag NSFW, have fun.',        '🛋️', '#ffc7d9', 10),
    ('games',   'Game Gallery',     'Indie gems, big releases, speedruns and LFG.',             '🎮', '#c7d2ff', 10),
    ('doodles', 'Fanart & Doodles', 'Share art, WIPs and references. Always credit artists!',   '🎨', '#f3c7ff', 10),
    ('study',   'Study Café',       'Study logs, exam panic, and genuinely helpful tips.',      '📚', '#c9f0e4', 10),
    ('dramas',  'Drama Night',      'K-dramas, anime and shows. Mark your spoilers!',           '📺', '#ffe0b3', 10)
  returning id, slug
),
defaults(name, color, position) as (values
  ('SFW', '#5fbf7f', 0), ('NSFW', '#ef5f7e', 1), ('Game', '#7f8cf0', 2), ('Meme', '#f2a33c', 3),
  ('Fanart', '#c784e0', 4), ('Chatting', '#55b6e6', 5), ('Question', '#e0a92e', 6)
),
extras(slug, name, color, position) as (values
  ('games', 'Indie', '#f08a5d', 7), ('games', 'Review', '#26b4c9', 8), ('games', 'LFG', '#e57fb0', 9),
  ('doodles', 'WIP', '#f08a5d', 7), ('doodles', 'Tutorial', '#26b4c9', 8),
  ('study', 'Exam', '#f08a5d', 7), ('study', 'Tips', '#26b4c9', 8),
  ('dramas', 'Spoiler', '#f08a5d', 7), ('dramas', 'Recs', '#26b4c9', 8)
)
insert into public.categories (board_id, name, color, position)
select b.id, d.name, d.color, d.position from b cross join defaults d
union all
select b.id, e.name, e.color, e.position from b join extras e on e.slug = b.slug;

insert into public.clubs (slug, name, description, icon, color, rules) values
  ('cozy-gamers', 'Cozy Gamers', 'Farming sims, puzzle games, and anything with a cat you can pet. Zero competitive pressure.', '🍄', '#c9e8c9', 'Be kind. Spoilers go in a content warning. Share your cozy finds!'),
  ('doodle-club', 'Doodle Club', 'Daily doodles, sketchbook pages and art support. Every skill level welcome.', '✏️', '#ffd6e7', 'Credit artists. Constructive feedback only when asked.'),
  ('night-owls', 'Night Owls', 'For the people who do their best thinking after midnight.', '🦉', '#cfd3ff', 'Go to sleep eventually. We mean it.'),
  ('cat-society', 'Cat Appreciation Society', 'Cat pictures, cat stories, cat facts. Dogs may observe respectfully.', '🐈', '#ffe6c7', 'All cats are good cats.'),
  ('lofi-study', 'Lo-fi & Study', 'Study together, share playlists, and keep each other accountable.', '🎧', '#d4f0f7', 'Post your goals for the session and check back in after.'),
  ('bakery', 'Bakery Squad', 'Bread, pastry, dessert hunting. 빵 좋아하는 사람 모여라.', '🥐', '#f7e3c7', 'Recipes welcome. Store-bought counts too.'),
  ('drama-club', 'Drama Watch Party', 'Weekly watch-alongs and recommendations. K-dramas, anime and more.', '🍿', '#ffd8d1', 'Use spoiler warnings. Be nice about other people''s favorites.');
