# BaseFriend Arena

**A free-to-play game arena and tipping guide for the BaseFriend community on Farcaster** — play, climb the leaderboard, and earn Cheers Tips and KEY.

Live site: https://basefriend.netlify.app/?s=arena#games
The Netlify deployment reached **around 10,000 views** from the Farcaster and X community.

![BaseFriend Arena](share/arena-share-full.jpg)

## What is BaseFriend Arena?

BaseFriend is a Farcaster community built around tipping and supporting creators with Cheers. I built this website for the community so that anyone — especially new members — can understand the ecosystem and start playing in under a minute: open the link, enter your name and X/Farcaster ID, and play free. No wallet payment is needed to join the arena.

## Games and rewards

| Game | How it works |
|---|---|
| **Tic-Tac-Cheers** | Tic-tac-toe against the AI |
| **Coin Flip** | Call the flip, win or lose |

- **Scoring:** Win = 4 points · Loss/Draw = 1 point
- **Daily leaderboard:** Top 5 earn **Cheers Tips** every day 🍻
- **Weekly leaderboard:** Top 5 earn **KEY** every week 🔑
- Tap any name on the board to open that player's profile link
- One-tap share text for X and Farcaster after a win, with auto-generated share cards (og/twitter image + Farcaster embed)

## What I built

- The complete arena website (`index.html`) — games, leaderboards, profiles, tipping guide, and share system in one fast static page
- **Supabase backend:** schema + 5 migrations (arena rules, free-to-play mode, profile links, platform repair, device identity)
- **Edge Functions (Deno/TypeScript):** `free-arena` for cross-device profiles and leaderboard scoring; legacy `arena` payment function kept disabled during the free-to-play trial
- **Farcaster mini-app manifest** (`.well-known/farcaster.json`) so the arena can run inside Farcaster as a mini app
- Share assets and ready-made X/Farcaster launch posts (`share/`)
- Bengali setup, deploy and repair guides (`docs/`) so the community team can maintain it

## Tech stack

- Static HTML/CSS/JavaScript frontend, hosted on **Netlify**
- **Supabase** PostgreSQL + Auth + Edge Functions (Deno, TypeScript)
- Farcaster mini-app manifest, Open Graph / Twitter cards for sharing

## Running it

```bash
# static site — any server works
npx serve .
```

Backend setup:

1. Create a Supabase project and run `supabase/schema.sql`, then the migrations in `supabase/migrations/` in chronological order.
2. Deploy the `free-arena` Edge Function (`supabase/functions/free-arena/`).
3. In `index.html`, replace the placeholder Supabase URL and anon key with your project's values.
4. Deploy this directory to Netlify (`netlify.toml` included).

## Security notes

- No personal emails, student IDs or private keys are committed.
- The Supabase anon key in the browser is safe only with Row-Level Security enabled; the service-role key lives exclusively in Edge Function environment variables (see `supabase/.env.example`).

## Author

Built by **Kashif Rahmotullah Tashin** for the BaseFriend community on Farcaster.
