-- ===================================================================
-- Admin team: Owner > Elder Moderator > Moderator
--   * Everyone on the team can post in Announcements and moderate people
--     ranked below them: delete posts/threads/comments, ban (for a while
--     or forever), unban and wipe accounts.
--   * The Owner appoints Elder Moderators and Moderators; Elder Moderators
--     appoint Moderators. Nobody can act on their own rank or above.
--   * Owner and Elder Moderators also manage every board and club.
--   * Every team action is written to a moderation log only the team can read.
-- ===================================================================

alter table public.profiles
  add column role text check (role in ('owner', 'elder', 'moderator')),
  add column banned_until timestamptz,
  add column ban_reason text not null default '' check (char_length(ban_reason) <= 200);

-- The existing site admin becomes the Owner.
update public.profiles set role = 'owner' where is_admin;

create or replace function public.role_rank(p_role text) returns integer
language sql immutable set search_path = '' as $$
  select case p_role when 'owner' then 3 when 'elder' then 2 when 'moderator' then 1 else 0 end
$$;

create or replace function public.user_rank(p_user uuid) returns integer
language sql stable security invoker set search_path = '' as $$
  select coalesce((select public.role_rank(p.role) from public.profiles p where p.id = p_user), 0)
$$;

create or replace function public.my_rank() returns integer
language sql stable security invoker set search_path = '' as $$
  select public.user_rank((select auth.uid()))
$$;

create or replace function public.is_staff() returns boolean
language sql stable security invoker set search_path = '' as $$
  select public.my_rank() >= 1
$$;

-- Owner and Elder Moderators count as site admins (manage boards and clubs).
create or replace function public.is_admin() returns boolean
language sql stable security invoker set search_path = '' as $$
  select public.my_rank() >= 2
$$;

-- True unless the signed-in user is currently banned.
create or replace function public.not_banned() returns boolean
language sql stable security invoker set search_path = '' as $$
  select coalesce((select p.banned_until is null or p.banned_until <= now()
                     from public.profiles p where p.id = (select auth.uid())), true)
$$;

-- Keep the legacy flag in step with the role (the verified tick uses it).
create or replace function public.sync_admin_flag() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.is_admin := public.role_rank(new.role) >= 2;
  return new;
end $$;
create trigger profiles_sync_admin_flag before insert or update of role on public.profiles
  for each row execute function public.sync_admin_flag();
update public.profiles set is_admin = public.role_rank(role) >= 2;

-- The first account to sign up becomes the Owner.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  h text := lower(coalesce(new.raw_user_meta_data->>'handle', ''));
  n text := left(coalesce(nullif(btrim(new.raw_user_meta_data->>'name'), ''), 'New friend'), 40);
  av jsonb := coalesce(new.raw_user_meta_data->'avatar', '{}'::jsonb);
  first_owner boolean;
begin
  if h !~ '^[a-z0-9_]{3,20}$' then h := 'user_' || substr(replace(new.id::text, '-', ''), 1, 8); end if;
  if exists (select 1 from public.profiles where handle = h) then
    h := left(h, 14) || '_' || substr(replace(new.id::text, '-', ''), 1, 5);
  end if;
  if jsonb_typeof(av) <> 'object' or av->>'type' is distinct from 'gen' then av := '{}'::jsonb; end if;
  select not exists (select 1 from public.profiles where role = 'owner') into first_owner;
  insert into public.profiles (id, handle, name, avatar, role, unlocked)
  values (new.id, h, n, av, case when first_owner then 'owner' end,
          jsonb_build_object('newbie', (extract(epoch from now()) * 1000)::bigint));
  insert into public.user_settings (user_id) values (new.id) on conflict do nothing;
  insert into public.notifications (recipient, type) values (new.id, 'welcome');
  return new;
end $$;

-- ===================================================================
-- Banned accounts can read, but not write anything
-- ===================================================================
alter policy "edit own profile" on public.profiles
  using (id = (select auth.uid())) with check (id = (select auth.uid()) and (select public.not_banned()));
alter policy "follow as yourself" on public.follows
  with check (follower_id = (select auth.uid()) and (select public.not_banned()));
alter policy "post as yourself" on public.posts with check (
  author_id = (select auth.uid()) and (select public.not_banned())
  and (reply_to is not null or club_id is null
       or exists (select 1 from public.club_members m where m.club_id = posts.club_id and m.user_id = (select auth.uid())))
);
alter policy "edit own posts" on public.posts
  using (author_id = (select auth.uid())) with check (author_id = (select auth.uid()) and (select public.not_banned()));
