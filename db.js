import { createClient } from "@supabase/supabase-js";
import { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } from "./config.js";
import { searchRank } from "./translit.js";

// service_role kaliti RLS ni chetlab o'tadi. Bu kalit faqat serverda (Render env) turishi kerak!
export const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const lc = (v) => String(v ?? "").toLowerCase();
const COLS = "id,title,description,poster_file_id,genre,year,status,created_at";
const EP_COLS = "id,anime_id,season,episode,title,file_id,archive_chat_id,archive_msg_id,created_at";
const PAGE = 1000; // Supabase bitta so'rovda odatda 1000 qatordan ortiq qaytarmaydi

// Bir xil (anime, fasl, qism) qayta kiritilganda tashlanadi
export class DuplicateEpisodeError extends Error {}

function check({ data, error }) {
  if (error) {
    if (error.code === "23505" && /episodes_anime_season_episode_key/.test(error.message)) {
      throw new DuplicateEpisodeError("Bu qism allaqachon mavjud");
    }
    throw new Error(error.message || String(error));
  }
  return data;
}

// 1000 tadan ko'p qatorni sahifalab olish. build() har safar yangi so'rov qaytarishi kerak.
async function fetchAll(build) {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const part = check(await build().range(from, from + PAGE - 1));
    rows.push(...part);
    if (part.length < PAGE) break;
  }
  return rows;
}

const count = async (table) => {
  const { count: n, error } = await supabase.from(table).select("*", { count: "exact", head: true });
  if (error) throw new Error(error.message);
  return n ?? 0;
};

export const ping = async () => {
  const { error } = await supabase.from("stats").select("key").limit(1);
  if (error) throw new Error(error.message);
};

// supabase-js jadval yarata olmaydi: schema.sql ni Supabase SQL Editor'da ishga tushiring.
export async function initDb() {
  for (const [table, col] of [["anime", "id"], ["episodes", "archive_msg_id"], ["jobs", "id"], ["user_states", "step"]]) {
    const { error } = await supabase.from(table).select(col).limit(1);
    if (!error) continue;
    const missing = ["PGRST205", "42P01", "42703", "PGRST204"].includes(error.code) || /schema cache|does not exist/i.test(error.message);
    if (missing) {
      throw new Error(`Baza eski yoki jadvallar yo'q (${table}.${col}). Supabase -> SQL Editor'da yangi schema.sql ni ishga tushiring. (${error.message})`);
    }
    throw new Error("Supabase'ga ulanib bo'lmadi: " + error.message + " (SUPABASE_URL va SUPABASE_SERVICE_ROLE_KEY ni tekshiring)");
  }
}

// ---- Sozlamalar / hisoblagichlar (stats jadvali) ----
export const addStat = async (key, amount = 1) =>
  check(await supabase.rpc("add_stat", { p_key: key, p_amount: amount }));

export async function getNum(key) {
  const v = check(await supabase.from("stats").select("value").eq("key", key).maybeSingle());
  return v ? Number(v.value) : null;
}
export const setNum = async (key, value) =>
  check(await supabase.from("stats").upsert({ key, value }, { onConflict: "key" }));
export const getFlag = async (key) => { const v = await getNum(key); return v === null ? null : v === 1; };
export const setFlag = (key, on) => setNum(key, on ? 1 : 0);

// ---- Foydalanuvchilar ----
// Qaytaradi: true, agar foydalanuvchi yangi bo'lsa
export async function saveUser(u, referredBy = null) {
  const row = { user_id: u.id, username: u.username || "", first_name: u.first_name || "", blocked: false, last_seen: new Date().toISOString() };
  const inserted = check(await supabase.from("users")
    .upsert({ ...row, referred_by: referredBy }, { onConflict: "user_id", ignoreDuplicates: true })
    .select("user_id"));
  if (inserted.length) return true;
  check(await supabase.from("users").update(row).eq("user_id", u.id));
  return false;
}

// Kuniga bir marta chaqiriladi: kunlik faollik + "bloklagan" belgisini olib tashlash
export async function touchUser(uid, day) {
  await Promise.all([
    supabase.from("daily_activity").upsert({ day, user_id: uid }, { onConflict: "day,user_id", ignoreDuplicates: true }).then(check),
    supabase.from("users").update({ last_seen: new Date().toISOString(), blocked: false }).eq("user_id", uid).then(check),
  ]);
}

export const setBlocked = async (uid, blocked) =>
  check(await supabase.from("users").update({ blocked }).eq("user_id", uid));

// Broadcast uchun: bloklamaganlar, user_id > cursor, tartib bilan
export const activeUsersAfter = async (cursor, limit = 500) =>
  check(await supabase.from("users").select("user_id").eq("blocked", false).gt("user_id", cursor)
    .order("user_id").limit(limit)).map((r) => r.user_id);

