-- Orbit actions for Swarm: who can see each artifact, linking a Swarm profile to a Tara account, and the
-- server-to-server functions Tara's core calls. Additive: every existing artifact stays public.

-- Who sees an artifact: everyone, people who follow the author, or only the author.
alter table public.artifacts
  add column if not exists audience text not null default 'public'
  check (audience in ('public', 'followers', 'private'));

-- Readers see public artifacts, their own, and followers-only artifacts when they follow the author.
drop policy if exists "artifacts are public" on public.artifacts;
drop policy if exists "artifacts visible by audience" on public.artifacts;
create policy "artifacts visible by audience"
  on public.artifacts for select
  using (
    audience = 'public'
    or author_id = auth.uid()
    or (
      audience = 'followers'
      and auth.uid() is not null
      and exists (
        select 1 from public.follows f
        where f.following_id = artifacts.author_id and f.follower_id = auth.uid()
      )
    )
  );

-- A Swarm profile linked to a Tara account. Nobody can read another person's link; the anon key has no grant.
create table if not exists public.tara_links (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  tara_account uuid not null unique,
  created_at timestamptz not null default now()
);
alter table public.tara_links enable row level security;
drop policy if exists "tara links select own" on public.tara_links;
create policy "tara links select own" on public.tara_links for select using (profile_id = auth.uid());
drop policy if exists "tara links insert own" on public.tara_links;
create policy "tara links insert own" on public.tara_links for insert with check (profile_id = auth.uid());
drop policy if exists "tara links update own" on public.tara_links;
create policy "tara links update own" on public.tara_links for update using (profile_id = auth.uid()) with check (profile_id = auth.uid());
drop policy if exists "tara links delete own" on public.tara_links;
create policy "tara links delete own" on public.tara_links for delete using (profile_id = auth.uid());
revoke all on public.tara_links from anon;
grant select, insert, update, delete on public.tara_links to authenticated;

-- The shared secret between Tara's core and Swarm's server. No API role may read it.
create table if not exists public.swarm_config (
  key text primary key,
  value text not null
);
alter table public.swarm_config enable row level security;
revoke all on public.swarm_config from anon, authenticated;

-- True when the proof is hex HMAC-SHA256 of "swarm:<account>" with the shared secret. Swarm's server computes it;
-- the anon key alone cannot call the owner functions below.
create or replace function public.swarm_proof_ok(p_account uuid, p_proof text)
returns boolean
language sql
stable
security definer
set search_path = public, extensions
as $$
  select p_proof is not null and exists (
    select 1 from public.swarm_config c
    where c.key = 'action_secret'
      and encode(extensions.hmac('swarm:' || p_account::text, c.value, 'sha256'), 'hex') = lower(p_proof)
  );
$$;

