# BaseFriend Arena — Free-to-Play Setup

**বর্তমান trial build-এর নির্দেশনা:** `FREE-TO-PLAY-DEPLOY-BN.md` অনুসরণ করুন।

## দ্রুত শুরু

1. ZIP extract করুন এবং `basefriend-game/` folder Netlify-তে deploy করুন।
2. Supabase-এ Anonymous Sign-Ins enable করুন।
3. `supabase/migrations/20261130_free_to_play_arena.sql` SQL Editor-এ রান করুন।
4. `supabase/.env.example` অনুযায়ী Edge Function secrets সেট করুন।
5. `supabase functions deploy free-arena --no-verify-jwt` চালান।
6. পুরোনো paid `arena` function থাকলে `FREE_TO_PLAY_ONLY=true` রাখুন।

বিস্তারিত migration, admin setup, reward snapshots এবং test checklist: `FREE-TO-PLAY-DEPLOY-BN.md`।

**গুরুত্বপূর্ণ:** এই build-এ কোনো wallet/payment/token transfer চালু নেই। Weekly KEY ও Daily Cheers Tip leaderboard-এ manual reward record হিসেবে দেখানো হয়। Public competition-এ ব্যবহারের আগে server-side game replay validation ও security audit সম্পন্ন করতে হবে।


### Profile link update
নতুন profile form-এ Display Name এবং ঐচ্ছিক Farcaster/X profile URL আছে। Supabase SQL Editor-এ `supabase/migrations/20261130_profile_link.sql` চালান, তারপর `free-arena` Edge Function redeploy করুন।


## Latest platform repair (2026-12-03)

1. Supabase SQL Editor-এ `supabase/migrations/20261203_arena_platform_repair.sql` রান করুন।
2. Supabase Edge Functions-এ `supabase/functions/free-arena/index.ts` deploy করুন:
   `supabase functions deploy free-arena`
3. Edge Function secrets-এ `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, এবং `ALLOWED_ORIGIN` সেট আছে কিনা নিশ্চিত করুন। Service-role key কখনো frontend-এ দেবেন না।
4. Netlify-তে `basefriend-game` folder publish করুন।
5. Games পেজে একটি TTT match এবং একটি Coin Flip খেলে Daily, Weekly ও All-Time board refresh হচ্ছে কিনা দেখুন।

Weekly competition-এর anchor migration প্রথমবার চালানোর সময় তৈরি হয়; এরপর প্রতি 7×24 ঘণ্টায় নতুন period শুরু হয়। পুরোনো weekly rows/history মুছে যায় না। Daily period UTC midnight-এ বদলায়।
