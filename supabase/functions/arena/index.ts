// Tic-Tac-Cheers arena: the ONLY place where game results, scores and payouts are decided.
// Deploy:  supabase functions deploy arena --no-verify-jwt
// (we do our own auth with Farcaster Quick Auth, so Supabase's JWT check is switched off)

import { createClient } from "npm:@supabase/supabase-js@2";
import { createClient as createQuickAuth } from "npm:@farcaster/quick-auth"; // pin a version after first deploy
import {
  createPublicClient, createWalletClient, http, parseUnits, erc20Abi,
  parseEventLogs, getAddress, isAddressEqual,
} from "npm:viem@2";
import { privateKeyToAccount } from "npm:viem@2/accounts";
import { base, baseSepolia } from "npm:viem@2/chains";

// ---------- config (secrets) ----------
const env = (k: string, d?: string) => Deno.env.get(k) ?? d;
const must = (k: string) => { const v = env(k); if (!v) throw new Error(`Missing secret ${k}`); return v; };

const CHAIN = env("CHAIN", "base") === "base-sepolia" ? baseSepolia : base;
const RPC = must("BASE_RPC_URL");
const TOKEN = getAddress(must("KEY_TOKEN"));
const DEC = Number(env("KEY_DECIMALS", "18"));
const APP_DOMAIN = must("APP_DOMAIN");                 // e.g. basefriend.example.com (no https://)
const ALLOWED = (env("ALLOWED_ORIGIN", "") as string).split(",").map((s) => s.trim()).filter(Boolean);
const ADMIN_SECRET = env("ADMIN_SECRET");
const NEYNAR = env("NEYNAR_API_KEY");
const account = privateKeyToAccount(must("POOL_PRIVATE_KEY") as `0x${string}`);
const POOL = account.address;

const FLIP_WIN_PCT = 50; // fixed, equal 50/50 chance; server-side CSPRNG decides the result
const ENTRY_KEY = 500, WIN_KEY = 2000, PUSH_KEY = 500, STALE_MIN = 30, BLUNDER = 0.08, CAP_GAMES = 6, CONFIRMATIONS = 2;
const units = (k: number | bigint) => parseUnits(String(k), DEC);

const pub = createPublicClient({ chain: CHAIN, transport: http(RPC) });
const wallet = createWalletClient({ account, chain: CHAIN, transport: http(RPC) });
const db = createClient(must("SUPABASE_URL"), must("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
const quick = createQuickAuth();

// ---------- tiny helpers ----------
class HttpError extends Error { constructor(public status: number, msg: string) { super(msg); } }
const utcDay = (offset = 0) => new Date(Date.now() + offset * 864e5).toISOString().slice(0, 10);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function cors(req: Request) {
  const o = req.headers.get("origin") ?? "";
  const allow = ALLOWED.includes(o) ? o : (ALLOWED[0] ?? "");
  return {
    "access-control-allow-origin": allow, "vary": "origin",
    "access-control-allow-headers": "authorization, content-type, x-admin-secret",
    "access-control-allow-methods": "POST, OPTIONS",
  };
}
const reply = (req: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req), "content-type": "application/json" } });

async function auth(req: Request): Promise<number> {
  const t = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!t) throw new HttpError(401, "Open the game inside Farcaster and sign in.");
  try {
    const p = await quick.verifyJwt({ token: t, domain: APP_DOMAIN });
    return Number(p.sub);
  } catch { throw new HttpError(401, "Your Farcaster session expired. Reload and try again."); }
}

async function cfg() {
  const { data } = await db.from("config").select("key,value");
  const m: Record<string, string> = {};
  (data ?? []).forEach((r) => (m[r.key] = r.value));
  return {
    paused: m.paused === "true",
    maxPerDay: Number(m.max_matches_per_day ?? 30),
    maxActive: Number(m.max_active ?? 20),
    payoutCap: Number(m.daily_payout_cap_key ?? 200000),
  };
}

