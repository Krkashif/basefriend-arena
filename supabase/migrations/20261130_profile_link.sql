-- BaseFriend Arena profile link field (backwards-compatible with old username columns).
alter table public.players add column if not exists social_link text;
