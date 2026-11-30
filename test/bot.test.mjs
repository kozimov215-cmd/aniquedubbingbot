// Integratsion sinov: haqiqiy bot kodi + soxta Telegram API + xotiradagi soxta baza
import { test, before } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

// ---------- Soxta Telegram ----------
const calls = [];
const fail = new Map(); // chat_id -> {error_code, description}
let mid = 1000;
const tg = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const method = req.url.split("/").pop();
    let p = {};
    try { p = JSON.parse(body || "{}"); } catch { p = { multipart: true }; }
    calls.push({ method, p });
    const send = (result) => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true, result })); };
    const f = p.chat_id !== undefined && fail.get(String(p.chat_id));
    if (f && method !== "getChatMember") { res.writeHead(200); return res.end(JSON.stringify({ ok: false, ...f })); }
    switch (method) {
      case "getMe": return send({ id: 999, is_bot: true, first_name: "Test", username: "anique_test_bot" });
      case "getChat": return send({ id: p.chat_id === "-100777" || p.chat_id === -100777 ? -100777 : -100555, type: "channel", title: "Kanal " + p.chat_id, username: String(p.chat_id).startsWith("@") ? String(p.chat_id).slice(1) : undefined });
      case "getChatMember":
        if (p.user_id === 999) return send({ status: "administrator", user: { id: 999 } });
        return send({ status: global.subscribed?.has(p.user_id) ? "member" : "left", user: { id: p.user_id } });
      case "copyMessage": return send({ message_id: ++mid });
      case "sendMessage": case "sendPhoto": case "sendVideo": case "sendDocument":
        return send({ message_id: ++mid, date: 0, chat: { id: p.chat_id, type: "private" } });
      default: return send(true);
    }
  });
});
await new Promise((r) => tg.listen(0, r));
global.subscribed = new Set();

Object.assign(process.env, {
  BOT_TOKEN: "1:test", ADMIN_IDS: "1", POST_CHANNEL: "@postch", ARCHIVE_CHANNEL: "-100777", BACKUP_DAYS: "0", RATE_LIMIT: "100000",
  TELEGRAM_API_ROOT: `http://127.0.0.1:${tg.address().port}`, SUPABASE_URL: "http://x", SUPABASE_SERVICE_ROLE_KEY: "x", REQUIRED_CHANNEL: "",
});
const { setup } = await import("../app.js");
const { T } = await import("./fake-db.js");
const jobs = await import("../jobs.js");
const core = await import("../core.js");
let bot;

// ---------- Yordamchilar ----------
let uid0 = 1;
const ADMIN = 1, USER = 50, FRIEND = 60;
const wait = (ms = 60) => new Promise((r) => setTimeout(r, ms));
function msg(from, text, extra = {}) {
  const m = { message_id: ++mid, date: 0, chat: { id: from, type: "private" }, from: { id: from, is_bot: false, first_name: "U" + from }, ...extra };
  if (text !== undefined) {
    m.text = text;
    if (text.startsWith("/")) m.entities = [{ type: "bot_command", offset: 0, length: text.split(" ")[0].length }];
  }
  return bot.handleUpdate({ update_id: ++uid0, message: m });
}
const video = (from, caption) => msg(from, undefined, { video: { file_id: "vid" + mid, file_unique_id: "u" + mid, width: 1, height: 1, duration: 1 }, ...(caption ? { caption } : {}) });
const cb = (from, data, message = { text: "x" }) => bot.handleUpdate({
  update_id: ++uid0,
  callback_query: { id: String(++mid), chat_instance: "1", from: { id: from, is_bot: false, first_name: "U" + from }, data, message: { message_id: ++mid, date: 0, chat: { id: from, type: "private" }, ...message } },
});
const since = (n) => calls.slice(n);
const texts = (cs) => cs.map((c) => c.p.text ?? c.p.caption ?? "").join("\n---\n");
const buttons = (c) => (c?.p?.reply_markup?.inline_keyboard ?? []).flat();
const lastWith = (cs, method) => cs.filter((c) => c.method === method).at(-1);

before(async () => { bot = await setup(); });

