drop function if exists public.get_feed(text, integer);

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
  limit greatest(1, least(coalesce(p_limit, 20), 50))
  offset greatest(0, coalesce(p_offset, 0));
$$;

grant execute on function public.get_feed(text, integer, integer)
  to anon, authenticated;