-- Who may see one artifact (used by the list functions below).
create or replace function public.swarm_visible(p_artifact public.artifacts, p_viewer uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_artifact.audience = 'public'
    or (p_viewer is not null and p_artifact.author_id = p_viewer)
    or (
      p_artifact.audience = 'followers'
      and p_viewer is not null
      and exists (
        select 1 from public.follows f
        where f.following_id = p_artifact.author_id and f.follower_id = p_viewer
      )
    );
$$;

-- The feed, now audience-aware and returning `audience`.
drop function if exists public.get_feed(text, integer, integer);
create or replace function public.get_feed(
  p_mode text default 'for_you',
  p_limit integer default 20,
  p_offset integer default 0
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
  audience text,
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
    a.audience,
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
    public.swarm_visible(a, me.uid)
    and (
      p_mode <> 'following'
      or p.id = me.uid
      or exists (
        select 1 from public.follows f
        where f.following_id = p.id and f.follower_id = me.uid
      )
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
  limit greatest(1, least(coalesce(p_limit, 20), 50))
  offset greatest(0, coalesce(p_offset, 0));
$$;
grant execute on function public.get_feed(text, integer, integer) to anon, authenticated;

-- Search over artifacts, audience-aware and returning `audience`.
drop function if exists public.search_feed(text, integer);
create or replace function public.search_feed(
  p_query text default '',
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
  audience text,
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
  ),
  query as (
    select trim(coalesce(p_query, '')) as term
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
    a.audience,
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
  cross join query
  where
    public.swarm_visible(a, me.uid)
    and (
      query.term = ''
      or a.title ilike '%' || query.term || '%'
      or a.caption ilike '%' || query.term || '%'
      or p.handle ilike '%' || query.term || '%'
      or p.display_name ilike '%' || query.term || '%'
      or exists (
        select 1
        from unnest(a.tags) as tag
        where tag ilike '%' || query.term || '%'
      )
    )
  order by a.created_at desc
  limit greatest(1, least(coalesce(p_limit, 20), 50));
$$;
grant execute on function public.search_feed(text, integer) to anon, authenticated;

-- Creators, counting only artifacts the viewer may see.
drop function if exists public.search_creators(text, integer);
create or replace function public.search_creators(
  p_query text default '',
  p_limit integer default 12
)
returns table (
  id uuid,
  handle text,
  display_name text,
  accent text,
  artifact_count integer,
  follower_count integer,
  following boolean
)
language sql
security definer
set search_path = public
as $$
  with me as (
    select auth.uid() as uid
  ),
  query as (
    select trim(coalesce(p_query, '')) as term
  )
  select
    p.id,
    p.handle,
    p.display_name,
    p.accent,
    (
      select count(*)::integer from public.artifacts a
      where a.author_id = p.id and public.swarm_visible(a, me.uid)
    ) as artifact_count,
    (select count(*)::integer from public.follows f where f.following_id = p.id) as follower_count,
    exists (
      select 1 from public.follows f
      where f.following_id = p.id and f.follower_id = me.uid
    ) as following
  from public.profiles p
  cross join me
  cross join query
  where
    query.term = ''
    or p.handle ilike '%' || query.term || '%'
    or p.display_name ilike '%' || query.term || '%'
  order by follower_count desc, artifact_count desc, p.display_name asc
  limit greatest(1, least(coalesce(p_limit, 12), 30));
$$;
grant execute on function public.search_creators(text, integer) to anon, authenticated;

-- Comments only for an artifact the caller may see.
drop function if exists public.get_comments(uuid);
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
  join public.artifacts a on a.id = c.artifact_id
  where c.artifact_id = p_artifact_id
    and public.swarm_visible(a, auth.uid())
  order by c.created_at asc
  limit 100;
$$;
grant execute on function public.get_comments(uuid) to anon, authenticated;

-- ===== Owner functions, called by Swarm's server with the proof above =====

-- The linked Swarm profile and persona for a Tara account.
create or replace function public.swarm_my_profile(p_account uuid, p_proof text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_profile public.profiles;
  v_persona public.personas;
begin
  if not public.swarm_proof_ok(p_account, p_proof) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  select p.* into v_profile
    from public.profiles p
    join public.tara_links t on t.profile_id = p.id
    where t.tara_account = p_account;
  if v_profile.id is null then
    return jsonb_build_object('linked', false);
  end if;
  select * into v_persona from public.personas where profile_id = v_profile.id;
  return jsonb_build_object(
    'linked', true,
    'handle', v_profile.handle,
    'display_name', v_profile.display_name,
    'accent', v_profile.accent,
    'bio', coalesce(v_persona.bio, ''),
    'vibe', coalesce(v_persona.vibe, ''),
    'tone', coalesce(v_persona.tone, ''),
    'interests', coalesce(to_jsonb(v_persona.interests), '[]'::jsonb),
    'artifact_kinds', coalesce(to_jsonb(v_persona.artifact_kinds), '[]'::jsonb)
  );
end;
$$;
grant execute on function public.swarm_my_profile(uuid, text) to anon, authenticated;

-- The person's own artifacts, whoever can see each.
create or replace function public.swarm_my_artifacts(p_account uuid, p_proof text, p_limit integer default 50)
returns table (
  id uuid,
  slug text,
  title text,
  caption text,
  tags text[],
  kind text,
  accent text,
  audio_enabled boolean,
  audience text,
  created_at timestamptz,
  like_count integer,
  comment_count integer
)
language sql
stable
security definer
set search_path = public
as $$
  select
    a.id, a.slug, a.title, a.caption, a.tags, a.kind, a.accent, a.audio_enabled, a.audience, a.created_at,
    (select count(*)::integer from public.likes l where l.artifact_id = a.id) as like_count,
    (select count(*)::integer from public.comments c where c.artifact_id = a.id) as comment_count
  from public.artifacts a
  join public.tara_links t on t.profile_id = a.author_id
  where t.tara_account = p_account
    and public.swarm_proof_ok(p_account, p_proof)
  order by a.created_at desc
  limit greatest(1, least(coalesce(p_limit, 50), 100));
$$;
grant execute on function public.swarm_my_artifacts(uuid, text, integer) to anon, authenticated;

-- Who sees one of the person's artifacts: public, followers or private.
create or replace function public.swarm_set_audience(p_account uuid, p_proof text, p_slug text, p_audience text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_changed public.artifacts;
begin
  if not public.swarm_proof_ok(p_account, p_proof) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if p_audience not in ('public', 'followers', 'private') then
    raise exception 'Audience must be public, followers or private' using errcode = '22023';
  end if;
  update public.artifacts a
    set audience = p_audience
    from public.tara_links t
    where t.profile_id = a.author_id
      and t.tara_account = p_account
      and a.slug = p_slug
    returning a.* into v_changed;
  if v_changed.id is null then
    if exists (select 1 from public.tara_links where tara_account = p_account) then
      raise exception 'No artifact with that address in your Swarm profile' using errcode = 'P0002';
    end if;
    raise exception 'This Tara account is not linked to a Swarm profile yet. Open Swarm, go to Profile and press Connect Tara.' using errcode = 'P0002';
  end if;
  return jsonb_build_object('slug', v_changed.slug, 'title', v_changed.title, 'audience', v_changed.audience);
end;
$$;
grant execute on function public.swarm_set_audience(uuid, text, text, text) to anon, authenticated;

-- How the person's Swarm persona looks and what it orbits around. Only the fields given change.
create or replace function public.swarm_update_persona(
  p_account uuid,
  p_proof text,
  p_bio text default null,
  p_vibe text default null,
  p_tone text default null,
  p_interests text[] default null,
  p_artifact_kinds text[] default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_profile public.profiles;
  v_persona public.personas;
begin
  if not public.swarm_proof_ok(p_account, p_proof) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  select p.* into v_profile
    from public.profiles p
    join public.tara_links t on t.profile_id = p.id
    where t.tara_account = p_account;
  if v_profile.id is null then
    raise exception 'This Tara account is not linked to a Swarm profile yet. Open Swarm, go to Profile and press Connect Tara.' using errcode = 'P0002';
  end if;
  select * into v_persona from public.personas where profile_id = v_profile.id;
  insert into public.personas (profile_id, display_name, handle)
  values (v_profile.id, v_profile.display_name, v_profile.handle)
  on conflict (profile_id) do nothing;
  update public.personas
    set bio = coalesce(p_bio, bio),
        vibe = coalesce(p_vibe, vibe),
        tone = coalesce(p_tone, tone),
        interests = coalesce(p_interests, interests),
        artifact_kinds = coalesce(p_artifact_kinds, artifact_kinds),
        updated_at = now()
    where profile_id = v_profile.id
    returning * into v_persona;
  return jsonb_build_object(
    'linked', true,
    'handle', v_profile.handle,
    'display_name', v_profile.display_name,
    'bio', v_persona.bio,
    'vibe', v_persona.vibe,
    'tone', v_persona.tone,
    'interests', to_jsonb(v_persona.interests),
    'artifact_kinds', to_jsonb(v_persona.artifact_kinds)
  );
end;
$$;
grant execute on function public.swarm_update_persona(uuid, text, text, text, text, text[], text[]) to anon, authenticated;
