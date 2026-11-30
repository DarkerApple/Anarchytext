-- ===================================================================
-- Anarchytext core schema
-- ===================================================================

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  handle text not null unique check (handle ~ '^[a-z0-9_]{3,20}$'),
  name text not null check (char_length(name) between 1 and 40),
  bio text not null default '' check (char_length(bio) <= 200),
  location text not null default '' check (char_length(location) <= 40),
  website text not null default '' check (char_length(website) <= 120),
  pronouns text not null default '' check (char_length(pronouns) <= 24),
  avatar jsonb not null default '{}'::jsonb,
  banner jsonb not null default '{"type":"grad","value":0}'::jsonb,
  accent text check (accent is null or accent ~ '^#[0-9a-fA-F]{3,8}$'),
  title jsonb default '{"kind":"badge","id":"newbie"}'::jsonb,
  featured_club uuid,
  pinned_post uuid,
  unlocked jsonb not null default '{}'::jsonb,
  is_admin boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.user_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  muted uuid[] not null default '{}',
  blocked uuid[] not null default '{}',
  muted_words text[] not null default '{}',
  hidden uuid[] not null default '{}',
  bookmarks jsonb not null default '[]'::jsonb,
  prefs jsonb not null default '{}'::jsonb,
  appearance jsonb
);

create table public.clubs (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,30}$'),
  name text not null check (char_length(name) between 2 and 40),
  description text not null default '' check (char_length(description) <= 200),
  icon text not null default '🌷' check (char_length(icon) <= 8),
  color text not null default '#ffc7d9' check (color ~ '^#[0-9a-fA-F]{3,8}$'),
  rules text not null default '' check (char_length(rules) <= 600),
  owner_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.club_members (
  club_id uuid not null references public.clubs(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (club_id, user_id)
);

create table public.boards (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,30}$'),
  name text not null check (char_length(name) between 2 and 40),
  description text not null default '' check (char_length(description) <= 200),
  icon text not null default '💬' check (char_length(icon) <= 8),
  color text not null default '#f6a5c0' check (color ~ '^#[0-9a-fA-F]{3,8}$'),
  owner_id uuid references public.profiles(id) on delete set null,
  allow_user_categories boolean not null default true,
  best_threshold integer not null default 10 check (best_threshold between 1 and 999),
  next_no integer not null default 1,
  created_at timestamptz not null default now()
);

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  board_id uuid not null references public.boards(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 16),
  color text not null default '#7cc4a8' check (color ~ '^#[0-9a-fA-F]{3,8}$'),
  position integer not null default 0,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index categories_board_name_key on public.categories (board_id, lower(name));

create table public.board_subs (
  board_id uuid not null references public.boards(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (board_id, user_id)
);

create table public.posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles(id) on delete cascade,
  text text not null default '' check (char_length(text) <= 1000),
  media jsonb not null default '[]'::jsonb,
  poll jsonb,
  poll_counts integer[] not null default '{}',
  reply_to uuid references public.posts(id) on delete set null,
  root_id uuid,
  quote_of uuid references public.posts(id) on delete set null,
  club_id uuid references public.clubs(id) on delete set null,
  sensitive boolean not null default false,
  deleted boolean not null default false,
  views integer not null default 0,
  created_at timestamptz not null default now(),
  edited_at timestamptz
);

create table public.post_likes (
  post_id uuid not null references public.posts(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

create table public.post_reposts (
  post_id uuid not null references public.posts(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

create table public.poll_votes (
  post_id uuid not null references public.posts(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  option smallint not null check (option between 0 and 3),
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

create table public.follows (
  follower_id uuid not null references public.profiles(id) on delete cascade,
  followee_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, followee_id),
  check (follower_id <> followee_id)
);

create table public.threads (
  id uuid primary key default gen_random_uuid(),
  board_id uuid not null references public.boards(id) on delete cascade,
  no integer not null default 0,
  author_id uuid not null references public.profiles(id) on delete cascade,
  title text not null check (char_length(title) between 2 and 120),
  body text not null default '' check (char_length(body) <= 12000),
  media jsonb not null default '[]'::jsonb,
  category_id uuid references public.categories(id) on delete set null,
  tags text[] not null default '{}',
  nsfw boolean not null default false,
  notice boolean not null default false,
  views integer not null default 0,
  up_count integer not null default 0,
  down_count integer not null default 0,
  created_at timestamptz not null default now(),
  edited_at timestamptz,
  unique (board_id, no)
);

create table public.thread_votes (
  thread_id uuid not null references public.threads(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  value smallint not null check (value in (-1, 1)),
  primary key (thread_id, user_id)
);

create table public.comments (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.threads(id) on delete cascade,
  parent_id uuid references public.comments(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(body) <= 1200),
  deleted boolean not null default false,
  up_count integer not null default 0,
  down_count integer not null default 0,
  created_at timestamptz not null default now()
);

create table public.comment_votes (
  comment_id uuid not null references public.comments(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  value smallint not null check (value in (-1, 1)),
  primary key (comment_id, user_id)
);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient uuid not null references public.profiles(id) on delete cascade,
  actor uuid references public.profiles(id) on delete cascade,
  type text not null,
  kind text,
  target text,
  extra text,
  read boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.profiles add constraint profiles_featured_club_fkey foreign key (featured_club) references public.clubs(id) on delete set null;
alter table public.profiles add constraint profiles_pinned_post_fkey foreign key (pinned_post) references public.posts(id) on delete set null;

-- indexes (foreign keys + common lookups)
create index on public.posts (author_id);
create index on public.posts (reply_to);
create index on public.posts (quote_of);
create index on public.posts (club_id);
create index on public.posts (created_at desc);
create index on public.post_likes (user_id);
create index on public.post_reposts (user_id);
create index on public.poll_votes (user_id);
create index on public.follows (followee_id);
create index on public.club_members (user_id);
create index on public.clubs (owner_id);
create index on public.boards (owner_id);
create index on public.categories (created_by);
create index on public.board_subs (user_id);
create index on public.threads (author_id);
create index on public.threads (category_id);
create index on public.threads (created_at desc);
create index on public.thread_votes (user_id);
create index on public.comments (thread_id);
create index on public.comments (parent_id);
create index on public.comments (author_id);
create index on public.comment_votes (user_id);
create index on public.notifications (recipient, created_at desc);
create index on public.notifications (actor);
create index on public.profiles (featured_club);
create index on public.profiles (pinned_post);
