-- Run this in your Supabase SQL editor to set up timOR

-- Users table (just two rows: riham and omar)
create table if not exists users (
  id text primary key,
  sleep_status boolean not null default false,
  sleep_updated_at timestamptz not null default now()
);

-- Tasks table
create table if not exists tasks (
  id uuid primary key default gen_random_uuid(),
  user_id text not null references users(id),
  date date not null,
  title text not null,
  description text,
  estimated_minutes integer not null default 0,
  actual_seconds integer not null default 0,
  timer_started_at timestamptz,
  is_complete boolean not null default false,
  created_at timestamptz not null default now()
);

-- Seed the two users
insert into users (id, sleep_status, sleep_updated_at)
values
  ('riham', false, now()),
  ('omar',  false, now())
on conflict (id) do nothing;

-- Enable Row Level Security (but allow all since no auth)
alter table users enable row level security;
alter table tasks enable row level security;

-- Allow all operations (public access — the URL is the secret)
create policy "allow all on users" on users for all using (true) with check (true);
create policy "allow all on tasks" on tasks for all using (true) with check (true);

-- Enable real-time for both tables
-- Go to: Supabase Dashboard > Database > Replication > Tables
-- and toggle on "users" and "tasks"

-- Card looks: a saved color + pattern per card, keyed by normalized title + description
create table if not exists card_styles (
  id uuid primary key default gen_random_uuid(),
  user_id text not null references users(id),
  title_key text not null,
  desc_key text not null default '',
  color text not null default 'none',
  pattern text not null default 'plain',
  updated_at timestamptz not null default now(),
  unique (user_id, title_key, desc_key)
);
alter table card_styles enable row level security;
create policy "allow all on card_styles" on card_styles for all using (true) with check (true);
alter publication supabase_realtime add table card_styles;

-- Work History: one row per timer run of 60s+ (written by lib/workSessions.ts)
create table if not exists work_sessions (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references tasks(id) on delete cascade,
  user_id text not null references users(id),
  started_at timestamptz not null,
  ended_at timestamptz not null,
  seconds integer not null,
  kind text not null default 'timer' -- 'timer' | 'marked_done'
);
create index if not exists work_sessions_task_id_idx on work_sessions (task_id);
alter table work_sessions enable row level security;
create policy "allow all on work_sessions" on work_sessions for all using (true) with check (true);

-- If work_sessions already exists without it:
alter table work_sessions add column if not exists kind text not null default 'timer';

-- Optional scheduled time range on a task (e.g. a class from 3:30 to 4:50 PM)
alter table tasks add column if not exists start_time time;
alter table tasks add column if not exists end_time time;
