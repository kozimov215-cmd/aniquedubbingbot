// Ekranlar, klaviaturalar va video yuborish: foydalanuvchi va admin qismlari umumiy ishlatadi.
import { InlineKeyboard } from "grammy";
import { REQUIRED_CHANNEL, POST_CHANNEL, CHANNEL_URL } from "./config.js";
import { bot, flags, channels, reportError } from "./core.js";
import * as q from "./db.js";
import { esc, pad, sleep, clip, errText, epLabel, isGoneError } from "./util.js";

// Matnli xabarni tahrirlaydi; rasm/video xabar bo'lsa yangisini yuborib eskisini o'chiradi
export async function edit(ctx, text, kb) {
  const msg = ctx.callbackQuery?.message;
  if (!msg || !msg.text) {
    await ctx.reply(text, { reply_markup: kb });
    if (msg && !msg.video) { try { await ctx.deleteMessage(); } catch { /* ignore */ } } // ko'rilgan videoni o'chirmaymiz
    return;
  }
  try {
    await ctx.editMessageText(text, { reply_markup: kb });
  } catch (e) {
    if (!errText(e).includes("message is not modified")) throw e;
  }
}

export const listText = (head, rows) => {
  let t = head + "\n\n";
  for (const r of rows) {
    const line = `<code>${r.id}</code> — ${esc(r.title)}\n`;
    if (t.length + line.length > 3900) { t += "…\n\n<i>Ro'yxat uzun: anime nomini yozib ham topishingiz mumkin.</i>"; break; }
    t += line;
  }
  return t;
};

export const deepLink = (payload) => `https://t.me/${bot.botInfo.username}?start=${payload}`;

// ---------- Majburiy obuna (bir nechta kanal) ----------
export function requiredChannels() {
  const list = [];
  if (REQUIRED_CHANNEL) list.push({ chat: REQUIRED_CHANNEL, url: CHANNEL_URL, title: "" });
  for (const c of channels.list) if (!list.some((x) => String(x.chat) === String(c.chat))) list.push(c);
  return list;
}

const subCache = new Map(); // userId -> amal qilish muddati (faqat hamma kanalga obuna bo'lganlar keshlanadi)
export const clearSubCache = () => subCache.clear();

// Obuna bo'linmagan kanallar ro'yxati (bo'sh bo'lsa hammasiga obuna)
export async function missingChannels(api, uid) {
  const list = requiredChannels();
  if (!list.length || (subCache.get(uid) ?? 0) > Date.now()) return [];
  const missing = [];
  for (const c of list) {
    try {
      const m = await api.getChatMember(c.chat, uid);
      const ok = ["member", "administrator", "creator"].includes(m.status) || (m.status === "restricted" && m.is_member);
      if (!ok) missing.push(c);
    } catch (e) {
      // 400/403: sozlama xatosi (bot kanalda admin emas / kanal noto'g'ri) -> yopiq va adminga xabar.
      // Vaqtinchalik xatoda (tarmoq, 5xx) foydalanuvchini chiqarib yubormaymiz.
      if (e?.error_code === 400 || e?.error_code === 403) {
        missing.push(c);
        reportError("obuna tekshiruvi", e, `Kanal: <code>${esc(c.chat)}</code>. Bot shu kanalda admin ekanini tekshiring.`);
      } else console.error("Obuna tekshiruvi (vaqtinchalik):", errText(e));
    }
  }
  if (!missing.length) { if (subCache.size > 5000) subCache.clear(); subCache.set(uid, Date.now() + 60_000); }
  return missing;
}
export const SUB_TEXT = "🔒 Botdan foydalanish uchun quyidagi kanal(lar)ga obuna bo'ling, so'ng «✅ Tekshirish» ni bosing.";
export function subKeyboard(missing) {
  const kb = new InlineKeyboard();
  missing.forEach((c, i) => {
    const url = c.url || (String(c.chat).startsWith("@") ? "https://t.me/" + String(c.chat).slice(1) : "");
    if (url) kb.url(`📢 ${c.title || "Kanal " + (i + 1)}`, url).row();
  });
  return kb.text("✅ Tekshirish", "checksub");
}

