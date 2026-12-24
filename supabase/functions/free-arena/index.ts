// BaseFriend Arena — free-to-play profile, score and leaderboard API.
// No wallet, blockchain, deposit, withdrawal or token-transfer code is used here.
import { createClient } from "npm:@supabase/supabase-js@2";

const URL = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ALLOWED = (Deno.env.get("ALLOWED_ORIGIN") ?? "*").split(",").map((x) => x.trim());
const admin = createClient(URL, SERVICE, { auth: { persistSession: false } });
const authClient = createClient(URL, ANON, { auth: { persistSession: false } });

function cors(req: Request) {
  const origin = req.headers.get("origin") ?? "";
  const allow = ALLOWED.includes("*") ? "*" : (ALLOWED.includes(origin) ? origin : (ALLOWED[0] ?? ""));
  return { "access-control-allow-origin": allow, "access-control-allow-headers": "authorization, apikey, content-type, x-device-key, x-client-info", "access-control-allow-methods": "POST, OPTIONS", "vary": "origin" };
}
function reply(req: Request, body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors(req), "content-type": "application/json" } });
}
function fail(status: number, message: string): never { throw Object.assign(new Error(message), { status }); }
async function sha256(text: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
// A player is identified by a private device key (no Supabase dashboard setting needed).
// If a valid Supabase user session is also present (e.g. an admin), its user id is used too.
async function identity(req: Request) {
  const dk = req.headers.get("x-device-key") ?? "";
  let device: string | null = null;
  if (dk) {
    if (!/^[A-Za-z0-9_-]{32,128}$/.test(dk)) fail(401, "Invalid device key.");
    device = await sha256(dk);
  }
  let uid: string | null = null;
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (token && token !== ANON) {
    const { data } = await authClient.auth.getUser(token);
    if (data?.user) uid = data.user.id;
  }
  if (!uid && !device) fail(401, "Player identity missing. Please reload the page.");
  return { uid, device };
}
async function findPlayer(id: { uid: string | null; device: string | null }) {
  const cols = "id,player_id,display_name,social_link";
  if (id.uid) {
    const { data } = await admin.from("players").select(cols).eq("auth_user_id", id.uid).maybeSingle();
    if (data) return data;
  }
  if (id.device) {
    const { data } = await admin.from("players").select(cols).eq("device_hash", id.device).maybeSingle();
    if (data) return data;
  }
  return null;
}
const isoDay = (d = new Date()) => d.toISOString().slice(0, 10);
async function arenaWeekStart() {
  const { data, error } = await admin.from("arena_settings").select("weekly_anchor").eq("id", 1).single();
  if (error || !data?.weekly_anchor) throw new Error("Weekly competition schedule is not configured. Run the latest Arena migration.");
  const anchor = new Date(data.weekly_anchor);
  const now = new Date();
  const elapsed = Math.max(0, now.getTime() - anchor.getTime());
  const cycle = Math.floor(elapsed / (7 * 24 * 60 * 60 * 1000));
  const start = new Date(anchor.getTime() + cycle * 7 * 24 * 60 * 60 * 1000);
  return isoDay(start);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });
  try {
    const body = await req.json().catch(() => ({}));
    // Public, read-only actions: no identity required.
    if (body.action === "games") {
      const { data, error } = await admin.from("games").select("id,name,description,enabled,sort_order").eq("enabled", true).order("sort_order");
      if (error) throw error; return reply(req, { games: data ?? [] });
    }
    if (body.action === "leaderboards") {
      const today = isoDay(); const week = await arenaWeekStart();
      const sel = "points,wins,matches,player:players(player_id,display_name,farcaster_username,x_username,social_link,avatar_url)";
      const { data: daily, error: de } = await admin.from("daily_leaderboard").select(sel).eq("period_date", today).order("points", { ascending: false }).order("wins", { ascending: false }).limit(5);
      if (de) throw de;
      const { data: weekly, error: we } = await admin.from("weekly_leaderboard").select(sel).eq("week_start", week).order("points", { ascending: false }).order("wins", { ascending: false }).limit(5);
      if (we) throw we;
      const { data: alltime, error: ae } = await admin.from("all_time_leaderboard").select(sel).order("points", { ascending: false }).order("wins", { ascending: false }).limit(5);
      if (ae) throw ae;
      const map = (rows: any[]) => (rows ?? []).filter((r: any) => r.player).map((r: any) => ({ ...r.player, points: r.points, wins: r.wins, matches: r.matches }));
      const weekEnd = isoDay(new Date(new Date(week + "T00:00:00.000Z").getTime() + 7 * 86400000));
      return reply(req, { daily: map(daily), weekly: map(weekly), alltime: map(alltime), day: today, week_start: week, week_end: weekEnd });
    }
    const ident = await identity(req);
    const uid = ident.uid;
    if (body.action === "profile") {
      const display_name = String(body.display_name ?? "").trim().slice(0, 24);
      if (!display_name) fail(400, "Display name is required.");
      const social_link = String(body.social_link ?? "").trim().slice(0, 240) || null;
      if (social_link && !/^https:\/\/(warpcast\.com|farcaster\.xyz|x\.com|twitter\.com)\/[^\s]+$/i.test(social_link)) fail(400, "Use a Farcaster or X profile link.");
      const existing = await findPlayer(ident);
      let data: any, error: any;
      if (existing) {
        ({ data, error } = await admin.from("players").update({ display_name, social_link, updated_at: new Date().toISOString() }).eq("id", existing.id).select("player_id,display_name,social_link").single());
      } else {
        ({ data, error } = await admin.from("players").insert({ auth_user_id: ident.uid, device_hash: ident.device, display_name, social_link }).select("player_id,display_name,social_link").single());
      }
      if (error) throw error;
      return reply(req, data);
    }
    if (body.action === "flip") {
      const pick = String(body.pick ?? "");
      if (!["cheers", "key"].includes(pick)) fail(400, "Choose a coin side first.");
      const player = await findPlayer(ident);
      if (!player) fail(403, "Create your player profile first.");
      const bytes = new Uint32Array(1); crypto.getRandomValues(bytes);
      const result = bytes[0] < 2147483648 ? "cheers" : "key";
      const win = result === pick;
      const eventId = crypto.randomUUID();
      const { error } = await admin.rpc("record_arena_score", { p_event_id: eventId, p_player_id: player.id, p_game: "flip", p_result: win ? "win" : "loss" });
      if (error) throw error;
      return reply(req, { result, win, serverScored: true });
    }
    if (body.action === "score") {
      const event_id = String(body.event_id ?? "");
      const game = String(body.game ?? "");
      const kind = String(body.kind ?? "");
      if (!/^[0-9a-f-]{30,40}$/i.test(event_id)) fail(400, "Invalid score event.");
      if (game !== "ttt" || !["win", "loss", "draw"].includes(kind)) fail(400, "Invalid Tic-Tac-Cheers result.");
      const player = await findPlayer(ident);
      if (!player) fail(403, "Create your player profile first.");
      const { data, error } = await admin.rpc("record_arena_score", { p_event_id: event_id, p_player_id: player.id, p_game: game, p_result: kind });
      if (error) throw error;
      return reply(req, { ok: true, duplicate: data === "duplicate", points: kind === "win" ? 4 : 1 });
    }
    if (["admin", "admin_reward", "admin_game", "admin_game_create"].includes(body.action)) {
      if (!uid) fail(403, "Admin access required.");
      const { data: a } = await admin.from("admin_users").select("auth_user_id").eq("auth_user_id", uid).eq("enabled", true).maybeSingle();
      if (!a) fail(403, "Admin access required.");
      if (body.action === "admin_reward") {
        const status = String(body.status ?? ""); if (!["approved","recorded","rejected"].includes(status)) fail(400,"Invalid reward status.");
        const { data, error } = await admin.from("reward_history").update({ status, approved_by:uid }).eq("id",String(body.id??"")).select("id,status").single();
        if(error) throw error; return reply(req,data);
      }
      if (body.action === "admin_game") {
        const { data, error } = await admin.from("games").update({ enabled:!!body.enabled }).eq("id",String(body.id??"")).select("id,enabled").single();
        if(error) throw error; return reply(req,data);
      }
      if (body.action === "admin_game_create") {
        const id=String(body.id??"").toLowerCase().replace(/[^a-z0-9-]/g,"").slice(0,32);
        const name=String(body.name??"").trim().slice(0,60);
        if(!id || !name) fail(400,"Game ID and name are required.");
        const { data, error } = await admin.from("games").insert({id,name,description:String(body.description??"").slice(0,240),enabled:true,sort_order:99}).select("id,name,enabled").single();
        if(error) throw error; return reply(req,data);
      }
      const [{ data: players }, { data: rewards }, { data: games }] = await Promise.all([
        admin.from("players").select("player_id,display_name,farcaster_username,x_username,social_link,created_at").order("created_at", { ascending: false }).limit(100),
        admin.from("reward_history").select("id,period_type,period_start,rank,reward_label,status,created_at,player:players(display_name,player_id)").order("created_at", { ascending: false }).limit(100),
        admin.from("games").select("id,name,enabled,sort_order").order("sort_order"),
      ]);
      return reply(req, { players: players ?? [], rewards: rewards ?? [], games: games ?? [] });
    }
    fail(400, "Unknown action.");
  } catch (e) {
    const status = Number((e as any).status) || 500;
    console.error("free-arena", e);
    return reply(req, { error: status === 500 ? "Server error. Please try again." : (e as Error).message }, status);
  }
});
