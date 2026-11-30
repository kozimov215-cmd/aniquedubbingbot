// Admin panel: anime/qism boshqaruvi, ko'p video yuklash, xabar yuborish va rejalashtirish, adminlar, kanallar, eksport
import { InlineKeyboard } from "grammy";
import { POST_CHANNEL, ARCHIVE_CHANNEL, REQUIRED_CHANNEL, SUPER_ADMIN_IDS, TZ_OFFSET } from "./config.js";
import {
  bot, steps, flags, archive, channels, dbAdmins, isAdmin, isSuperAdmin, getState, setState, go, clearState, reportError,
} from "./core.js";
import * as q from "./db.js";
import { esc, errText, epLabel, parseWhen, formatLocal, localDay, localDayStart } from "./util.js";
import {
  edit, listText, episodeKeyboard, postAnime, postEpisodes, autoPostNote, notifyFollowers, clearSubCache, episodePageOf,
} from "./ui.js";
import { kick, sendBackup, migrateToArchive, isMigrating } from "./jobs.js";

const txt = (ctx) => (ctx.msg?.text || "").trim();
const YEAR_ASK = "📅 Yil (masalan: 2026, noma'lum bo'lsa 0):";
const parseYear = (s) => (/^\d{1,4}$/.test(s) && Number(s) <= 2100 ? Number(s) : null);
const parsePositive = (s) => (/^\d{1,6}$/.test(s) && Number(s) > 0 ? Number(s) : null);
const requireText = async (ctx, label = "Nomni") => {
  const t = txt(ctx);
  if (!t) await ctx.reply(`❌ ${label} matn bilan yozing.`);
  return t;
};

// Admin bo'lmaganlar kira olmaydigan qadamlar (search va suggest - hamma uchun)
export const USER_STEPS = new Set(["search", "suggest"]);
export const SUPER_STEPS = new Set(["adm_add", "ch_add"]);

export function adminMenu(uid) {
  const kb = new InlineKeyboard()
    .text("➕ Anime", "admin:add_anime").text("➕ Qism", "admin:add_episode").row()
    .text("📥 Ko'p video yuklash", "admin:bulk").text("📺 Qismlarni boshqarish", "admin:eps").row()
    .text("✏️ Anime tahrirlash", "admin:edit_anime").text("🗑 Anime o'chirish", "admin:delete_anime").row()
    .text("📊 Statistika", "admin:stats").text("📦 Eksport", "admin:export").row()
    .text("📣 Xabar yuborish", "admin:broadcast").text("🗓 Rejalashtirilganlar", "admin:jobs").row()
    .text("📢 Animeni kanalga post", "admin:post_anime").row()
    .text(flags.autoPost ? "🟢 Avto-post: yoqiq" : "🔴 Avto-post: o'chiq", "admin:toggle_autopost")
    .text(flags.protect ? "🔒 Himoya: yoqiq" : "🔓 Himoya: o'chiq", "admin:toggle_protect").row();
  if (isSuperAdmin(uid)) kb.text("👮 Adminlar", "admin:admins").text("🔗 Majburiy kanallar", "admin:channels").row();
  if (ARCHIVE_CHANNEL) kb.text("🗄 Eski videolarni arxivga ko'chirish", "admin:archive").row();
  return kb.text("⬅️ Bosh menyu", "home");
}
const ADMIN_TITLE = "🛠 <b>ANIQUE DUBBING ADMIN PANEL</b>";
const toMenu = () => new InlineKeyboard().text("⬅️ Admin panel", "admin:menu");

async function guard(ctx, superOnly = false) {
  if (superOnly ? isSuperAdmin(ctx.from.id) : isAdmin(ctx.from.id)) return true;
  await ctx.answerCallbackQuery({ text: superOnly ? "Faqat bosh admin (ADMIN_IDS) uchun" : "Ruxsat yo'q", show_alert: true });
  return false;
}

// Admin ID yoki nom yuboradi. Topilsa anime qaytadi; topilmasa/bir nechta bo'lsa javob yozib null qaytaradi.
async function pickAnime(ctx) {
  const t = txt(ctx);
  if (!t) { await ctx.reply("❌ ID yoki nomni matn bilan yozing."); return null; }
  const id = parsePositive(t);
  if (id !== null) {
    const a = await q.getAnime(id);
    if (!a) await ctx.reply("❌ Anime topilmadi.");
    return a ?? null;
  }
  const rows = await q.searchAnimes(t);
  const exact = rows.find((r) => r.title.toLowerCase() === t.toLowerCase());
  if (exact || rows.length === 1) return exact ?? rows[0];
  await ctx.reply(rows.length ? listText("🔎 Bir nechta topildi, ID sini yuboring:", rows) : "❌ Hech narsa topilmadi. ID yoki boshqa nom yozing (/cancel - bekor qilish).");
  return null;
}

// Videoni arxiv kanalga nusxalaydi. Qaytaradi: { ref: {file_id, archive_chat_id, archive_msg_id}, warn }
async function storeVideo(ctx, label) {
  const ref = { file_id: ctx.msg.video.file_id, archive_chat_id: null, archive_msg_id: null };
  if (!archive.chatId) return { ref, warn: ARCHIVE_CHANNEL ? "\n⚠️ Arxiv kanal ishlamayapti, video faqat file_id bilan saqlandi." : "" };
  try {
    const m = await ctx.api.copyMessage(archive.chatId, ctx.chat.id, ctx.msg.message_id, { caption: label });
    ref.archive_chat_id = archive.chatId;
    ref.archive_msg_id = m.message_id;
    return { ref, warn: "" };
  } catch (e) {
    reportError("arxivga yuklash", e);
    return { ref, warn: "\n⚠️ Arxiv kanalga saqlanmadi, faqat file_id bilan." };
  }
}
const archiveLabel = (a, season, episode, title) =>
  `#anime${a.id} ${esc(a.title)} — ${epLabel({ season, episode })}${title ? " — " + esc(title) : ""}`;
const notVideo = (ctx) => ctx.reply(ctx.msg.document
  ? "❌ Bu fayl (document) bo'lib keldi. Videoni oddiy <b>video</b> sifatida yuboring (siqish bilan)."
  : "❌ Videoni yuboring.");