// ---------- Farcaster profile + linked wallets ----------
async function profile(fid: number): Promise<{ username: string; pfp: string | null; addrs: string[] }> {
  if (NEYNAR) {
    try {
      const r = await fetch(`https://api.neynar.com/v2/farcaster/user/bulk?fids=${fid}`, { headers: { "x-api-key": NEYNAR } });
      if (r.ok) {
        const u = (await r.json()).users?.[0];
        if (u) return {
          username: u.username, pfp: u.pfp_url ?? null,
          addrs: [...(u.verified_addresses?.eth_addresses ?? []), u.custody_address].filter(Boolean),
        };
      }
    } catch { /* fall through to hub */ }
  }
  const H = "https://hub.pinata.cloud/v1";
  const v = await (await fetch(`${H}/verificationsByFid?fid=${fid}`)).json().catch(() => ({}));
  const addrs = (v.messages ?? [])
    .map((m: any) => m.data?.verificationAddAddressBody)
    .filter((b: any) => b && (b.protocol ?? "PROTOCOL_ETHEREUM") === "PROTOCOL_ETHEREUM")
    .map((b: any) => b.address as string);
  let username = `fid-${fid}`;
  try {
    const d = await (await fetch(`${H}/userDataByFid?fid=${fid}&user_data_type=USER_DATA_TYPE_USERNAME`)).json();
    if (d.data?.userDataBody?.value) username = d.data.userDataBody.value;
  } catch { /* keep default */ }
  return { username, pfp: null, addrs };
}

// ---------- game logic (ported from the old browser code; now it runs ONLY here) ----------
const LINES = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
type B = string[]; // '-' empty, 'X' player, 'O' AI
function winner(b: B): { w: string; line?: number[] } | null {
  for (const l of LINES) if (b[l[0]] !== "-" && b[l[0]] === b[l[1]] && b[l[0]] === b[l[2]]) return { w: b[l[0]], line: l };
  return b.includes("-") ? null : { w: "D" };
}
const memo = new Map<string, number>();
function score(b: B, turn: string): number { // value for O (AI), minimax
  const key = b.join("") + turn; const c = memo.get(key); if (c !== undefined) return c;
  const r = winner(b); let v: number;
  if (r) v = r.w === "O" ? 1 : r.w === "X" ? -1 : 0;
  else {
    let best = turn === "O" ? -2 : 2;
    for (let i = 0; i < 9; i++) if (b[i] === "-") {
      b[i] = turn; const x = score(b, turn === "O" ? "X" : "O"); b[i] = "-";
      best = turn === "O" ? Math.max(best, x) : Math.min(best, x);
    }
    v = best;
  }
  memo.set(key, v); return v;
}
const rnd = (n: number) => { const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] % n; };
const rnd01 = () => { const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] / 2 ** 32; };
function aiMove(b: B): number {
  const free: number[] = []; for (let i = 0; i < 9; i++) if (b[i] === "-") free.push(i);
  for (const t of free) { b[t] = "O"; const m = winner(b); b[t] = "-"; if (m?.w === "O") return t; }  // win now
  for (const t of free) { b[t] = "X"; const m = winner(b); b[t] = "-"; if (m?.w === "X") return t; }  // block
  if (rnd01() < BLUNDER) return free[rnd(free.length)];                                              // rare slip
  let best = -2, pool: number[] = [];
  for (const i of free) { b[i] = "O"; const v = score(b, "X"); b[i] = "-"; if (v > best) { best = v; pool = [i]; } else if (v === best) pool.push(i); }
  return pool[rnd(pool.length)];
}
const emptyBoard = (): B => Array(9).fill("-");

// ---------- chain helpers ----------
async function poolBalance(): Promise<bigint> {
  return await pub.readContract({ address: TOKEN, abi: erc20Abi, functionName: "balanceOf", args: [POOL] });
}

/** Returns a reason string if a NEW match must not start. `incoming` = entry already inside the pool balance? */
/** A match nobody has touched for STALE_MIN minutes counts as lost (stops abandoned matches from clogging the arena). */
async function expireStale() {
  const cutoff = new Date(Date.now() - STALE_MIN * 60000).toISOString();
  await db.from("matches").update({ status: "finished", result: "loss", updated_at: new Date().toISOString() })
    .eq("status", "active").lt("updated_at", cutoff);
}

async function blockReason(fid: number, entryAlreadyPaid: boolean): Promise<string | null> {
  await expireStale();
  const c = await cfg();
  if (c.paused) return "The arena is paused for now. Please try again later.";
  const dayStart = utcDay() + "T00:00:00Z";
  const { count: today } = await db.from("matches").select("id", { count: "exact", head: true }).eq("fid", fid).gte("created_at", dayStart);
  if ((today ?? 0) >= c.maxPerDay) return `Daily limit reached (${c.maxPerDay} matches). Come back after 00:00 UTC.`;
  const { count: active } = await db.from("matches").select("id", { count: "exact", head: true }).eq("status", "active");
  if ((active ?? 0) >= c.maxActive) return "The arena is full right now. Try again in a minute.";
  const { data: paid } = await db.from("matches").select("payout_key").gte("created_at", dayStart).in("payout_status", ["pending", "sending", "sent"]);
  const paidToday = (paid ?? []).reduce((s, r) => s + Number(r.payout_key), 0);
  if (paidToday + WIN_KEY > c.payoutCap) return "Today's prize pool limit is reached. Come back after 00:00 UTC.";
  const bal = await poolBalance();
  const owed = BigInt((active ?? 0) + 1) * units(WIN_KEY);        // every active match could owe 2000
  const have = entryAlreadyPaid ? bal : bal + units(ENTRY_KEY);
  if (have < owed) return "The prize pool is low right now. Please try again later.";
  return null;
}