export const referralCount = async (uid) => {
  const { count: n, error } = await supabase.from("users").select("*", { count: "exact", head: true }).eq("referred_by", uid);
  if (error) throw new Error(error.message);
  return n ?? 0;
};

export const userNames = async (ids) => {
  if (!ids.length) return new Map();
  const rows = check(await supabase.from("users").select("user_id,first_name,username").in("user_id", ids));
  return new Map(rows.map((r) => [Number(r.user_id), r]));
};

// ---- Anime ----
export async function getAnimes(order = "title") {
  if (order === "title") {
    const rows = await fetchAll(() => supabase.from("anime").select(COLS).order("id"));
    return rows.sort((a, b) => lc(a.title).localeCompare(lc(b.title)));
  }
  return fetchAll(() =>
    supabase.from("anime").select(COLS).order("created_at", { ascending: false }).order("id", { ascending: false })
  );
}

// Kirill/lotin farqisiz qidiruv (nom, janr, yil bo'yicha)
export const searchAnimes = async (query, limit = 40) => searchRank(await getAnimes(), query, limit);

export const getAnime = async (id) =>
  check(await supabase.from("anime").select(COLS).eq("id", id).maybeSingle()) ?? undefined;

export const createAnime = async (title, desc, poster = "", genre = "", year = 0, status = "Ongoing") =>
  check(await supabase.from("anime")
    .insert({ title, description: desc, poster_file_id: poster, genre, year, status })
    .select("id").single()).id;

export const updateAnime = async (id, title, desc, poster, genre, year, status) =>
  check(await supabase.from("anime")
    .update({ title, description: desc, poster_file_id: poster, genre, year, status })
    .eq("id", id));

export const deleteAnime = async (id) => check(await supabase.from("anime").delete().eq("id", id));

export const popularAnimes = async () => check(await supabase.rpc("popular_animes"));

export async function randomAnime() {
  const ids = await fetchAll(() => supabase.from("anime").select("id").order("id"));
  return ids.length ? ids[Math.floor(Math.random() * ids.length)].id : null;
}

export async function favoriteAnimes(uid) {
  const rows = check(await supabase.from("favorites").select("anime(id,title)").eq("user_id", uid));
  return rows.map((r) => r.anime).filter(Boolean).sort((a, b) => lc(a.title).localeCompare(lc(b.title)));
}

export async function followedAnimes(uid) {
  const rows = check(await supabase.from("notifications").select("anime(id,title)").eq("user_id", uid));
  return rows.map((r) => r.anime).filter(Boolean).sort((a, b) => lc(a.title).localeCompare(lc(b.title)));
}

export async function genres() {
  const vals = new Map();
  const rows = await fetchAll(() => supabase.from("anime").select("id,genre").neq("genre", "").order("id"));
  for (const r of rows) {
    if (!r.genre) continue;
    for (const g of r.genre.split(",")) if (g.trim() && !vals.has(lc(g.trim()))) vals.set(lc(g.trim()), g.trim());
  }
  return [...vals.values()].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
}
export const animesByGenre = async (g) =>
  (await getAnimes()).filter((a) => String(a.genre ?? "").split(",").some((x) => lc(x.trim()) === lc(g)));

export async function years() {
  const rows = await fetchAll(() => supabase.from("anime").select("id,year").gt("year", 0).order("id"));
  return [...new Set(rows.map((r) => r.year))].sort((a, b) => b - a);
}
export const animesByYear = async (y) => (await getAnimes()).filter((a) => a.year === y);

// ---- Qismlar ----
export const getEpisodes = async (aid) =>
  fetchAll(() => supabase.from("episodes").select(EP_COLS).eq("anime_id", aid).order("season").order("episode").order("id"));

export async function getEpisode(eid) {
  const r = check(await supabase.from("episodes").select(`${EP_COLS},anime(title,poster_file_id)`).eq("id", eid).maybeSingle());
  if (!r) return undefined;
  const { anime, ...rest } = r;
  return { ...rest, anime_title: anime?.title ?? "", poster_file_id: anime?.poster_file_id ?? "" };
}

export const episodeExists = async (aid, season, episode) =>
  check(await supabase.from("episodes").select("id").eq("anime_id", aid).eq("season", season).eq("episode", episode).limit(1)).length > 0;

export async function maxEpisode(aid, season) {
  const r = check(await supabase.from("episodes").select("episode").eq("anime_id", aid).eq("season", season)
    .order("episode", { ascending: false }).limit(1));
  return r.length ? r[0].episode : 0;
}

