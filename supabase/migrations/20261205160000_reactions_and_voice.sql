-- Reactions on chat messages (emoji under a message, like a chat app), and
-- who may join a room's voice call.
--
-- Rooms are named "<kind>:<id>": chat (a messenger chat), game, party,
-- surf (Wander) and table. Only the people in a room can see its reactions
-- or join its call.

-- Is the person signed in part of this room?
create or replace function public.in_room(p_room text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  k text := split_part(p_room, ':', 1);
  rid uuid;
begin
  if me is null then return false; end if;
  begin rid := split_part(p_room, ':', 2)::uuid; exception when others then return false; end;
  if k = 'chat' then return exists (select 1 from public.chat_members m where m.room_id = rid and m.user_id = me);
  elsif k = 'game' then return exists (select 1 from public.game_players p where p.room_id = rid and p.user_id = me);
  elsif k = 'party' then return exists (select 1 from public.party_members m where m.party_id = rid and m.user_id = me);
  elsif k = 'surf' then return exists (select 1 from public.surf_members m where m.room_id = rid and m.user_id = me);
  elsif k = 'table' then return exists (select 1 from public.game_table_members m where m.table_id = rid and m.user_id = me);
  end if;
  return false;
end $$;
revoke all on function public.in_room(text) from public, anon;
grant execute on function public.in_room(text) to authenticated;

-- One row per person per message: the emoji they put on it.
create table public.reactions (
  room text not null check (char_length(room) <= 80),
  message_id text not null check (char_length(message_id) <= 64),
  user_id uuid not null references public.profiles(id) on delete cascade,
  emojis text[] not null default '{}',
  updated_at timestamptz not null default now(),
  primary key (room, message_id, user_id)
);
alter table public.reactions enable row level security;
revoke all on public.reactions from anon, authenticated;
grant select on public.reactions to authenticated;
create policy "people in a room see its reactions" on public.reactions for select to authenticated
  using (public.in_room(room));

-- Put an emoji on a message, or take it off.
create or replace function public.react(p_room text, p_message text, p_emoji text, p_on boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  k text := split_part(p_room, ':', 1);
  rid uuid;
  e text := btrim(coalesce(p_emoji, ''));
  ok boolean;
  cur text[];
begin
  if me is null then raise exception 'Log in first'; end if;
  if not public.not_banned() then raise exception 'You can’t do that while you’re banned'; end if;
  if not public.in_room(p_room) then raise exception 'You’re not in this chat'; end if;
  if e = '' or char_length(e) > 16 or e ~ '[[:alnum:][:space:]<>]' then raise exception 'That isn’t an emoji'; end if;
  rid := split_part(p_room, ':', 2)::uuid;
  -- The message has to be in that room.
  if k = 'chat' then
    ok := p_message ~ '^\d{1,18}$' and exists (select 1 from public.chat_messages c where c.id = p_message::bigint and c.room_id = rid and c.id > public.chat_since(rid));
  else
    begin
      ok := case k
        when 'game' then exists (select 1 from public.game_messages x where x.id = p_message::uuid and x.room_id = rid)
        when 'party' then exists (select 1 from public.party_messages x where x.id = p_message::uuid and x.party_id = rid)
        when 'surf' then exists (select 1 from public.surf_messages x where x.id = p_message::uuid and x.room_id = rid)
        when 'table' then exists (select 1 from public.table_messages x where x.id = p_message::uuid and x.table_id = rid)
        else false end;
    exception when others then ok := false;
    end;
  end if;
  if not ok then raise exception 'That message is gone'; end if;
  select emojis into cur from public.reactions where room = p_room and message_id = p_message and user_id = me;
  if coalesce(p_on, true) then
    if e = any(coalesce(cur, '{}')) then return; end if;
    if cardinality(coalesce(cur, '{}')) >= 10 then raise exception 'That’s enough reactions on one message'; end if;
    if (select count(distinct x) from public.reactions r, unnest(r.emojis) x where r.room = p_room and r.message_id = p_message) >= 20 and
       not exists (select 1 from public.reactions r where r.room = p_room and r.message_id = p_message and e = any(r.emojis)) then
      raise exception 'That message has lots of reactions already';
    end if;
    insert into public.reactions (room, message_id, user_id, emojis) values (p_room, p_message, me, array[e])
    on conflict (room, message_id, user_id) do update set emojis = array_append(public.reactions.emojis, e), updated_at = now();
  else
    update public.reactions set emojis = array_remove(emojis, e), updated_at = now() where room = p_room and message_id = p_message and user_id = me;
  end if;
end $$;
revoke all on function public.react(text, text, text, boolean) from public, anon;
grant execute on function public.react(text, text, text, boolean) to authenticated;

alter table public.reactions replica identity full;
alter publication supabase_realtime add table public.reactions;

-- Voice calls run person to person; the call's private channel
-- ("voice:<room>") only lets people in the room in.
create policy "people in a room can listen in its voice channel" on realtime.messages for select to authenticated
  using (realtime.messages.extension in ('broadcast', 'presence')
         and (select realtime.topic()) like 'voice:%'
         and public.in_room(substr((select realtime.topic()), 7)));
create policy "people in a room can talk in its voice channel" on realtime.messages for insert to authenticated
  with check (realtime.messages.extension in ('broadcast', 'presence')
              and (select realtime.topic()) like 'voice:%'
              and public.in_room(substr((select realtime.topic()), 7)));