async function verifyEntry(hash: `0x${string}`): Promise<{ from: string }> {
  let receipt;
  try { receipt = await pub.getTransactionReceipt({ hash }); }
  catch { throw new HttpError(202, "pending"); }
  if (receipt.status !== "success") throw new HttpError(400, "That transaction failed on-chain.");
  const bn = await pub.getBlockNumber();
  if (bn - receipt.blockNumber < BigInt(CONFIRMATIONS)) throw new HttpError(202, "pending");
  const logs = parseEventLogs({ abi: erc20Abi, eventName: "Transfer", logs: receipt.logs })
    .filter((l) => isAddressEqual(l.address, TOKEN));
  const hit = logs.find((l) => isAddressEqual(l.args.to, POOL) && l.args.value === units(ENTRY_KEY));
  if (!hit) throw new HttpError(400, `No ${ENTRY_KEY} KEY transfer to the prize pool in that transaction.`);
  return { from: hit.args.from };
}

// ---------- payouts (server key; idempotent) ----------
async function sendPayout(matchId: string) {
  // claim: only ONE request can move pending -> sending
  const { data: claimed } = await db.from("matches").update({ payout_status: "sending", updated_at: new Date().toISOString() })
    .eq("id", matchId).eq("payout_status", "pending").select("*");
  const m = claimed?.[0]; if (!m) return;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const hash = await wallet.writeContract({
        address: TOKEN, abi: erc20Abi, functionName: "transfer",
        args: [getAddress(m.wallet), units(m.payout_key)], account, chain: CHAIN,
      });
      await db.from("matches").update({ payout_status: "sent", payout_tx: hash, updated_at: new Date().toISOString() }).eq("id", matchId);
      return;
    } catch (e) {
      const msg = String((e as Error).message ?? e);
      const retryable = /nonce|underpriced|replacement/i.test(msg);       // these mean it was NOT broadcast
      if (retryable && attempt < 2) { await sleep(400 + rnd(600)); continue; }
      await db.from("matches").update({ payout_status: "failed", payout_error: msg.slice(0, 300), updated_at: new Date().toISOString() }).eq("id", matchId);
      return;
    }
  }
}

// ---------- views ----------
function view(m: any, last: any = null) {
  return {
    match: {
      id: m.id, board: m.board, pw: m.pw, aw: m.aw, dr: m.dr, n: m.turn_n, sudden: m.sudden,
      status: m.status, result: m.result,
      payout: { status: m.payout_status, key: Number(m.payout_key), tx: m.payout_tx },
    },
    last,
  };
}

// ---------- actions ----------
async function info(fid: number | null) {
  const reason = fid ? await blockReason(fid, false) : null;
  return {
    chainId: CHAIN.id, token: TOKEN, decimals: DEC, pool: POOL,
    entry: ENTRY_KEY, win: WIN_KEY, pushRefund: PUSH_KEY, open: !reason, reason,
  };
}

async function stateAction(fid: number) {
  await expireStale();
  const { data } = await db.from("matches").select("*").eq("fid", fid).eq("status", "active").maybeSingle();
  return { ...(await info(fid)), ...(data ? view(data) : { match: null }) };
}

/** Verifies the on-chain entry payment and that the payer wallet belongs to this Farcaster account. Returns the payer address. */
async function verifyPayer(fid: number, hash: string): Promise<string> {
  const { from } = await verifyEntry(hash as `0x${string}`);
  const prof = await profile(fid);
  if (!prof.addrs.some((a) => isAddressEqual(a as `0x${string}`, from as `0x${string}`))) {
    await db.from("unclaimed_payments").upsert({ tx: hash, fid, payer: from, reason: "payer wallet not linked to this FID" });
    throw new HttpError(403, "The wallet that paid is not linked to your Farcaster account. Your payment was recorded for a manual refund.");
  }
  await db.from("players").upsert({ fid, username: prof.username, pfp_url: prof.pfp, updated_at: new Date().toISOString() });
  return from;
}