// ---------- Klaviaturalar ----------
// Telegram bitta klaviaturada 100 tadan ortiq tugmaga ruxsat bermaydi, shuning uchun ro'yxatlar sahifalanadi.
const PAGE_SIZE = 10;
function pager(kb, prefix, page, pages) {
  if (pages <= 1) return;
  if (page > 1) kb.text("⬅️", `${prefix}:${page - 1}`);
  kb.text(`${page}/${pages}`, "noop");
  if (page < pages) kb.text("➡️", `${prefix}:${page + 1}`);
  kb.row();
}
export function animeKeyboard(rows, back = "home", pg = null, extra = null) {
  const kb = new InlineKeyboard();
  const pages = pg ? Math.max(1, Math.ceil(rows.length / PAGE_SIZE)) : 1;
  const page = pg ? Math.min(Math.max(pg.page, 1), pages) : 1;
  const list = pg ? rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE) : rows;
  for (const r of list) kb.text(`🎬 ${r.title}`, `anime:${r.id}`).row();
  if (pg) pager(kb, pg.prefix, page, pages);
  if (extra) extra(kb);
  return kb.text("⬅️ Orqaga", back);
}

export function mainMenu() {
  const kb = new InlineKeyboard()
    .text("🎬 Anime", "catalog").text("🔥 Mashhur", "popular").row()
    .text("🆕 Yangi anime", "new").text("📺 So'nggi qismlar", "latest").row()
    .text("🎭 Janrlar", "genres").text("📅 Yillar", "years").row()
    .text("🔎 Qidirish", "search").text("🎲 Tasodifiy", "random").row()
    .text("❤️ Sevimlilar", "favorites").text("🔔 Kuzatuvlar", "following").row()
    .text("📚 Davom ettirish", "continue").text("👥 Do'stni taklif", "invite").row();
  if (CHANNEL_URL) kb.url("📢 Yangiliklar", CHANNEL_URL);
  return kb.text("💬 Taklif", "suggest").row().text("ℹ️ Biz haqimizda", "about");
}
export const backHome = () => new InlineKeyboard().text("⬅️ Bosh menyu", "home");
export const backToAnime = (aid) => new InlineKeyboard().text("⬅️ Anime", `anime:${aid}`);

// Qismlar ro'yxati, 15 tadan sahifalab. prefix: foydalanuvchi uchun "eps", admin uchun "aeps"
const EP_PAGE = 15;
export const episodePageOf = (eps, eid) => Math.floor(Math.max(0, eps.findIndex((e) => e.id === eid)) / EP_PAGE) + 1;
export function episodeKeyboard(aid, rows, page = 1, { prefix = "eps", item = "episode", back = `anime:${aid}`, backLabel = "⬅️ Anime" } = {}) {
  const kb = new InlineKeyboard();
  const pages = Math.max(1, Math.ceil(rows.length / EP_PAGE));
  page = Math.min(Math.max(page, 1), pages);
  for (const e of rows.slice((page - 1) * EP_PAGE, page * EP_PAGE)) {
    kb.text(`▶️ ${epLabel(e)}${e.title ? ` — ${e.title}` : ""}`, `${item}:${e.id}`).row();
  }
  pager(kb, `${prefix}:${aid}`, page, pages);
  return kb.text(backLabel, back);
}

