# BaseFriend Arena — Free-to-Play Update

এই আপডেটটি আগের `basefriend-game` ZIP-এর ওপর করা হয়েছে। বিদ্যমান সাইটের মূল থিম, ব্র্যান্ডিং, কনটেন্ট ও গেম UI রাখা হয়েছে; Arena অংশে Free-to-Play flow যোগ করা হয়েছে।

## কী পরিবর্তন হয়েছে

- Game entry-তে Player Registration modal: Display Name required, Farcaster username ও X username optional। Email বা wallet লাগে না।
- Anonymous Supabase Auth session ব্যবহার করে profile-কে browser visit-এর মধ্যে ধরে রাখার ব্যবস্থা।
- Coin Flip ও Tic-Tac-Cheers একটি vertical Games Menu-তে; নতুন গেম যোগ করার জন্য `games` table আছে।
- কোনো game entry fee, wallet prompt, deposit, withdrawal বা token transfer নেই। Legacy `arena` Edge Function-এর payment routes `FREE_TO_PLAY_ONLY=true` থাকলে বন্ধ থাকে।
- Win = 4 points; loss/draw = 1 point। দুই গেমের score একই leaderboard-এ যায়।
- Daily Top 5; Daily reward record: 3,000 / 2,000 / 1,000 Cheers Tip।
- Weekly Top 5; Weekly reward record: 1,000,000 / 500,000 / 200,000 KEY।
- All-Time Top 5; historical score tables reset হয় না।
- Admin-only endpoint: player list, game enable/disable এবং reward status approval।
- Reward record শুধুই admin-reviewed record; কোনো token বা অর্থ স্বয়ংক্রিয়ভাবে পাঠানো হয় না।

## গুরুত্বপূর্ণ সীমাবদ্ধতা

এই ZIP-এ game mechanics browser-এ চলতে থাকে। Score event server-এ authenticated player-এর নামে লেখা হয় এবং duplicate event ID আটকানো হয়, কিন্তু এই build-এ প্রতিটি Tic-Tac-Cheers move-এর server-side replay verification সম্পূর্ণ করা হয়নি। তাই leaderboard-কে এখনই cheat-proof বা high-stakes competition হিসেবে ব্যবহার করবেন না। Public competitive launch-এর আগে move-by-move server authority, rate limiting, CAPTCHA/abuse controls ও security review যোগ করা প্রয়োজন।

Supabase project-এ Anonymous Sign-Ins enable না থাকলে registration local device-এ fallback করবে এবং cloud leaderboard sync হবে না। Cloud mode চালাতে নিচের সেটআপ আবশ্যক।

## Supabase setup

1. Supabase Dashboard → Authentication → Providers / Sign-in methods → **Anonymous Sign-Ins enable** করুন।
2. SQL Editor-এ `supabase/migrations/20261130_free_to_play_arena.sql` রান করুন। Existing Farcaster `players` table থাকলে migration সেটিকে `legacy_farcaster_players` নামে রেখে নতুন free-play `players` table তৈরি করে; পুরোনো match data নষ্ট করে না। Backup নেওয়া তবুও ভালো অভ্যাস।
3. Project root-এ Supabase CLI চালান:

```bash
npm install -g supabase
supabase login
supabase link --project-ref YOUR_PROJECT_REF
```

4. Function secrets সেট করুন:

```bash
supabase secrets set SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co SUPABASE_ANON_KEY=YOUR_ANON_KEY SUPABASE_SERVICE_ROLE_KEY=YOUR_SERVICE_ROLE_KEY ALLOWED_ORIGIN=https://YOUR_DOMAIN FREE_TO_PLAY_ONLY=true
```

`SUPABASE_SERVICE_ROLE_KEY` কখনো HTML, GitHub public repo বা Netlify client environment-এ রাখবেন না।

5. নতুন free-play API deploy করুন:

```bash
supabase functions deploy free-arena --no-verify-jwt
```

6. যদি পুরোনো paid `arena` function আগে deploy করা থাকে, তার secrets-এ kill switch নিশ্চিত করুন:

```bash
supabase secrets set FREE_TO_PLAY_ONLY=true
```

পুরোনো function-এর source রাখা হয়েছে, কিন্তু এই website build সেটি call করে না। Future re-enable করার আগে আলাদা security review ও নতুন explicit configuration প্রয়োজন।

## Admin setup

1. Supabase Auth → Users থেকে যে admin account ব্যবহার করবেন তার UUID কপি করুন।
2. SQL Editor-এ চালান:

```sql
insert into public.admin_users(auth_user_id, enabled)
values ('YOUR_AUTH_USER_UUID', true)
on conflict (auth_user_id) do update set enabled=true;
```

3. Admin access-এর জন্য ওই account দিয়ে Arena-তে sign-in করতে হবে। Current registration is anonymous; তাই admin account-এর জন্য controlled Supabase Auth user/session setup আলাদাভাবে configure করতে হবে। Admin tools endpoint শুধু `admin_users`-এ enabled UUID থাকলে data দেয়।

## Reward history

Daily/weekly period বন্ধ হওয়ার পর pending manual reward record বানাতে SQL Editor-এ চালান:

```sql
select public.snapshot_arena_rewards();
```

এটি আগের UTC day এবং আগের UTC Monday-start week-এর Top 3 snapshot করে। Functionটি স্বয়ংক্রিয়ভাবে cron schedule করা হয়নি; admin/operator period শেষ হলে চালাবেন। তারপর Admin Dashboard থেকে reward status Approve করা যাবে। কোনো on-chain transfer নেই।

## Netlify deploy

- ZIP extract করুন।
- Netlify-তে `basefriend-game/` folder-টি publish directory হিসেবে দিন।
- Build command ফাঁকা রাখুন; Publish directory `.`। `netlify.toml`-ও এই সেটিং দিয়েছে।
- Supabase project/function deploy না করলে শুধু static site চলবে; profile local fallback এবং cloud leaderboard empty থাকবে।

## Test checklist

- [ ] প্রথমবার Games page খুললে registration modal আসে।
- [ ] Display Name ছাড়া submit হয় না; Farcaster/X optional থাকে।
- [ ] Refresh-এর পর profile/session থাকে।
- [ ] Wallet prompt বা transaction request আসে না।
- [ ] Coin Flip এবং Tic-Tac-Cheers free-তে বারবার খেলা যায়।
- [ ] Win 4 points; loss/draw 1 point।
- [ ] Cloud profile/score sync কাজ করে (Anonymous Sign-In + function deploy প্রয়োজন)।
- [ ] Daily/Weekly/All-Time leaderboard-এ cloud data আসে।
- [ ] `snapshot_arena_rewards()` pending reward records তৈরি করে।
- [ ] Unauthorized user admin endpoint access করতে পারে না।
- [ ] Mobile layout ও desktop layout পরীক্ষা করা হয়।

## Current verification status

এই delivery-তে inline JavaScript syntax check চালানো হয়েছে এবং সব 10টি inline script parse হয়েছে। ZIP-এর HTML, SQL ও Edge Function source আপডেট করা হয়েছে। তবে Supabase project-এ migration/function deploy, anonymous sign-in settings, real browser session, admin account, live cloud data এবং mobile device test এই environment থেকে চালানো সম্ভব হয়নি। Deploy-এর পর checklist সম্পন্ন করুন।


### Profile link update
নতুন profile form-এ Display Name এবং ঐচ্ছিক Farcaster/X profile URL আছে। Supabase SQL Editor-এ `supabase/migrations/20261130_profile_link.sql` চালান, তারপর `free-arena` Edge Function redeploy করুন।
