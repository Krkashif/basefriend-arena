# BaseFriend Arena Platform Repair — 2026-12-03

## Updated
- Guide moved before Games in the top navigation.
- Game Library cards now render as a vertical, compact launcher with a selected game opening below.
- Leaderboard rows use constrained responsive columns so long names/profile links cannot collapse into narrow vertical text.
- Social profile URLs are shown as short handles beside display names.
- Leaderboards refresh from the Supabase API every 10 seconds while the Games view is open; empty cloud boards are rendered explicitly instead of leaving stale local values.
- Coin Flip now requests the result from the Edge Function. The server generates the result and records the score atomically; the browser no longer invents a result and claims it was recorded.
- Tic-Tac-Cheers replay controls explicitly clear the finished state before starting another match.
- Added a launch-anchored 7-day weekly period. The first run of the new migration records the weekly anchor. Daily periods remain UTC calendar days.
- Closed daily/weekly winners are snapshotted into reward_history on the first score submission after the period boundary. Rewards remain manual approval records; no token transfer occurs.
- Existing theme, game mechanics, profile flow, social sharing, and legacy integrations remain in the project. Financial actions remain disabled in the free-play UI.

## Deployment
See `SETUP-bn.md`. Run `supabase/migrations/20261203_arena_platform_repair.sql` before deploying the updated Edge Function.