async function startAction(fid: number, body: any) {
  const hash = String(body.txHash ?? "").toLowerCase();
  if (!/^0x[0-9a-f]{64}$/.test(hash)) throw new HttpError(400, "Bad transaction hash.");

  // idempotent: same tx -> same match (only for its owner)
  const { data: ex } = await db.from("matches").select("*").eq("entry_tx", hash).maybeSingle();
  if (ex) { if (Number(ex.fid) !== fid || ex.game !== "ttt") throw new HttpError(409, "That payment was already used."); return view(ex); }

  const from = await verifyPayer(fid, hash);
  const blocked = await blockReason(fid, true);
  const row: any = { fid, wallet: getAddress(from), entry_tx: hash };
  if (blocked) { Object.assign(row, { status: "finished", result: "push", payout_key: ENTRY_KEY, payout_status: "pending" }); }
  const { data: ins, error } = await db.from("matches").insert(row).select("*").single();
  if (error) {
    // e.g. player already has an active match: refund this entry
    const { data: dup } = await db.from("matches").insert({ ...row, status: "finished", result: "push", payout_key: ENTRY_KEY, payout_status: "pending" }).select("*").single();
    if (dup) { await sendPayout(dup.id); throw new HttpError(409, "You already have a match running. This entry is being refunded."); }
    throw new HttpError(500, "Could not start the match.");
  }
  if (blocked) { await sendPayout(ins.id); throw new HttpError(409, blocked + " Your entry is being refunded."); }
  return view(ins);
}

function flipView(m: any) {
  return { flip: { id: m.id, pick: m.flip_pick, result: m.flip_result, win: m.result === "win",
    payout: { status: m.payout_status, key: Number(m.payout_key), tx: m.payout_tx } } };
}

/** Coin flip: verify 500 KEY entry; server-side CSPRNG selects a fair 50/50 result; winner payout is 2000 KEY total. */
async function flipAction(fid: number, body: any) {
  const hash = String(body.txHash ?? "").toLowerCase();
  const pick = String(body.pick ?? "");
  if (!/^0x[0-9a-f]{64}$/.test(hash)) throw new HttpError(400, "Bad transaction hash.");
  if (pick !== "cheers" && pick !== "key") throw new HttpError(400, "Pick Cheers or KEY.");

  const { data: ex } = await db.from("matches").select("*").eq("entry_tx", hash).maybeSingle();
  if (ex) { if (Number(ex.fid) !== fid || ex.game !== "flip") throw new HttpError(409, "That payment was already used."); return flipView(ex); }

  const from = await verifyPayer(fid, hash);
  const blocked = await blockReason(fid, true);
  const base: any = { fid, wallet: getAddress(from), entry_tx: hash, game: "flip", flip_pick: pick, status: "finished" };
  if (blocked) {
    const { data: rf } = await db.from("matches").insert({ ...base, result: "push", payout_key: ENTRY_KEY, payout_status: "pending" }).select("*").single();
    if (rf) await sendPayout(rf.id);
    throw new HttpError(409, blocked + " Your entry is being refunded.");
  }
  const win = rnd01() * 100 < FLIP_WIN_PCT;
  const other = pick === "cheers" ? "key" : "cheers";
  const row = { ...base, result: win ? "win" : "loss", flip_result: win ? pick : other,
    payout_key: win ? WIN_KEY : 0, payout_status: win ? "pending" : "none" };
  const { data: ins, error } = await db.from("matches").insert(row).select("*").single();
  if (error || !ins) { // lost a race with an identical request: return the stored result
    const { data: again } = await db.from("matches").select("*").eq("entry_tx", hash).maybeSingle();
    if (again && Number(again.fid) === fid) return flipView(again);
    throw new HttpError(500, "Could not flip the coin.");
  }
  await db.rpc("add_score", { p_day: utcDay(), p_fid: fid, p_kind: win ? "win" : "loss" });
  if (win) await sendPayout(ins.id);
  const { data: fresh } = await db.from("matches").select("*").eq("id", ins.id).single();
  return flipView(fresh);
}