// video = { file_id, archive_chat_id, archive_msg_id }
export const createEpisode = async (aid, season, ep, title, video) =>
  check(await supabase.from("episodes")
    .insert({ anime_id: aid, season, episode: ep, title, file_id: video.file_id || "", archive_chat_id: video.archive_chat_id ?? null, archive_msg_id: video.archive_msg_id ?? null })
    .select("id").single()).id;

export const updateEpisode = async (eid, patch) => check(await supabase.from("episodes").update(patch).eq("id", eid));
export const deleteEpisode = async (eid) => check(await supabase.from("episodes").delete().eq("id", eid));

// So'nggi qo'shilgan qismlar (har bir anime uchun eng oxirgisi), yangi qism chiqqan animelarni ko'rsatadi
export async function latestEpisodes(limit = 20) {
  const rows = check(await supabase.from("episodes").select("id,anime_id,season,episode,created_at,anime(title)")
    .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(300));
  const seen = new Set(), out = [];
  for (const r of rows) {
    if (!r.anime || seen.has(r.anime_id)) continue;
    seen.add(r.anime_id);
    out.push({ id: r.id, anime_id: r.anime_id, season: r.season, episode: r.episode, anime_title: r.anime.title });
    if (out.length >= limit) break;
  }
  return out;
}

export const episodesWithoutArchive = async (afterId = 0, limit = 50) =>
  check(await supabase.from("episodes").select(`${EP_COLS},anime(title)`).is("archive_msg_id", null).neq("file_id", "")
    .gt("id", afterId).order("id").limit(limit));

export async function countWithoutArchive() {
  const { count: n, error } = await supabase.from("episodes").select("*", { count: "exact", head: true })
    .is("archive_msg_id", null).neq("file_id", "");
  if (error) throw new Error(error.message);
  return n ?? 0;
}

export const addEpisodeView = async (eid) => check(await supabase.rpc("add_episode_view", { p_eid: eid }));

export async function topEpisodes(limit = 10) {
  const rows = check(await supabase.from("episode_views").select("views,episodes(id,season,episode,anime(title))")
    .order("views", { ascending: false }).limit(limit));
  return rows.filter((r) => r.episodes?.anime).map((r) => ({
    id: r.episodes.id, season: r.episodes.season, episode: r.episodes.episode, anime_title: r.episodes.anime.title, views: Number(r.views),
  }));
}

// ---- Statistika ----
export async function getStats(day, since) {
  const v = await getNum("episode_views");
  const [u, anime, episodes, refs] = await Promise.all([
    supabase.rpc("user_stats", { p_day: day, p_since: since.toISOString() }).then(check),
    count("anime"), count("episodes"),
    supabase.rpc("top_referrers", { p_limit: 5 }).then(check),
  ]);
  return { ...u, anime, episodes, views: v ?? 0, referrers: refs };
}

// ---- Sevimli / kuzatuv ----
async function toggle(table, uid, aid) {
  const deleted = check(await supabase.from(table).delete().eq("user_id", uid).eq("anime_id", aid).select("user_id"));
  if (deleted.length > 0) return false;
  check(await supabase.from(table).upsert({ user_id: uid, anime_id: aid }, { onConflict: "user_id,anime_id", ignoreDuplicates: true }));
  return true;
}
const has = async (table, uid, aid) =>
  check(await supabase.from(table).select("user_id").eq("user_id", uid).eq("anime_id", aid).limit(1)).length > 0;

export const toggleFavorite = (u, a) => toggle("favorites", u, a);
export const isFavorite = (u, a) => has("favorites", u, a);
export const toggleNotify = (u, a) => toggle("notifications", u, a);
export const isNotifying = (u, a) => has("notifications", u, a);

// Kuzatuvchilar (botni bloklaganlarsiz)
export async function notifyUsers(aid) {
  const ids = (await fetchAll(() => supabase.from("notifications").select("user_id").eq("anime_id", aid).order("user_id"))).map((r) => r.user_id);
  if (!ids.length) return [];
  const blocked = new Set();
  for (let i = 0; i < ids.length; i += 500) {
    const part = check(await supabase.from("users").select("user_id").eq("blocked", true).in("user_id", ids.slice(i, i + 500)));
    part.forEach((r) => blocked.add(Number(r.user_id)));
  }
  return ids.filter((id) => !blocked.has(Number(id)));
}

// ---- Progress / reyting ----
export const saveProgress = async (uid, aid, eid) =>
  check(await supabase.from("progress").upsert(
    { user_id: uid, anime_id: aid, episode_id: eid, updated_at: new Date().toISOString() },
    { onConflict: "user_id,anime_id" }
  ));

