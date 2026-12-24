-- BaseFriend Arena rules update — 2026-11-27
-- Run this in Supabase SQL Editor if the original schema.sql was already applied.
-- This updates scoring only. Entry and payout amounts are Edge Function constants
-- and must be deployed together with this migration.

create or replace function public.add_score(p_day date, p_fid bigint, p_kind text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_kind not in ('win', 'loss', 'draw') then
    raise exception 'Invalid match result';
  end if;

  insert into public.daily_scores(day, fid, points, wins, draws, losses)
  values (
    p_day,
    p_fid,
    case when p_kind = 'win' then 4 else 1 end,
    case when p_kind = 'win' then 1 else 0 end,
    case when p_kind = 'draw' then 1 else 0 end,
    case when p_kind = 'loss' then 1 else 0 end
  )
  on conflict (day, fid) do update set
    points = public.daily_scores.points + case when p_kind = 'win' then 4 else 1 end,
    wins = public.daily_scores.wins + case when p_kind = 'win' then 1 else 0 end,
    draws = public.daily_scores.draws + case when p_kind = 'draw' then 1 else 0 end,
    losses = public.daily_scores.losses + case when p_kind = 'loss' then 1 else 0 end,
    updated_at = now();
end;
$$;

revoke all on function public.add_score(date, bigint, text) from public, anon, authenticated;
