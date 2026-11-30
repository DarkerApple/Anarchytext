-- Trigger functions are only ever fired by the database; nobody should call them over the API.
do $$
declare f text;
begin
  foreach f in array array[
    'after_board_sub()', 'after_club_join()', 'after_comment_insert()', 'after_follow_insert()', 'after_like_insert()',
    'after_post_insert()', 'after_repost_insert()', 'after_thread_insert()', 'before_board_insert()', 'before_comment_insert()',
    'before_poll_vote()', 'before_post_insert()', 'before_thread_insert()', 'handle_new_user()', 'on_comment_vote()', 'on_thread_vote()'
  ] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
  end loop;
end $$;

-- Read-only helpers only touch public tables, so they can run with the caller's rights.
create or replace function public.is_admin() returns boolean
language sql stable security invoker set search_path = '' as $$
  select coalesce((select p.is_admin from public.profiles p where p.id = (select auth.uid())), false)
$$;

create or replace function public.is_board_manager(p_board uuid) returns boolean
language sql stable security invoker set search_path = '' as $$
  select exists (select 1 from public.boards b where b.id = p_board and b.owner_id = (select auth.uid()))
      or public.is_admin()
$$;

create or replace function public.handle_available(p_handle text) returns boolean
language sql stable security invoker set search_path = '' as $$
  select lower(p_handle) ~ '^[a-z0-9_]{3,20}$' and not exists (select 1 from public.profiles where handle = lower(p_handle))
$$;

revoke execute on function public.is_admin() from public, anon;
revoke execute on function public.is_board_manager(uuid) from public, anon;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.is_board_manager(uuid) to authenticated;