// Video ostidagi tugmalar: oldingi / keyingi qism (fasllar bo'ylab ham), qismlar ro'yxati, anime sahifasi
export function episodeNav(eps, ep) {
  const i = eps.findIndex((e) => e.id === ep.id);
  const kb = new InlineKeyboard();
  let any = false;
  if (i > 0) { kb.text("◀️ Oldingi", `episode:${eps[i - 1].id}`); any = true; }
  if (i >= 0 && i < eps.length - 1) { kb.text("Keyingi ▶️", `episode:${eps[i + 1].id}`); any = true; }
  if (any) kb.row();
  return kb.text("📺 Qismlar", `eps:${ep.anime_id}:${episodePageOf(eps, ep.id)}`).text("🎬 Anime", `anime:${ep.anime_id}`);
}

export function shareUrl(a, uid) {
  const link = deepLink(`anime_${a.id}_r${uid}`);
  return `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(`🎬 ${a.title} — o'zbek tilida, Anique Dubbing'da ko'ring!`)}`;
}

async function detailKeyboard(a, uid, eps) {
  const [fav, nt, lastEid] = await Promise.all([q.isFavorite(uid, a.id), q.isNotifying(uid, a.id), q.progressFor(uid, a.id)]);
  const kb = new InlineKeyboard();
  // ▶️ Davom ettirish: oxirgi ko'rilganidan keyingi qism; oxirgisi ko'rilgan bo'lsa o'sha qism; hech narsa ko'rilmagan bo'lsa 1-qism
  if (eps.length) {
    const i = lastEid ? eps.findIndex((e) => e.id === lastEid) : -1;
    if (i < 0) kb.text(`▶️ Ko'rishni boshlash (${epLabel(eps[0])})`, `episode:${eps[0].id}`).row();
    else if (i < eps.length - 1) {
      kb.text(`▶️ Davom ettirish: ${epLabel(eps[i + 1])}`, `episode:${eps[i + 1].id}`).row()
        .text(`🔁 Oxirgi ko'rilgan: ${epLabel(eps[i])}`, `episode:${eps[i].id}`).row();
    } else kb.text(`🔁 Oxirgi ko'rilgan: ${epLabel(eps[i])}`, `episode:${eps[i].id}`).row();
  }
  return kb
    .text("📺 Qismlar", `eps:${a.id}`).row()
    .text(fav ? "💔 Sevimlidan olish" : "❤️ Sevimliga", `fav:${a.id}`)
    .text(nt ? "🔕 Kuzatmaslik" : "🔔 Kuzatish", `notify:${a.id}`).row()
    .text("⭐ Baholash", `rate:${a.id}`).url("📤 Do'stga ulashish", shareUrl(a, uid)).row()
    .text("⬅️ Bosh menyu", "home");
}

// ---------- Anime sahifasi ----------
export async function showAnime(ctx, aid, answer = true) {
  const a = await q.getAnime(aid);
  if (!a) return ctx.callbackQuery ? ctx.answerCallbackQuery({ text: "Anime topilmadi.", show_alert: true }) : ctx.reply("❌ Anime topilmadi.");
  const [{ avg, count }, eps] = await Promise.all([q.avgRating(aid), q.getEpisodes(aid)]);
  let text = `🎬 <b>${esc(a.title)}</b>\n\n`;
  if (a.genre) text += `🎭 Janr: <b>${esc(a.genre)}</b>\n`;
  if (a.year) text += `📅 Yil: <b>${a.year}</b>\n`;
  if (a.status) text += `📌 Holat: <b>${esc(a.status)}</b>\n`;
  text += `📺 Qismlar: <b>${eps.length}</b>\n⭐ Reyting: <b>${avg || "—"}</b>${count ? ` (${count} ta baho)` : ""}\n\n`;
  const tail = "Kerakli bo'limni tanlang:";
  if (a.description) {
    const room = (a.poster_file_id ? 900 : 3800) - text.length - tail.length; // rasm izohi 1024 belgigacha
    const d = a.description.length <= room ? a.description : a.description.slice(0, Math.max(room, 0) - 1) + "…";
    text += `📝 ${esc(d)}\n\n`;
  }
  text += tail;
  const kb = await detailKeyboard(a, ctx.from.id, eps);
  if (answer && ctx.callbackQuery) await ctx.answerCallbackQuery();

  if (a.poster_file_id) {
    if (ctx.callbackQuery?.message?.photo) {
      try { await ctx.editMessageCaption({ caption: text, reply_markup: kb }); return; }
      catch (e) { if (errText(e).includes("not modified")) return; }
    }
    try {
      await ctx.replyWithPhoto(a.poster_file_id, { caption: text, reply_markup: kb });
      if (ctx.callbackQuery && !ctx.callbackQuery.message?.video) { try { await ctx.deleteMessage(); } catch { /* ignore */ } }
      return;
    } catch (e) { reportError("poster", e, `Anime: <code>${a.id}</code> ${esc(a.title)} — posterni qayta yuklang.`); }
  }
  if (!ctx.callbackQuery) return ctx.reply(text, { reply_markup: kb });
  await edit(ctx, text, kb);
}

