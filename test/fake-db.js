// db.js ning xotiradagi soxta nusxasi (faqat sinov uchun). Eksportlari db.js bilan bir xil.
import { searchRank } from "../translit.js";

export class DuplicateEpisodeError extends Error {}
export const T = {
  users: new Map(), anime: new Map(), episodes: new Map(), stats: new Map(), favorites: new Set(), notifications: new Set(),
  progress: new Map(), ratings: new Map(), admins: new Map(), channels: new Map(), states: new Map(), jobs: new Map(),
  daily: new Set(), views: new Map(), seq: { anime: 0, ep: 0, job: 0 }, failNext: null,
};
const maybeFail = (name) => { if (T.failNext === name) { T.failNext = null; throw new Error("soxta baza xatosi: " + name); } };
const lc = (s) => String(s ?? "").toLowerCase();
const clone = (x) => JSON.parse(JSON.stringify(x));

export const supabase = null;
export const ping = async () => {};
export const initDb = async () => {};
export const addStat = async (k, n = 1) => { T.stats.set(k, (T.stats.get(k) ?? 0) + n); };
export const getNum = async (k) => (T.stats.has(k) ? T.stats.get(k) : null);
export const setNum = async (k, v) => { T.stats.set(k, v); };
export const getFlag = async (k) => { const v = await getNum(k); return v === null ? null : v === 1; };
export const setFlag = (k, on) => setNum(k, on ? 1 : 0);

export async function saveUser(u, ref = null) {
  if (T.users.has(u.id)) { Object.assign(T.users.get(u.id), { first_name: u.first_name, blocked: false }); return false; }
  T.users.set(u.id, { user_id: u.id, first_name: u.first_name || "", username: u.username || "", blocked: false, referred_by: ref, created_at: new Date() });
  return true;
}
export const touchUser = async (uid, day) => { T.daily.add(day + ":" + uid); const u = T.users.get(uid); if (u) u.blocked = false; };
export const setBlocked = async (uid, b) => { const u = T.users.get(uid); if (u) u.blocked = b; };
export const activeUsersAfter = async (cursor, limit) =>
  [...T.users.values()].filter((u) => !u.blocked && u.user_id > cursor).map((u) => u.user_id).sort((a, b) => a - b).slice(0, limit);
export const referralCount = async (uid) => [...T.users.values()].filter((u) => u.referred_by === uid).length;
export const userNames = async (ids) => new Map(ids.filter((i) => T.users.has(i)).map((i) => [i, T.users.get(i)]));

export const getAnimes = async (order = "title") => {
  const rows = [...T.anime.values()].map(clone);
  return order === "title" ? rows.sort((a, b) => lc(a.title).localeCompare(lc(b.title))) : rows.reverse();
};
export const searchAnimes = async (q, limit = 40) => searchRank(await getAnimes(), q, limit);
export const getAnime = async (id) => (T.anime.has(id) ? clone(T.anime.get(id)) : undefined);
export const createAnime = async (title, description, poster_file_id = "", genre = "", year = 0, status = "Ongoing") => {
  const id = ++T.seq.anime; T.anime.set(id, { id, title, description, poster_file_id, genre, year, status }); return id;
};
export const updateAnime = async (id, title, description, poster_file_id, genre, year, status) => {
  Object.assign(T.anime.get(id), { title, description, poster_file_id, genre, year, status });
};
export const deleteAnime = async (id) => {
  T.anime.delete(id);
  for (const [k, e] of T.episodes) if (e.anime_id === id) T.episodes.delete(k);
};
export const popularAnimes = async () => getAnimes();
export const randomAnime = async () => [...T.anime.keys()][0] ?? null;
export const favoriteAnimes = async (uid) => [...T.favorites].filter((k) => k.startsWith(uid + ":")).map((k) => T.anime.get(Number(k.split(":")[1]))).filter(Boolean);
export const followedAnimes = async (uid) => [...T.notifications].filter((k) => k.startsWith(uid + ":")).map((k) => T.anime.get(Number(k.split(":")[1]))).filter(Boolean);
export const genres = async () => [...new Set([...T.anime.values()].flatMap((a) => a.genre.split(",").map((g) => g.trim()).filter(Boolean)))];
export const animesByGenre = async (g) => (await getAnimes()).filter((a) => a.genre.split(",").some((x) => lc(x.trim()) === lc(g)));
export const years = async () => [...new Set([...T.anime.values()].map((a) => a.year).filter(Boolean))];
export const animesByYear = async (y) => (await getAnimes()).filter((a) => a.year === y);

