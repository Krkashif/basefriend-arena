-- BaseFriend Arena platform repair — daily UTC, launch-anchored 7-day weeks, durable score history.
-- Safe to run after 20261130_free_to_play_arena.sql. Does not delete existing records.

create table if not exists public.arena_settings (
  id integer primary key check (id = 1),
  weekly_anchor timestamptz not null,
  created_at timestamptz not null default now()
);
insert into public.arena_settings(id, weekly_anchor)
values (1, now())
on conflict (id) do nothing;

alter table public.arena_settings enable row level security;
revoke all on public.arena_settings from anon, authenticated;

-- Calculate the current seven-day period from the first deployment/migration timestamp.
create or replace function public.arena_week_start(p_now timestamptz default now())
returns date
language plpgsql stable security definer set search_path = public as $$
declare v_anchor timestamptz; v_cycle bigint;
begin
  select weekly_anchor into v_anchor from public.arena_settings where id = 1;
  if v_anchor is null then raise exception 'Arena weekly anchor is not configured'; end if;
  v_cycle := greatest(0, floor(extract(epoch from (p_now - v_anchor)) / 604800)::bigint);
  return (v_anchor + (v_cycle * interval '7 days'))::date;
end $$;
revoke all on function public.arena_week_start(timestamptz) from public, anon, authenticated;

-- Keep existing score records; add practical indexes for ranking and period queries.
create index if not exists game_scores_game_created on public.game_scores(game_id, created_at desc);
create index if not exists daily_leaderboard_period_rank on public.daily_leaderboard(period_date, points desc, wins desc, updated_at asc);
create index if not exists weekly_leaderboard_period_rank on public.weekly_leaderboard(week_start, points desc, wins desc, updated_at asc);
create index if not exists all_time_leaderboard_rank_v2 on public.all_time_leaderboard(points desc, wins desc, updated_at asc);

-- Atomic, duplicate-safe score writer. Coin Flip result is generated server-side by the Edge Function.
create or replace function public.record_arena_score(
  p_event_id uuid, p_player_id uuid, p_game text, p_result text
) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_points integer;
  v_day date;
  v_week date;
  v_rows integer;
  v_recent integer;
  v_daily integer;
begin
  if p_game not in ('ttt','flip') or p_result not in ('win','loss','draw') then
    raise exception 'Invalid game result';
  end if;
  if p_game = 'flip' and p_result = 'draw' then
    raise exception 'Coin Flip cannot be a draw';
  end if;

  -- Basic abuse throttling. Each event id is unique and each player has a daily cap.
  select count(*) into v_recent
    from public.game_scores
    where player_id = p_player_id
      and created_at > now() - case when p_game = 'ttt' then interval '8 seconds' else interval '2 seconds' end;
  if v_recent > 0 then
    raise exception 'Please wait before submitting another result.';
  end if;
  select count(*) into v_daily
    from public.game_scores
    where player_id = p_player_id
      and created_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc';
  if v_daily >= 100 then raise exception 'Daily score limit reached.'; end if;

  -- First score after a period boundary records the previous winners once.
  perform public.snapshot_arena_rewards();

  v_points := case when p_result = 'win' then 4 else 1 end;
  v_day := (now() at time zone 'utc')::date;
  v_week := public.arena_week_start(now());

  insert into public.game_scores(event_id, player_id, game_id, result, points)
  values (p_event_id, p_player_id, p_game, p_result, v_points)
  on conflict (event_id) do nothing;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then return 'duplicate'; end if;

  insert into public.daily_leaderboard(period_date, player_id, points, wins, matches)
  values (v_day, p_player_id, v_points, (p_result='win')::int, 1)
  on conflict (period_date, player_id) do update
    set points = daily_leaderboard.points + excluded.points,
        wins = daily_leaderboard.wins + excluded.wins,
        matches = daily_leaderboard.matches + 1,
        updated_at = now();

  insert into public.weekly_leaderboard(week_start, player_id, points, wins, matches)
  values (v_week, p_player_id, v_points, (p_result='win')::int, 1)
  on conflict (week_start, player_id) do update
    set points = weekly_leaderboard.points + excluded.points,
        wins = weekly_leaderboard.wins + excluded.wins,
        matches = weekly_leaderboard.matches + 1,
        updated_at = now();

  insert into public.all_time_leaderboard(player_id, points, wins, matches)
  values (p_player_id, v_points, (p_result='win')::int, 1)
  on conflict (player_id) do update
    set points = all_time_leaderboard.points + excluded.points,
        wins = all_time_leaderboard.wins + excluded.wins,
        matches = all_time_leaderboard.matches + 1,
        updated_at = now();
  return 'inserted';
end $$;
revoke all on function public.record_arena_score(uuid,uuid,text,text) from public, anon, authenticated;
grant execute on function public.record_arena_score(uuid,uuid,text,text) to service_role;

-- Snapshot rewards for the just-closed daily period and the just-closed launch-anchored week.
create or replace function public.snapshot_arena_rewards()
returns void language plpgsql security definer set search_path = public as $$
declare
  v_today date := (now() at time zone 'utc')::date;
  v_yesterday date := (now() at time zone 'utc')::date - 1;
  v_current_week date := public.arena_week_start(now());
  v_previous_week date := public.arena_week_start(now() - interval '7 days');
begin
  insert into public.reward_history(player_id,period_type,period_start,rank,reward_label,status)
  select player_id,'daily',v_yesterday,rn,
    case rn when 1 then '3,000 Cheers Tip' when 2 then '2,000 Cheers Tip' else '1,000 Cheers Tip' end,'pending'
  from (
    select player_id,row_number() over(order by points desc,wins desc,updated_at asc) rn
    from public.daily_leaderboard where period_date=v_yesterday
  ) q where rn<=3
  on conflict(period_type,period_start,rank) do nothing;

  if v_previous_week < v_current_week then
    insert into public.reward_history(player_id,period_type,period_start,rank,reward_label,status)
    select player_id,'weekly',v_previous_week,rn,
      case rn when 1 then '1,000,000 KEY' when 2 then '500,000 KEY' else '200,000 KEY' end,'pending'
    from (
      select player_id,row_number() over(order by points desc,wins desc,updated_at asc) rn
      from public.weekly_leaderboard where week_start=v_previous_week
    ) q where rn<=3
    on conflict(period_type,period_start,rank) do nothing;
  end if;
end $$;
revoke all on function public.snapshot_arena_rewards() from public, anon, authenticated;

-- Realtime publication is optional; the frontend also polls the secure API every 10 seconds.
do $$ begin
  alter publication supabase_realtime add table public.daily_leaderboard;
exception when duplicate_object then null; when undefined_object then null;
end $$;
do $$ begin
  alter publication supabase_realtime add table public.weekly_leaderboard;
exception when duplicate_object then null; when undefined_object then null;
end $$;
do $$ begin
  alter publication supabase_realtime add table public.all_time_leaderboard;
exception when duplicate_object then null; when undefined_object then null;
end $$;
