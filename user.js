// Foydalanuvchi buyruqlari, tugmalari va holat qadamlari
import { InlineKeyboard } from "grammy";
import { bot, steps, setState, clearState, allAdminIds, reportError } from "./core.js";
import * as q from "./db.js";
import { esc, pad, epLabel } from "./util.js";
import {
  edit, mainMenu, backHome, backToAnime, animeKeyboard, episodeKeyboard, showAnime, sendEpisode,
  missingChannels, SUB_TEXT, subKeyboard, deepLink,
} from "./ui.js";

const txt = (ctx) => (ctx.msg?.text || "").trim();
const lastSearch = new Map(); // userId -> oxirgi topilmagan qidiruv (Taklif tugmasi uchun)

export function registerUser() {
  bot.command("id", (ctx) => ctx.reply(`🆔 Sizning Telegram ID: <code>${ctx.from.id}</code>`));

  bot.command("cancel", async (ctx) => {
    await clearState(ctx.from.id);
    await ctx.reply("❌ Bekor qilindi.", { reply_markup: mainMenu() });
  });

  // /start havolalari: anime_12, ep_34, anime_12_r555 (ulashilgan), ref_555 (taklif)
  bot.command("start", async (ctx) => {
    await clearState(ctx.from.id);
    const payload = String(ctx.match || "");
    const m = payload.match(/^(?:(anime|ep)_(\d+))?(?:_?r(?:ef_)?(\d+))?$/);
    const ref = m?.[3] ? Number(m[3]) : null;
    const isNew = await q.saveUser(ctx.from, ref && ref !== ctx.from.id ? ref : null);
    await q.addStat("starts");
    if (isNew && ref && ref !== ctx.from.id) {
      q.addStat("referrals").catch(() => {});
      bot.api.sendMessage(ref, `🎉 Do'stingiz <b>${esc(ctx.from.first_name)}</b> sizning havolangiz orqali botga qo'shildi!`).catch(() => {});
    }
    const missing = await missingChannels(ctx.api, ctx.from.id);
    if (missing.length) return ctx.reply(SUB_TEXT, { reply_markup: subKeyboard(missing) });
    if (m?.[1]) {
      const id = Number(m[2]);
      if (m[1] === "anime") return showAnime(ctx, id, false);
      const r = await sendEpisode(ctx, id);
      if (!r.ok) await ctx.reply(r.text);
      return;
    }
    await ctx.reply("🎙️ <b>ANIQUE DUBBING</b>\n\nAnime olamiga xush kelibsiz!\n\nKerakli bo'limni tanlang:", { reply_markup: mainMenu() });
  });

  bot.callbackQuery("checksub", async (ctx) => {
    const missing = await missingChannels(ctx.api, ctx.from.id);
    if (!missing.length) {
      await edit(ctx, "✅ Obuna tasdiqlandi!\n\nKerakli bo'limni tanlang:", mainMenu());
      await ctx.answerCallbackQuery();
    } else {
      await ctx.answerCallbackQuery({ text: "❌ Hali barcha kanallarga obuna bo'lmagansiz.", show_alert: true });
    }
  });

  bot.callbackQuery("home", async (ctx) => {
    await clearState(ctx.from.id);
    await edit(ctx, "🎙️ <b>ANIQUE DUBBING</b>\n\nAsosiy menyu:", mainMenu());
    await ctx.answerCallbackQuery();
  });

  bot.callbackQuery("noop", (ctx) => ctx.answerCallbackQuery());

  const listScreen = (data, title, getRows, back = "home", empty = "Hozircha bo'sh.") =>
    bot.callbackQuery(new RegExp(`^${data}(?::(\\d+))?$`), async (ctx) => {
      const page = Number(ctx.match[1] || 1);
      const rows = await getRows(ctx);
      await edit(ctx, rows.length ? title : `${title}\n\n${empty}`, rows.length ? animeKeyboard(rows, back, { prefix: data, page }) : backHome());
      await ctx.answerCallbackQuery();
    });
  listScreen("catalog", "🎬 <b>Anime katalogi</b>\n\nAnime tanlang:", () => q.getAnimes());
  listScreen("new", "🆕 <b>Yangi qo'shilgan animelar</b>", async () => (await q.getAnimes("new")).slice(0, 20));
  listScreen("popular", "🔥 <b>Mashhur animelar</b>", () => q.popularAnimes());
  listScreen("favorites", "❤️ <b>Sevimlilar</b>", (ctx) => q.favoriteAnimes(ctx.from.id), "home", "Anime sahifasidagi «❤️ Sevimliga» tugmasi bilan qo'shing.");
  listScreen("following", "🔔 <b>Kuzatayotgan animelar</b>", (ctx) => q.followedAnimes(ctx.from.id), "home", "Anime sahifasidagi «🔔 Kuzatish» tugmasini bosing — yangi qism chiqsa xabar beramiz.");

  // So'nggi qismlar: yangi qismi chiqqan animelar (har biridan eng oxirgi qism)
  bot.callbackQuery("latest", async (ctx) => {
    const rows = await q.latestEpisodes(20);
    const kb = new InlineKeyboard();
    for (const r of rows) kb.text(`▶️ ${r.anime_title} — ${epLabel(r)}`, `episode:${r.id}`).row();
    kb.text("⬅️ Bosh menyu", "home");
    await edit(ctx, rows.length ? "📺 <b>So'nggi qo'shilgan qismlar</b>" : "📺 Hali qism qo'shilmagan.", kb);
    await ctx.answerCallbackQuery();
  });

  bot.callbackQuery("random", async (ctx) => {
    const id = await q.randomAnime();
    if (!id) return ctx.answerCallbackQuery({ text: "Hali anime yo'q.", show_alert: true });
    await ctx.answerCallbackQuery({ text: "🎲 Mana sizga tasodifiy anime!" });
    await showAnime(ctx, id, false);
  });

  bot.callbackQuery("genres", async (ctx) => {
    const kb = new InlineKeyboard();
    const list = await q.genres();
    list.slice(0, 90).forEach((g, i) => { kb.text(`🎭 ${g}`, `genre:${i}`); if (i % 2) kb.row(); }); // indeks: callback_data 64 baytdan oshmasin
    kb.row().text("⬅️ Bosh menyu", "home");
    await edit(ctx, list.length ? "🎭 <b>Janrlar</b>" : "🎭 Janrlar hali yo'q.", kb);
    await ctx.answerCallbackQuery();
  });

  bot.callbackQuery(/^genre:(\d+)(?::(\d+))?$/, async (ctx) => {
    const g = (await q.genres())[Number(ctx.match[1])];
    if (!g) return ctx.answerCallbackQuery({ text: "Janr topilmadi.", show_alert: true });
    const rows = await q.animesByGenre(g);
    await edit(ctx, `🎭 <b>${esc(g)}</b>`, rows.length ? animeKeyboard(rows, "genres", { prefix: `genre:${ctx.match[1]}`, page: Number(ctx.match[2] || 1) }) : backHome());
    await ctx.answerCallbackQuery();
  });

  bot.callbackQuery("years", async (ctx) => {
    const kb = new InlineKeyboard();
    const list = await q.years();
    list.slice(0, 90).forEach((y, i) => { kb.text(`📅 ${y}`, `year:${y}`); if (i % 3 === 2) kb.row(); });
    kb.row().text("⬅️ Bosh menyu", "home");
    await edit(ctx, list.length ? "📅 <b>Yil bo'yicha</b>" : "📅 Yil ko'rsatilgan anime hali yo'q.", kb);
    await ctx.answerCallbackQuery();
  });

  bot.callbackQuery(/^year:(\d{1,4})(?::(\d+))?$/, async (ctx) => {
    const y = Number(ctx.match[1]);
    const rows = await q.animesByYear(y);
    await edit(ctx, `📅 <b>${y}-yil</b>`, rows.length ? animeKeyboard(rows, "years", { prefix: `year:${y}`, page: Number(ctx.match[2] || 1) }) : backHome());
    await ctx.answerCallbackQuery();
  });

  bot.callbackQuery("search", async (ctx) => {
    await setState(ctx.from.id, "search");
    const kb = new InlineKeyboard().text("🎭 Janr bo'yicha", "genres").text("📅 Yil bo'yicha", "years").row().text("⬅️ Bosh menyu", "home");
    await edit(ctx, "🔎 Anime nomini yozing (kirill yoki lotinda).\n\n<i>Janr yoki yil qo'shsangiz ham bo'ladi, masalan: <code>naruto 2007</code>, <code>action 2020</code></i>", kb);
    await ctx.answerCallbackQuery();
  });

  bot.callbackQuery("continue", async (ctx) => {
    const rows = await q.getProgress(ctx.from.id);
    if (!rows.length) {
      await edit(ctx, "📚 Hali ko'rilgan qism yo'q.", backHome());
      return ctx.answerCallbackQuery();
    }
    const kb = new InlineKeyboard();
    for (const r of rows.slice(0, 30)) kb.text(`▶️ ${r.title} — S${pad(r.season)} E${pad(r.episode)}`, `anime:${r.anime_id}`).row();
    kb.text("⬅️ Bosh menyu", "home");
    await edit(ctx, "📚 <b>Davom ettirish</b>\n\nAnimeni tanlang, keyingi qismdan davom etasiz:", kb);
    await ctx.answerCallbackQuery();
  });

  bot.callbackQuery("invite", async (ctx) => {
    const n = await q.referralCount(ctx.from.id);
    const link = deepLink(`ref_${ctx.from.id}`);
    const share = `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent("Anime'larni o'zbek tilida ko'ramiz! 🎬")}`;
    const kb = new InlineKeyboard().url("📤 Havolani ulashish", share).row().text("⬅️ Bosh menyu", "home");
    await edit(ctx, `👥 <b>Do'stlarni taklif qiling</b>\n\nSizning havolangiz:\n<code>${link}</code>\n\n✅ Siz taklif qilganlar: <b>${n}</b>`, kb);
    await ctx.answerCallbackQuery();
  });

  bot.callbackQuery(/^anime:(\d+)$/, (ctx) => showAnime(ctx, Number(ctx.match[1])));

  bot.callbackQuery(/^eps:(\d+)(?::(\d+))?$/, async (ctx) => {
    const aid = Number(ctx.match[1]);
    const rows = await q.getEpisodes(aid);
    await edit(ctx, rows.length ? "📺 <b>Qismlar</b>\n\nKerakli qismni tanlang:" : "📺 Hali qism qo'shilmagan.",
      rows.length ? episodeKeyboard(aid, rows, Number(ctx.match[2] || 1)) : backToAnime(aid));
    await ctx.answerCallbackQuery();
  });

  bot.callbackQuery(/^fav:(\d+)$/, async (ctx) => {
    const aid = Number(ctx.match[1]);
    const added = await q.toggleFavorite(ctx.from.id, aid);
    await ctx.answerCallbackQuery({ text: added ? "❤️ Sevimliga qo'shildi" : "💔 Sevimlilardan olib tashlandi" });
    await showAnime(ctx, aid, false);
  });

  bot.callbackQuery(/^notify:(\d+)$/, async (ctx) => {
    const aid = Number(ctx.match[1]);
    const added = await q.toggleNotify(ctx.from.id, aid);
    await ctx.answerCallbackQuery({ text: added ? "🔔 Yangi qism chiqsa xabar beramiz" : "🔕 Kuzatuv o'chirildi" });
    await showAnime(ctx, aid, false);
  });

  bot.callbackQuery(/^rate:(\d+)$/, async (ctx) => {
    const aid = Number(ctx.match[1]);
    const kb = new InlineKeyboard();
    for (let i = 1; i <= 5; i++) kb.text(`${i} ⭐`, `rating:${aid}:${i}`);
    kb.row().text("⬅️ Anime", `anime:${aid}`);
    await edit(ctx, "⭐ <b>Bahoni tanlang</b>", kb);
    await ctx.answerCallbackQuery();
  });

  bot.callbackQuery(/^rating:(\d+):([1-5])$/, async (ctx) => {
    const aid = Number(ctx.match[1]);
    await q.rateAnime(ctx.from.id, aid, Number(ctx.match[2]));
    await ctx.answerCallbackQuery({ text: "✅ Bahoyingiz saqlandi" });
    await showAnime(ctx, aid, false);
  });

  bot.callbackQuery(/^episode:(\d+)$/, async (ctx) => {
    const r = await sendEpisode(ctx, Number(ctx.match[1]));
    // Oldingi/Keyingi bosilganda eski videodagi tugmalarni olib tashlaymiz (video o'zi qoladi)
    if (r.ok && ctx.callbackQuery.message?.video) { try { await ctx.editMessageReplyMarkup(); } catch { /* ignore */ } }
    await ctx.answerCallbackQuery(r.ok ? undefined : { text: r.text, show_alert: true });
  });

  bot.callbackQuery("suggest", async (ctx) => {
    await setState(ctx.from.id, "suggest");
    await edit(ctx, "💬 Taklifingizni yozing (qaysi animeni dublyaj qilishimizni xohlaysiz?):", backHome());
    await ctx.answerCallbackQuery();
  });

  // Qidiruv natija bermaganda: bitta bosish bilan adminlarga taklif
  bot.callbackQuery("suggest_q", async (ctx) => {
    const s = lastSearch.get(ctx.from.id);
    if (!s) return ctx.answerCallbackQuery({ text: "Qaytadan qidiring yoki «💬 Taklif» orqali yozing.", show_alert: true });
    lastSearch.delete(ctx.from.id);
    await sendSuggestion(ctx, `🔎 Qidirdi, topilmadi: <b>${esc(s)}</b>`);
    await ctx.answerCallbackQuery({ text: "✅ Taklif adminlarga yuborildi. Rahmat!", show_alert: true });
    await edit(ctx, "✅ Taklifingiz yuborildi. Anime qo'shilsa, kanalda e'lon qilamiz.", mainMenu());
  });

  bot.callbackQuery("about", async (ctx) => {
    await edit(ctx, "🎙️ <b>ANIQUE DUBBING</b>\n\nAnime loyihalarini o'zbek tilida dublyaj qilish uchun yaratilgan loyiha.\n\n🎧 Sifatli ovoz\n🎬 Anime katalogi\n📺 Qismlar\n❤️ Sevimlilar\n🔔 Yangi qismlar\n⭐ Reyting\n\n© Anique Dubbing", backHome());
    await ctx.answerCallbackQuery();
  });

  // ---------- Holat qadamlari ----------
  steps.search = async (ctx) => {
    const s = txt(ctx);
    if (!s) return ctx.reply("❌ Anime nomini matn ko'rinishida yozing.");
    if (s.length > 100) return ctx.reply("❌ Juda uzun. Qisqaroq yozing.");
    await clearState(ctx.from.id);
    const rows = await q.searchAnimes(s);
    if (rows.length) {
      lastSearch.delete(ctx.from.id);
      return ctx.reply(`🔎 <b>${esc(s)}</b> bo'yicha natijalar (${rows.length}):`, {
        reply_markup: animeKeyboard(rows, "home", null, (kb) => kb.text("🔎 Yana qidirish", "search").row()),
      });
    }
    if (lastSearch.size > 5000) lastSearch.clear();
    lastSearch.set(ctx.from.id, s);
    const kb = new InlineKeyboard()
      .text("📝 Shu animeni so'rash", "suggest_q").row()
      .text("🔎 Qayta qidirish", "search").text("🎭 Janrlar", "genres").row()
      .text("⬅️ Bosh menyu", "home");
    await ctx.reply(`😔 <b>${esc(s)}</b> topilmadi.\n\nBoshqacha yozib ko'ring yoki adminlarga shu animeni qo'shishni so'rang:`, { reply_markup: kb });
  };

  steps.suggest = async (ctx) => {
    const s = txt(ctx);
    if (!s) return ctx.reply("❌ Taklifni matn ko'rinishida yozing.");
    await clearState(ctx.from.id);
    await sendSuggestion(ctx, `📩 ${esc(s)}`);
    await ctx.reply("✅ Taklifingiz adminlarga yuborildi.", { reply_markup: mainMenu() });
  };
}

async function sendSuggestion(ctx, body) {
  const name = [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(" ");
  const user = ctx.from.username ? ` (@${esc(ctx.from.username)})` : "";
  for (const aid of allAdminIds()) {
    try { await ctx.api.sendMessage(aid, `💬 <b>Yangi taklif</b>\n\n👤 ${esc(name)}${user}\n🆔 <code>${ctx.from.id}</code>\n${body}`); }
    catch (e) { if (e?.error_code !== 403) reportError("taklif yuborish", e); }
  }
}
