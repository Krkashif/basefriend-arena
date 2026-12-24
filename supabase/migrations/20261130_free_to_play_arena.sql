-- BaseFriend Arena free-to-play platform migration.
-- Run in Supabase SQL Editor. Existing legacy arena tables are intentionally retained.
create extension if not exists pgcrypto;
-- Preserve the legacy Farcaster-only players table and its existing match relations.
do $$ begin
  if exists (select 1 from information_schema.columns where table_schema='public' and table_name='players' and column_name='fid')
     and not exists (select 1 from information_schema.columns where table_schema='public' and table_name='players' and column_name='id') then
    alter table public.players rename to legacy_farcaster_players;
  end if;
end $$;

create table if not exists public.players (
  id uuid primary key default gen_random_uuid(),
  player_id text not null unique default ('BF-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,10))),
  auth_user_id uuid unique references auth.users(id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 24),
  farcaster_username text,
  x_username text,
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.games (
  id text primary key,
  name text not null,
  description text not null default '',
  enabled boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);
insert into public.games(id,name,description,sort_order) values
 ('ttt','Tic-Tac-Cheers','Best-of-three Tic-Tac-Toe against the AI.',1),
 ('flip','Coin Flip','Choose Cheers or KEY and flip the coin.',2)
on conflict (id) do nothing;

create table if not exists public.game_scores (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null unique,
  player_id uuid not null references public.players(id) on delete cascade,
  game_id text not null references public.games(id),
  result text not null check (result in ('win','loss','draw')),
  points integer not null check (points in (1,4)),
  created_at timestamptz not null default now()
);
create index if not exists game_scores_player_created on public.game_scores(player_id,created_at desc);
create index if not exists game_scores_created on public.game_scores(created_at desc);

create table if not exists public.daily_leaderboard (
  period_date date not null,
  player_id uuid not null references public.players(id) on delete cascade,
  points bigint not null default 0,
  wins integer not null default 0,
  matches integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key(period_date,player_id)
);
create index if not exists daily_leaderboard_rank on public.daily_leaderboard(period_date,points desc);

create table if not exists public.weekly_leaderboard (
  week_start date not null,
  player_id uuid not null references public.players(id) on delete cascade,
  points bigint not null default 0,
  wins integer not null default 0,
  matches integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key(week_start,player_id)
);
create index if not exists weekly_leaderboard_rank on public.weekly_leaderboard(week_start,points desc);

create table if not exists public.all_time_leaderboard (
  player_id uuid primary key references public.players(id) on delete cascade,
  points bigint not null default 0,
  wins integer not null default 0,
  matches integer not null default 0,
  updated_at timestamptz not null default now()
);
create index if not exists all_time_leaderboard_rank on public.all_time_leaderboard(points desc);

create table if not exists public.reward_history (
  id uuid primary key default gen_random_uuid(),
  player_id uuid not null references public.players(id) on delete cascade,
  period_type text not null check(period_type in ('daily','weekly')),
  period_start date not null,
  rank integer not null check(rank between 1 and 3),
  reward_label text not null,
  status text not null default 'pending' check(status in ('pending','approved','recorded','rejected')),
  approved_by uuid references auth.users(id),
  notes text,
  created_at timestamptz not null default now(),
  unique(period_type,period_start,rank)
);

create table if not exists public.admin_users (
  auth_user_id uuid primary key references auth.users(id) on delete cascade,
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);

-- Scores are written only by the Edge Function using the service-role key.
create or replace function public.record_arena_score(p_event_id uuid,p_player_id uuid,p_game text,p_result text)
returns text language plpgsql security definer set search_path=public as $$
declare v_points integer; v_day date; v_week date; v_rows integer; v_recent integer;
begin
  if p_game not in ('ttt','flip') or p_result not in ('win','loss','draw') then raise exception 'Invalid game result'; end if;
  select count(*) into v_recent from public.game_scores where player_id=p_player_id and created_at > now()-interval '1 minute';
  if v_recent >= 30 then raise exception 'Too many score submissions. Please slow down.'; end if;
  v_points := case when p_result='win' then 4 else 1 end;
  v_day := (now() at time zone 'utc')::date;
  v_week := v_day - ((extract(isodow from v_day)::integer)-1);
  insert into public.game_scores(event_id,player_id,game_id,result,points) values(p_event_id,p_player_id,p_game,p_result,v_points) on conflict(event_id) do nothing;
  get diagnostics v_rows = row_count;
  if v_rows=0 then return 'duplicate'; end if;
  insert into public.daily_leaderboard(period_date,player_id,points,wins,matches) values(v_day,p_player_id,v_points,(p_result='win')::int,1)
    on conflict(period_date,player_id) do update set points=daily_leaderboard.points+excluded.points,wins=daily_leaderboard.wins+excluded.wins,matches=daily_leaderboard.matches+1,updated_at=now();
  insert into public.weekly_leaderboard(week_start,player_id,points,wins,matches) values(v_week,p_player_id,v_points,(p_result='win')::int,1)
    on conflict(week_start,player_id) do update set points=weekly_leaderboard.points+excluded.points,wins=weekly_leaderboard.wins+excluded.wins,matches=weekly_leaderboard.matches+1,updated_at=now();
  insert into public.all_time_leaderboard(player_id,points,wins,matches) values(p_player_id,v_points,(p_result='win')::int,1)
    on conflict(player_id) do update set points=all_time_leaderboard.points+excluded.points,wins=all_time_leaderboard.wins+excluded.wins,matches=all_time_leaderboard.matches+1,updated_at=now();
  return 'inserted';
end $$;
revoke all on function public.record_arena_score(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.record_arena_score(uuid,uuid,text,text) to service_role;

alter table public.players enable row level security;
alter table public.games enable row level security;
alter table public.game_scores enable row level security;
alter table public.daily_leaderboard enable row level security;
alter table public.weekly_leaderboard enable row level security;
alter table public.all_time_leaderboard enable row level security;
alter table public.reward_history enable row level security;
alter table public.admin_users enable row level security;
-- No client table policies: all writes/reads are mediated by the Edge Function.
revoke all on public.players,public.games,public.game_scores,public.daily_leaderboard,public.weekly_leaderboard,public.all_time_leaderboard,public.reward_history,public.admin_users from anon,authenticated;

-- Create pending manual reward records for the period that just closed.
-- Admin runs this after the daily/weekly UTC reset; no token transfer is performed.
create or replace function public.snapshot_arena_rewards()
returns void language plpgsql security definer set search_path=public as $$
declare v_yesterday date := (now() at time zone 'utc')::date - 1;
declare v_last_week date := ((now() at time zone 'utc')::date - extract(isodow from (now() at time zone 'utc')::date)::integer + 1) - 7;
begin
  insert into public.reward_history(player_id,period_type,period_start,rank,reward_label,status)
  select player_id,'daily',v_yesterday,rn,
    case rn when 1 then '3,000 Cheers Tip' when 2 then '2,000 Cheers Tip' else '1,000 Cheers Tip' end,'pending'
  from (select player_id,row_number() over(order by points desc,wins desc,updated_at asc) rn from public.daily_leaderboard where period_date=v_yesterday) q
  where rn<=3 on conflict(period_type,period_start,rank) do nothing;

  insert into public.reward_history(player_id,period_type,period_start,rank,reward_label,status)
  select player_id,'weekly',v_last_week,rn,
    case rn when 1 then '1,000,000 KEY' when 2 then '500,000 KEY' else '200,000 KEY' end,'pending'
  from (select player_id,row_number() over(order by points desc,wins desc,updated_at asc) rn from public.weekly_leaderboard where week_start=v_last_week) q
  where rn<=3 on conflict(period_type,period_start,rank) do nothing;
end $$;
revoke all on function public.snapshot_arena_rewards() from public,anon,authenticated;
