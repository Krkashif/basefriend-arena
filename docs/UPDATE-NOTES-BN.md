# BaseFriend Arena — UI Update

- Game selection is now a single expandable Games Menu instead of side-by-side tabs.
- Registration now asks for one player name and one optional Farcaster/X profile link.
- Winner screens provide optional Share on Farcaster and Share on X actions.
- Rules show point values; leaderboards remain Daily, Weekly and All-Time.
- Existing theme and both game engines are retained.
- No wallet, entry fee, deposit, withdrawal or automatic token transfer is enabled.

Deploy `supabase/migrations/20261130_profile_link.sql` and redeploy the `free-arena` Edge Function after applying the previous free-to-play migration.