// ---------- Video yuborish ----------
// Arxiv kanalda bo'lsa copyMessage (token almashsa ham ishlaydi), aks holda file_id
export async function deliverVideo(api, chatId, ep, opts = {}) {
  const extra = { ...opts, protect_content: flags.protect };
  if (ep.archive_chat_id && ep.archive_msg_id) {
    try { return await api.copyMessage(chatId, ep.archive_chat_id, ep.archive_msg_id, extra); }
    catch (e) {
      if (isGoneError(e) && !/chat not found/i.test(errText(e))) throw e; // foydalanuvchi bloklagan
      if (!ep.file_id) throw e;
      reportError("arxivdan nusxa", e, `Qism ID: <code>${ep.id}</code>. file_id bilan yuborildi.`);
    }
  }
  if (!ep.file_id) throw new Error("Qismda video yo'q (arxiv ham, file_id ham bo'sh)");
  return api.sendVideo(chatId, ep.file_id, extra);
}

export const episodeCaption = (ep) =>
  `🎬 <b>${esc(ep.anime_title)}</b>\n📺 ${epLabel(ep)}${ep.title ? ` — ${esc(ep.title)}` : ""}\n\n🎙️ Anique Dubbing`;

export async function sendEpisode(ctx, eid) {
  const ep = await q.getEpisode(eid);
  if (!ep) return { ok: false, text: "Qism topilmadi." };
  try {
    const reply_markup = episodeNav(await q.getEpisodes(ep.anime_id), ep);
    await deliverVideo(ctx.api, ctx.chat.id, ep, { caption: episodeCaption(ep), reply_markup });
  } catch (e) {
    reportError("video yuborish", e, `Qism ID: <code>${ep.id}</code> (${esc(ep.anime_title)} ${epLabel(ep)})`);
    return { ok: false, text: "❌ Videoni yuborib bo'lmadi. Adminlarga xabar berildi." };
  }
  await Promise.all([q.saveProgress(ctx.from.id, ep.anime_id, ep.id), q.addStat("episode_views"), q.addEpisodeView(ep.id)])
    .catch((e) => reportError("ko'rish statistikasi", e));
  return { ok: true };
}

// ---------- Kanalga post ----------
export async function postToChannel({ text, poster, button, url }) {
  if (!POST_CHANNEL) return { ok: false, error: "POST_CHANNEL sozlanmagan" };
  const reply_markup = new InlineKeyboard().url(button, url);
  try {
    if (poster) {
      try { await bot.api.sendPhoto(POST_CHANNEL, poster, { caption: text, reply_markup }); return { ok: true }; }
      catch (e) { console.error("Kanalga rasm bilan yuborilmadi, matn yuboriladi:", errText(e)); }
    }
    await bot.api.sendMessage(POST_CHANNEL, text, { reply_markup });
    return { ok: true };
  } catch (e) {
    reportError("kanalga post", e, "Bot kanalda admin va «Xabar yuborish» huquqi bormi?");
    return { ok: false, error: errText(e) };
  }
}