export function registerAdmin() {
  bot.command("admin", async (ctx) => {
    await clearState(ctx.from.id);
    if (!isAdmin(ctx.from.id)) return ctx.reply("⛔ Siz admin emassiz.");
    await ctx.reply(ADMIN_TITLE, { reply_markup: adminMenu(ctx.from.id) });
  });

  bot.callbackQuery("admin:menu", async (ctx) => {
    if (!(await guard(ctx))) return;
    await clearState(ctx.from.id);
    await edit(ctx, ADMIN_TITLE, adminMenu(ctx.from.id));
    await ctx.answerCallbackQuery();
  });

  const adminAsk = (data, step, getPrompt) =>
    bot.callbackQuery(data, async (ctx) => {
      if (!(await guard(ctx))) return;
      const prompt = await getPrompt();
      if (!prompt) {
        await edit(ctx, "Avval anime qo'shing.", adminMenu(ctx.from.id));
        return ctx.answerCallbackQuery();
      }
      await setState(ctx.from.id, step);
      await edit(ctx, prompt + "\n\n<i>/cancel - bekor qilish</i>");
      await ctx.answerCallbackQuery();
    });
  const animeList = (head) => async () => { const r = await q.getAnimes(); return r.length ? listText(head, r) : null; };
  adminAsk("admin:add_anime", "aa_title", async () => "➕ Anime nomini yozing:");
  adminAsk("admin:add_episode", "ae_aid", animeList("➕ Qism qo'shiladigan anime ID yoki nomini yuboring:"));
  adminAsk("admin:bulk", "bk_aid", animeList("📥 <b>Ko'p video yuklash</b>\n\nAnime ID yoki nomini yuboring:"));
  adminAsk("admin:eps", "me_aid", animeList("📺 Qismlari boshqariladigan anime ID yoki nomini yuboring:"));
  adminAsk("admin:delete_anime", "del", animeList("🗑 O'chiriladigan anime ID yoki nomini yuboring:"));
  adminAsk("admin:edit_anime", "ed_aid", animeList("✏️ Tahrirlanadigan anime ID yoki nomini yuboring:"));
  adminAsk("admin:post_anime", "post_aid", animeList("📢 Kanalga joylanadigan anime ID yoki nomini yuboring:"));
  adminAsk("admin:broadcast", "bc_msg", async () => "📣 Yuboriladigan xabarni yuboring (matn, rasm, video, ovoz, fayl — formatlash saqlanadi).\n\nKeyin kimga va qachon yuborishni tanlaysiz.");

  const toggle = (data, key, dbKey, on, off) =>
    bot.callbackQuery(data, async (ctx) => {
      if (!(await guard(ctx))) return;
      flags[key] = !flags[key];
      await q.setFlag(dbKey, flags[key]);
      await edit(ctx, ADMIN_TITLE, adminMenu(ctx.from.id));
      await ctx.answerCallbackQuery({ text: flags[key] ? on : off, show_alert: key === "protect" });
    });
  toggle("admin:toggle_autopost", "autoPost", "autopost", "🟢 Avto-post yoqildi", "🔴 Avto-post o'chirildi");
  toggle("admin:toggle_protect", "protect", "protect_content", "🔒 Himoya yoqildi: videolarni forward qilib/saqlab bo'lmaydi", "🔓 Himoya o'chirildi");

  // ---------- Statistika ----------
  bot.callbackQuery("admin:stats", async (ctx) => {
    if (!(await guard(ctx))) return;
    await ctx.answerCallbackQuery({ text: "⏳ Hisoblanmoqda..." });
    const s = await q.getStats(localDay(TZ_OFFSET), localDayStart(TZ_OFFSET));
    const top = await q.topEpisodes(10);
    let t = `📊 <b>Statistika</b>\n\n👥 Jami foydalanuvchilar: <b>${s.total}</b>\n` +
      `✅ Faol (botni bloklamagan): <b>${s.total - s.blocked}</b>\n🚫 Ketgan (bloklagan): <b>${s.blocked}</b>\n` +
      `🆕 Bugun qo'shilgan: <b>${s.new_today}</b>\n\n` +
      `📈 Bugun faol: <b>${s.dau}</b>\n📈 7 kunda faol: <b>${s.wau}</b>\n📈 30 kunda faol: <b>${s.mau}</b>\n\n` +
      `🎬 Anime: <b>${s.anime}</b>\n📺 Qismlar: <b>${s.episodes}</b>\n▶️ Ko'rishlar: <b>${s.views}</b>\n` +
      `👥 Taklif orqali kelgan: <b>${s.referred}</b>`;
    if (top.length) {
      t += "\n\n🏆 <b>Eng ko'p ko'rilgan qismlar</b>\n";
      top.forEach((e, i) => { t += `${i + 1}. ${esc(e.anime_title)} ${epLabel(e)} — <b>${e.views}</b>\n`; });
    }
    if (s.referrers?.length) {
      t += "\n🤝 <b>Eng faol taklif qiluvchilar</b>\n";
      s.referrers.forEach((r, i) => { t += `${i + 1}. ${esc(r.first_name || r.username || r.user_id)} (<code>${r.user_id}</code>) — <b>${r.invited}</b>\n`; });
    }
    await edit(ctx, t, toMenu());
  });

  // ---------- Eksport / arxiv ----------
  bot.callbackQuery("admin:export", async (ctx) => {
    if (!(await guard(ctx))) return;
    await ctx.answerCallbackQuery({ text: "⏳ Tayyorlanmoqda..." });
    try {
      const r = await sendBackup([ctx.chat.id]);
      await ctx.reply(`✅ Zaxira nusxa yuborildi (${Math.ceil(r.size / 1024)} KB).`, { reply_markup: toMenu() });
    } catch (e) {
      reportError("eksport", e);
      await ctx.reply("❌ Eksport bo'lmadi: " + esc(errText(e)), { reply_markup: toMenu() });
    }
  });

  bot.callbackQuery("admin:archive", async (ctx) => {
    if (!(await guard(ctx))) return;
    if (!archive.chatId) return ctx.answerCallbackQuery({ text: "ARCHIVE_CHANNEL ishlamayapti: bot u yerda admin ekanini tekshiring va botni qayta ishga tushiring.", show_alert: true });
    if (isMigrating()) return ctx.answerCallbackQuery({ text: "⏳ Ko'chirish allaqachon ketyapti.", show_alert: true });
    const n = await q.countWithoutArchive();
    if (!n) return ctx.answerCallbackQuery({ text: "✅ Barcha videolar arxivda.", show_alert: true });
    migrateToArchive(ctx.from.id);
    await ctx.answerCallbackQuery();
    await ctx.reply(`🗄 ${n} ta qism arxiv kanalga ko'chirilmoqda (taxminan ${Math.ceil(n * 3.1 / 60)} daqiqa). Tugagach xabar beraman.`, { reply_markup: toMenu() });
  });

  // ---------- Anime o'chirish (tasdiq bilan) ----------
  bot.callbackQuery(/^adel:(\d+)$/, async (ctx) => {
    if (!(await guard(ctx))) return;
    const a = await q.getAnime(Number(ctx.match[1]));
    if (!a) return ctx.answerCallbackQuery({ text: "Allaqachon o'chirilgan.", show_alert: true });
    await q.deleteAnime(a.id);
    await edit(ctx, `🗑 <b>${esc(a.title)}</b> o'chirildi.`, adminMenu(ctx.from.id));
    await ctx.answerCallbackQuery({ text: "O'chirildi" });
  });

  // ---------- Qismlarni boshqarish ----------
  const adminEpsKb = (aid, rows, page) => episodeKeyboard(aid, rows, page, { prefix: "aeps", item: "aep", back: "admin:menu", backLabel: "⬅️ Admin panel" });
  bot.callbackQuery(/^aeps:(\d+)(?::(\d+))?$/, async (ctx) => {
    if (!(await guard(ctx))) return;
    const aid = Number(ctx.match[1]);
    const a = await q.getAnime(aid);
    const rows = await q.getEpisodes(aid);
    await edit(ctx, `📺 <b>${esc(a?.title ?? "")}</b> — ${rows.length} ta qism\n\nTahrirlash uchun qismni tanlang:`, adminEpsKb(aid, rows, Number(ctx.match[2] || 1)));
    await ctx.answerCallbackQuery();
  });

  async function showAdminEpisode(ctx, eid) {
    const ep = await q.getEpisode(eid);
    if (!ep) return edit(ctx, "❌ Qism topilmadi (o'chirilgan bo'lishi mumkin).", toMenu());
    const eps = await q.getEpisodes(ep.anime_id);
    const src = ep.archive_msg_id ? "🗄 arxiv kanal" : ep.file_id ? "📎 faqat file_id" : "⚠️ video yo'q";
    const kb = new InlineKeyboard()
      .text("🔢 Fasl/qism raqami", `aepn:${eid}`).text("📝 Nomi", `aept:${eid}`).row()
      .text("🎥 Videoni almashtirish", `aepv:${eid}`).text("👁 Ko'rish", `episode:${eid}`).row()
      .text("🗑 O'chirish", `aepd:${eid}`).row()
      .text("⬅️ Qismlar", `aeps:${ep.anime_id}:${episodePageOf(eps, eid)}`);
    await edit(ctx, `🎬 <b>${esc(ep.anime_title)}</b>\n📺 ${epLabel(ep)}${ep.title ? ` — ${esc(ep.title)}` : ""}\n🆔 <code>${ep.id}</code>\n📦 Manba: ${src}`, kb);
  }
  bot.callbackQuery(/^aep:(\d+)$/, async (ctx) => {
    if (!(await guard(ctx))) return;
    await clearState(ctx.from.id);
    await showAdminEpisode(ctx, Number(ctx.match[1]));
    await ctx.answerCallbackQuery();
  });
  const epAsk = (prefix, step, prompt) =>
    bot.callbackQuery(new RegExp(`^${prefix}:(\\d+)$`), async (ctx) => {
      if (!(await guard(ctx))) return;
      const eid = Number(ctx.match[1]);
      await setState(ctx.from.id, step, { eid });
      await edit(ctx, prompt, new InlineKeyboard().text("❌ Bekor", `aep:${eid}`));
      await ctx.answerCallbackQuery();
    });
  epAsk("aepn", "ep_num", "🔢 Yangi raqamni yozing:\n• <code>5</code> — faqat qism raqami\n• <code>2 5</code> — 2-fasl, 5-qism");
  epAsk("aept", "ep_title", "📝 Qismning yangi nomini yozing (<code>-</code> — nomsiz):");
  epAsk("aepv", "ep_video", "🎥 Yangi videoni yuboring:");

  bot.callbackQuery(/^aepd:(\d+)$/, async (ctx) => {
    if (!(await guard(ctx))) return;
    const ep = await q.getEpisode(Number(ctx.match[1]));
    if (!ep) return ctx.answerCallbackQuery({ text: "Qism topilmadi.", show_alert: true });
    const kb = new InlineKeyboard().text("✅ Ha, o'chirish", `aepdy:${ep.id}`).text("❌ Yo'q", `aep:${ep.id}`);
    await edit(ctx, `🗑 <b>${esc(ep.anime_title)} ${epLabel(ep)}</b> o'chirilsinmi?\n\nBu amalni qaytarib bo'lmaydi.`, kb);
    await ctx.answerCallbackQuery();
  });
  bot.callbackQuery(/^aepdy:(\d+)$/, async (ctx) => {
    if (!(await guard(ctx))) return;
    const ep = await q.getEpisode(Number(ctx.match[1]));
    if (!ep) return ctx.answerCallbackQuery({ text: "Allaqachon o'chirilgan.", show_alert: true });
    await q.deleteEpisode(ep.id);
    const rows = await q.getEpisodes(ep.anime_id);
    await edit(ctx, `🗑 ${epLabel(ep)} o'chirildi.\n\n📺 <b>${esc(ep.anime_title)}</b> — ${rows.length} ta qism:`, adminEpsKb(ep.anime_id, rows, 1));
    await ctx.answerCallbackQuery({ text: "O'chirildi" });
  });

  // ---------- Ko'p video: tugatish ----------
  bot.callbackQuery("bk_done", async (ctx) => {
    if (!(await guard(ctx))) return;
    const st = getState(ctx.from.id);
    await ctx.answerCallbackQuery();
    if (st?.step !== "bk_videos") return ctx.reply("Ko'p video yuklash rejimi faol emas.", { reply_markup: adminMenu(ctx.from.id) });
    await finishBulk(ctx, st);
  });

  // ---------- Xabar yuborish: kimga / qachon ----------
  bot.callbackQuery(/^bc_t:(broadcast|channel)$/, async (ctx) => {
    if (!(await guard(ctx))) return;
    const st = getState(ctx.from.id);
    if (st?.step !== "bc_wait") return ctx.answerCallbackQuery({ text: "Jarayon eskirgan, qaytadan boshlang.", show_alert: true });
    await go(st, "bc_wait", { kind: ctx.match[1] });
    const kb = new InlineKeyboard().text("🚀 Hozir", "bc_now").text("⏰ Vaqtini belgilash", "bc_when").row().text("❌ Bekor", "admin:menu");
    await edit(ctx, `${ctx.match[1] === "channel" ? "📢 Kanalga" : "👥 Barcha foydalanuvchilarga"} — qachon yuboramiz?`, kb);
    await ctx.answerCallbackQuery();
  });
  bot.callbackQuery("bc_now", async (ctx) => {
    if (!(await guard(ctx))) return;
    const st = getState(ctx.from.id);
    if (st?.step !== "bc_wait" || !st.data.kind) return ctx.answerCallbackQuery({ text: "Jarayon eskirgan, qaytadan boshlang.", show_alert: true });
    await ctx.answerCallbackQuery();
    await createJob(ctx, st, new Date());
  });
  bot.callbackQuery("bc_when", async (ctx) => {
    if (!(await guard(ctx))) return;
    const st = getState(ctx.from.id);
    if (st?.step !== "bc_wait" || !st.data.kind) return ctx.answerCallbackQuery({ text: "Jarayon eskirgan, qaytadan boshlang.", show_alert: true });
    await go(st, "bc_when");
    await edit(ctx, `⏰ Qachon yuborilsin? (Toshkent vaqti, hozir: <b>${formatLocal(new Date(), TZ_OFFSET)}</b>)\n\nMisollar:\n<code>20:00</code>\n<code>ertaga 20:00</code>\n<code>05.12 18:30</code>\n<code>+2 soat</code>`,
      new InlineKeyboard().text("❌ Bekor", "admin:menu"));
    await ctx.answerCallbackQuery();
  });

  bot.callbackQuery("admin:jobs", async (ctx) => {
    if (!(await guard(ctx))) return;
    await showJobs(ctx);
    await ctx.answerCallbackQuery();
  });
  bot.callbackQuery(/^job_x:(\d+)$/, async (ctx) => {
    if (!(await guard(ctx))) return;
    const ok = await q.cancelJob(Number(ctx.match[1]));
    await ctx.answerCallbackQuery({ text: ok ? "🛑 Bekor qilindi" : "Vazifa allaqachon tugagan" });
    await showJobs(ctx);
  });

  // ---------- Adminlar (faqat bosh admin) ----------
  bot.callbackQuery("admin:admins", async (ctx) => {
    if (!(await guard(ctx, true))) return;
    await clearState(ctx.from.id);
    await showAdmins(ctx);
    await ctx.answerCallbackQuery();
  });
  bot.callbackQuery("adm_add", async (ctx) => {
    if (!(await guard(ctx, true))) return;
    await setState(ctx.from.id, "adm_add");
    await edit(ctx, "➕ Yangi adminning Telegram ID sini yuboring yoki uning biror xabarini shu yerga forward qiling.\n\n<i>ID ni u botga /id yozib bilib oladi.</i>", new InlineKeyboard().text("❌ Bekor", "admin:admins"));
    await ctx.answerCallbackQuery();
  });
  bot.callbackQuery(/^adm_rm:(\d+)$/, async (ctx) => {
    if (!(await guard(ctx, true))) return;
    const id = Number(ctx.match[1]);
    const kb = new InlineKeyboard().text("✅ Ha, olib tashlash", `adm_rmy:${id}`).text("❌ Yo'q", "admin:admins");
    await edit(ctx, `👮 <code>${id}</code> adminlikdan olinsinmi?`, kb);
    await ctx.answerCallbackQuery();
  });
  bot.callbackQuery(/^adm_rmy:(\d+)$/, async (ctx) => {
    if (!(await guard(ctx, true))) return;
    const id = Number(ctx.match[1]);
    await q.removeAdmin(id);
    dbAdmins.delete(id);
    await clearState(id);
    await ctx.answerCallbackQuery({ text: "Olib tashlandi" });
    await showAdmins(ctx);
  });

  // ---------- Majburiy kanallar (faqat bosh admin) ----------
  bot.callbackQuery("admin:channels", async (ctx) => {
    if (!(await guard(ctx, true))) return;
    await clearState(ctx.from.id);
    await showChannels(ctx);
    await ctx.answerCallbackQuery();
  });
  bot.callbackQuery("ch_add", async (ctx) => {
    if (!(await guard(ctx, true))) return;
    await setState(ctx.from.id, "ch_add");
    await edit(ctx, "➕ Kanal username yoki ID sini yuboring:\n<code>@kanal</code>\n<code>-1001234567890</code>\n\nYopiq kanal uchun havolani ham qo'shing:\n<code>-1001234567890 https://t.me/+AbCdEf</code>\n\n⚠️ Avval botni o'sha kanalga <b>admin</b> qiling.", new InlineKeyboard().text("❌ Bekor", "admin:channels"));
    await ctx.answerCallbackQuery();
  });
  bot.callbackQuery(/^ch_rm:(-?\d+|@\w+)$/, async (ctx) => {
    if (!(await guard(ctx, true))) return;
    await q.removeChannel(ctx.match[1]);
    channels.list = await q.listChannels();
    clearSubCache();
    await ctx.answerCallbackQuery({ text: "Olib tashlandi" });
    await showChannels(ctx);
  });

  // =================== Holat qadamlari ===================
  // --- Anime qo'shish ---
  steps.aa_title = async (ctx, st) => { const t = await requireText(ctx); if (!t) return; await go(st, "aa_desc", { title: t }); await ctx.reply("📝 Tavsif (kerak bo'lmasa -):"); };
  steps.aa_desc = async (ctx, st) => { const t = txt(ctx); await go(st, "aa_genre", { description: t === "-" ? "" : t }); await ctx.reply("🎭 Janrlar (masalan: Action, Fantasy):"); };
  steps.aa_genre = async (ctx, st) => { await go(st, "aa_year", { genre: txt(ctx) === "-" ? "" : txt(ctx) }); await ctx.reply(YEAR_ASK); };
  steps.aa_year = async (ctx, st) => {
    const y = parseYear(txt(ctx));
    if (y === null) return ctx.reply("❌ Yil 0 yoki to'g'ri raqam bo'lsin.");
    await go(st, "aa_status", { year: y }); await ctx.reply("📌 Holat: Ongoing / Completed / Hiatus");
  };
  steps.aa_status = async (ctx, st) => { await go(st, "aa_poster", { status: txt(ctx) || "Ongoing" }); await ctx.reply("🖼 Poster rasmini yuboring. Kerak bo'lmasa <code>-</code> yuboring."); };
  steps.aa_poster = async (ctx, st) => {
    const photo = ctx.msg.photo?.at(-1)?.file_id;
    if (!photo && txt(ctx) !== "-") return ctx.reply("❌ Rasm yuboring yoki - yuboring.");
    const d = st.data;
    const aid = await q.createAnime(d.title, d.description, photo || "", d.genre, d.year, d.status);
    await clearState(ctx.from.id);
    const a = { id: aid, title: d.title, description: d.description, poster_file_id: photo || "", genre: d.genre, year: d.year, status: d.status };
    const note = await autoPostNote(() => postAnime(a));
    const kb = new InlineKeyboard().text("➕ Qism qo'shish", "admin:add_episode").text("📥 Ko'p video", "admin:bulk").row().text("⬅️ Admin panel", "admin:menu");
    await ctx.reply(`✅ Anime qo'shildi! ID: <code>${aid}</code>${note}`, { reply_markup: kb });
  };

  // --- Bitta qism qo'shish ---
  steps.ae_aid = async (ctx, st) => {
    const a = await pickAnime(ctx);
    if (!a) return;
    await go(st, "ae_season", { anime_id: a.id, anime_title: a.title });
    await ctx.reply(`🎬 <b>${esc(a.title)}</b>\n\n📀 Fasl raqami:`);
  };
  steps.ae_season = async (ctx, st) => {
    const n = parsePositive(txt(ctx));
    if (!n) return ctx.reply("❌ Musbat son yozing.");
    const next = (await q.maxEpisode(st.data.anime_id, n)) + 1;
    await go(st, "ae_ep", { season: n });
    await ctx.reply(`🎬 Qism raqami (keyingisi: <b>${next}</b>, shuni olish uchun <code>+</code> yuboring):`);
  };
  steps.ae_ep = async (ctx, st) => {
    const d = st.data;
    const n = txt(ctx) === "+" ? (await q.maxEpisode(d.anime_id, d.season)) + 1 : parsePositive(txt(ctx));
    if (!n) return ctx.reply("❌ Musbat son yozing.");
    if (await q.episodeExists(d.anime_id, d.season, n)) {
      return ctx.reply(`⚠️ ${epLabel({ season: d.season, episode: n })} allaqachon bor. Boshqa raqam yozing yoki uni «📺 Qismlarni boshqarish» orqali tahrirlang.`);
    }
    await go(st, "ae_title", { episode: n });
    await ctx.reply("📝 Qism nomi (- bo'lsa nomsiz):");
  };
  steps.ae_title = async (ctx, st) => { const t = txt(ctx); await go(st, "ae_file", { title: t === "-" ? "" : t }); await ctx.reply("🎥 Videoni yuboring:"); };
  steps.ae_file = async (ctx, st) => {
    if (!ctx.msg.video) return notVideo(ctx);
    const d = st.data;
    const anime = await q.getAnime(d.anime_id);
    if (!anime) { await clearState(ctx.from.id); return ctx.reply("❌ Anime o'chirib yuborilgan.", { reply_markup: adminMenu(ctx.from.id) }); }
    const { ref, warn } = await storeVideo(ctx, archiveLabel(anime, d.season, d.episode, d.title));
    let eid;
    try { eid = await q.createEpisode(d.anime_id, d.season, d.episode, d.title, ref); }
    catch (e) {
      if (!(e instanceof q.DuplicateEpisodeError)) throw e;
      await go(st, "ae_ep");
      return ctx.reply(`⚠️ ${epLabel(d)} shu orada qo'shilib qolgan. Boshqa qism raqamini yozing:`);
    }
    await clearState(ctx.from.id);
    const ep = { id: eid, season: d.season, episode: d.episode, title: d.title };
    const users = await notifyFollowers(anime, [ep]);
    const note = await autoPostNote(() => postEpisodes(anime, [ep]));
    const kb = new InlineKeyboard().text("➕ Yana qism", "admin:add_episode").text("⬅️ Admin panel", "admin:menu");
    await ctx.reply(`✅ ${epLabel(ep)} qo'shildi! ID: <code>${eid}</code>\n🔔 Kuzatuvchilarga xabar: ${users}${note}${warn}`, { reply_markup: kb });
  };

  // --- Ko'p video yuklash ---
  steps.bk_aid = async (ctx, st) => {
    const a = await pickAnime(ctx);
    if (!a) return;
    await go(st, "bk_season", { anime_id: a.id, anime_title: a.title });
    await ctx.reply(`🎬 <b>${esc(a.title)}</b>\n\n📀 Fasl raqami:`);
  };
  steps.bk_season = async (ctx, st) => {
    const n = parsePositive(txt(ctx));
    if (!n) return ctx.reply("❌ Musbat son yozing.");
    const next = (await q.maxEpisode(st.data.anime_id, n)) + 1;
    await go(st, "bk_start", { season: n });
    await ctx.reply(`🔢 Birinchi video nechanchi qism? Keyingi bo'sh raqam: <b>${next}</b> — shuni olish uchun <code>+</code> yuboring.`);
  };
  steps.bk_start = async (ctx, st) => {
    const d = st.data;
    const n = txt(ctx) === "+" ? (await q.maxEpisode(d.anime_id, d.season)) + 1 : parsePositive(txt(ctx));
    if (!n) return ctx.reply("❌ Musbat son yoki + yuboring.");
    await go(st, "bk_videos", { next: n, added: [] });
    await ctx.reply(
      `📥 <b>${esc(d.anime_title)}</b>, ${d.season}-fasl\n\nEndi videolarni <b>tartib bilan</b> ketma-ket tashlang (albom qilib ham bo'ladi). ` +
      `Birinchisi E${String(n).padStart(2, "0")}, keyingilari avtomatik +1.\n\n` +
      "• Video izohi (caption) qism nomi bo'ladi\n• Raqamni o'zgartirish uchun raqam yozing (masalan <code>12</code>)\n" +
      "• Tugagach «✅ Tugatish» ni bosing — shunda kuzatuvchilarga va kanalga bitta xabar ketadi",
      { reply_markup: new InlineKeyboard().text("✅ Tugatish", "bk_done") });
  };
  steps.bk_videos = async (ctx, st) => {
    const d = st.data;
    const t = txt(ctx);
    if (t === "/done") return finishBulk(ctx, st);
    if (!ctx.msg.video) {
      const n = parsePositive(t);
      if (n) { await go(st, "bk_videos", { next: n }); return ctx.reply(`🔢 Keyingi video: ${epLabel({ season: d.season, episode: n })}`); }
      return notVideo(ctx);
    }
    const num = d.next;
    const title = (ctx.msg.caption || "").trim().slice(0, 100);
    const anime = { id: d.anime_id, title: d.anime_title };
    if (await q.episodeExists(d.anime_id, d.season, num)) {
      return ctx.reply(`⚠️ ${epLabel({ season: d.season, episode: num })} bazada bor — bu video <b>saqlanmadi</b>. Kerakli raqamni yozing va videoni qayta yuboring.`);
    }
    const { ref, warn } = await storeVideo(ctx, archiveLabel(anime, d.season, num, title));
    let eid;
    try { eid = await q.createEpisode(d.anime_id, d.season, num, title, ref); }
    catch (e) {
      if (!(e instanceof q.DuplicateEpisodeError)) throw e;
      return ctx.reply(`⚠️ ${epLabel({ season: d.season, episode: num })} bazada bor — video saqlanmadi.`);
    }
    d.added.push({ id: eid, season: d.season, episode: num, title });
    await go(st, "bk_videos", { next: num + 1 });
    await ctx.reply(`✅ ${epLabel({ season: d.season, episode: num })} saqlandi${warn} (jami ${d.added.length}). Keyingisi: E${String(num + 1).padStart(2, "0")}`,
      { reply_markup: new InlineKeyboard().text("✅ Tugatish", "bk_done") });
  };

  // --- Qismlarni boshqarish ---
  steps.me_aid = async (ctx) => {
    const a = await pickAnime(ctx);
    if (!a) return;
    await clearState(ctx.from.id);
    const rows = await q.getEpisodes(a.id);
    if (!rows.length) return ctx.reply(`📺 <b>${esc(a.title)}</b> da hali qism yo'q.`, { reply_markup: adminMenu(ctx.from.id) });
    await ctx.reply(`📺 <b>${esc(a.title)}</b> — ${rows.length} ta qism\n\nTahrirlash uchun qismni tanlang:`, { reply_markup: adminEpsKb(a.id, rows, 1) });
  };
  steps.ep_num = async (ctx, st) => {
    const m = txt(ctx).match(/^(?:(\d{1,4})\s+)?(\d{1,6})$/);
    const ep = await q.getEpisode(st.data.eid);
    if (!ep) { await clearState(ctx.from.id); return ctx.reply("❌ Qism topilmadi.", { reply_markup: toMenu() }); }
    if (!m || Number(m[2]) < 1 || (m[1] && Number(m[1]) < 1)) return ctx.reply("❌ Masalan: <code>5</code> yoki <code>2 5</code>");
    const season = m[1] ? Number(m[1]) : ep.season, episode = Number(m[2]);
    try { await q.updateEpisode(ep.id, { season, episode }); }
    catch (e) {
      if (!(e instanceof q.DuplicateEpisodeError)) throw e;
      return ctx.reply(`⚠️ ${epLabel({ season, episode })} allaqachon bor. Boshqa raqam yozing:`);
    }
    await clearState(ctx.from.id);
    await ctx.reply(`✅ Endi ${epLabel({ season, episode })}`, { reply_markup: new InlineKeyboard().text("⬅️ Qismga qaytish", `aep:${ep.id}`) });
  };
  steps.ep_title = async (ctx, st) => {
    const t = await requireText(ctx, "Nomni");
    if (!t) return;
    await q.updateEpisode(st.data.eid, { title: t === "-" ? "" : t.slice(0, 100) });
    await clearState(ctx.from.id);
    await ctx.reply("✅ Nomi yangilandi.", { reply_markup: new InlineKeyboard().text("⬅️ Qismga qaytish", `aep:${st.data.eid}`) });
  };
  steps.ep_video = async (ctx, st) => {
    if (!ctx.msg.video) return notVideo(ctx);
    const ep = await q.getEpisode(st.data.eid);
    if (!ep) { await clearState(ctx.from.id); return ctx.reply("❌ Qism topilmadi.", { reply_markup: toMenu() }); }
    const { ref, warn } = await storeVideo(ctx, archiveLabel({ id: ep.anime_id, title: ep.anime_title }, ep.season, ep.episode, ep.title));
    await q.updateEpisode(ep.id, ref);
    await clearState(ctx.from.id);
    await ctx.reply(`✅ Video almashtirildi.${warn}`, { reply_markup: new InlineKeyboard().text("⬅️ Qismga qaytish", `aep:${ep.id}`) });
  };

  // --- Mavjud animeni kanalga joylash ---
  steps.post_aid = async (ctx) => {
    const a = await pickAnime(ctx);
    if (!a) return;
    await clearState(ctx.from.id);
    const r = await postAnime(a);
    await ctx.reply(r.ok ? `📢 <b>${esc(a.title)}</b> kanalga joylandi.` : `⚠️ Kanalga joylanmadi: ${esc(r.error)}`, { reply_markup: adminMenu(ctx.from.id) });
  };

  // --- Anime o'chirish: tanlash, keyin tasdiq tugmasi ---
  steps.del = async (ctx) => {
    const a = await pickAnime(ctx);
    if (!a) return;
    await clearState(ctx.from.id);
    const n = (await q.getEpisodes(a.id)).length;
    const kb = new InlineKeyboard().text("✅ Ha, o'chirish", `adel:${a.id}`).text("❌ Yo'q", "admin:menu");
    await ctx.reply(`🗑 <b>${esc(a.title)}</b> va uning <b>${n}</b> ta qismi, reytinglari, sevimlilar va kuzatuvlar o'chiriladi.\n\n⚠️ Bu amalni qaytarib bo'lmaydi. Ishonchingiz komilmi?`, { reply_markup: kb });
  };

  // --- Anime tahrirlash ---
  steps.ed_aid = async (ctx, st) => {
    const a = await pickAnime(ctx);
    if (!a) return;
    await go(st, "ed_title", { anime_id: a.id, old: a });
    await ctx.reply(`✏️ Yangi nom (o'zgarmasin desangiz <code>=</code>):\n${esc(a.title)}`);
  };
  const keep = (t, old) => (t === "=" ? old : t);
  steps.ed_title = async (ctx, st) => {
    const t = await requireText(ctx); if (!t) return;
    await go(st, "ed_desc", { title: keep(t, st.data.old.title) });
    await ctx.reply("📝 Yangi tavsif (<code>-</code> = bo'sh, <code>=</code> = o'zgarmasin):");
  };
  steps.ed_desc = async (ctx, st) => {
    const t = txt(ctx);
    await go(st, "ed_genre", { description: t === "-" ? "" : keep(t, st.data.old.description) });
    await ctx.reply(`🎭 Yangi janrlar (<code>=</code> = o'zgarmasin: ${esc(st.data.old.genre || "—")}):`);
  };
  steps.ed_genre = async (ctx, st) => {
    const t = txt(ctx);
    await go(st, "ed_year", { genre: t === "-" ? "" : keep(t, st.data.old.genre) });
    await ctx.reply(`📅 Yangi yil (0 = noma'lum, <code>=</code> = ${st.data.old.year || 0}):`);
  };
  steps.ed_year = async (ctx, st) => {
    const t = txt(ctx);
    const y = t === "=" ? st.data.old.year || 0 : parseYear(t);
    if (y === null) return ctx.reply("❌ Noto'g'ri yil.");
    await go(st, "ed_status", { year: y });
    await ctx.reply(`📌 Yangi holat (<code>=</code> = ${esc(st.data.old.status || "Ongoing")}):`);
  };
  steps.ed_status = async (ctx, st) => {
    await go(st, "ed_poster", { status: keep(txt(ctx), st.data.old.status) || "Ongoing" });
    await ctx.reply("🖼 Yangi poster yuboring, <code>-</code> (posterni olib tashlash) yoki /skip (poster o'zgarmasin).");
  };
  steps.ed_poster = async (ctx, st) => {
    const d = st.data, t = txt(ctx);
    let poster;
    if (ctx.msg.photo) poster = ctx.msg.photo.at(-1).file_id;
    else if (t === "/skip" || t === "=") poster = d.old.poster_file_id || "";
    else if (t === "-") poster = "";
    else return ctx.reply("❌ Rasm yuboring, - yoki /skip.");
    await q.updateAnime(d.anime_id, d.title, d.description, poster, d.genre, d.year, d.status);
    await clearState(ctx.from.id);
    await ctx.reply("✅ Anime yangilandi.", { reply_markup: adminMenu(ctx.from.id) });
  };

  // --- Xabar yuborish ---
  steps.bc_msg = async (ctx, st) => {
    if (ctx.msg.media_group_id) return ctx.reply("❌ Albom (bir nechta rasm/video) qo'llab-quvvatlanmaydi. Bitta xabar yuboring.");
    if (ctx.msg.poll || ctx.msg.forward_origin && !ctx.msg.text && !ctx.msg.caption && !ctx.msg.photo && !ctx.msg.video && !ctx.msg.document && !ctx.msg.audio && !ctx.msg.voice) {
      // copyMessage deyarli hamma narsani ko'chira oladi; faqat so'rovnoma va bo'sh forwardlarni rad etamiz
      return ctx.reply("❌ Bu turdagi xabarni yuborib bo'lmaydi. Matn, rasm, video, ovoz yoki fayl yuboring.");
    }
    await go(st, "bc_wait", { src_chat: ctx.chat.id, src_msg: ctx.msg.message_id });
    const kb = new InlineKeyboard().text("👥 Barcha foydalanuvchilarga", "bc_t:broadcast").row();
    if (POST_CHANNEL) kb.text("📢 Kanalga", "bc_t:channel").row();
    kb.text("❌ Bekor", "admin:menu");
    await ctx.reply("☝️ Shu xabar yuboriladi. Kimga?", { reply_parameters: { message_id: ctx.msg.message_id }, reply_markup: kb });
  };
  steps.bc_wait = async (ctx) => ctx.reply("Yuqoridagi tugmalardan birini tanlang yoki /cancel.");
  steps.bc_when = async (ctx, st) => {
    const r = parseWhen(txt(ctx), TZ_OFFSET);
    if (r.error) return ctx.reply("❌ " + r.error);
    await createJob(ctx, st, r.date);
  };

  // --- Admin qo'shish ---
  steps.adm_add = async (ctx) => {
    const origin = ctx.msg.forward_origin;
    let id = null;
    if (origin?.type === "user") id = origin.sender_user.id;
    else if (origin?.type === "hidden_user") return ctx.reply("❌ Bu foydalanuvchi forward'da profilini yashirgan. Uning ID sini yuboring (u botga /id yozsin).");
    else id = parsePositive(txt(ctx));
    if (!id) return ctx.reply("❌ Raqamli ID yuboring yoki xabar forward qiling.");
    if (isAdmin(id)) { await clearState(ctx.from.id); return ctx.reply("ℹ️ U allaqachon admin.", { reply_markup: new InlineKeyboard().text("⬅️ Adminlar", "admin:admins") }); }
    await q.addAdmin(id, ctx.from.id);
    dbAdmins.add(id);
    await clearState(ctx.from.id);
    const told = await bot.api.sendMessage(id, "🛠 Siz Anique Dubbing botida admin qilib tayinlandingiz. Panel: /admin").then(() => true, () => false);
    await ctx.reply(`✅ <code>${id}</code> admin qilindi.${told ? "" : "\n⚠️ Unga xabar yetmadi (u botni hali ishga tushirmagan). /admin buyrug'i baribir ishlaydi."}`,
      { reply_markup: new InlineKeyboard().text("⬅️ Adminlar", "admin:admins") });
  };

  // --- Majburiy kanal qo'shish ---
  steps.ch_add = async (ctx) => {
    const m = txt(ctx).match(/^(@\w{4,}|-100\d+)(?:\s+(https:\/\/t\.me\/\S+))?$/);
    if (!m) return ctx.reply("❌ Masalan: <code>@kanal</code> yoki <code>-1001234567890 https://t.me/+AbCdEf</code>");
    let chat;
    try { chat = await ctx.api.getChat(m[1]); }
    catch (e) { return ctx.reply(`❌ Kanal topilmadi: ${esc(errText(e))}\nBot kanalga admin qilinganmi?`); }
    try {
      const me = await ctx.api.getChatMember(chat.id, ctx.me.id);
      if (me.status !== "administrator") return ctx.reply("❌ Bot bu kanalda admin emas. Avval admin qiling, so'ng qayta yuboring.");
    } catch (e) { return ctx.reply(`❌ Tekshirib bo'lmadi: ${esc(errText(e))}`); }
    let url = m[2] || (chat.username ? `https://t.me/${chat.username}` : chat.invite_link || "");
    if (!url) { try { url = await ctx.api.exportChatInviteLink(chat.id); } catch { /* ignore */ } }
    if (!url) return ctx.reply("❌ Kanal havolasini aniqlab bo'lmadi. ID dan keyin havolani ham yozing.");
    await q.addChannel({ chat: String(chat.id), url, title: chat.title || "" });
    channels.list = await q.listChannels();
    clearSubCache();
    await clearState(ctx.from.id);
    await ctx.reply(`✅ <b>${esc(chat.title || chat.id)}</b> majburiy obunaga qo'shildi.`, { reply_markup: new InlineKeyboard().text("⬅️ Kanallar", "admin:channels") });
  };
}

