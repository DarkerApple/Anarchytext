-- ===================================================================
-- Notifications (written only by triggers, never directly by clients)
-- ===================================================================
create or replace function public.notify(p_recipient uuid, p_actor uuid, p_type text, p_kind text, p_target text, p_extra text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_recipient is null or p_recipient = p_actor then return; end if;
  if p_type in ('like', 'repost', 'follow', 'thread_vote', 'club_join', 'board_sub') then
    delete from public.notifications n
     where n.recipient = p_recipient and n.type = p_type and n.actor = p_actor and n.target = p_target;
  end if;
  insert into public.notifications (recipient, actor, type, kind, target, extra)
  values (p_recipient, p_actor, p_type, p_kind, p_target, p_extra);
end $$;

create or replace function public.notify_mentions(p_text text, p_actor uuid, p_kind text, p_target text, p_extra text, p_skip uuid[])
returns void language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  for r in
    select distinct p.id
      from public.profiles p
      join (select lower(m[1]) as h from regexp_matches(coalesce(p_text, ''), '@([A-Za-z0-9_]{3,20})', 'g') as m) x on x.h = p.handle
  loop
    if not (r.id = any(coalesce(p_skip, '{}'))) then
      perform public.notify(r.id, p_actor, 'mention', p_kind, p_target, p_extra);
    end if;
  end loop;
end $$;

revoke execute on function public.notify(uuid, uuid, text, text, text, text) from public, anon, authenticated;
revoke execute on function public.notify_mentions(text, uuid, text, text, text, uuid[]) from public, anon, authenticated;

-- ===================================================================
-- New accounts: profile + settings + welcome. The very first account
-- becomes the site admin (can manage the default boards and clubs).
-- ===================================================================
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  h text := lower(coalesce(new.raw_user_meta_data->>'handle', ''));
  n text := left(coalesce(nullif(btrim(new.raw_user_meta_data->>'name'), ''), 'New friend'), 40);
  av jsonb := coalesce(new.raw_user_meta_data->'avatar', '{}'::jsonb);
  first_admin boolean;
begin
  if h !~ '^[a-z0-9_]{3,20}$' then h := 'user_' || substr(replace(new.id::text, '-', ''), 1, 8); end if;
  if exists (select 1 from public.profiles where handle = h) then
    h := left(h, 14) || '_' || substr(replace(new.id::text, '-', ''), 1, 5);
  end if;
  if jsonb_typeof(av) <> 'object' or av->>'type' is distinct from 'gen' then av := '{}'::jsonb; end if;
  select not exists (select 1 from public.profiles where is_admin) into first_admin;
  insert into public.profiles (id, handle, name, avatar, is_admin, unlocked)
  values (new.id, h, n, av, first_admin, jsonb_build_object('newbie', (extract(epoch from now()) * 1000)::bigint));
  insert into public.user_settings (user_id) values (new.id) on conflict do nothing;
  insert into public.notifications (recipient, type) values (new.id, 'welcome');
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ===================================================================
-- Posts
-- ===================================================================
create or replace function public.before_post_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare parent record; n int;
begin
  new.views := 0;
  new.deleted := false;
  new.created_at := now();
  new.edited_at := null;
  new.root_id := null;
  if new.reply_to is not null then
    select id, root_id, club_id into parent from public.posts where id = new.reply_to and not deleted;
    if parent.id is null then raise exception 'That post is no longer available'; end if;
    new.root_id := coalesce(parent.root_id, parent.id);
    new.club_id := parent.club_id;
    new.poll := null;
  end if;
  if new.poll is not null then
    n := jsonb_array_length(new.poll->'options');
    if n < 2 or n > 4 then raise exception 'Polls need 2 to 4 choices'; end if;
    new.poll_counts := array_fill(0, array[n]);
  else
    new.poll_counts := '{}';
  end if;
  return new;
end $$;
create trigger posts_before_insert before insert on public.posts for each row execute function public.before_post_insert();

create or replace function public.after_post_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare parent_author uuid; quoted_author uuid;
begin
  if new.reply_to is not null then
    select author_id into parent_author from public.posts where id = new.reply_to;
    perform public.notify(parent_author, new.author_id, 'reply', 'post', new.id::text, null);
  end if;
  if new.quote_of is not null then
    select author_id into quoted_author from public.posts where id = new.quote_of;
    perform public.notify(quoted_author, new.author_id, 'quote', 'post', new.id::text, null);
  end if;
  perform public.notify_mentions(new.text, new.author_id, 'post', new.id::text, null, array_remove(array[parent_author], null));
  return null;
end $$;
create trigger posts_after_insert after insert on public.posts for each row execute function public.after_post_insert();

create or replace function public.after_like_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.notify((select author_id from public.posts where id = new.post_id), new.user_id, 'like', 'post', new.post_id::text, null);
  return null;
end $$;
create trigger post_likes_after_insert after insert on public.post_likes for each row execute function public.after_like_insert();

create or replace function public.after_repost_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.notify((select author_id from public.posts where id = new.post_id), new.user_id, 'repost', 'post', new.post_id::text, null);
  return null;
end $$;
create trigger post_reposts_after_insert after insert on public.post_reposts for each row execute function public.after_repost_insert();

create or replace function public.before_poll_vote() returns trigger
language plpgsql security definer set search_path = '' as $$
declare p record;
begin
  select poll, poll_counts into p from public.posts where id = new.post_id;
  if p.poll is null then raise exception 'That post has no poll'; end if;
  if (p.poll->>'endsAt')::bigint < (extract(epoch from now()) * 1000)::bigint then raise exception 'This poll has ended'; end if;
  if new.option >= coalesce(array_length(p.poll_counts, 1), 0) then raise exception 'Unknown poll choice'; end if;
  update public.posts set poll_counts[new.option + 1] = poll_counts[new.option + 1] + 1 where id = new.post_id;
  return new;
end $$;
create trigger poll_votes_before_insert before insert on public.poll_votes for each row execute function public.before_poll_vote();

-- ===================================================================
-- Follows, clubs, boards
-- ===================================================================
create or replace function public.after_follow_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.notify(new.followee_id, new.follower_id, 'follow', 'user', new.followee_id::text, null);
  return null;
end $$;
create trigger follows_after_insert after insert on public.follows for each row execute function public.after_follow_insert();

create or replace function public.after_club_join() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.notify((select owner_id from public.clubs where id = new.club_id), new.user_id, 'club_join', 'club', new.club_id::text, null);
  return null;
end $$;
create trigger club_members_after_insert after insert on public.club_members for each row execute function public.after_club_join();

create or replace function public.after_board_sub() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.notify((select owner_id from public.boards where id = new.board_id), new.user_id, 'board_sub', 'board', new.board_id::text, null);
  return null;
end $$;
create trigger board_subs_after_insert after insert on public.board_subs for each row execute function public.after_board_sub();

create or replace function public.before_board_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.next_no := 1;
  new.created_at := now();
  return new;
end $$;
create trigger boards_before_insert before insert on public.boards for each row execute function public.before_board_insert();

-- ===================================================================
-- Threads: board-local numbering, vote tallies, mentions
-- ===================================================================
create or replace function public.before_thread_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  update public.boards set next_no = next_no + 1 where id = new.board_id returning next_no - 1 into n;
  if n is null then raise exception 'Board not found'; end if;
  if new.category_id is not null and not exists (select 1 from public.categories c where c.id = new.category_id and c.board_id = new.board_id) then
    raise exception 'That category belongs to another board';
  end if;
  new.no := n;
  new.notice := false;
  new.views := 0;
  new.up_count := 0;
  new.down_count := 0;
  new.created_at := now();
  new.edited_at := null;
  return new;
end $$;
create trigger threads_before_insert before insert on public.threads for each row execute function public.before_thread_insert();

create or replace function public.after_thread_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.notify_mentions(new.body, new.author_id, 'thread', new.id::text, null, '{}');
  return null;
end $$;
create trigger threads_after_insert after insert on public.threads for each row execute function public.after_thread_insert();

create or replace function public.on_thread_vote() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then
    update public.threads set up_count = up_count - (old.value = 1)::int, down_count = down_count - (old.value = -1)::int where id = old.thread_id;
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    update public.threads set up_count = up_count + (new.value = 1)::int, down_count = down_count + (new.value = -1)::int where id = new.thread_id;
    if new.value = 1 and (tg_op = 'INSERT' or old.value <> 1) then
      perform public.notify((select author_id from public.threads where id = new.thread_id), new.user_id, 'thread_vote', 'thread', new.thread_id::text, null);
    end if;
  end if;
  return null;
end $$;
create trigger thread_votes_tally after insert or update or delete on public.thread_votes for each row execute function public.on_thread_vote();

-- ===================================================================
-- Comments: one level of replies, tallies, notifications
-- ===================================================================
create or replace function public.before_comment_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare parent record;
begin
  if new.parent_id is not null then
    select id, parent_id, thread_id into parent from public.comments where id = new.parent_id;
    if parent.id is null or parent.thread_id <> new.thread_id then raise exception 'Can''t reply to that comment'; end if;
    new.parent_id := coalesce(parent.parent_id, parent.id);
  end if;
  new.deleted := false;
  new.up_count := 0;
  new.down_count := 0;
  new.created_at := now();
  return new;
end $$;
create trigger comments_before_insert before insert on public.comments for each row execute function public.before_comment_insert();

create or replace function public.after_comment_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare t_author uuid; p_author uuid;
begin
  select author_id into t_author from public.threads where id = new.thread_id;
  if new.parent_id is not null then
    select author_id into p_author from public.comments where id = new.parent_id;
    perform public.notify(p_author, new.author_id, 'comment_reply', 'thread', new.thread_id::text, new.id::text);
  end if;
  if p_author is distinct from t_author then
    perform public.notify(t_author, new.author_id, 'comment', 'thread', new.thread_id::text, new.id::text);
  end if;
  perform public.notify_mentions(new.body, new.author_id, 'thread', new.thread_id::text, new.id::text, array_remove(array[t_author, p_author], null));
  return null;
end $$;
create trigger comments_after_insert after insert on public.comments for each row execute function public.after_comment_insert();

create or replace function public.on_comment_vote() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then
    update public.comments set up_count = up_count - (old.value = 1)::int, down_count = down_count - (old.value = -1)::int where id = old.comment_id;
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    update public.comments set up_count = up_count + (new.value = 1)::int, down_count = down_count + (new.value = -1)::int where id = new.comment_id;
  end if;
  return null;
end $$;
create trigger comment_votes_tally after insert or update or delete on public.comment_votes for each row execute function public.on_comment_vote();

-- ===================================================================
-- RPCs the app calls
-- ===================================================================
create or replace function public.increment_views(p_kind text, p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_kind = 'post' then update public.posts set views = views + 1 where id = p_id;
  elsif p_kind = 'thread' then update public.threads set views = views + 1 where id = p_id;
  end if;
end $$;

create or replace function public.toggle_notice(p_thread uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare b uuid; v boolean;
begin
  select board_id into b from public.threads where id = p_thread;
  if b is null then raise exception 'Thread not found'; end if;
  if not public.is_board_manager(b) then raise exception 'Only the board manager can do that'; end if;
  update public.threads set notice = not notice where id = p_thread returning notice into v;
  return v;
end $$;

create or replace function public.remove_category(p_category uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare b uuid; fallback uuid;
begin
  select board_id into b from public.categories where id = p_category;
  if b is null then return; end if;
  if not public.is_board_manager(b) then raise exception 'Only the board manager can do that'; end if;
  select id into fallback from public.categories
   where board_id = b and id <> p_category
   order by (name = 'Chatting') desc, position, created_at limit 1;
  if fallback is null then raise exception 'A board needs at least one category'; end if;
  update public.threads set category_id = fallback where category_id = p_category;
  delete from public.categories where id = p_category;
end $$;

create or replace function public.delete_comment(p_comment uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare c record;
begin
  select cm.id, cm.author_id, t.board_id into c from public.comments cm join public.threads t on t.id = cm.thread_id where cm.id = p_comment;
  if c.id is null then return; end if;
  if c.author_id <> (select auth.uid()) and not public.is_board_manager(c.board_id) then
    raise exception 'You cannot delete this comment';
  end if;
  if exists (select 1 from public.comments where parent_id = p_comment and not deleted) then
    update public.comments set deleted = true, body = '' where id = p_comment;
  else
    delete from public.comments where id = p_comment;
  end if;
end $$;

create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'Not signed in'; end if;
  delete from auth.users where id = (select auth.uid());
end $$;

create or replace function public.handle_available(p_handle text) returns boolean
language sql stable security definer set search_path = '' as $$
  select lower(p_handle) ~ '^[a-z0-9_]{3,20}$' and not exists (select 1 from public.profiles where handle = lower(p_handle))
$$;

revoke execute on function public.increment_views(text, uuid) from public;
revoke execute on function public.toggle_notice(uuid) from public, anon;
revoke execute on function public.remove_category(uuid) from public, anon;
revoke execute on function public.delete_comment(uuid) from public, anon;
revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.increment_views(text, uuid) to anon, authenticated;
grant execute on function public.toggle_notice(uuid) to authenticated;
grant execute on function public.remove_category(uuid) to authenticated;
grant execute on function public.delete_comment(uuid) to authenticated;
grant execute on function public.delete_my_account() to authenticated;
grant execute on function public.handle_available(text) to anon, authenticated;