alter policy "like as yourself" on public.post_likes with check (user_id = (select auth.uid()) and (select public.not_banned()));
alter policy "repost as yourself" on public.post_reposts with check (user_id = (select auth.uid()) and (select public.not_banned()));
alter policy "vote as yourself" on public.poll_votes with check (user_id = (select auth.uid()) and (select public.not_banned()));
alter policy "create clubs you own" on public.clubs with check (owner_id = (select auth.uid()) and (select public.not_banned()));
alter policy "join as yourself" on public.club_members with check (user_id = (select auth.uid()) and (select public.not_banned()));
alter policy "create boards you own" on public.boards with check (owner_id = (select auth.uid()) and (select public.not_banned()));
alter policy "add categories" on public.categories with check (
  created_by = (select auth.uid()) and (select public.not_banned())
  and exists (select 1 from public.boards b where b.id = categories.board_id
              and (b.owner_id = (select auth.uid()) or b.allow_user_categories or (select public.is_admin())))
);
alter policy "subscribe as yourself" on public.board_subs with check (user_id = (select auth.uid()) and (select public.not_banned()));
alter policy "edit own threads" on public.threads
  using (author_id = (select auth.uid())) with check (author_id = (select auth.uid()) and (select public.not_banned()));
alter policy "cast thread votes" on public.thread_votes with check (user_id = (select auth.uid()) and (select public.not_banned()));
alter policy "change thread votes" on public.thread_votes
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()) and (select public.not_banned()));
alter policy "comment as yourself" on public.comments with check (author_id = (select auth.uid()) and (select public.not_banned()));
alter policy "cast comment votes" on public.comment_votes with check (user_id = (select auth.uid()) and (select public.not_banned()));
alter policy "change comment votes" on public.comment_votes
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()) and (select public.not_banned()));
alter policy "upload to own media folder" on storage.objects
  with check (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text and (select public.not_banned()));

-- ===================================================================
-- Announcements: only the admin team can start threads there
-- ===================================================================
alter table public.boards drop constraint boards_post_policy_check;
alter table public.boards add constraint boards_post_policy_check check (post_policy in ('everyone', 'managers', 'staff'));
update public.boards set post_policy = 'staff' where slug = 'announcements';

drop policy "write threads as yourself" on public.threads;
create policy "write threads as yourself" on public.threads for insert to authenticated with check (
  author_id = (select auth.uid()) and (select public.not_banned())
  and exists (
    select 1 from public.boards b
     where b.id = threads.board_id
       and (b.post_policy = 'everyone'
            or (b.post_policy = 'managers' and (b.owner_id = (select auth.uid()) or (select public.is_admin())))
            or (b.post_policy = 'staff' and (select public.is_staff())))
  )
);

-- ===================================================================
-- Moderation log
-- ===================================================================
create table public.mod_actions (
  id bigint generated always as identity primary key,
  actor uuid references public.profiles(id) on delete set null,
  actor_handle text not null default '',
  target uuid references public.profiles(id) on delete set null,
  target_handle text not null default '',
  action text not null check (action in ('delete_post', 'delete_thread', 'delete_comment', 'ban', 'unban', 'wipe', 'set_role')),
  detail text not null default '',
  created_at timestamptz not null default now()
);
create index mod_actions_created_at on public.mod_actions (created_at desc);
alter table public.mod_actions enable row level security;
create policy "the admin team reads the log" on public.mod_actions for select to authenticated using ((select public.is_staff()));
revoke insert, update, delete on public.mod_actions from anon, authenticated;

