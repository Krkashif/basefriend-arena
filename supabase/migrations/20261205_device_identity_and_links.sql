-- BaseFriend Arena: device-key identity (no Anonymous Sign-Ins needed) + profile link.
-- Safe to run more than once. Run AFTER the earlier Arena migrations.
alter table public.players add column if not exists social_link text;
alter table public.players add column if not exists device_hash text;
create unique index if not exists players_device_hash_key on public.players(device_hash) where device_hash is not null;
