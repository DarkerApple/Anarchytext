-- A chat for everyone at a game table (players and the people waiting).
-- Only they can read it; messages go in through send_table_message.
create table public.table_messages (
  id uuid primary key default gen_random_uuid(),
  table_id uuid not null references public.game_tables(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now()
);
create index table_messages_table on public.table_messages (table_id, created_at);
create index table_messages_user on public.table_messages (user_id, created_at);

alter table public.table_messages enable row level security;
revoke all on public.table_messages from anon, authenticated;
grant select, delete on public.table_messages to authenticated;
create policy "people at the table read its chat" on public.table_messages for select to authenticated
  using (exists (select 1 from public.game_table_members m where m.table_id = table_messages.table_id and m.user_id = (select auth.uid())));
create policy "authors and the table's host delete messages" on public.table_messages for delete to authenticated
  using (user_id = (select auth.uid())
         or exists (select 1 from public.game_tables t where t.id = table_messages.table_id and t.host_id = (select auth.uid())));

create or replace function public.send_table_message(p_table uuid, p_body text)
returns public.table_messages language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  recent integer;
  m public.table_messages;
begin
  if me is null then raise exception 'Log in first'; end if;
  if not public.not_banned() then raise exception 'You can’t do that while you’re banned'; end if;
  if not exists (select 1 from public.game_tables t where t.id = p_table and t.ended_at is null) then raise exception 'This table has closed'; end if;
  if not exists (select 1 from public.game_table_members m where m.table_id = p_table and m.user_id = me) then raise exception 'Sit down at the table first'; end if;
  select count(*) into recent from public.table_messages where user_id = me and created_at > now() - interval '10 seconds';
  insert into public.table_messages (table_id, user_id, body) values (p_table, me, public.chat_clean(p_body, recent)) returning * into m;
  update public.game_table_members set last_seen = now() where table_id = p_table and user_id = me;
  return m;
end $$;
revoke all on function public.send_table_message(uuid, text) from public, anon;
grant execute on function public.send_table_message(uuid, text) to authenticated;

alter table public.table_messages replica identity full;
alter publication supabase_realtime add table public.table_messages;