export async function progressFor(uid, aid) {
  const r = check(await supabase.from("progress").select("episode_id").eq("user_id", uid).eq("anime_id", aid).maybeSingle());
  return r ? Number(r.episode_id) : null;
}

export async function getProgress(uid) {
  const rows = check(await supabase.from("progress")
    .select("anime_id,episode_id,updated_at,anime(title)").eq("user_id", uid)
    .order("updated_at", { ascending: false }).limit(50));
  if (!rows.length) return [];
  const eps = check(await supabase.from("episodes").select("id,season,episode").in("id", rows.map((r) => r.episode_id)));
  const byId = new Map(eps.map((e) => [e.id, e]));
  return rows
    .filter((r) => r.anime && byId.has(r.episode_id))
    .map((r) => ({
      anime_id: r.anime_id, episode_id: r.episode_id, title: r.anime.title,
      season: byId.get(r.episode_id).season, episode: byId.get(r.episode_id).episode,
    }));
}

export const rateAnime = async (uid, aid, rating) =>
  check(await supabase.from("ratings").upsert({ user_id: uid, anime_id: aid, rating }, { onConflict: "user_id,anime_id" }));

export async function avgRating(aid) {
  const rows = await fetchAll(() => supabase.from("ratings").select("user_id,rating").eq("anime_id", aid).order("user_id"));
  if (!rows.length) return { avg: 0, count: 0 };
  const sum = rows.reduce((s, r) => s + r.rating, 0);
  return { avg: Math.round((sum / rows.length) * 10) / 10, count: rows.length };
}

// ---- Adminlar ----
export const listAdmins = async () => check(await supabase.from("admins").select("user_id,added_by,created_at").order("created_at"));
export const addAdmin = async (uid, by) =>
  check(await supabase.from("admins").upsert({ user_id: uid, added_by: by }, { onConflict: "user_id" }));
export const removeAdmin = async (uid) => check(await supabase.from("admins").delete().eq("user_id", uid));

// ---- Majburiy kanallar ----
export const listChannels = async () => check(await supabase.from("channels").select("chat,url,title").order("created_at"));
export const addChannel = async (c) => check(await supabase.from("channels").upsert(c, { onConflict: "chat" }));
export const removeChannel = async (chat) => check(await supabase.from("channels").delete().eq("chat", chat));

// ---- Jarayon holatlari ----
export const loadStates = async () =>
  fetchAll(() => supabase.from("user_states").select("user_id,step,data")
    .gt("updated_at", new Date(Date.now() - 7 * 86400_000).toISOString()).order("user_id"));
export const saveState = async (uid, step, data) =>
  check(await supabase.from("user_states").upsert({ user_id: uid, step, data, updated_at: new Date().toISOString() }, { onConflict: "user_id" }));
export const deleteState = async (uid) => check(await supabase.from("user_states").delete().eq("user_id", uid));
export const cleanupOld = async (day) => {
  check(await supabase.from("user_states").delete().lt("updated_at", new Date(Date.now() - 7 * 86400_000).toISOString()));
  check(await supabase.from("daily_activity").delete().lt("day", day)); // juda eski faollik yozuvlari
};

// ---- Vazifalar (broadcast / kanal posti) ----
export const createJob = async (job) => check(await supabase.from("jobs").insert(job).select("*").single());
export const claimDueJobs = async () => check(await supabase.rpc("claim_due_jobs"));
export const updateJob = async (id, patch) =>
  check(await supabase.from("jobs").update({ ...patch, heartbeat: new Date().toISOString() }).eq("id", id));
export const pendingJobs = async () =>
  check(await supabase.from("jobs").select("*").in("status", ["pending", "running"]).order("run_at").limit(30));
export const cancelJob = async (id) =>
  check(await supabase.from("jobs").update({ status: "cancelled", finished_at: new Date().toISOString() })
    .eq("id", id).in("status", ["pending", "running"]).select("id")).length > 0;
export const jobStatus = async (id) =>
  check(await supabase.from("jobs").select("status").eq("id", id).maybeSingle())?.status ?? null;

// ---- Zaxira nusxa (eksport) ----
const EXPORT_TABLES = {
  users: "user_id", anime: "id", episodes: "id", favorites: "user_id,anime_id", progress: "user_id,anime_id",
  ratings: "user_id,anime_id", notifications: "user_id,anime_id", stats: "key", admins: "user_id", channels: "chat",
  episode_views: "episode_id", jobs: "id",
};
export async function exportAll() {
  const out = { exported_at: new Date().toISOString(), version: 3, tables: {} };
  for (const [t, order] of Object.entries(EXPORT_TABLES)) {
    out.tables[t] = await fetchAll(() => order.split(",").reduce((qb, col) => qb.order(col), supabase.from(t).select("*")));
  }
  return out;
}
