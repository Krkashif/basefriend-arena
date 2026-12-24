-- BaseFriend Arena: legacy database schema. After this file, run migrations/20261130_free_to_play_arena.sql for the free-to-play platform tables.
-- BaseFriend Arena: database schema
-- Requested scoring: 1 point for each completed match; a win adds 3 bonus points (4 total).
-- Entry/payout amounts are enforced in the Edge Function and must match its constants.
-- Run once in Supabase Dashboard > SQL Editor.
-- All tables are locked (RLS on, no policies): ONLY the Edge Function (service role) can read/write.

create table if not exists public.players (
  fid         bigint primary key,
  username    text,
  pfp_url     text,
  updated_at  timestamptz not null default now()
);

create table if not exists public.matches (
  id            uuid primary key default gen_random_uuid(),
  fid           bigint not null references public.players(fid),
  wallet        text   not null,                 -- payer wallet (payouts go back here)
  entry_tx      text   not null unique,          -- a tx hash can only ever start ONE match
  board         text   not null default '---------',
  turn_n        int    not null default 0,       -- games finished in this match
  pw            int    not null default 0,
  aw            int    not null default 0,
  dr            int    not null default 0,
  sudden        boolean not null default false,
  status        text   not null default 'active' check (status in ('active','finished')),
  result        text   check (result in ('win','loss','push')),
  payout_key    bigint not null default 0,       -- whole KEY to pay back (3000 win / 1000 refund)
  payout_status text   not null default 'none' check (payout_status in ('none','pending','sending','sent','failed')),
  payout_tx     text,
  payout_error  text,
  version       int    not null default 0,       -- optimistic lock against double moves
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
-- at most ONE active match per player
create unique index if not exists one_active_match_per_fid on public.matches(fid) where status = 'active';
create index if not exists matches_fid_created on public.matches(fid, created_at);
create index if not exists matches_payout on public.matches(payout_status);

create table if not exists public.daily_scores (
  day         date   not null,
  fid         bigint not null references public.players(fid),
  points      int    not null default 0,
  wins        int    not null default 0,
  draws       int    not null default 0,
  losses      int    not null default 0,
  updated_at  timestamptz not null default now(),
  primary key (day, fid)
);
create index if not exists daily_scores_rank on public.daily_scores(day, points desc, wins desc);

-- payments that arrived but could not be used (e.g. sender wallet not linked to the FID). Refund by hand.
create table if not exists public.unclaimed_payments (
  tx         text primary key,
  fid        bigint,
  payer      text,
  reason     text,
  created_at timestamptz not null default now()
);

create table if not exists public.config (
  key   text primary key,
  value text not null
);
insert into public.config(key, value) values
  ('paused', 'false'),                 -- set to 'true' = KILL SWITCH (no new matches)
  ('max_matches_per_day', '30'),       -- per player
  ('max_active', '20'),                -- concurrent matches
  ('daily_payout_cap_key', '200000')   -- max KEY paid out per UTC day
on conflict (key) do nothing;

-- lock everything down
alter table public.players            enable row level security;
alter table public.matches            enable row level security;
alter table public.daily_scores       enable row level security;
alter table public.unclaimed_payments enable row level security;
alter table public.config             enable row level security;
revoke all on public.players, public.matches, public.daily_scores, public.unclaimed_payments, public.config from anon, authenticated;

-- atomic score update: 1 point per completed match; +3 bonus for a win (4 total)
create or replace function public.add_score(p_day date, p_fid bigint, p_kind text)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.daily_scores(day, fid, points, wins, draws, losses)
  values (p_day, p_fid,
          case p_kind when 'win' then 4 when 'draw' then 1 else 1 end,
          case p_kind when 'win' then 1 else 0 end,
          case p_kind when 'draw' then 1 else 0 end,
          case p_kind when 'loss' then 1 else 0 end)
  on conflict (day, fid) do update set
    points = public.daily_scores.points + case p_kind when 'win' then 4 when 'draw' then 1 else 1 end,
    wins   = public.daily_scores.wins   + case p_kind when 'win' then 1 else 0 end,
    draws  = public.daily_scores.draws  + case p_kind when 'draw' then 1 else 0 end,
    losses = public.daily_scores.losses + case p_kind when 'loss' then 1 else 0 end,
    updated_at = now();
end $$;
revoke all on function public.add_score(date, bigint, text) from public, anon, authenticated;

-- handy for YOU (SQL editor): who to tip for yesterday (UTC)
create or replace view public.v_tip_list as
select row_number() over (order by d.points desc, d.wins desc, d.updated_at asc) as rank,
       d.day, d.fid, p.username, d.points, d.wins, d.draws, d.losses,
       case row_number() over (order by d.points desc, d.wins desc, d.updated_at asc)
            when 1 then 5000 when 2 then 2500 when 3 then 1000 end as cheers_tip
from public.daily_scores d join public.players p using (fid)
where d.day = (now() at time zone 'utc')::date - 1
order by rank limit 3;
revoke all on public.v_tip_list from anon, authenticated;


-- ===== v2: Coin Flip game (safe to run again) =====
alter table public.matches add column if not exists game        text not null default 'ttt' check (game in ('ttt','flip'));
alter table public.matches add column if not exists flip_pick   text check (flip_pick in ('cheers','key'));
alter table public.matches add column if not exists flip_result text check (flip_result in ('cheers','key'));
