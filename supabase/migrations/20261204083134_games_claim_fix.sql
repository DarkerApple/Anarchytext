-- Your opponent has been gone for a minute: the win is yours.
-- (The first version's "seat" variable clashed with the column name.)
create or replace function public.game_claim(p_room uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  g public.game_rooms;
  my_seat smallint;
begin
  g := public.game_require_player(p_room);
  my_seat := public.game_seat(p_room, (select auth.uid()));
  if g.status <> 'playing' then return; end if;
  if exists (select 1 from public.game_players gp where gp.room_id = p_room and gp.seat <> my_seat and gp.last_seen > now() - interval '60 seconds') then
    raise exception 'They’re still here — give them a minute';
  end if;
  perform public.game_finish(p_room, my_seat, 'away');
end $$;
