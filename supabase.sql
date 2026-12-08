-- HiddenLeaks migration 001. Safe to run again; it removes no tables or rows.
create table if not exists public.hl_profiles (
  id uuid primary key references auth.users on delete cascade,
  username text unique check (username ~ '^[A-Za-z0-9_]{3,24}$'),
  created_at timestamptz not null default now());
create table if not exists public.hl_settings (
  user_id uuid primary key default auth.uid() references auth.users on delete cascade,
  preferences jsonb not null default '{}' check (pg_column_size(preferences) < 4000));
create table if not exists public.hl_favorites (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  created_at timestamptz not null default now(),
  primary key (user_id, name));
create table if not exists public.hl_lockers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  kind text not null default 'locker' check (kind in ('locker','collection')),
  name text not null check (char_length(name) between 1 and 40),
  items jsonb not null default '[]' check (jsonb_typeof(items) = 'array' and pg_column_size(items) < 20000),
  is_public boolean not null default false,
  created_at timestamptz not null default now());
create index if not exists hl_lockers_user on public.hl_lockers (user_id);
create table if not exists public.hl_scanner_state (
  id int primary key, data jsonb not null, updated_at timestamptz not null default now());

alter table public.hl_profiles enable row level security;
alter table public.hl_settings enable row level security;
alter table public.hl_favorites enable row level security;
alter table public.hl_lockers enable row level security;
alter table public.hl_scanner_state enable row level security;  -- no policies: server only

revoke all on public.hl_profiles, public.hl_settings, public.hl_favorites, public.hl_lockers, public.hl_scanner_state from anon, authenticated;
grant select on public.hl_profiles, public.hl_lockers to anon;
grant select, insert, update, delete on public.hl_profiles, public.hl_settings, public.hl_favorites, public.hl_lockers to authenticated;
grant all on public.hl_scanner_state to service_role;

drop policy if exists hl_profiles_read on public.hl_profiles;
create policy hl_profiles_read on public.hl_profiles for select using (true);
drop policy if exists hl_profiles_own on public.hl_profiles;
create policy hl_profiles_own on public.hl_profiles for all to authenticated using (id = auth.uid()) with check (id = auth.uid());
drop policy if exists hl_settings_own on public.hl_settings;
create policy hl_settings_own on public.hl_settings for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists hl_favorites_own on public.hl_favorites;
create policy hl_favorites_own on public.hl_favorites for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists hl_lockers_read on public.hl_lockers;
create policy hl_lockers_read on public.hl_lockers for select using (is_public or user_id = auth.uid());
drop policy if exists hl_lockers_own on public.hl_lockers;
create policy hl_lockers_own on public.hl_lockers for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
