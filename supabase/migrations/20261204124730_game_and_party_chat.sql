-- Chat for the people in a game (its two players) and in a Watch Party (its members).
-- Only they can read it; messages go in through send_*_message, which checks
-- who you are, the length, and that you're not flooding the room.

create table public.game_messages (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.game_rooms(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now()
);
create index game_messages_room on public.game_messages (room_id, created_at);
create index game_messages_user on public.game_messages (user_id, created_at);

create table public.party_messages (
  id uuid primary key default gen_random_uuid(),
  party_id uuid not null references public.parties(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now()
);
create index party_messages_party on public.party_messages (party_id, created_at);
create index party_messages_user on public.party_messages (user_id, created_at);

alter table public.game_messages enable row level security;
alter table public.party_messages enable row level security;
revoke all on public.game_messages from anon, authenticated;
revoke all on public.party_messages from anon, authenticated;
grant select, delete on public.game_messages to authenticated;
grant select, delete on public.party_messages to authenticated;

create policy "players read their game's chat" on public.game_messages for select to authenticated
  using (exists (select 1 from public.game_players gp where gp.room_id = game_messages.room_id and gp.user_id = (select auth.uid())));
create policy "players delete their own messages" on public.game_messages for delete to authenticated
  using (user_id = (select auth.uid()));

create policy "members read their party's chat" on public.party_messages for select to authenticated
  using (exists (select 1 from public.party_members m where m.party_id = party_messages.party_id and m.user_id = (select auth.uid())));
create policy "authors and the party leader delete messages" on public.party_messages for delete to authenticated
  using (user_id = (select auth.uid())
         or exists (select 1 from public.parties p where p.id = party_messages.party_id and p.host_id = (select auth.uid())));

-- Shared checks for sending.
create or replace function public.chat_clean(p_body text, p_recent integer)
returns text language plpgsql immutable set search_path = '' as $$
declare b text := btrim(coalesce(p_body, ''));
begin
  if b = '' then raise exception 'Write something first'; end if;
  if char_length(b) > 500 then raise exception 'That message is too long'; end if;
  if p_recent >= 8 then raise exception 'You’re sending messages too fast. Wait a moment.'; end if;
  return b;
end $$;

create or replace function public.send_game_message(p_room uuid, p_body text)
returns public.game_messages language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  recent integer;
  m public.game_messages;
begin
  if me is null then raise exception 'Log in first'; end if;
  if not public.not_banned() then raise exception 'You can’t do that while you’re banned'; end if;
  if public.game_seat(p_room, me) is null then raise exception 'Only the players can chat in this game'; end if;
  select count(*) into recent from public.game_messages where user_id = me and created_at > now() - interval '10 seconds';
  insert into public.game_messages (room_id, user_id, body) values (p_room, me, public.chat_clean(p_body, recent)) returning * into m;
  update public.game_players set last_seen = now() where room_id = p_room and user_id = me;
  return m;
end $$;

create or replace function public.send_party_message(p_party uuid, p_body text)
returns public.party_messages language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  recent integer;
  m public.party_messages;
begin
  if me is null then raise exception 'Log in first'; end if;
  if not public.not_banned() then raise exception 'You can’t do that while you’re banned'; end if;
  if not exists (select 1 from public.parties p where p.id = p_party and p.ended_at is null) then raise exception 'This party has ended'; end if;
  if not exists (select 1 from public.party_members m where m.party_id = p_party and m.user_id = me) then raise exception 'Join the party first'; end if;
  select count(*) into recent from public.party_messages where user_id = me and created_at > now() - interval '10 seconds';
  insert into public.party_messages (party_id, user_id, body) values (p_party, me, public.chat_clean(p_body, recent)) returning * into m;
  update public.party_members set last_seen = now() where party_id = p_party and user_id = me;
  return m;
end $$;

revoke all on function public.chat_clean(text, integer) from public, anon;
revoke all on function public.send_game_message(uuid, text) from public, anon;
revoke all on function public.send_party_message(uuid, text) from public, anon;
grant execute on function public.chat_clean(text, integer) to authenticated;
grant execute on function public.send_game_message(uuid, text) to authenticated;
grant execute on function public.send_party_message(uuid, text) to authenticated;

-- Live updates (each person only gets the rows they're allowed to read).
alter table public.game_messages replica identity full;
alter table public.party_messages replica identity full;
alter publication supabase_realtime add table public.game_messages, public.party_messages;