async function moveAction(fid: number, body: any) {
  const cellIdx = Number(body.cell);
  if (!Number.isInteger(cellIdx) || cellIdx < 0 || cellIdx > 8) throw new HttpError(400, "Bad move.");
  const { data: m } = await db.from("matches").select("*").eq("id", String(body.id)).eq("fid", fid).maybeSingle();
  if (!m || m.status !== "active") throw new HttpError(400, "No active match.");
  const b: B = m.board.split("");
  if (b[cellIdx] !== "-") throw new HttpError(400, "That square is taken.");

  b[cellIdx] = "X";
  let r = winner(b);
  if (!r) { b[aiMove(b.slice())] = "O"; r = winner(b); }

  let last: any = null;
  const upd: any = { version: m.version + 1, updated_at: new Date().toISOString() };
  let pw = m.pw, aw = m.aw, dr = m.dr, n = m.turn_n, sudden = m.sudden, finished = false, result: string | null = null;
  let kind: "win" | "loss" | "draw" | null = null;

  if (r) {
    kind = r.w === "X" ? "win" : r.w === "O" ? "loss" : "draw";
    last = { board: b.join(""), outcome: kind, line: r.line ?? null };
    n++; if (kind === "win") pw++; else if (kind === "loss") aw++; else dr++;
    if (n >= 3 && pw < 2 && aw < 2) sudden = true;
    if (pw >= 2) result = "win"; else if (aw >= 2) result = "loss";
    else if (sudden && kind !== "draw") result = kind === "win" ? "win" : "loss";
    else if (n >= CAP_GAMES) result = "push";
    if (result) finished = true;
    else { const nb = emptyBoard(); if (n % 2 === 1) nb[aiMove(nb.slice())] = "O"; b.splice(0, 9, ...nb); } // next game; AI opens on odd games
  }
  Object.assign(upd, { board: b.join(""), pw, aw, dr, turn_n: n, sudden });
  if (finished) {
    upd.status = "finished"; upd.result = result;
    if (result === "win") { upd.payout_key = WIN_KEY; upd.payout_status = "pending"; }
    else if (result === "push") { upd.payout_key = PUSH_KEY; upd.payout_status = "pending"; } // drawn-out match: PART of the entry back (see notes)
  }
  // optimistic lock: if two requests race, only one wins
  const { data: saved } = await db.from("matches").update(upd).eq("id", m.id).eq("version", m.version).select("*");
  if (!saved?.[0]) throw new HttpError(409, "Move conflict. Please try again.");
  if (finished) await db.rpc("add_score", { p_day: utcDay(), p_fid: fid, p_kind: result === "win" ? "win" : result === "loss" ? "loss" : "draw" });
  if (finished && upd.payout_status === "pending") await sendPayout(m.id);
  const { data: fresh } = await db.from("matches").select("*").eq("id", m.id).single();
  return view(fresh, last);
}

async function leaderboardAction() {
  const q = async (day: string) => {
    const { data } = await db.from("daily_scores")
      .select("fid,points,wins,draws,losses,updated_at,players(username,pfp_url)")
      .eq("day", day).order("points", { ascending: false }).order("wins", { ascending: false })
      .order("updated_at", { ascending: true }).limit(5);
    return (data ?? []).map((r: any) => ({
      fid: Number(r.fid), name: r.players?.username ?? `fid-${r.fid}`, pfp: r.players?.pfp_url ?? null,
      points: r.points, wins: r.wins, draws: r.draws, losses: r.losses,
    }));
  };
  return { today: await q(utcDay()), yesterday: (await q(utcDay(-1))).slice(0, 3), day: utcDay() };
}

async function retryAction(req: Request) {
  if (!ADMIN_SECRET || req.headers.get("x-admin-secret") !== ADMIN_SECRET) throw new HttpError(403, "Forbidden");
  const { data } = await db.from("matches").select("id").eq("payout_status", "failed");
  for (const r of data ?? []) {
    await db.from("matches").update({ payout_status: "pending", payout_error: null }).eq("id", r.id).eq("payout_status", "failed");
    await sendPayout(r.id);
  }
  return { retried: data?.length ?? 0 };
}

// ---------- entry ----------
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });
  try {
    if (env("FREE_TO_PLAY_ONLY", "true") === "true") throw new HttpError(403, "Legacy wallet and payment arena is disabled for the free-to-play trial.");
    const body = await req.json().catch(() => ({}));
    switch (body.action) {
      case "info": { let fid: number | null = null; try { fid = await auth(req); } catch { /* public */ } return reply(req, await info(fid)); }
      case "leaderboard": return reply(req, await leaderboardAction());
      case "state": return reply(req, await stateAction(await auth(req)));
      case "start": return reply(req, await startAction(await auth(req), body));
      case "flip": return reply(req, await flipAction(await auth(req), body));
      case "move": return reply(req, await moveAction(await auth(req), body));
      case "retry": return reply(req, await retryAction(req));
      default: throw new HttpError(400, "Unknown action");
    }
  } catch (e) {
    if (e instanceof HttpError) return reply(req, { error: e.message, pending: e.status === 202 }, e.status);
    console.error(e);
    return reply(req, { error: "Server error. Please try again." }, 500);
  }
});