const epSort = (a, b) => a.season - b.season || a.episode - b.episode || a.id - b.id;
export const getEpisodes = async (aid) => [...T.episodes.values()].filter((e) => e.anime_id === aid).sort(epSort).map(clone);
export const getEpisode = async (eid) => {
  maybeFail("getEpisode");
  const e = T.episodes.get(eid); if (!e) return undefined;
  const a = T.anime.get(e.anime_id);
  return { ...clone(e), anime_title: a?.title ?? "", poster_file_id: a?.poster_file_id ?? "" };
};
export const episodeExists = async (aid, s, n) => [...T.episodes.values()].some((e) => e.anime_id === aid && e.season === s && e.episode === n);
export const maxEpisode = async (aid, s) => Math.max(0, ...[...T.episodes.values()].filter((e) => e.anime_id === aid && e.season === s).map((e) => e.episode));
export const createEpisode = async (aid, season, episode, title, v) => {
  if (await episodeExists(aid, season, episode)) throw new DuplicateEpisodeError("dup");
  const id = ++T.seq.ep;
  T.episodes.set(id, { id, anime_id: aid, season, episode, title, file_id: v.file_id || "", archive_chat_id: v.archive_chat_id ?? null, archive_msg_id: v.archive_msg_id ?? null, created_at: Date.now() + id });
  return id;
};
export const updateEpisode = async (eid, patch) => {
  const e = T.episodes.get(eid);
  const n = { ...e, ...patch };
  if ([...T.episodes.values()].some((x) => x.id !== eid && x.anime_id === n.anime_id && x.season === n.season && x.episode === n.episode)) throw new DuplicateEpisodeError("dup");
  T.episodes.set(eid, n);
};
export const deleteEpisode = async (eid) => { T.episodes.delete(eid); };
export const latestEpisodes = async () => [...T.episodes.values()].sort((a, b) => b.created_at - a.created_at)
  .filter((e, i, arr) => arr.findIndex((x) => x.anime_id === e.anime_id) === i).map((e) => ({ ...e, anime_title: T.anime.get(e.anime_id)?.title }));
export const episodesWithoutArchive = async (after = 0, limit = 50) => [...T.episodes.values()].filter((e) => !e.archive_msg_id && e.file_id && e.id > after)
  .sort((a, b) => a.id - b.id).slice(0, limit).map((e) => ({ ...clone(e), anime: { title: T.anime.get(e.anime_id)?.title } }));
export const countWithoutArchive = async () => (await episodesWithoutArchive(0, 1e9)).length;
export const addEpisodeView = async (eid) => { T.views.set(eid, (T.views.get(eid) ?? 0) + 1); };
export const topEpisodes = async () => [...T.views].sort((a, b) => b[1] - a[1]).filter(([id]) => T.episodes.has(id))
  .map(([id, views]) => ({ ...T.episodes.get(id), anime_title: T.anime.get(T.episodes.get(id).anime_id)?.title, views }));
export const getStats = async () => ({
  total: T.users.size, blocked: [...T.users.values()].filter((u) => u.blocked).length, new_today: 1, dau: T.daily.size, wau: 1, mau: 1,
  referred: [...T.users.values()].filter((u) => u.referred_by).length, anime: T.anime.size, episodes: T.episodes.size, views: T.stats.get("episode_views") ?? 0,
  referrers: [{ user_id: 100, first_name: "Ali", username: "", invited: 1 }],
});

const tog = (set) => async (u, a) => { const k = `${u}:${a}`; if (set.has(k)) { set.delete(k); return false; } set.add(k); return true; };
export const toggleFavorite = tog(T.favorites);
export const isFavorite = async (u, a) => T.favorites.has(`${u}:${a}`);
export const toggleNotify = tog(T.notifications);
export const isNotifying = async (u, a) => T.notifications.has(`${u}:${a}`);
export const notifyUsers = async (aid) => [...T.notifications].filter((k) => k.endsWith(":" + aid)).map((k) => Number(k.split(":")[0])).filter((u) => !T.users.get(u)?.blocked);

export const saveProgress = async (u, a, e) => { T.progress.set(`${u}:${a}`, e); };
export const progressFor = async (u, a) => T.progress.get(`${u}:${a}`) ?? null;
export const getProgress = async (u) => [...T.progress].filter(([k]) => k.startsWith(u + ":")).map(([k, eid]) => {
  const e = T.episodes.get(eid); const aid = Number(k.split(":")[1]);
  return e && { anime_id: aid, episode_id: eid, title: T.anime.get(aid)?.title, season: e.season, episode: e.episode };
}).filter(Boolean);
export const rateAnime = async (u, a, r) => { T.ratings.set(`${u}:${a}`, r); };
export const avgRating = async () => ({ avg: 0, count: 0 });

export const listAdmins = async () => [...T.admins.values()];
export const addAdmin = async (uid, by) => { T.admins.set(uid, { user_id: uid, added_by: by }); };
export const removeAdmin = async (uid) => { T.admins.delete(uid); };
export const listChannels = async () => [...T.channels.values()];
export const addChannel = async (c) => { T.channels.set(c.chat, c); };
export const removeChannel = async (chat) => { T.channels.delete(chat); };

export const loadStates = async () => [...T.states.values()];
export const saveState = async (uid, step, data) => { T.states.set(uid, { user_id: uid, step, data: clone(data) }); };
export const deleteState = async (uid) => { T.states.delete(uid); };
export const cleanupOld = async () => {};

export const createJob = async (j) => { const id = ++T.seq.job; const row = { id, status: "pending", cursor: 0, sent: 0, failed: 0, blocked: 0, ...j }; T.jobs.set(id, row); return clone(row); };
export const claimDueJobs = async () => {
  const out = [];
  for (const j of T.jobs.values()) if (j.status === "pending" && Date.parse(j.run_at) <= Date.now()) { j.status = "running"; out.push(clone(j)); }
  return out;
};
export const updateJob = async (id, p) => { Object.assign(T.jobs.get(id), p); };
export const pendingJobs = async () => [...T.jobs.values()].filter((j) => ["pending", "running"].includes(j.status)).map(clone);
export const cancelJob = async (id) => { const j = T.jobs.get(id); if (!j || !["pending", "running"].includes(j.status)) return false; j.status = "cancelled"; return true; };
export const jobStatus = async (id) => T.jobs.get(id)?.status ?? null;
export const exportAll = async () => ({ tables: { users: [...T.users.values()], anime: [...T.anime.values()] } });
