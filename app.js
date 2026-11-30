// Botni yig'ish: middleware'lar, handlerlar, xato ushlagich. Ishga tushirish bot.js da.
import { BotError } from "grammy";
import { sequentialize } from "@grammyjs/runner";
import { TZ_OFFSET, RATE_LIMIT } from "./config.js";
import { bot, isAdmin, isSuperAdmin, getState, clearState, steps, reportError, loadShared } from "./core.js";
import * as q from "./db.js";
import { localDay, errText } from "./util.js";
import { missingChannels, SUB_TEXT, subKeyboard } from "./ui.js";
import { registerUser } from "./user.js";
import { registerAdmin, USER_STEPS, SUPER_STEPS } from "./admin.js";

async function onError(err) {
  const ctx = err.ctx;
  const who = ctx?.from ? `👤 <code>${ctx.from.id}</code>` : "";
  const what = ctx?.callbackQuery?.data ? `🔘 <code>${ctx.callbackQuery.data}</code>` : ctx?.msg?.text ? `💬 <code>${ctx.msg.text.slice(0, 80)}</code>` : "";
  reportError("handler", err.error ?? err, [who, what, ctx?.update ? `#${ctx.update.update_id}` : ""].filter(Boolean).join("  "));
  try {
    if (ctx?.callbackQuery) await ctx.answerCallbackQuery({ text: "❌ Xatolik yuz berdi. Qaytadan urinib ko'ring.", show_alert: true });
    else if (ctx?.chat?.type === "private") await ctx.reply("❌ Xatolik yuz berdi. Qaytadan urinib ko'ring yoki /start.");
  } catch { /* ignore */ }
}

export async function setup() {
  await loadShared();
  await bot.init(); // bot.botInfo.username havolalar uchun kerak

  // 0) Xato ushlagich: polling'da ham, webhook'da ham ishlaydi (webhookCallback bot.catch ni chaqirmaydi)
  bot.use(async (ctx, next) => {
    try { await next(); } catch (e) { await onError(new BotError(e, ctx)); }
  });

  // 1) Bir chatdagi yangilanishlar navbat bilan (ko'p video yuklashda tartib buzilmasin); turli chatlar parallel
  bot.use(sequentialize((ctx) => String(ctx.chat?.id ?? ctx.from?.id ?? "")));

  // 2) Spamdan himoya: oddiy foydalanuvchi 10 soniyada RATE_LIMIT (standart 20) tadan ortiq so'rov yubora olmaydi
  const hits = new Map();
  bot.use(async (ctx, next) => {
    const uid = ctx.from?.id;
    if (!uid || isAdmin(uid)) return next();
    const now = Date.now();
    const h = hits.get(uid);
    if (!h || now - h.start > 10_000) hits.set(uid, { start: now, n: 1 });
    else if (++h.n > RATE_LIMIT) {
      if (h.n === RATE_LIMIT + 1 && ctx.chat?.type === "private") await ctx.reply("⏳ Juda tez! Bir oz kuting.").catch(() => {});
      if (ctx.callbackQuery) await ctx.answerCallbackQuery().catch(() => {});
      return;
    }
    if (hits.size > 20_000) for (const [k, v] of hits) if (now - v.start > 10_000) hits.delete(k);
    return next();
  });

  // 3) Foydalanuvchi botni bloklasa / qayta ishga tushirsa (Telegram o'zi xabar beradi)
  bot.on("my_chat_member", async (ctx) => {
    if (ctx.chat.type !== "private") return;
    const status = ctx.myChatMember.new_chat_member.status;
    await q.setBlocked(ctx.from.id, status === "kicked");
  });

  // 4) Kunlik faollik (har foydalanuvchi uchun kuniga bitta yozuv)
  const touched = new Set();
  let touchedDay = "";
  bot.use(async (ctx, next) => {
    const uid = ctx.from?.id;
    if (uid && ctx.chat?.type === "private") {
      const day = localDay(TZ_OFFSET);
      if (day !== touchedDay) { touched.clear(); touchedDay = day; }
      if (!touched.has(uid)) {
        touched.add(uid);
        q.touchUser(uid, day).catch((e) => { touched.delete(uid); console.error("touchUser:", errText(e)); });
      }
    }
    return next();
  });

  // 5) Majburiy obuna: har bir xabar va tugmada (/start va "Tekshirish" o'zi tekshiradi, adminlar o'tadi)
  bot.use(async (ctx, next) => {
    if (!ctx.from || ctx.chat?.type !== "private" || !(ctx.message || ctx.callbackQuery)) return next();
    if (isAdmin(ctx.from.id)) return next();
    if (ctx.msg?.text?.startsWith("/start") || ctx.callbackQuery?.data === "checksub") return next();
    const missing = await missingChannels(ctx.api, ctx.from.id);
    if (!missing.length) return next();
    if (ctx.callbackQuery) await ctx.answerCallbackQuery({ text: "🔒 Avval kanalga obuna bo'ling.", show_alert: true }).catch(() => {});
    await ctx.reply(SUB_TEXT, { reply_markup: subKeyboard(missing) });
  });

  // Kanallar va guruhlardagi xabarlarga javob bermaymiz (bot faqat shaxsiy chatda ishlaydi)
  bot.use((ctx, next) => (ctx.chat && ctx.chat.type !== "private" ? undefined : next()));

  // Buyruqlar va tugmalar (holat handleridan oldin turishi shart)
  registerAdmin();
  registerUser();

  // Holatga bog'liq xabarlar (admin jarayonlari, qidiruv, taklif)
  bot.on("message", async (ctx, next) => {
    const st = getState(ctx.from.id);
    if (!st) return next();
    const handler = steps[st.step];
    if (!handler) { await clearState(ctx.from.id); return next(); }
    if (!USER_STEPS.has(st.step) && !isAdmin(ctx.from.id)) { await clearState(ctx.from.id); return; }
    if (SUPER_STEPS.has(st.step) && !isSuperAdmin(ctx.from.id)) { await clearState(ctx.from.id); return; }
    await handler(ctx, st);
  });

  // Holatsiz oddiy matn: qidiruv sifatida qabul qilamiz (foydalanuvchi "Qidirish"ni bosmasdan nom yozsa)
  bot.on("message:text", async (ctx) => {
    if (ctx.msg.text.startsWith("/")) return ctx.reply("Noma'lum buyruq. /start ni bosing.");
    await steps.search(ctx);
  });

  bot.catch(onError); // zaxira: runner o'zi ham shu handlerni chaqiradi

  return bot;
}
