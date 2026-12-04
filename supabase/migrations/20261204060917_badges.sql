-- ===================================================================
-- Badges: the Owner and Elder Moderators design badges and give them to
-- people; they show on the person's profile. Everyone can see them.
-- ===================================================================
create table public.badges (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 24),
  emoji text not null check (char_length(emoji) between 1 and 16),
  color text not null default '#f2a33c' check (color ~ '^#[0-9a-fA-F]{6}$'),
  description text not null default '' check (char_length(description) <= 120),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index badges_name_unique on public.badges (lower(btrim(name)));

create table public.user_badges (
  user_id uuid not null references public.profiles(id) on delete cascade,
  badge_id uuid not null references public.badges(id) on delete cascade,
  given_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (user_id, badge_id)
);
create index user_badges_badge on public.user_badges (badge_id);
create index user_badges_given_by on public.user_badges (given_by);
create index badges_created_by on public.badges (created_by);

alter table public.badges enable row level security;
alter table public.user_badges enable row level security;

create policy "anyone sees badges" on public.badges for select to anon, authenticated using (true);
create policy "admins create badges" on public.badges for insert to authenticated
  with check ((select public.is_admin()) and (select public.not_banned()) and created_by = (select auth.uid()));
create policy "admins edit badges" on public.badges for update to authenticated
  using ((select public.is_admin()) and (select public.not_banned()))
  with check ((select public.is_admin()) and (select public.not_banned()));
create policy "admins delete badges" on public.badges for delete to authenticated
  using ((select public.is_admin()) and (select public.not_banned()));

-- Awards are read by everyone and written only through give_badge / take_badge.
create policy "anyone sees who has which badge" on public.user_badges for select to anon, authenticated using (true);
revoke insert, update, delete on public.user_badges from anon, authenticated;
revoke update (created_by, created_at) on public.badges from authenticated;

-- The moderation log learns about badges.
alter table public.mod_actions drop constraint mod_actions_action_check;
alter table public.mod_actions add constraint mod_actions_action_check
  check (action in ('delete_post', 'delete_thread', 'delete_comment', 'ban', 'unban', 'wipe', 'set_role', 'give_badge', 'take_badge'));

create or replace function public.give_badge(p_user uuid, p_badge uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare b public.badges;
begin
  if not public.is_admin() then raise exception 'Only the Owner and Elder Moderators can give badges'; end if;
  if not public.not_banned() then raise exception 'You are banned'; end if;
  select * into b from public.badges where id = p_badge;
  if b.id is null then raise exception 'That badge no longer exists'; end if;
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'That account no longer exists'; end if;
  insert into public.user_badges (user_id, badge_id, given_by) values (p_user, p_badge, (select auth.uid()))
  on conflict do nothing;
  if found then
    perform public.log_mod_action(p_user, 'give_badge', b.emoji || ' ' || b.name);
    perform public.notify(p_user, (select auth.uid()), 'badge', 'badge', p_badge::text, null);
  end if;
end $$;

create or replace function public.take_badge(p_user uuid, p_badge uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare b public.badges;
begin
  if not public.is_admin() then raise exception 'Only the Owner and Elder Moderators can take badges away'; end if;
  if not public.not_banned() then raise exception 'You are banned'; end if;
  select * into b from public.badges where id = p_badge;
  delete from public.user_badges where user_id = p_user and badge_id = p_badge;
  if found then
    perform public.log_mod_action(p_user, 'take_badge', coalesce(b.emoji || ' ' || b.name, ''));
    delete from public.notifications where recipient = p_user and type = 'badge' and target = p_badge::text;
  end if;
end $$;

revoke execute on function public.give_badge(uuid, uuid) from public, anon;
revoke execute on function public.take_badge(uuid, uuid) from public, anon;
grant execute on function public.give_badge(uuid, uuid) to authenticated;
grant execute on function public.take_badge(uuid, uuid) to authenticated;

-- Profiles update live when someone gets a badge.
alter publication supabase_realtime add table public.user_badges, public.badges;
alter table public.user_badges replica identity full;