// ---------- Yordamchi ekranlar ----------
async function finishBulk(ctx, st) {
  const d = st.data;
  await clearState(ctx.from.id);
  if (!d.added?.length) return ctx.reply("ℹ️ Hech qanday video saqlanmadi.", { reply_markup: adminMenu(ctx.from.id) });
  const added = [...d.added].sort((a, b) => a.season - b.season || a.episode - b.episode);
  const anime = await q.getAnime(d.anime_id);
  let tail = "";
  if (anime) {
    const users = await notifyFollowers(anime, added);
    tail = `\n🔔 Kuzatuvchilarga xabar: ${users}` + (await autoPostNote(() => postEpisodes(anime, added)));
  }
  await ctx.reply(`✅ <b>${esc(d.anime_title)}</b>: ${added.length} ta qism qo'shildi (${epLabel(added[0])} … ${epLabel(added.at(-1))}).${tail}`,
    { reply_markup: adminMenu(ctx.from.id) });
}

async function createJob(ctx, st, when) {
  const d = st.data;
  let src = { chat: d.src_chat, msg: d.src_msg };
  // Arxiv kanal bo'lsa xabar nusxasini o'sha yerga qo'yamiz: admin asl xabarni o'chirsa ham yuboriladi
  if (archive.chatId) {
    try { const m = await bot.api.copyMessage(archive.chatId, d.src_chat, d.src_msg); src = { chat: archive.chatId, msg: m.message_id }; }
    catch (e) { console.error("Xabar arxivga nusxalanmadi:", errText(e)); }
  }
  const job = await q.createJob({ kind: d.kind, src_chat_id: src.chat, src_msg_id: src.msg, run_at: when.toISOString(), created_by: ctx.from.id });
  await clearState(ctx.from.id);
  const soon = when.getTime() - Date.now() < 60_000;
  const whom = d.kind === "channel" ? "📢 kanalga" : "👥 barcha foydalanuvchilarga";
  await ctx.reply(soon
    ? `🚀 #${job.id}: ${whom} yuborish boshlandi. Tugagach natijani yuboraman.`
    : `🗓 #${job.id}: ${whom} <b>${formatLocal(when, TZ_OFFSET)}</b> da yuboriladi.${archive.chatId ? "" : "\n\n⚠️ Shu vaqtgacha asl xabarni o'chirmang."}`,
  { reply_markup: new InlineKeyboard().text("🗓 Rejalashtirilganlar", "admin:jobs").text("⬅️ Admin panel", "admin:menu") });
  if (soon) kick();
}

