-- The message variable was called "m", the same as the party_members alias
-- inside the function, so "m.party_id" was ambiguous.
create or replace function public.send_party_message(p_party uuid, p_body text)
returns public.party_messages language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  recent integer;
  msg public.party_messages;
begin
  if me is null then raise exception 'Log in first'; end if;
  if not public.not_banned() then raise exception 'You can’t do that while you’re banned'; end if;
  if not exists (select 1 from public.parties pa where pa.id = p_party and pa.ended_at is null) then raise exception 'This party has ended'; end if;
  if not exists (select 1 from public.party_members pm where pm.party_id = p_party and pm.user_id = me) then raise exception 'Join the party first'; end if;
  select count(*) into recent from public.party_messages pmsg where pmsg.user_id = me and pmsg.created_at > now() - interval '10 seconds';
  insert into public.party_messages (party_id, user_id, body) values (p_party, me, public.chat_clean(p_body, recent)) returning * into msg;
  update public.party_members pm set last_seen = now() where pm.party_id = p_party and pm.user_id = me;
  return msg;
end $$;

create or replace function public.send_game_message(p_room uuid, p_body text)
returns public.game_messages language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  recent integer;
  msg public.game_messages;
begin
  if me is null then raise exception 'Log in first'; end if;
  if not public.not_banned() then raise exception 'You can’t do that while you’re banned'; end if;
  if public.game_seat(p_room, me) is null then raise exception 'Only the players can chat in this game'; end if;
  select count(*) into recent from public.game_messages gm where gm.user_id = me and gm.created_at > now() - interval '10 seconds';
  insert into public.game_messages (room_id, user_id, body) values (p_room, me, public.chat_clean(p_body, recent)) returning * into msg;
  update public.game_players gp set last_seen = now() where gp.room_id = p_room and gp.user_id = me;
  return msg;
end $$;
