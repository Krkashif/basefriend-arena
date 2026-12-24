# BaseFriend Arena — Build Status (30 Nov 2026)

## Delivered source update

- Original BaseFriend website source retained; no ground-up rebuild.
- Arena registration modal added: display name required, Farcaster/X optional.
- Anonymous Supabase Auth integration added for passwordless/email-less player sessions.
- Existing Tic-Tac-Cheers and Coin Flip retained.
- Free-to-play mode forced in browser; entry fee, balance gating, wallet prompts and payout UI removed from the active flow.
- Legacy `arena` payment Edge Function has a default-on kill switch (`FREE_TO_PLAY_ONLY=true`) and its source is retained for future review.
- Games menu changed to a vertical, expandable-friendly menu layout.
- Daily, Weekly and All-Time leaderboard sections added.
- Daily reward records: 3,000 / 2,000 / 1,000 Cheers Tip.
- Weekly reward records: 1,000,000 / 500,000 / 200,000 KEY.
- New `free-arena` Edge Function, database migration, admin game toggles/add-game form and reward approval action added.
- Reward snapshots are created manually after a UTC period closes; no automatic token transfer exists.

## Verification performed

- All 10 inline JavaScript blocks passed Node syntax checks.
- Registration modal is present before the game initialization script.
- New migration, Edge Function and deployment notes are included in the ZIP.

## Not verified in this environment

- Supabase migration execution against the live project.
- Anonymous Auth settings and real session persistence.
- Edge Function deployment and live database queries.
- Admin account provisioning and reward approvals on the live project.
- Browser/device-level visual and gameplay QA.
- Full server-side replay verification for Tic-Tac-Cheers. Current TTT score events are authenticated, deduplicated and rate-limited, but the result itself still originates in the browser. Do not treat this trial leaderboard as cheat-proof until move-by-move server validation is implemented.

See `FREE-TO-PLAY-DEPLOY-BN.md` for required setup and test steps.
