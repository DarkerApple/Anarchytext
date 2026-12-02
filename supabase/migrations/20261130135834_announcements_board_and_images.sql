-- Picture icons for boards and clubs: a preset ("preset:rocket") or an uploaded image URL.
alter table public.boards add column image text
  check (image is null or image ~ '^preset:[a-z0-9-]{1,30}$' or image ~ '^https://[^\s"''<>]+$');
alter table public.clubs add column image text
  check (image is null or image ~ '^preset:[a-z0-9-]{1,30}$' or image ~ '^https://[^\s"''<>]+$');

-- Who may start threads in a board: everyone, or only its managers (owner/admins).
alter table public.boards add column post_policy text not null default 'everyone'
  check (post_policy in ('everyone', 'managers'));

grant update (image, post_policy) on public.boards to authenticated;
grant update (image) on public.clubs to authenticated;

drop policy "write threads as yourself" on public.threads;
create policy "write threads as yourself" on public.threads for insert to authenticated with check (
  author_id = (select auth.uid())
  and exists (
    select 1 from public.boards b
     where b.id = threads.board_id
       and (b.post_policy = 'everyone' or b.owner_id = (select auth.uid()) or (select public.is_admin()))
  )
);

-- Official announcements board (site-owned; admins manage it and post in it).
insert into public.boards (slug, name, description, icon, color, image, post_policy, allow_user_categories)
values ('announcements', 'Announcements', 'Official news, updates and events from the Anarchytext team.', '📢', '#e4e4e7', 'preset:megaphone', 'managers', false);

insert into public.categories (board_id, name, color, position)
select b.id, c.name, c.color, c.position
  from public.boards b,
       (values ('Notice', '#52525b', 0), ('Update', '#2563eb', 1), ('Event', '#db2777', 2), ('Feedback', '#059669', 3)) as c(name, color, position)
 where b.slug = 'announcements';

-- Keep existing threads by moving them into the announcements board, numbered in order.
with target as (select id from public.boards where slug = 'announcements'),
     cat as (select c.id from public.categories c join target t on t.id = c.board_id where c.name = 'Notice'),
     moved as (
       select th.id, row_number() over (order by th.created_at) as rn
         from public.threads th where th.board_id <> (select id from target)
     )
update public.threads th
   set board_id = (select id from target), category_id = (select id from cat), no = moved.rn
  from moved where moved.id = th.id;

update public.boards
   set next_no = coalesce((select max(no) from public.threads t where t.board_id = boards.id), 0) + 1
 where slug = 'announcements';

-- Start fresh: remove the old default boards and every club.
delete from public.boards where slug <> 'announcements';
delete from public.clubs;