export function animePostText(a) {
  let t = `🎬 <b>${esc(a.title)}</b>\n\n`;
  if (a.genre) t += `🎭 Janr: <b>${esc(a.genre)}</b>\n`;
  if (a.year) t += `📅 Yil: <b>${a.year}</b>\n`;
  if (a.status) t += `📌 Holat: <b>${esc(a.status)}</b>\n`;
  if (a.description) t += `\n📝 ${esc(clip(a.description, 600))}\n`;
  return t + "\n🎙️ Anique Dubbing";
}
export const postAnime = (a) => postToChannel({
  text: animePostText(a), poster: a.poster_file_id, button: "▶️ Botda ko'rish", url: deepLink(`anime_${a.id}`),
});
// eps: bitta yoki bir nechta yangi qism (ko'p yuklashda bitta post)
export function postEpisodes(a, eps) {
  const first = eps[0], last = eps.at(-1);
  const range = eps.length === 1
    ? `📺 ${epLabel(first)}${first.title ? ` — ${esc(first.title)}` : ""}`
    : `📺 ${eps.length} ta qism: ${epLabel(first)} … ${epLabel(last)}`;
  return postToChannel({
    text: `🔔 <b>Yangi qism${eps.length > 1 ? "lar" : ""} chiqdi!</b>\n\n🎬 <b>${esc(a.title)}</b>\n${range}\n\n🎙️ Anique Dubbing`,
    poster: a.poster_file_id, button: "▶️ Ko'rish", url: deepLink(`ep_${first.id}`),
  });
}

// Admin javobiga qo'shiladigan holat satri (kanal sozlanmagan bo'lsa bo'sh)
export async function autoPostNote(send) {
  if (!POST_CHANNEL) return "";
  if (!flags.autoPost) return "\n📢 Avto-post o'chiq, kanalga joylanmadi";
  const r = await send();
  return r.ok ? "\n📢 Kanalga joylandi" : `\n⚠️ Kanalga joylanmadi: ${esc(r.error)}`;
}

// ---------- Kuzatuvchilarga yangi qism xabari ----------
// Fonda ishlaydi. Poster + "▶️ Ko'rish" tugmasi bilan; botni bloklaganlar belgilanadi.
export async function notifyFollowers(a, eps) {
  const users = await q.notifyUsers(a.id);
  if (!users.length) return 0;
  const first = eps[0], last = eps.at(-1);
  const text = `🔔 <b>Yangi qism${eps.length > 1 ? "lar" : ""} chiqdi!</b>\n\n🎬 <b>${esc(a.title)}</b>\n📺 ` +
    (eps.length === 1 ? `${epLabel(first)}${first.title ? ` — ${esc(first.title)}` : ""}` : `${eps.length} ta qism: ${epLabel(first)} … ${epLabel(last)}`);
  const reply_markup = new InlineKeyboard().text("▶️ Ko'rish", `episode:${first.id}`).row().text("🎬 Anime sahifasi", `anime:${a.id}`);
  (async () => {
    let usePhoto = Boolean(a.poster_file_id);
    for (const uid of users) {
      try {
        if (usePhoto) {
          try { await bot.api.sendPhoto(uid, a.poster_file_id, { caption: text, reply_markup }); }
          catch (e) { if (isGoneError(e)) throw e; usePhoto = false; await bot.api.sendMessage(uid, text, { reply_markup }); }
        } else await bot.api.sendMessage(uid, text, { reply_markup });
      } catch (e) {
        if (isGoneError(e)) await q.setBlocked(uid, true).catch(() => {});
        else console.error("Kuzatuv xabari yuborilmadi:", errText(e));
      }
      await sleep(50);
    }
  })().catch((e) => reportError("kuzatuv xabarlari", e));
  return users.length;
}

export { pad };