create or replace function public.log_mod_action(p_target uuid, p_action text, p_detail text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.mod_actions (actor, actor_handle, target, target_handle, action, detail)
  values ((select auth.uid()),
          coalesce((select handle from public.profiles where id = (select auth.uid())), ''),
          p_target,
          coalesce((select handle from public.profiles where id = p_target), ''),
          p_action, left(coalesce(p_detail, ''), 200));
end $$;

-- Raises unless the caller is on the team and outranks the target.
create or replace function public.require_outrank(p_target uuid) returns void
language plpgsql stable security invoker set search_path = '' as $$
begin
  if public.my_rank() < 1 then raise exception 'Only the admin team can do that'; end if;
  if p_target = (select auth.uid()) then raise exception 'You can’t do that to your own account'; end if;
  if public.user_rank(p_target) >= public.my_rank() then
    raise exception 'You can only moderate people ranked below you';
  end if;
end $$;

-- ===================================================================
-- Team actions
-- ===================================================================
create or replace function public.mod_delete(p_kind text, p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare author uuid; snippet text;
begin
  if public.my_rank() < 1 then raise exception 'Only the admin team can do that'; end if;
  if p_kind = 'post' then
    select author_id, text into author, snippet from public.posts where id = p_id;
  elsif p_kind = 'thread' then
    select author_id, title into author, snippet from public.threads where id = p_id;
  elsif p_kind = 'comment' then
    select author_id, body into author, snippet from public.comments where id = p_id;
  else
    raise exception 'Unknown content type';
  end if;
  if author is null then return; end if;
  if author <> (select auth.uid()) then perform public.require_outrank(author); end if;

  if p_kind = 'post' then
    if exists (select 1 from public.posts where reply_to = p_id or quote_of = p_id) then
      update public.posts set deleted = true, text = '', media = '[]'::jsonb, poll = null where id = p_id;
    else
      delete from public.posts where id = p_id;
    end if;
  elsif p_kind = 'thread' then
    delete from public.threads where id = p_id;
  else
    if exists (select 1 from public.comments where parent_id = p_id and not deleted) then
      update public.comments set deleted = true, body = '' where id = p_id;
    else
      delete from public.comments where id = p_id;
    end if;
  end if;
  if author <> (select auth.uid()) then perform public.log_mod_action(author, 'delete_' || p_kind, snippet); end if;
end $$;

-- p_hours: how long the ban lasts; null or 0 means forever.
create or replace function public.mod_ban(p_user uuid, p_hours integer, p_reason text) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare until timestamptz;
begin
  perform public.require_outrank(p_user);
  until := case when coalesce(p_hours, 0) <= 0 then 'infinity'::timestamptz else now() + make_interval(hours => p_hours) end;
  update public.profiles set banned_until = until, ban_reason = left(coalesce(btrim(p_reason), ''), 200) where id = p_user;
  perform public.log_mod_action(p_user, 'ban',
    case when coalesce(p_hours, 0) <= 0 then 'forever' else p_hours || 'h' end
    || case when coalesce(btrim(p_reason), '') <> '' then ' · ' || btrim(p_reason) else '' end);
  return until;
end $$;

create or replace function public.mod_unban(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_outrank(p_user);
  update public.profiles set banned_until = null, ban_reason = '' where id = p_user;
  perform public.log_mod_action(p_user, 'unban', '');
end $$;

-- Deletes the account and everything it posted. Boards and clubs it owned stay, run by the site.
create or replace function public.mod_wipe(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_outrank(p_user);
  perform public.log_mod_action(p_user, 'wipe', '');
  delete from auth.users where id = p_user;
end $$;

-- p_role: 'elder', 'moderator' or null to remove from the team.
create or replace function public.set_team_role(p_user uuid, p_role text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_role is not null and p_role not in ('elder', 'moderator') then raise exception 'Unknown role'; end if;
  perform public.require_outrank(p_user);
  if public.role_rank(p_role) >= public.my_rank() then raise exception 'You can only give roles below your own'; end if;
  update public.profiles set role = p_role where id = p_user;
  perform public.log_mod_action(p_user, 'set_role', coalesce(p_role, 'member'));
end $$;

-- Who can call what over the API.
revoke execute on function public.role_rank(text) from public;
revoke execute on function public.user_rank(uuid) from public, anon;
revoke execute on function public.my_rank() from public, anon;
revoke execute on function public.is_staff() from public, anon;
revoke execute on function public.not_banned() from public, anon;
revoke execute on function public.sync_admin_flag() from public, anon, authenticated;
revoke execute on function public.log_mod_action(uuid, text, text) from public, anon, authenticated;
revoke execute on function public.require_outrank(uuid) from public, anon;
revoke execute on function public.mod_delete(text, uuid) from public, anon;
revoke execute on function public.mod_ban(uuid, integer, text) from public, anon;
revoke execute on function public.mod_unban(uuid) from public, anon;
revoke execute on function public.mod_wipe(uuid) from public, anon;
revoke execute on function public.set_team_role(uuid, text) from public, anon;
grant execute on function public.role_rank(text) to anon, authenticated;
grant execute on function public.user_rank(uuid) to authenticated;
grant execute on function public.my_rank() to authenticated;
grant execute on function public.is_staff() to authenticated;
grant execute on function public.not_banned() to authenticated;
grant execute on function public.require_outrank(uuid) to authenticated;
grant execute on function public.mod_delete(text, uuid) to authenticated;
grant execute on function public.mod_ban(uuid, integer, text) to authenticated;
grant execute on function public.mod_unban(uuid) to authenticated;
grant execute on function public.mod_wipe(uuid) to authenticated;
grant execute on function public.set_team_role(uuid, text) to authenticated;
