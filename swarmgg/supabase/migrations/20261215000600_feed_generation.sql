create table if not exists public.feed_variants (
  id uuid primary key default gen_random_uuid(),
  artifact_id uuid not null references public.artifacts(id) on delete cascade,
  viewer_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  caption text not null,
  tags text[] not null default '{}',
  kind text not null,
  accent text not null default '#ff6b35',
  audio_enabled boolean not null default false,
  created_at timestamptz not null default now(),
  unique (artifact_id, viewer_id)
);

create table if not exists public.interest_events (
  id uuid primary key default gen_random_uuid(),
  viewer_id uuid not null references public.profiles(id) on delete cascade,
  tag text not null,
  weight integer not null default 1,
  created_at timestamptz not null default now()
);

alter table public.feed_variants enable row level security;
alter table public.interest_events enable row level security;

drop policy if exists "feed variants select own" on public.feed_variants;
create policy "feed variants select own"
  on public.feed_variants for select
  using (viewer_id = auth.uid());

drop policy if exists "feed variants insert own" on public.feed_variants;
create policy "feed variants insert own"
  on public.feed_variants for insert
  with check (viewer_id = auth.uid());

drop policy if exists "feed variants update own" on public.feed_variants;
create policy "feed variants update own"
  on public.feed_variants for update
  using (viewer_id = auth.uid())
  with check (viewer_id = auth.uid());

drop policy if exists "feed variants delete own" on public.feed_variants;
create policy "feed variants delete own"
  on public.feed_variants for delete
  using (viewer_id = auth.uid());

drop policy if exists "interest events select own" on public.interest_events;
create policy "interest events select own"
  on public.interest_events for select
  using (viewer_id = auth.uid());

drop policy if exists "interest events insert own" on public.interest_events;
create policy "interest events insert own"
  on public.interest_events for insert
  with check (viewer_id = auth.uid());

grant select, insert, update, delete on public.feed_variants to authenticated;
grant select, insert on public.interest_events to authenticated;

create index if not exists feed_variants_viewer_idx
  on public.feed_variants (viewer_id, created_at desc);

create index if not exists feed_variants_artifact_idx
  on public.feed_variants (artifact_id, viewer_id);

create index if not exists interest_events_viewer_tag_idx
  on public.interest_events (viewer_id, tag);

create index if not exists interest_events_tag_idx
  on public.interest_events (tag);

drop function if exists public.get_feed(text, integer);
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
  following boolean,
  variant_ready boolean
)
language sql
security definer
set search_path = public
as $$
  with me as (
    select auth.uid() as uid
  ),
  interest_tags as (
    select tag, sum(weight)::integer as weight
    from public.interest_events
    where viewer_id = (select uid from me)
    group by tag
    order by weight desc
    limit 12
  )
  select
    a.id,
    a.slug,
    coalesce(v.title, a.title),
    coalesce(v.caption, a.caption),
    coalesce(v.tags, a.tags),
    coalesce(v.kind, a.kind),
    coalesce(v.accent, a.accent),
    coalesce(v.audio_enabled, a.audio_enabled),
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
    ) as following,
    (v.id is not null) as variant_ready
  from public.artifacts a
  join public.profiles p on p.id = a.author_id
  cross join me
  left join public.feed_variants v
    on v.artifact_id = a.id and v.viewer_id = me.uid
  where
    p_mode <> 'following'
    or p.id = me.uid
    or exists (
      select 1 from public.follows f
      where f.following_id = p.id and f.follower_id = me.uid
    )
  order by
    case
      when p_mode <> 'for_you' then 2
      when a.source = 'prompt' then 0
      when exists (
        select 1 from interest_tags it
        where it.tag = any(a.tags)
      ) then 1
      else 3
    end asc,
    a.created_at desc
  limit greatest(1, least(coalesce(p_limit, 20), 50));
$$;

grant execute on function public.get_feed(text, integer)
  to anon, authenticated;

create or replace function public.get_related_creators(
  p_limit integer default 8
)
returns table (
  id uuid,
  handle text,
  display_name text,
  accent text,
  artifact_count integer,
  follower_count integer,
  following boolean,
  shared_tags integer
)
language sql
security definer
set search_path = public
as $$
  with me as (
    select auth.uid() as uid
  ),
  interest_tags as (
    select tag, sum(weight)::integer as weight
    from public.interest_events
    where viewer_id = (select uid from me)
    group by tag
    order by weight desc
    limit 12
  )
  select
    p.id,
    p.handle,
    p.display_name,
    p.accent,
    (select count(*)::integer from public.artifacts a where a.author_id = p.id) as artifact_count,
    (select count(*)::integer from public.follows f where f.following_id = p.id) as follower_count,
    exists (
      select 1 from public.follows f
      where f.following_id = p.id and f.follower_id = me.uid
    ) as following,
    (
      select count(*)::integer
      from public.artifacts a
      where a.author_id = p.id
        and a.tags && (select coalesce(array_agg(tag), '{}') from interest_tags)
    ) as shared_tags
  from public.profiles p
  cross join me
  where p.id <> me.uid
  order by shared_tags desc, follower_count desc, p.display_name asc
  limit greatest(1, least(coalesce(p_limit, 8), 24));
$$;

grant execute on function public.get_related_creators(integer)
  to anon, authenticated;

insert into public.profiles (id, handle, display_name, accent)
values
  ('00000000-0000-4000-8000-000000000000', 'swarmgg', 'swarmgg', '#ff6b35')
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
  source,
  created_at
)
values
  (
    '00000000-0000-4000-8000-000000000001',
    '00000000-0000-4000-8000-000000000000',
    'free-signal-prompt',
    'Free signal prompt',
    'A generated signal to start your scroll. No profile needed yet.',
    array['prompt', 'signal', 'free'],
    'signal',
    '#8df0b7',
    true,
    'prompt',
    now()
  ),
  (
    '00000000-0000-4000-8000-000000000002',
    '00000000-0000-4000-8000-000000000000',
    'free-type-prompt',
    'Free type prompt',
    'A seed prompt you can turn into a persona later.',
    array['prompt', 'type', 'free'],
    'type',
    '#ff6b35',
    false,
    'prompt',
    now() - interval '1 hour'
  ),
  (
    '00000000-0000-4000-8000-000000000003',
    '00000000-0000-4000-8000-000000000000',
    'free-orbit-prompt',
    'Free orbit prompt',
    'A quiet orbit to help you discover creators.',
    array['prompt', 'orbit', 'free'],
    'orbit',
    '#ff8a5b',
    false,
    'prompt',
    now() - interval '2 hours'
  )
on conflict (id) do update set
  author_id = excluded.author_id,
  slug = excluded.slug,
  title = excluded.title,
  caption = excluded.caption,
  tags = excluded.tags,
  kind = excluded.kind,
  accent = excluded.accent,
  audio_enabled = excluded.audio_enabled,
  source = excluded.source;
