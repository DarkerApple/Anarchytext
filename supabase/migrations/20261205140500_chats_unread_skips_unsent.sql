-- Unsent messages don't count as unread.
create or replace function public.my_chats()
returns table (id uuid, is_group boolean, name text, created_at timestamptz, members integer, faces uuid[],
  last_read bigint, muted boolean, unread integer,
  msg_id bigint, msg_user uuid, msg_kind text, msg_body text, msg_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select r.id, r.is_group, r.name, r.created_at,
    (select count(*) from public.chat_members x where x.room_id = r.id)::int,
    array(select x.user_id from public.chat_members x where x.room_id = r.id and x.user_id <> m.user_id order by x.joined_at limit 4),
    m.last_read, m.muted,
    (select count(*) from (select 1 from public.chat_messages c
      where c.room_id = r.id and c.id > greatest(m.last_read, m.since) and c.user_id is distinct from m.user_id and c.kind <> 'x' limit 301) z)::int,
    lm.id, lm.user_id, lm.kind, left(lm.body, 200), lm.created_at
  from public.chat_members m
  join public.chat_rooms r on r.id = m.room_id
  left join lateral (select c.* from public.chat_messages c where c.room_id = r.id and c.id > m.since order by c.id desc limit 1) lm on true
  where m.user_id = (select auth.uid()) and not m.hidden
  order by coalesce(lm.created_at, r.created_at) desc
  limit 300;
$$;
