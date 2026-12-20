alter table public.artifacts
  add column if not exists source text not null default 'seed';

create table if not exists public.personas (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null unique references public.profiles(id) on delete cascade,
  display_name text not null,
  handle text not null,
  bio text not null default '',
  vibe text not null default 'bold',
  tone text not null default 'playful',
  interests text[] not null default '{}',
  artifact_kinds text[] not null default '{}',
  delivery_time text not null default 'morning',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.personas enable row level security;

drop policy if exists "personas select own" on public.personas;
create policy "personas select own"
  on public.personas for select
  using (profile_id = auth.uid());

drop policy if exists "personas insert own" on public.personas;
create policy "personas insert own"
  on public.personas for insert
  with check (profile_id = auth.uid());

drop policy if exists "personas update own" on public.personas;
create policy "personas update own"
  on public.personas for update
  using (profile_id = auth.uid())
  with check (profile_id = auth.uid());

grant select, insert, update on public.personas to authenticated;
