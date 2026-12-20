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
  order by a.created_at desc
  limit greatest(1, least(coalesce(p_limit, 20), 50));
$$;

grant execute on function public.search_feed(text, integer)
  to anon, authenticated;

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
    (select count(*)::integer from public.artifacts a where a.author_id = p.id) as artifact_count,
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

grant execute on function public.search_creators(text, integer)
  to anon, authenticated;
