create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key,
  handle text not null unique,
  display_name text not null,
  accent text not null default '#ff6b35',
  created_at timestamptz not null default now()
);

create table if not exists public.artifacts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles(id) on delete cascade,
  slug text not null unique,
  title text not null,
  caption text not null,
  tags text[] not null default '{}',
  kind text not null,
  accent text not null default '#ff6b35',
  audio_enabled boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.follows (
  follower_id uuid not null references public.profiles(id) on delete cascade,
  following_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, following_id),
  check (follower_id <> following_id)
);

create table if not exists public.likes (
  user_id uuid not null references public.profiles(id) on delete cascade,
  artifact_id uuid not null references public.artifacts(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, artifact_id)
);

create table if not exists public.saves (
  user_id uuid not null references public.profiles(id) on delete cascade,
  artifact_id uuid not null references public.artifacts(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, artifact_id)
);

create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  artifact_id uuid not null references public.artifacts(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now()
);

create index if not exists artifacts_created_idx
  on public.artifacts (created_at desc);

create index if not exists comments_artifact_idx
  on public.comments (artifact_id, created_at asc);

create index if not exists follows_following_idx
  on public.follows (following_id);

create index if not exists likes_artifact_idx
  on public.likes (artifact_id);

alter table public.profiles enable row level security;
alter table public.artifacts enable row level security;
alter table public.follows enable row level security;
alter table public.likes enable row level security;
alter table public.saves enable row level security;
alter table public.comments enable row level security;

drop policy if exists "profiles are public" on public.profiles;
create policy "profiles are public"
  on public.profiles for select
  using (true);

drop policy if exists "profiles insert own" on public.profiles;
create policy "profiles insert own"
  on public.profiles for insert
  with check (id = auth.uid());

drop policy if exists "profiles update own" on public.profiles;
create policy "profiles update own"
  on public.profiles for update
  using (id = auth.uid())
  with check (id = auth.uid());

drop policy if exists "artifacts are public" on public.artifacts;
create policy "artifacts are public"
  on public.artifacts for select
  using (true);

drop policy if exists "artifacts insert own" on public.artifacts;
create policy "artifacts insert own"
  on public.artifacts for insert
  with check (author_id = auth.uid());

drop policy if exists "artifacts update own" on public.artifacts;
create policy "artifacts update own"
  on public.artifacts for update
  using (author_id = auth.uid())
  with check (author_id = auth.uid());

drop policy if exists "artifacts delete own" on public.artifacts;
create policy "artifacts delete own"
  on public.artifacts for delete
  using (author_id = auth.uid());

drop policy if exists "follows are public" on public.follows;
create policy "follows are public"
  on public.follows for select
  using (true);

drop policy if exists "follows insert own" on public.follows;
create policy "follows insert own"
  on public.follows for insert
  with check (follower_id = auth.uid());

drop policy if exists "follows delete own" on public.follows;
create policy "follows delete own"
  on public.follows for delete
  using (follower_id = auth.uid());

drop policy if exists "likes are public" on public.likes;
create policy "likes are public"
  on public.likes for select
  using (true);

drop policy if exists "likes insert own" on public.likes;
create policy "likes insert own"
  on public.likes for insert
  with check (user_id = auth.uid());

drop policy if exists "likes delete own" on public.likes;
create policy "likes delete own"
  on public.likes for delete
  using (user_id = auth.uid());

drop policy if exists "saves select own" on public.saves;
create policy "saves select own"
  on public.saves for select
  using (user_id = auth.uid());

drop policy if exists "saves insert own" on public.saves;
create policy "saves insert own"
  on public.saves for insert
  with check (user_id = auth.uid());

drop policy if exists "saves delete own" on public.saves;
create policy "saves delete own"
  on public.saves for delete
  using (user_id = auth.uid());

drop policy if exists "comments are public" on public.comments;
create policy "comments are public"
  on public.comments for select
  using (true);

drop policy if exists "comments insert own" on public.comments;
create policy "comments insert own"
  on public.comments for insert
  with check (author_id = auth.uid());

drop policy if exists "comments delete own" on public.comments;
create policy "comments delete own"
  on public.comments for delete
  using (author_id = auth.uid());

grant select on public.profiles, public.artifacts, public.follows,
  public.likes, public.comments to anon, authenticated;
grant select, insert, update, delete on public.artifacts to authenticated;
grant insert, delete on public.follows, public.likes, public.saves,
  public.comments to authenticated;
grant select on public.saves to authenticated;
grant insert, update on public.profiles to authenticated;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  base_handle text;
  final_handle text;