async function showJobs(ctx) {
  const jobs = await q.pendingJobs();
  const kb = new InlineKeyboard();
  let t = "🗓 <b>Navbatdagi va ishlayotgan vazifalar</b>\n\n";
  if (!jobs.length) t += "Hozircha yo'q.";
  for (const j of jobs) {
    const whom = j.kind === "channel" ? "📢 Kanal" : "👥 Hammaga";
    t += `#${j.id} ${whom} — ${j.status === "running" ? `⏳ ketyapti (${j.sent} yetkazildi)` : formatLocal(new Date(j.run_at), TZ_OFFSET)}\n`;
    kb.text(`🛑 #${j.id} ni bekor qilish`, `job_x:${j.id}`).row();
  }
  kb.text("🔄 Yangilash", "admin:jobs").text("⬅️ Admin panel", "admin:menu");
  await edit(ctx, t, kb);
}

async function showAdmins(ctx) {
  const rows = await q.listAdmins();
  const names = await q.userNames([...SUPER_ADMIN_IDS, ...rows.map((r) => Number(r.user_id))]);
  const nm = (id) => { const u = names.get(Number(id)); return esc(u?.first_name || (u?.username ? "@" + u.username : "") || "—"); };
  let t = "👮 <b>Adminlar</b>\n\n<b>Bosh adminlar</b> (ADMIN_IDS, Render'da o'zgaradi):\n";
  for (const id of SUPER_ADMIN_IDS) t += `🔒 <code>${id}</code> ${nm(id)}\n`;
  t += "\n<b>Bot orqali qo'shilganlar:</b>\n" + (rows.length ? "" : "—\n");
  const kb = new InlineKeyboard();
  for (const r of rows) {
    t += `👤 <code>${r.user_id}</code> ${nm(r.user_id)}\n`;
    kb.text(`❌ ${r.user_id}`, `adm_rm:${r.user_id}`).row();
  }
  t += "\n<i>Qo'shilgan adminlar anime/qism/xabar yuborish bilan ishlay oladi, lekin adminlar va kanallarni boshqara olmaydi.</i>";
  kb.text("➕ Admin qo'shish", "adm_add").row().text("⬅️ Admin panel", "admin:menu");
  await edit(ctx, t, kb);
}

async function showChannels(ctx) {
  let t = "🔗 <b>Majburiy obuna kanallari</b>\n\n";
  const kb = new InlineKeyboard();
  if (REQUIRED_CHANNEL) t += `🔒 <code>${esc(REQUIRED_CHANNEL)}</code> (REQUIRED_CHANNEL, Render'da o'zgaradi)\n`;
  for (const c of channels.list) {
    t += `📢 ${esc(c.title || c.chat)} — <code>${esc(c.chat)}</code>\n`;
    kb.text(`❌ ${c.title || c.chat}`.slice(0, 60), `ch_rm:${c.chat}`).row();
  }
  if (!REQUIRED_CHANNEL && !channels.list.length) t += "Yo'q — bot hamma uchun ochiq.\n";
  kb.text("➕ Kanal qo'shish", "ch_add").row().text("⬅️ Admin panel", "admin:menu");
  await edit(ctx, t, kb);
}
