-- Ready for hundreds of boards: keep counts on the rows themselves so the app
-- no longer has to download every comment and subscription to show numbers,
-- and let comments nest like a real discussion tree.

-- ------------------------------------------------------------- counters ---
alter table public.threads add column if not exists comment_count integer not null default 0;
alter table public.boards add column if not exists subscriber_count integer not null default 0;
alter table public.boards add column if not exists thread_count integer not null default 0;

update public.threads t set comment_count = (select count(*) from public.comments c where c.thread_id = t.id and not c.deleted);
update public.boards b set
  subscriber_count = (select count(*) from public.board_subs s where s.board_id = b.id),
  thread_count = (select count(*) from public.threads t where t.board_id = b.id);

-- Nobody sets these by hand: inserts always start from zero.
create or replace function public.before_board_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.next_no := 1;
  new.created_at := now();
  new.subscriber_count := 0;
  new.thread_count := 0;
  return new;
end $$;

create or replace function public.count_comments()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    update public.threads set comment_count = comment_count + 1 where id = new.thread_id;
  elsif tg_op = 'UPDATE' then
    if new.deleted and not old.deleted then
      update public.threads set comment_count = greatest(comment_count - 1, 0) where id = new.thread_id;
    end if;
  elsif tg_op = 'DELETE' then
    if not old.deleted then
      update public.threads set comment_count = greatest(comment_count - 1, 0) where id = old.thread_id;
    end if;
  end if;
  return null;
end $$;

drop trigger if exists comments_count on public.comments;
create trigger comments_count after insert or update of deleted or delete on public.comments
  for each row execute function public.count_comments();

create or replace function public.count_board_subs()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    update public.boards set subscriber_count = subscriber_count + 1 where id = new.board_id;
  else
    update public.boards set subscriber_count = greatest(subscriber_count - 1, 0) where id = old.board_id;
  end if;
  return null;
end $$;

drop trigger if exists board_subs_count on public.board_subs;
create trigger board_subs_count after insert or delete on public.board_subs
  for each row execute function public.count_board_subs();

create or replace function public.count_threads()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    update public.boards set thread_count = thread_count + 1 where id = new.board_id;
  else
    update public.boards set thread_count = greatest(thread_count - 1, 0) where id = old.board_id;
  end if;
  return null;
end $$;

drop trigger if exists threads_count on public.threads;
create trigger threads_count after insert or delete on public.threads
  for each row execute function public.count_threads();

-- Thread inserts start from zero comments too (the rest is reset already).
create or replace function public.before_thread_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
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
  new.comment_count := 0;
  new.created_at := now();
  new.edited_at := null;
  return new;
end $$;

-- ------------------------------------------------------ nested comments ---
-- Replies nest up to 8 levels; a reply to the deepest level becomes its sibling.
create or replace function public.before_comment_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
declare parent record; depth int := 0; cur uuid;
begin
  if new.parent_id is not null then
    select id, parent_id, thread_id into parent from public.comments where id = new.parent_id;
    if parent.id is null or parent.thread_id <> new.thread_id then raise exception 'Can''t reply to that comment'; end if;
    cur := parent.parent_id;
    while cur is not null and depth < 16 loop
      depth := depth + 1;
      select c.parent_id into cur from public.comments c where c.id = cur;
    end loop;
    if depth >= 7 then new.parent_id := parent.parent_id; end if;
  end if;
  new.deleted := false;
  new.up_count := 0;
  new.down_count := 0;
  new.created_at := now();
  return new;
end $$;

-- ---------------------------------------------------------------- reads ---
-- Board pages list a board's threads newest first; profiles list a person's.
create index if not exists threads_board_created_idx on public.threads (board_id, created_at desc);
create index if not exists threads_author_created_idx on public.threads (author_id, created_at desc);

revoke execute on function public.count_comments() from public, anon, authenticated;
revoke execute on function public.count_board_subs() from public, anon, authenticated;
revoke execute on function public.count_threads() from public, anon, authenticated;
