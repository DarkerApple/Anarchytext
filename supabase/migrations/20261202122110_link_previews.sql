-- Link previews: the title, text and picture of web pages people link to in
-- posts. Filled by the `link-preview` Edge Function (it fetches the page
-- server-side and keeps the picture in our own storage); everyone can read.
create table if not exists public.link_previews (
  url text primary key check (char_length(url) <= 2048),
  title text,
  description text,
  site_name text,
  image jsonb,                              -- { src, w, h } in the media bucket, or null
  ok boolean not null default true,         -- false: the page had nothing to show (cached miss)
  requested_by uuid references public.profiles(id) on delete set null,
  fetched_at timestamptz not null default now()
);

create index if not exists link_previews_requested_idx on public.link_previews (requested_by, fetched_at desc);

alter table public.link_previews enable row level security;

drop policy if exists "anyone can read link previews" on public.link_previews;
create policy "anyone can read link previews" on public.link_previews for select using (true);
-- No insert/update/delete policies: only the Edge Function (service role) writes.

revoke insert, update, delete on public.link_previews from anon, authenticated;
grant select on public.link_previews to anon, authenticated;