test("/start + referral", async () => {
  await msg(USER, "/start");
  let n = calls.length;
  await msg(FRIEND, "/start ref_" + USER);
  assert.equal(T.users.get(FRIEND).referred_by, USER);
  assert.ok(since(n).some((c) => c.method === "sendMessage" && c.p.chat_id === USER && /Do'stingiz/.test(c.p.text)));
  // takroriy /start referalni o'zgartirmaydi
  await msg(FRIEND, "/start ref_" + 77);
  assert.equal(T.users.get(FRIEND).referred_by, USER);
  // o'zini taklif qila olmaydi
  await msg(70, "/start ref_70");
  assert.equal(T.users.get(70).referred_by, null);
});

test("admin: anime qo'shish va avto-post", async () => {
  await msg(ADMIN, "/start");
  await cb(ADMIN, "admin:add_anime");
  for (const t of ["Naruto", "Ninja haqida", "Action, Shounen", "2002", "Ongoing"]) await msg(ADMIN, t);
  const n = calls.length;
  await msg(ADMIN, "-");
  assert.equal(T.anime.get(1).title, "Naruto");
  assert.ok(since(n).some((c) => c.method === "sendMessage" && c.p.chat_id === "@postch"), "kanalga post");
  assert.match(texts(since(n)), /Anime qo'shildi/);
  assert.equal(T.states.has(ADMIN), false);
});

test("admin: bitta qism, arxivga nusxa, dublikat rad etiladi", async () => {
  T.notifications.add(`${USER}:1`);
  await cb(ADMIN, "admin:add_episode");
  await msg(ADMIN, "1");     // anime id
  assert.equal(T.states.get(ADMIN).step, "ae_season", "holat bazada saqlangan");
  await msg(ADMIN, "1");     // fasl
  await msg(ADMIN, "+");     // keyingi raqam -> 1
  await msg(ADMIN, "Boshlanish");
  let n = calls.length;
  await video(ADMIN);
  const ep = T.episodes.get(1);
  assert.equal(ep.episode, 1);
  assert.equal(ep.archive_chat_id, -100777);
  assert.ok(ep.archive_msg_id > 0);
  assert.ok(since(n).some((c) => c.method === "copyMessage" && c.p.chat_id === -100777));
  await wait();
  assert.ok(since(n).some((c) => c.method === "sendMessage" && c.p.chat_id === USER && /Yangi qism/.test(c.p.text) && buttons(c)[0].callback_data === "episode:1"),
    "kuzatuvchiga Ko'rish tugmasi bilan xabar");
  // dublikat
  await cb(ADMIN, "admin:add_episode");
  await msg(ADMIN, "Наруто"); // kirill nom bilan ham topiladi
  await msg(ADMIN, "1");
  n = calls.length;
  await msg(ADMIN, "1");
  assert.match(texts(since(n)), /allaqachon bor/);
  assert.equal(T.states.get(ADMIN).step, "ae_ep");
  await msg(ADMIN, "/cancel");
});

test("admin: ko'p video yuklash", async () => {
  await cb(ADMIN, "admin:bulk");
  await msg(ADMIN, "1"); await msg(ADMIN, "1"); await msg(ADMIN, "+"); // E02 dan
  await video(ADMIN, "Ikkinchi");
  await video(ADMIN);
  await msg(ADMIN, "1");            // raqamni 1 ga qaytarish -> dublikat
  let n = calls.length;
  await video(ADMIN);
  assert.match(texts(since(n)), /saqlanmadi/);
  await msg(ADMIN, "4");
  await video(ADMIN);
  n = calls.length;
  await cb(ADMIN, "bk_done");
  await wait();
  const eps = [...T.episodes.values()].filter((e) => e.anime_id === 1).map((e) => e.episode).sort();
  assert.deepEqual(eps, [1, 2, 3, 4]);
  assert.equal(T.episodes.get(2).title, "Ikkinchi");
  const out = since(n);
  assert.equal(out.filter((c) => c.p.chat_id === USER).length, 1, "kuzatuvchiga bitta xabar");
  assert.equal(out.filter((c) => c.p.chat_id === "@postch").length, 1, "kanalga bitta post");
  assert.match(texts(out), /3 ta qism qo'shildi/);
});

test("foydalanuvchi: kirill qidiruv, davom ettirish, ulashish", async () => {
  let n = calls.length;
  await cb(USER, "search");
  await msg(USER, "наруто");
  let r = lastWith(since(n), "sendMessage");
  assert.equal(buttons(r)[0].callback_data, "anime:1");
  // holatsiz matn ham qidiradi
  await msg(USER, "NARUTO 2002");
  r = lastWith(since(n), "sendMessage");
  assert.equal(buttons(r)[0].callback_data, "anime:1");

  n = calls.length;
  await cb(USER, "anime:1");
  let page = lastWith(since(n), "editMessageText");
  assert.match(buttons(page)[0].text, /Ko'rishni boshlash/);
  assert.ok(buttons(page).some((b) => b.url?.startsWith("https://t.me/share/url?url=") && decodeURIComponent(b.url).includes("start=anime_1_r50")));

  n = calls.length;
  await cb(USER, "episode:1");
  const sent = since(n).find((c) => c.method === "copyMessage");
  assert.equal(sent.p.from_chat_id, -100777, "arxivdan copyMessage");
  assert.equal(sent.p.protect_content, false);
  assert.equal(T.progress.get(`${USER}:1`), 1);
  assert.equal(T.views.get(1), 1);

  n = calls.length;
  await cb(USER, "anime:1");
  page = lastWith(since(n), "editMessageText");
  assert.match(buttons(page)[0].text, /Davom ettirish: S01 • E02/);
  assert.equal(buttons(page)[0].callback_data, "episode:2");
  assert.match(buttons(page)[1].text, /Oxirgi ko'rilgan: S01 • E01/);
});

test("qidiruv topilmasa: taklif tugmasi", async () => {
  await cb(USER, "search");
  let n = calls.length;
  await msg(USER, "Bleach");
  const r = lastWith(since(n), "sendMessage");
  assert.equal(buttons(r)[0].callback_data, "suggest_q");
  n = calls.length;
  await cb(USER, "suggest_q");
  assert.ok(since(n).some((c) => c.method === "sendMessage" && c.p.chat_id === ADMIN && /Bleach/.test(c.p.text)));
});

test("ro'yxatlar: so'nggi qismlar, tasodifiy, yillar, janr, taklif", async () => {
  let n = calls.length;
  await cb(USER, "latest");
  assert.match(buttons(lastWith(since(n), "editMessageText"))[0].text, /Naruto — S01 • E04/);
  for (const d of ["random", "years", "year:2002", "genres", "genre:0", "invite", "continue", "eps:1", "eps:1:1", "popular", "new", "catalog", "favorites"]) {
    n = calls.length;
    await cb(USER, d);
    assert.ok(!texts(since(n)).includes("Xatolik"), d);
  }
});

test("himoya: protect_content", async () => {
  await cb(ADMIN, "admin:toggle_protect");
  const n = calls.length;
  await cb(USER, "episode:2");
  assert.equal(since(n).find((c) => c.method === "copyMessage").p.protect_content, true);
  await cb(ADMIN, "admin:toggle_protect");
});

test("admin: qismni tahrirlash va o'chirish (tasdiq bilan)", async () => {
  await cb(ADMIN, "aepn:4");
  let n = calls.length;
  await msg(ADMIN, "3"); // E03 bor
  assert.match(texts(since(n)), /allaqachon bor/);
  await msg(ADMIN, "2 1");
  assert.deepEqual([T.episodes.get(4).season, T.episodes.get(4).episode], [2, 1]);
  await cb(ADMIN, "aept:4"); await msg(ADMIN, "Yangi fasl");
  assert.equal(T.episodes.get(4).title, "Yangi fasl");
  await cb(ADMIN, "aepv:4"); await video(ADMIN);
  assert.ok(T.episodes.get(4).archive_msg_id > 0);
  await cb(ADMIN, "aepd:4");
  assert.ok(T.episodes.has(4), "tasdiqsiz o'chmaydi");
  await cb(ADMIN, "aepdy:4");
  assert.ok(!T.episodes.has(4));
  // oddiy foydalanuvchi admin tugmasini bosa olmaydi
  await cb(USER, "aepdy:3");
  assert.ok(T.episodes.has(3));
});

test("admin: anime o'chirish tasdiq bilan", async () => {
  const id = await (await import("./fake-db.js")).createAnime("Test", "", "", "", 0);
  await cb(ADMIN, "admin:delete_anime");
  const n = calls.length;
  await msg(ADMIN, String(id));
  assert.ok(T.anime.has(id));
  assert.match(texts(since(n)), /qaytarib bo'lmaydi/);
  await cb(ADMIN, `adel:${id}`);
  assert.ok(!T.anime.has(id));
});

test("adminlar: bot ichidan qo'shish/olib tashlash", async () => {
  await msg(80, "/admin");
  await cb(ADMIN, "admin:admins");
  await cb(ADMIN, "adm_add");
  await msg(ADMIN, undefined, { forward_origin: { type: "user", date: 0, sender_user: { id: 80, is_bot: false, first_name: "Vali" } } });
  assert.ok(core.isAdmin(80));
  let n = calls.length;
  await msg(80, "/admin");
  assert.match(texts(since(n)), /ADMIN PANEL/);
  // qo'shilgan admin boshqa adminlarni boshqara olmaydi
  n = calls.length;
  await cb(80, "admin:admins");
  assert.ok(since(n).some((c) => c.method === "answerCallbackQuery" && /bosh admin/.test(c.p.text)));
  await cb(ADMIN, "adm_rmy:80");
  assert.ok(!core.isAdmin(80));
});

test("majburiy kanallar", async () => {
  await cb(ADMIN, "ch_add");
  await msg(ADMIN, "@kanal2");
  assert.equal(T.channels.size, 1);
  let n = calls.length;
  await cb(USER, "catalog");
  assert.ok(since(n).some((c) => /obuna bo'ling/.test(c.p.text ?? "")), "obuna so'raladi");
  global.subscribed.add(USER);
  n = calls.length;
  await cb(USER, "checksub");
  assert.match(texts(since(n)), /tasdiqlandi/);
  await cb(ADMIN, "ch_rm:-100555");
  assert.equal(T.channels.size, 0);
});

test("xabar yuborish: rejalashtirish va darhol, bloklaganlar belgilanadi", async () => {
  await cb(ADMIN, "admin:broadcast");
  await msg(ADMIN, "Salom hammaga!");
  await cb(ADMIN, "bc_t:broadcast");
  await cb(ADMIN, "bc_when");
  let n = calls.length;
  await msg(ADMIN, "ertaga 20:00");
  const job = [...T.jobs.values()].at(-1);
  assert.equal(job.status, "pending");
  assert.ok(Date.parse(job.run_at) > Date.now() + 3600_000);
  assert.equal(job.src_chat_id, -100777, "manba arxivga nusxalangan");
  assert.match(texts(since(n)), /da yuboriladi/);
  await cb(ADMIN, `job_x:${job.id}`);
  assert.equal(T.jobs.get(job.id).status, "cancelled");

  fail.set(String(FRIEND), { error_code: 403, description: "Forbidden: bot was blocked by the user" });
  await cb(ADMIN, "admin:broadcast");
  await msg(ADMIN, "Darhol");
  await cb(ADMIN, "bc_t:broadcast");
  n = calls.length;
  await cb(ADMIN, "bc_now");
  await wait(600);
  const j2 = [...T.jobs.values()].at(-1);
  assert.equal(j2.status, "done");
  assert.equal(T.users.get(FRIEND).blocked, true);
  assert.ok(j2.sent >= 2 && j2.blocked === 1, JSON.stringify(j2));
  assert.ok(since(n).some((c) => c.p.chat_id === ADMIN && /tugadi/.test(c.p.text ?? "")));
  fail.delete(String(FRIEND));
});

test("my_chat_member: bloklash va qayta ochish", async () => {
  const upd = (status) => bot.handleUpdate({ update_id: ++uid0, my_chat_member: {
    chat: { id: USER, type: "private" }, from: { id: USER, is_bot: false, first_name: "U" }, date: 0,
    old_chat_member: { status: "member", user: { id: 999, is_bot: true, first_name: "b" } },
    new_chat_member: { status, user: { id: 999, is_bot: true, first_name: "b" }, ...(status === "kicked" ? { until_date: 0 } : {}) } } });
  await upd("kicked");
  assert.equal(T.users.get(USER).blocked, true);
  await upd("member");
  assert.equal(T.users.get(USER).blocked, false);
});

test("xato adminga boradi, 10 daqiqada bir marta", async () => {
  let n = calls.length;
  T.failNext = "getEpisode";
  await cb(USER, "episode:1");
  T.failNext = "getEpisode";
  await cb(USER, "episode:1");
  await wait();
  const reports = since(n).filter((c) => c.p.chat_id === ADMIN && /Bot xatosi/.test(c.p.text ?? ""));
  assert.equal(reports.length, 1);
  assert.ok(since(n).some((c) => c.method === "answerCallbackQuery" && /Xatolik/.test(c.p.text ?? "")), "foydalanuvchiga xabar");
});

test("statistika va eksport", async () => {
  let n = calls.length;
  await cb(ADMIN, "admin:stats");
  const t = texts(since(n));
  assert.match(t, /Ketgan \(bloklagan\)/);
  assert.match(t, /Eng ko'p ko'rilgan/);
  n = calls.length;
  await cb(ADMIN, "admin:export");
  assert.ok(since(n).some((c) => c.method === "sendDocument"));
});

test("arxivga ko'chirish", async () => {
  T.episodes.get(3).archive_msg_id = null;
  T.episodes.get(3).archive_chat_id = null;
  await cb(ADMIN, "admin:archive");
  await wait(3500);
  assert.ok(T.episodes.get(3).archive_msg_id > 0);
});

test("oddiy foydalanuvchi admin holatiga tusha olmaydi", async () => {
  T.states.set(USER, { user_id: USER, step: "del", data: {} });
  await core.setState(USER, "del");
  await msg(USER, "1");
  assert.ok(T.anime.has(1));
  assert.ok(!T.states.has(USER));
  tg.close();
  setTimeout(() => process.exit(0), 100);
});