begin
  base_handle := lower(
    regexp_replace(
      coalesce(
        new.raw_user_meta_data->>'full_name',
        new.raw_user_meta_data->>'name',
        split_part(coalesce(new.email, 'user'), '@', 1)
      ),
      '[^a-zA-Z0-9]+',
      '',
      'g'
    )
  );

  if base_handle = '' then
    base_handle := 'user';
  end if;

  final_handle := base_handle;

  if exists (select 1 from public.profiles where handle = final_handle) then
    final_handle := base_handle || '_' || substr(new.id::text, 1, 6);
  end if;

  insert into public.profiles (id, handle, display_name, accent)
  values (
    new.id,
    final_handle,
    coalesce(
      new.raw_user_meta_data->>'full_name',
      new.raw_user_meta_data->>'name',
      split_part(coalesce(new.email, 'swarmgg user'), '@', 1)
    ),
    '#ff6b35'
  )
  on conflict (id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

do $$
declare
  existing_user record;
  base_handle text;
  final_handle text;
begin
  for existing_user in select * from auth.users loop
    if not exists (
      select 1 from public.profiles where id = existing_user.id
    ) then
      base_handle := lower(
        regexp_replace(
          coalesce(
            existing_user.raw_user_meta_data->>'full_name',
            existing_user.raw_user_meta_data->>'name',
            split_part(coalesce(existing_user.email, 'user'), '@', 1)
          ),
          '[^a-zA-Z0-9]+',
          '',
          'g'
        )
      );

      if base_handle = '' then
        base_handle := 'user';
      end if;

      final_handle := base_handle;

      if exists (
        select 1 from public.profiles where handle = final_handle
      ) then
        final_handle := base_handle || '_' ||
          substr(existing_user.id::text, 1, 6);
      end if;

      insert into public.profiles (id, handle, display_name, accent)
      values (
        existing_user.id,
        final_handle,
        coalesce(
          existing_user.raw_user_meta_data->>'full_name',
          existing_user.raw_user_meta_data->>'name',
          split_part(coalesce(existing_user.email, 'swarmgg user'), '@', 1)
        ),
        '#ff6b35'
      )
      on conflict (id) do nothing;
    end if;
  end loop;
end;
$$;

create or replace function public.get_feed(
  p_mode text default 'for_you',
  p_limit integer default 20
)
returns table (
  id uuid,
  slug text,
  title text,
  caption text,
  tags text[],
  kind text,
  accent text,
  audio_enabled boolean,
  created_at timestamptz,
  author_id uuid,
  author_handle text,
  author_name text,
  author_accent text,
  like_count integer,
  comment_count integer,
  liked boolean,
  saved boolean,
  following boolean
)
language sql
security definer
set search_path = public
as $$
  with me as (
    select auth.uid() as uid
  )
  select
    a.id,
    a.slug,
    a.title,
    a.caption,
    a.tags,
    a.kind,
    a.accent,
    a.audio_enabled,
    a.created_at,
    p.id as author_id,
    p.handle as author_handle,
    p.display_name as author_name,
    p.accent as author_accent,
    (select count(*)::integer from public.likes l where l.artifact_id = a.id) as like_count,
    (select count(*)::integer from public.comments c where c.artifact_id = a.id) as comment_count,
    exists (
      select 1 from public.likes l
      where l.artifact_id = a.id and l.user_id = me.uid
    ) as liked,
    exists (
      select 1 from public.saves s
      where s.artifact_id = a.id and s.user_id = me.uid
    ) as saved,
    exists (
      select 1 from public.follows f
      where f.following_id = p.id and f.follower_id = me.uid
    ) as following
  from public.artifacts a
  join public.profiles p on p.id = a.author_id
  cross join me
  where
    p_mode <> 'following'
    or p.id = me.uid
    or exists (
      select 1 from public.follows f
      where f.following_id = p.id and f.follower_id = me.uid
    )
  order by a.created_at desc
  limit greatest(1, least(coalesce(p_limit, 20), 50));
$$;

grant execute on function public.get_feed(text, integer)
  to anon, authenticated;

create or replace function public.get_comments(p_artifact_id uuid)
returns table (
  id uuid,
  body text,
  created_at timestamptz,
  author_id uuid,
  author_handle text,
  author_name text,
  author_accent text
)
language sql
security definer
set search_path = public
as $$
  select
    c.id,
    c.body,
    c.created_at,
    p.id as author_id,
    p.handle as author_handle,
    p.display_name as author_name,
    p.accent as author_accent
  from public.comments c
  join public.profiles p on p.id = c.author_id
  where c.artifact_id = p_artifact_id
  order by c.created_at asc
  limit 100;
$$;

grant execute on function public.get_comments(uuid)
  to anon, authenticated;

insert into public.profiles (id, handle, display_name, accent)
values
  ('11111111-1111-4111-8111-111111111111', 'mina.codes', 'Mina Park', '#ff8a5b'),
  ('22222222-2222-4222-8222-222222222222', 'studioform', 'Studio Form', '#ff5c35'),
  ('33333333-3333-4333-8333-333333333333', 'noiseclub', 'Noise Club', '#8df0b7'),
  ('44444444-4444-4444-8444-444444444444', 'metriclab', 'Metric Lab', '#63d6ff'),
  ('55555555-5555-4555-8555-555555555555', 'typeparty', 'Type Party', '#ff6b35')
on conflict (id) do update set
  handle = excluded.handle,
  display_name = excluded.display_name,
  accent = excluded.accent;

insert into public.artifacts (
  id,
  author_id,
  slug,
  title,
  caption,
  tags,
  kind,
  accent,
  audio_enabled,
  created_at
)
values
  (
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    '11111111-1111-4111-8111-111111111111',
    'orbit',
    'Orbit system',
    'A tiny solar system built in React. Tap anywhere to pause the motion.',
    array['react', 'motion', 'ui'],
    'orbit',
    '#ff8a5b',
    false,
    now()
  ),
  (
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    '22222222-2222-4222-8222-222222222222',
    'liquid',
    'Liquid button',
    'A button that changes state without changing its identity. Hold it.',
    array['interaction', 'css', 'artifact'],
    'liquid',
    '#ff5c35',
    false,
    now() - interval '1 hour'
  ),
  (
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    '33333333-3333-4333-8333-333333333333',
    'signal',
    'Signal / 03',
    'A synthesized ambient player. The sound is generated in the browser with the Web Audio API.',
    array['audio', 'motion', 'react'],
    'signal',
    '#8df0b7',
    true,
    now() - interval '2 hours'
  ),
  (
    'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    '44444444-4444-4444-8444-444444444444',
    'pulse',
    'Pulse dashboard',
    'A small analytics surface with real state transitions. Switch the range.',
    array['dashboard', 'data', 'ui'],
    'pulse',
    '#8df0b7',
    false,
    now() - interval '3 hours'
  ),
  (
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    '55555555-5555-4555-8555-555555555555',
    'type',
    'Kinetic type',
    'Tap the poster. The words do the rest. No code on display.',
    array['typography', 'generative', 'react'],
    'type',
    '#ff6b35',
    false,
    now() - interval '4 hours'
  )
on conflict (id) do update set
  author_id = excluded.author_id,
  slug = excluded.slug,
  title = excluded.title,
  caption = excluded.caption,
  tags = excluded.tags,
  kind = excluded.kind,
  accent = excluded.accent,
  audio_enabled = excluded.audio_enabled;

insert into public.likes (user_id, artifact_id)
select p.id, a.id
from public.profiles p
cross join public.artifacts a
where p.id in (
  '11111111-1111-4111-8111-111111111111',
  '22222222-2222-4222-8222-222222222222',
  '33333333-3333-4333-8333-333333333333',
  '44444444-4444-4444-8444-444444444444',
  '55555555-5555-4555-8555-555555555555'
)
and a.id in (
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
)
on conflict do nothing;

insert into public.comments (id, artifact_id, author_id, body, created_at)
values
  (
    'a1111111-1111-4111-8111-111111111111',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    '22222222-2222-4222-8222-222222222222',
    'the ring timing is perfect',
    now() - interval '50 minutes'
  ),
  (
    'a2222222-2222-4222-8222-222222222222',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    '33333333-3333-4333-8333-333333333333',
    'this feels like a tiny universe',
    now() - interval '35 minutes'
  ),
  (
    'b1111111-1111-4111-8111-111111111111',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    '11111111-1111-4111-8111-111111111111',
    'that press state is so satisfying',
    now() - interval '48 minutes'
  ),
  (
    'b2222222-2222-4222-8222-222222222222',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    '55555555-5555-4555-8555-555555555555',
    'stealing this easing curve',
    now() - interval '24 minutes'
  ),
  (
    'c1111111-1111-4111-8111-111111111111',
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    '11111111-1111-4111-8111-111111111111',
    'no audio file and I can still hear it',
    now() - interval '44 minutes'
  ),
  (
    'c2222222-2222-4222-8222-222222222222',
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    '44444444-4444-4444-8444-444444444444',
    'the color ramp is unreal',
    now() - interval '22 minutes'
  ),
  (
    'd1111111-1111-4111-8111-111111111111',
    'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    '22222222-2222-4222-8222-222222222222',
    'clean dashboard without the clutter',
    now() - interval '40 minutes'
  ),
  (
    'd2222222-2222-4222-8222-222222222222',
    'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    '33333333-3333-4333-8333-333333333333',
    'the 30D switch is a nice touch',
    now() - interval '18 minutes'
  ),
  (
    'e1111111-1111-4111-8111-111111111111',
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    '11111111-1111-4111-8111-111111111111',
    'tap to shuffle is addictive',
    now() - interval '36 minutes'
  ),
  (
    'e2222222-2222-4222-8222-222222222222',
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    '44444444-4444-4444-8444-444444444444',
    'this is the whole product in one poster',
    now() - interval '12 minutes'
  )
on conflict (id) do nothing;
