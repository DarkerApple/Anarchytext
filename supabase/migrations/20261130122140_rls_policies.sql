-- ===================================================================
-- Helpers
-- ===================================================================
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select p.is_admin from public.profiles p where p.id = (select auth.uid())), false)
$$;

create or replace function public.is_board_manager(p_board uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.boards b where b.id = p_board and b.owner_id = (select auth.uid()))
      or public.is_admin()
$$;

-- ===================================================================
-- Row level security
-- ===================================================================
alter table public.profiles enable row level security;
alter table public.user_settings enable row level security;
alter table public.clubs enable row level security;
alter table public.club_members enable row level security;
alter table public.boards enable row level security;
alter table public.categories enable row level security;
alter table public.board_subs enable row level security;
alter table public.posts enable row level security;
alter table public.post_likes enable row level security;
alter table public.post_reposts enable row level security;
alter table public.poll_votes enable row level security;
alter table public.follows enable row level security;
alter table public.threads enable row level security;
alter table public.thread_votes enable row level security;
alter table public.comments enable row level security;
alter table public.comment_votes enable row level security;
alter table public.notifications enable row level security;

-- profiles: public read, owners edit a fixed set of columns
create policy "profiles are public" on public.profiles for select to anon, authenticated using (true);
create policy "edit own profile" on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));
revoke insert, update, delete on public.profiles from anon, authenticated;
grant update (handle, name, bio, location, website, pronouns, avatar, banner, accent, title, featured_club, pinned_post, unlocked)
  on public.profiles to authenticated;

-- private settings
create policy "read own settings" on public.user_settings for select to authenticated using (user_id = (select auth.uid()));
create policy "create own settings" on public.user_settings for insert to authenticated with check (user_id = (select auth.uid()));
create policy "edit own settings" on public.user_settings for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on public.user_settings from anon;

-- follows
create policy "follows are public" on public.follows for select to anon, authenticated using (true);
create policy "follow as yourself" on public.follows for insert to authenticated with check (follower_id = (select auth.uid()));
create policy "unfollow or remove follower" on public.follows for delete to authenticated
  using ((select auth.uid()) in (follower_id, followee_id));

-- posts
create policy "posts are public" on public.posts for select to anon, authenticated using (true);
create policy "post as yourself" on public.posts for insert to authenticated with check (
  author_id = (select auth.uid())
  and (reply_to is not null or club_id is null
       or exists (select 1 from public.club_members m where m.club_id = posts.club_id and m.user_id = (select auth.uid())))
);
create policy "edit own posts" on public.posts for update to authenticated
  using (author_id = (select auth.uid())) with check (author_id = (select auth.uid()));
create policy "delete own posts" on public.posts for delete to authenticated using (author_id = (select auth.uid()));
revoke update on public.posts from anon, authenticated;
grant update (text, media, poll, deleted, edited_at) on public.posts to authenticated;

-- likes / reposts (public), poll votes (private, counts live on posts)
create policy "likes are public" on public.post_likes for select to anon, authenticated using (true);
create policy "like as yourself" on public.post_likes for insert to authenticated with check (user_id = (select auth.uid()));
create policy "unlike own" on public.post_likes for delete to authenticated using (user_id = (select auth.uid()));
create policy "reposts are public" on public.post_reposts for select to anon, authenticated using (true);
create policy "repost as yourself" on public.post_reposts for insert to authenticated with check (user_id = (select auth.uid()));
create policy "undo own repost" on public.post_reposts for delete to authenticated using (user_id = (select auth.uid()));
create policy "see own poll votes" on public.poll_votes for select to authenticated using (user_id = (select auth.uid()));
create policy "vote as yourself" on public.poll_votes for insert to authenticated with check (user_id = (select auth.uid()));

-- clubs
create policy "clubs are public" on public.clubs for select to anon, authenticated using (true);
create policy "create clubs you own" on public.clubs for insert to authenticated with check (owner_id = (select auth.uid()));
create policy "owners edit clubs" on public.clubs for update to authenticated
  using (owner_id = (select auth.uid()) or (select public.is_admin()))
  with check (owner_id is null or owner_id = (select auth.uid()) or (select public.is_admin()));
create policy "owners delete clubs" on public.clubs for delete to authenticated using (owner_id = (select auth.uid()) or (select public.is_admin()));
revoke update on public.clubs from anon, authenticated;
grant update (slug, name, description, icon, color, rules) on public.clubs to authenticated;

