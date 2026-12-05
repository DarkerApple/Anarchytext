-- The line at a game table: whoever goes to the back gets the exact time
-- (not the transaction's start), so they always end up behind everyone
-- who was already waiting.
create or replace function public.game_finish(p_room uuid, p_winner smallint, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r public.game_rooms;
  rot text;
  s0 uuid;
  s1 uuid;
  w uuid;
  l uuid;
begin
  update public.game_rooms
     set status = 'done', draw_offer = null, ended_at = now(), updated_at = now(),
         result = jsonb_build_object('winner', p_winner, 'reason', p_reason)
   where id = p_room and status <> 'done'
  returning * into r;
  if r.id is null or r.table_id is null then return; end if;
  select user_id into s0 from public.game_players where room_id = p_room and seat = 0;
  select user_id into s1 from public.game_players where room_id = p_room and seat = 1;
  select rotation into rot from public.game_tables where id = r.table_id;
  update public.game_table_members set played = played + 1 where table_id = r.table_id and user_id in (s0, s1);
  if p_winner is not null then
    w := case when p_winner = 0 then s0 else s1 end;
    l := case when p_winner = 0 then s1 else s0 end;
    update public.game_table_members set wins = wins + 1 where table_id = r.table_id and user_id = w;
  end if;
  if p_winner is not null and rot = 'winner' then
    update public.game_table_members set queued_at = clock_timestamp() where table_id = r.table_id and user_id = l;
  else
    update public.game_table_members set queued_at = clock_timestamp() where table_id = r.table_id and user_id = coalesce(w, s0);
    update public.game_table_members set queued_at = clock_timestamp() + interval '1 millisecond' where table_id = r.table_id and user_id = coalesce(l, s1);
  end if;
  update public.game_tables set updated_at = now() where id = r.table_id;
end $$;