create policy "members are public" on public.club_members for select to anon, authenticated using (true);
create policy "join as yourself" on public.club_members for insert to authenticated with check (user_id = (select auth.uid()));
create policy "leave as yourself" on public.club_members for delete to authenticated using (user_id = (select auth.uid()));

-- boards & categories
create policy "boards are public" on public.boards for select to anon, authenticated using (true);
create policy "create boards you own" on public.boards for insert to authenticated with check (owner_id = (select auth.uid()));
create policy "managers edit boards" on public.boards for update to authenticated
  using (owner_id = (select auth.uid()) or (select public.is_admin()))
  with check (owner_id is null or owner_id = (select auth.uid()) or (select public.is_admin()));
create policy "managers delete boards" on public.boards for delete to authenticated using (owner_id = (select auth.uid()) or (select public.is_admin()));
revoke update on public.boards from anon, authenticated;
grant update (slug, name, description, icon, color, allow_user_categories, best_threshold) on public.boards to authenticated;

create policy "categories are public" on public.categories for select to anon, authenticated using (true);
create policy "add categories" on public.categories for insert to authenticated with check (
  created_by = (select auth.uid())
  and exists (select 1 from public.boards b where b.id = categories.board_id
              and (b.owner_id = (select auth.uid()) or b.allow_user_categories or (select public.is_admin())))
);
create policy "managers edit categories" on public.categories for update to authenticated
  using ((select public.is_board_manager(board_id))) with check ((select public.is_board_manager(board_id)));
create policy "managers delete categories" on public.categories for delete to authenticated using ((select public.is_board_manager(board_id)));
revoke update on public.categories from anon, authenticated;
grant update (name, color, position) on public.categories to authenticated;

create policy "subscriptions are public" on public.board_subs for select to anon, authenticated using (true);
create policy "subscribe as yourself" on public.board_subs for insert to authenticated with check (user_id = (select auth.uid()));
create policy "unsubscribe yourself" on public.board_subs for delete to authenticated using (user_id = (select auth.uid()));

-- threads, votes, comments
create policy "threads are public" on public.threads for select to anon, authenticated using (true);
create policy "write threads as yourself" on public.threads for insert to authenticated with check (author_id = (select auth.uid()));
create policy "edit own threads" on public.threads for update to authenticated
  using (author_id = (select auth.uid())) with check (author_id = (select auth.uid()));
create policy "authors or managers delete threads" on public.threads for delete to authenticated
  using (author_id = (select auth.uid()) or (select public.is_board_manager(board_id)));
revoke update on public.threads from anon, authenticated;
grant update (title, body, media, category_id, tags, nsfw, edited_at) on public.threads to authenticated;

create policy "see own thread votes" on public.thread_votes for select to authenticated using (user_id = (select auth.uid()));
create policy "cast thread votes" on public.thread_votes for insert to authenticated with check (user_id = (select auth.uid()));
create policy "change thread votes" on public.thread_votes for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "remove thread votes" on public.thread_votes for delete to authenticated using (user_id = (select auth.uid()));

create policy "comments are public" on public.comments for select to anon, authenticated using (true);
create policy "comment as yourself" on public.comments for insert to authenticated with check (author_id = (select auth.uid()));
revoke update, delete on public.comments from anon, authenticated;

create policy "see own comment votes" on public.comment_votes for select to authenticated using (user_id = (select auth.uid()));
create policy "cast comment votes" on public.comment_votes for insert to authenticated with check (user_id = (select auth.uid()));
create policy "change comment votes" on public.comment_votes for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "remove comment votes" on public.comment_votes for delete to authenticated using (user_id = (select auth.uid()));

-- notifications: only the recipient sees them; only title unlocks are self-created
create policy "read own notifications" on public.notifications for select to authenticated using (recipient = (select auth.uid()));
create policy "mark own notifications" on public.notifications for update to authenticated
  using (recipient = (select auth.uid())) with check (recipient = (select auth.uid()));
create policy "clear own notifications" on public.notifications for delete to authenticated using (recipient = (select auth.uid()));
create policy "record own title unlocks" on public.notifications for insert to authenticated
  with check (recipient = (select auth.uid()) and actor is null and type = 'title');
revoke update on public.notifications from anon, authenticated;
grant update (read) on public.notifications to authenticated;
