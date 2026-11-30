import http from "node:http";
import { Bot, InlineKeyboard, webhookCallback } from "grammy";
import { BOT_TOKEN, ADMIN_IDS, REQUIRED_CHANNEL, POST_CHANNEL, CHANNEL_URL, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, PORT } from "./config.js";
import { run, sequentialize } from '@grammyjs/runner';
import { parseSearch } from './search.js';
import { installFeatures, archiveVideo, protectContent, alertError, startScheduler } from './features.js';
import * as q from "./db.js";

if (!BOT_TOKEN) { console.error("BOT_TOKEN ko'rsatilmagan."); process.exit(1); }
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) { console.error("SUPABASE_URL va SUPABASE_SERVICE_ROLE_KEY ko'rsatilmagan."); process.exit(1); }

await q.initDb();

const bot = new Bot(BOT_TOKEN);
bot.use(sequentialize(ctx => ctx.from ? String(ctx.from.id) : undefined));
const incoming = new Map();
bot.use(async (ctx,next) => {
  if (!ctx.from || !ctx.message && !ctx.callbackQuery) return next();
  const now=Date.now(), key=ctx.from.id, old=incoming.get(key);
  const entry=old && now-old.start<1000 ? old : {start:now,n:0};
  incoming.set(key,entry);
  if(incoming.size>10000) for(const [id,v] of incoming) if(now-v.start>60000) incoming.delete(id);
  if(++entry.n>8){if(ctx.callbackQuery)await ctx.answerCallbackQuery({text:'Biroz sekinroq.'});return;}
  return next();
});
let sendQueue=Promise.resolve();
bot.api.config.use(async(prev,method,payload,signal)=>{
  const isSend=/^(send|copy|forward)/.test(method);
  if(isSend){const turn=sendQueue.then(()=>new Promise(r=>setTimeout(r,55)));sendQueue=turn.catch(()=>{});await turn;}
  for(let attempt=0;;attempt++){
    try{
      const result=await prev(method,payload,signal);
      if(!result.ok && result.error_code===429 && attempt<3){await new Promise(r=>setTimeout(r,(result.parameters?.retry_after||1)*1000+100));continue;}
      if(!result.ok && result.error_code===403 && Number(payload.chat_id)>0) await q.supabase.from('users').update({blocked:true}).eq('user_id',payload.chat_id);
      return result;
    }catch(e){throw e;}
  }
});

// Barcha xabarlarda HTML formatlash (<b>, <code>) ishlashi uchun
const HTML_METHODS = new Set(["sendMessage", "editMessageText", "sendPhoto", "sendVideo", "editMessageCaption"]);
bot.api.config.use((prev, method, payload, signal) => {
  if (HTML_METHODS.has(method) && payload.parse_mode === undefined) payload = { ...payload, parse_mode: "HTML" };
  return prev(method, payload, signal);
});

await bot.init(); // bot.botInfo.username kanal postidagi havolalar uchun kerak

// Avto-post yoqilganmi (admin paneldan almashtiriladi, bazada saqlanadi; standart: yoqiq)
let autoPost = (await q.getFlag("autopost").catch(() => null)) ?? true;

// ---------- Yordamchi funksiyalar ----------
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const pad = (n) => String(n).padStart(2, "0");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isAdmin = (id) => ADMIN_IDS.has(id);
const txt = (ctx) => (ctx.msg?.text || "").trim();
const errText = (e) => String(e?.description || e?.message || e);
const background = (fn) => fn().catch((e) => alertError(bot.api, e));

// Foydalanuvchi holati (FSM o'rniga): userId -> { step, data }
const states = new Map();
const setState = (uid, step, data = {}) => states.set(uid, { step, data });

const listText = (head, rows) => {
  let t = head + "\n\n";
  for (const r of rows) {
    const line = `<code>${r.id}</code> — ${esc(r.title)}\n`;
    if (t.length + line.length > 3900) { t += "…\n\n<i>Ro'yxat uzun: anime nomini yozib ham topishingiz mumkin.</i>"; break; }
    t += line;
  }
  return t;
};

// Matnli xabarni tahrirlaydi; rasm/video xabar bo'lsa yangisini yuborib eskisini o'chiradi
async function edit(ctx, text, kb) {
  const msg = ctx.callbackQuery?.message;
  if (!msg || !msg.text) {
    await ctx.reply(text, { reply_markup: kb });
    if (!msg?.video) { try { await ctx.deleteMessage(); } catch { /* ignore */ } } // ko'rilgan videoni o'chirmaymiz
    return;
  }
  try {
    await ctx.editMessageText(text, { reply_markup: kb });
  } catch (e) {
    if (!errText(e).includes("message is not modified")) throw e;
  }
}

const requiredChannels = process.env.REQUIRED_CHANNELS
  ? JSON.parse(process.env.REQUIRED_CHANNELS)
  : REQUIRED_CHANNEL ? [{id:REQUIRED_CHANNEL,url:CHANNEL_URL}] : [];
if (!Array.isArray(requiredChannels) || requiredChannels.some(c=>!c.id || !/^https:\/\/t\.me\//.test(c.url||''))) throw new Error('REQUIRED_CHANNELS: [{"id":"@kanal","url":"https://t.me/kanal"}]');
const subCache=new Map();
async function subscribed(ctx,uid){
  if(isAdmin(uid)||!requiredChannels.length)return true;
  if((subCache.get(uid)||0)>Date.now())return true;
  try{
    for(const c of requiredChannels){
      const m=await ctx.api.getChatMember(c.id,uid);
      if(!['member','administrator','creator'].includes(m.status)&&!(m.status==='restricted'&&m.is_member))return false;
    }
    if(subCache.size>5000)subCache.clear();subCache.set(uid,Date.now()+60000);return true;
  }catch(e){await alertError(bot.api,e);return false;}
}
const SUB_TEXT="🔒 Botdan foydalanish uchun barcha kanallarga obuna bo‘ling.";
const subKeyboard=()=>{
  const kb=new InlineKeyboard();for(const [i,c] of requiredChannels.entries())kb.url(`📢 Kanal ${i+1}`,c.url).row();return kb.text('✅ Tekshirish','checksub');
};

// Har bir xabar va tugma bosilganda obunani tekshiradi (/start va "Tekshirish" tugmasi o'zi tekshiradi, adminlar o'tadi)
bot.use(async (ctx, next) => {
  if (ctx.myChatMember) return next();
  if (!requiredChannels.length || !ctx.from || ctx.chat?.type !== "private") return next();
  if (isAdmin(ctx.from.id)) return next();
  if (ctx.msg?.text?.startsWith("/start") || ctx.callbackQuery?.data === "checksub") return next();
  if (await subscribed(ctx, ctx.from.id)) return next();
  if (ctx.callbackQuery) await ctx.answerCallbackQuery({ text: "🔒 Avval kanalga obuna bo'ling.", show_alert: true }).catch(() => {});
  await ctx.reply(SUB_TEXT, { reply_markup: subKeyboard() });
});

// ---------- Kanalga avtomatik post ----------
const clip = (s, n) => (s.length <= n ? s : s.slice(0, n - 1) + "…");
const deepLink = (payload) => `https://t.me/${bot.botInfo.username}?start=${payload}`;

async function postToChannel({ text, poster, button, url }) {
  if (!POST_CHANNEL) return { ok: false, error: "POST_CHANNEL sozlanmagan" };
  const reply_markup = new InlineKeyboard().url(button, url);
  const send = async (fn) => {
    try { return await fn(); }
    catch (e) {
      if (e?.error_code !== 429) throw e;
      await sleep((e.parameters?.retry_after ?? 1) * 1000 + 200);
      return fn();
    }
  };
  try {
    if (poster) {
      try { await send(() => bot.api.sendPhoto(POST_CHANNEL, poster, { caption: text, reply_markup })); return { ok: true }; }
      catch (e) { console.error("Kanalga rasm bilan yuborilmadi, matn yuboriladi:", errText(e)); }
    }
    await send(() => bot.api.sendMessage(POST_CHANNEL, text, { reply_markup }));
    return { ok: true };
  } catch (e) {
    console.error("Kanalga post yuborilmadi (bot kanalda admin va post huquqi bormi?):", errText(e));
    return { ok: false, error: errText(e) };
  }
}

function animePostText(a) {
  let t = `🎬 <b>${esc(a.title)}</b>\n\n`;
  if (a.genre) t += `🎭 Janr: <b>${esc(a.genre)}</b>\n`;
  if (a.year) t += `📅 Yil: <b>${a.year}</b>\n`;
  if (a.status) t += `📌 Holat: <b>${esc(a.status)}</b>\n`;
  if (a.description) t += `\n📝 ${esc(clip(a.description, 600))}\n`; // rasm izohi 1024 belgigacha
  return t + "\n🎙️ Anique Dubbing";
}

const postAnime = (a) => postToChannel({
  text: animePostText(a), poster: a.poster_file_id,
  button: "▶️ Botda ko'rish", url: deepLink(`anime_${a.id}`),
});
const postEpisode = (a, ep) => postToChannel({
  text: `🔔 <b>Yangi qism chiqdi!</b>\n\n🎬 <b>${esc(a.title)}</b>\n📺 S${pad(ep.season)} • E${pad(ep.episode)}${ep.title ? ` — ${esc(ep.title)}` : ""}\n\n🎙️ Anique Dubbing`,
  poster: a.poster_file_id, button: "▶️ Ko'rish", url: deepLink(`ep_${ep.id}`),
});

// Admin javobiga qo'shiladigan holat satri (kanal sozlanmagan bo'lsa bo'sh)
async function autoPostNote(send) {
  if (!POST_CHANNEL) return "";
  if (!autoPost) return "\n📢 Avto-post o'chiq, kanalga joylanmadi";
  const r = await send();
  return r.ok ? "\n📢 Kanalga joylandi" : `\n⚠️ Kanalga joylanmadi: ${esc(r.error)}`;
}

// ---------- Klaviaturalar ----------
// Telegram bitta klaviaturada 100 tadan ortiq tugmaga ruxsat bermaydi, shuning uchun ro'yxatlar sahifalanadi.
// pg = { prefix, page }: tugmalar `${prefix}:${sahifa}` ni yuboradi. pg berilmasa hammasi bitta sahifada (qidiruv: eng ko'pi 40 ta).
const PAGE_SIZE = 10;
function animeKeyboard(rows, back = "home", pg = null) {
  const kb = new InlineKeyboard();
  const pages = pg ? Math.max(1, Math.ceil(rows.length / PAGE_SIZE)) : 1;
  const page = pg ? Math.min(Math.max(pg.page, 1), pages) : 1;
  const list = pg ? rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE) : rows;
  for (const r of list) kb.text(`🎬 ${r.title}`, `anime:${r.id}`).row();
  if (pages > 1) {
    if (page > 1) kb.text("⬅️", `${pg.prefix}:${page - 1}`);
    kb.text(`${page}/${pages}`, "noop");
    if (page < pages) kb.text("➡️", `${pg.prefix}:${page + 1}`);
    kb.row();
  }
  return kb.text("⬅️ Orqaga", back);
}
const mainMenu = () => new InlineKeyboard()
  .text("🎬 Anime", "catalog").text("🔥 Mashhur", "popular").row()
  .text("🆕 Yangi", "new").text("🎭 Janrlar", "genres").row()
  .text("🔎 Qidirish", "search").text("❤️ Sevimlilar", "favorites").row()
  .text("📚 Davom ettirish", "continue").text("🔔 Kuzatuvlar", "following").row()
  .url("📢 Yangiliklar", CHANNEL_URL || "https://t.me/").text("💬 Taklif", "suggest").row()
  .text("🎲 Tasodifiy", "random").text("🆕 So‘nggi qismlar", "latest").row()
  .text("👥 Do‘st taklif qilish", "referral").text("ℹ️ Biz haqimizda", "about");
const adminMenu = () => new InlineKeyboard()
  .text("➕ Anime", "admin:add_anime").text("➕ Qism", "admin:add_episode").row()
  .text("✏️ Anime tahrirlash", "admin:edit_anime").text("🗑 O'chirish", "admin:delete_anime").row()
  .text("📊 Statistika", "admin:stats").text("📣 Broadcast", "admin:broadcast").row()
  .text("📢 Kanalga post", "admin:post_anime")
  .text(autoPost ? "🟢 Avto-post: yoqiq" : "🔴 Avto-post: o'chiq", "admin:toggle_autopost").row()
  .text("✏️ Qism", "v3:epedit").text("🗑 Qism", "v3:epdelete").row()
  .text("📚 Ko‘p video", "v3:bulk").text("👮 Adminlar", "v3:admins").row()
  .text("🗓 Rejalashtirish", "v3:schedule").text("📊 Faollik", "v3:stats").row()
  .text("📦 Eksport", "v3:export").text("🗄 Arxivga ko‘chirish", "v3:archive").row()
  .text("⬅️ Bosh menyu", "home");
const backHome = () => new InlineKeyboard().text("⬅️ Bosh menyu", "home");
const backToAnime = (aid) => new InlineKeyboard().text("⬅️ Anime", `anime:${aid}`);

function episodeKeyboard(aid, rows, page = 1) {
  const pages=Math.max(1,Math.ceil(rows.length/20));page=Math.min(pages,Math.max(1,page));
  const kb = new InlineKeyboard();
  for (const e of rows.slice((page-1)*20,page*20)) {
    kb.text(`▶️ S${pad(e.season)} • E${pad(e.episode)}${e.title ? ` — ${e.title}` : ""}`, `episode:${e.id}`).row();
  }
  if(page>1)kb.text("⬅️",`eps:${aid}:${page-1}`);
  if(page<pages)kb.text("➡️",`eps:${aid}:${page+1}`);kb.row();
  return kb.text("⬅️ Anime", `anime:${aid}`);
}
// Video ostidagi tugmalar: oldingi / keyingi qism (fasllar bo'ylab ham), qismlar ro'yxati, anime sahifasi
function episodeNav(eps, ep) {
  const i = eps.findIndex((e) => e.id === ep.id);
  const kb = new InlineKeyboard();
  let any = false;
  if (i > 0) { kb.text("◀️ Oldingi", `episode:${eps[i - 1].id}`); any = true; }
  if (i >= 0 && i < eps.length - 1) { kb.text("Keyingi ▶️", `episode:${eps[i + 1].id}`); any = true; }
  if (any) kb.row();
  return kb.text("📺 Qismlar", `eps:${ep.anime_id}`).text("🎬 Anime", `anime:${ep.anime_id}`);
}
async function detailKeyboard(aid, uid) {
  const [favorite,notifying]=await Promise.all([q.isFavorite(uid,aid),q.isNotifying(uid,aid)]);
  const fav = favorite ? "💔 Sevimlidan olib tashlash" : "❤️ Sevimliga qo'shish";
  const nt = notifying ? "🔕 Kuzatuvni o'chirish" : "🔔 Yangi qismlarni kuzatish";
  return new InlineKeyboard()
    .text("▶️ Davom ettirish", `resume:${aid}`).row()
    .url("📤 Do‘stga ulashish", `https://t.me/share/url?url=${encodeURIComponent(deepLink(`anime_${aid}`))}`).row()
    .text("📺 Qismlar", `eps:${aid}`).row()
    .text(fav, `fav:${aid}`).text(nt, `notify:${aid}`).row()
    .text("⭐ Baholash", `rate:${aid}`).row()
    .text("⬅️ Bosh menyu", "home");
}

// ---------- Anime sahifasi ----------
async function showAnime(ctx, aid, answer = true) {
  const a = await q.getAnime(aid);
  if (!a) return ctx.callbackQuery ? ctx.answerCallbackQuery({ text: "Anime topilmadi.", show_alert: true }) : ctx.reply("❌ Anime topilmadi.");
  const [{avg,count},eps,kb]=await Promise.all([q.avgRating(aid),q.countEpisodes(aid),detailKeyboard(aid,ctx.from.id)]);
  let text = `🎬 <b>${esc(a.title)}</b>\n\n`;
  if (a.genre) text += `🎭 Janr: <b>${esc(a.genre)}</b>\n`;
  if (a.year) text += `📅 Yil: <b>${a.year}</b>\n`;
  if (a.status) text += `📌 Holat: <b>${esc(a.status)}</b>\n`;
  text += `📺 Qismlar: <b>${eps}</b>\n⭐ Reyting: <b>${avg || "—"}</b>${count ? ` (${count} ta baho)` : ""}\n\n`;
  const tail = "Kerakli bo'limni tanlang:";
  if (a.description) {
    const room = (a.poster_file_id ? 900 : 3800) - text.length - tail.length; // rasm izohi 1024 belgigacha
    const d = a.description.length <= room ? a.description : a.description.slice(0, Math.max(room, 0) - 1) + "…";
    text += `📝 ${esc(d)}\n\n`;
  }
  text += tail;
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
    } catch (e) { console.error("Poster yuborilmadi (file_id noto'g'ri bo'lishi mumkin):", errText(e)); }
  }
  if (!ctx.callbackQuery) return ctx.reply(text, { reply_markup: kb }); // /start havolasidan: foydalanuvchi xabarini o'chirmaymiz
  await edit(ctx, text, kb);
}

// Qismni yuboradi (tugma va kanal havolasi uchun umumiy)
async function sendEpisode(ctx, eid) {
  const ep = await q.getEpisode(eid);
  if (!ep) return { ok: false, text: "Qism topilmadi." };

  const caption = `🎬 <b>${esc(ep.anime_title)}</b>\n📺 S${pad(ep.season)} • E${pad(ep.episode)}${ep.title ? ` — ${esc(ep.title)}` : ""}\n\n🎙️ Anique Dubbing`;
  try {
    const reply_markup = episodeNav(await q.getEpisodes(ep.anime_id), ep);
    if(ep.archive_chat_id && ep.archive_message_id) await ctx.api.copyMessage(ctx.chat.id,ep.archive_chat_id,ep.archive_message_id,{caption,parse_mode:'HTML',reply_markup,protect_content:protectContent});
    else await ctx.replyWithVideo(ep.file_id, { caption, reply_markup,protect_content:protectContent });
    await Promise.all([
      q.saveProgress(ctx.from.id,ep.anime_id,ep.id),q.addStat('episode_views'),
      (async()=>q.check(await q.supabase.from('episode_views').insert({episode_id:ep.id,user_id:ctx.from.id})))()
    ]);
    return { ok: true };
  } catch (e) {
    await alertError(bot.api,e);
    return { ok: false, text: "❌ Videoni yuborib bo'lmadi. Admin bilan bog'laning." };
  }
}

await installFeatures(bot,states,{isAdmin,sendEpisode,showAnime,mainMenu});

// ---------- Buyruqlar (holat handlerlaridan oldin turishi shart) ----------
bot.command("id", (ctx) => ctx.reply(`🆔 Sizning Telegram ID: <code>${ctx.from.id}</code>`));

bot.command("admin", async (ctx) => {
  states.delete(ctx.from.id);
  if (!isAdmin(ctx.from.id)) return ctx.reply("⛔ Siz admin emassiz.");
  await ctx.reply("🛠 <b>ANIQUE DUBBING ADMIN PANEL</b>", { reply_markup: adminMenu() });
});

bot.command("cancel", async (ctx) => {
  states.delete(ctx.from.id);
  await ctx.reply("❌ Bekor qilindi.", { reply_markup: mainMenu() });
});

bot.command("start", async (ctx) => {
  states.delete(ctx.from.id);
  await q.addStat("starts");
  if (!(await subscribed(ctx, ctx.from.id))) {
    return ctx.reply(SUB_TEXT, { reply_markup: subKeyboard() });
  }
  // Kanal postidagi tugma: t.me/bot?start=anime_12 yoki ep_34
  const link = String(ctx.match || "").match(/^(anime|ep)_(\d+)$/);
  if (link) {
    const id = Number(link[2]);
    if (link[1] === "anime") return showAnime(ctx, id, false);
    const r = await sendEpisode(ctx, id);
    if (!r.ok) await ctx.reply(r.text);
    return;
  }
  await ctx.reply("🎙️ <b>ANIQUE DUBBING</b>\n\nAnime olamiga xush kelibsiz!\n\nKerakli bo'limni tanlang:", { reply_markup: mainMenu() });
});

// ---------- Foydalanuvchi tugmalari ----------
bot.callbackQuery("checksub", async (ctx) => {
  if (await subscribed(ctx, ctx.from.id)) {
    await edit(ctx, "✅ Obuna tasdiqlandi!", mainMenu());
    await ctx.answerCallbackQuery();
  } else {
    await ctx.answerCallbackQuery({ text: "❌ Hali obuna bo'lmagansiz.", show_alert: true });
  }
});

bot.callbackQuery("home", async (ctx) => {
  states.delete(ctx.from.id);
  await edit(ctx, "🎙️ <b>ANIQUE DUBBING</b>\n\nAsosiy menyu:", mainMenu());
  await ctx.answerCallbackQuery();
});

bot.callbackQuery("noop", (ctx) => ctx.answerCallbackQuery());

const listScreen = (data, title, getRows, back) =>
  bot.callbackQuery(new RegExp(`^${data}(?::(\\d+))?$`), async (ctx) => {
    const page = Number(ctx.match[1] || 1);
    const rows = await getRows(ctx);
    await edit(ctx, title, rows.length ? animeKeyboard(rows, back, { prefix: data, page }) : backHome());
    await ctx.answerCallbackQuery();
  });
listScreen("catalog", "🎬 <b>Anime katalogi</b>\n\nAnime tanlang:", () => q.getAnimes());
listScreen("new", "🆕 <b>Yangi qo'shilganlar</b>", async () => (await q.getAnimes("new")).slice(0, 20));
listScreen("popular", "🔥 <b>Mashhur animelar</b>", () => q.popularAnimes());
listScreen("favorites", "❤️ <b>Sevimlilar</b>", (ctx) => q.favoriteAnimes(ctx.from.id));
listScreen("following", "🔔 <b>Kuzatayotgan animelar</b>", (ctx) => q.followedAnimes(ctx.from.id));

bot.callbackQuery("genres", async (ctx) => {
  const kb = new InlineKeyboard();
  (await q.genres()).forEach((g, i) => kb.text(`🎭 ${g}`, `genre:${i}`).row()); // indeks: callback_data 64 baytdan oshmasligi uchun
  kb.text("⬅️ Bosh menyu", "home");
  await edit(ctx, "🎭 <b>Janrlar</b>", kb);
  await ctx.answerCallbackQuery();
});

bot.callbackQuery(/^genre:(\d+)(?::(\d+))?$/, async (ctx) => {
  const g = (await q.genres())[Number(ctx.match[1])];
  if (!g) return ctx.answerCallbackQuery({ text: "Janr topilmadi.", show_alert: true });
  const rows = await q.animesByGenre(g);
  await edit(ctx, `🎭 <b>${esc(g)}</b>`, rows.length ? animeKeyboard(rows, "genres", { prefix: `genre:${ctx.match[1]}`, page: Number(ctx.match[2] || 1) }) : backHome());
  await ctx.answerCallbackQuery();
});

bot.callbackQuery("search", async (ctx) => {
  setState(ctx.from.id, "search");
  await edit(ctx, "🔎 Nom | janr | yil yozing. Masalan: Naruto | Action | 2002. Faqat nom ham mumkin; bo‘sh filtr uchun - yozing.", backHome());
  await ctx.answerCallbackQuery();
});

bot.callbackQuery("continue", async (ctx) => {
  const rows = await q.getProgress(ctx.from.id);
  if (!rows.length) {
    await edit(ctx, "📚 Hali ko'rilgan qism yo'q.", backHome());
    return ctx.answerCallbackQuery();
  }
  const kb = new InlineKeyboard();
  for (const r of rows.slice(0,50)) kb.text(`▶️ ${r.title} — S${pad(r.season)} E${pad(r.episode)}`, `episode:${r.episode_id}`).row();
  kb.text("⬅️ Bosh menyu", "home");
  await edit(ctx, "📚 <b>Davom ettirish</b>", kb);
  await ctx.answerCallbackQuery();
});

bot.callbackQuery(/^anime:(\d+)$/, (ctx) => showAnime(ctx, Number(ctx.match[1])));

bot.callbackQuery(/^eps:(\d+)(?::(\d+))?$/, async (ctx) => {
  const aid = Number(ctx.match[1]);
  const rows = await q.getEpisodes(aid);
  await edit(ctx, "📺 <b>Qismlar</b>\n\nKerakli qismni tanlang:", rows.length ? episodeKeyboard(aid, rows, Number(ctx.match[2]||1)) : backToAnime(aid));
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
  await ctx.answerCallbackQuery({ text: added ? "🔔 Kuzatuv yoqildi" : "🔕 Kuzatuv o'chirildi" });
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
  setState(ctx.from.id, "suggest");
  await edit(ctx, "💬 Taklifingizni yozing:", backHome());
  await ctx.answerCallbackQuery();
});

bot.callbackQuery("about", async (ctx) => {
  await edit(ctx, "🎙️ <b>ANIQUE DUBBING</b>\n\nAnime loyihalarini o'zbek tilida dublyaj qilish uchun yaratilgan loyiha.\n\n🎧 Sifatli ovoz\n🎬 Anime katalogi\n📺 Qismlar\n❤️ Sevimlilar\n🔔 Yangi qismlar\n⭐ Reyting\n\n© Anique Dubbing", backHome());
  await ctx.answerCallbackQuery();
});

// ---------- Admin tugmalari ----------
async function guard(ctx) {
  if (isAdmin(ctx.from.id)) return true;
  await ctx.answerCallbackQuery({ text: "Ruxsat yo'q", show_alert: true });
  return false;
}
const adminAsk = (data, step, getPrompt) =>
  bot.callbackQuery(data, async (ctx) => {
    if (!(await guard(ctx))) return;
    const prompt = await getPrompt();
    if (!prompt) {
      await edit(ctx, "Avval anime qo'shing.", adminMenu());
      return ctx.answerCallbackQuery();
    }
    setState(ctx.from.id, step);
    await edit(ctx, prompt);
    await ctx.answerCallbackQuery();
  });
adminAsk("admin:add_anime", "aa_title", async () => "➕ Anime nomini yozing:");
adminAsk("admin:add_episode", "ae_aid", async () => { const r = await q.getAnimes(); return r.length ? listText("➕ Anime ID yoki nomini yuboring:", r) : null; });
adminAsk("admin:delete_anime", "del", async () => listText("🗑 Anime ID yoki nomini yuboring:", await q.getAnimes()));
adminAsk("admin:edit_anime", "ed_aid", async () => listText("✏️ Tahrirlanadigan anime ID yoki nomini yuboring:", await q.getAnimes()));
adminAsk("admin:post_anime", "post_aid", async () => { const r = await q.getAnimes(); return r.length ? listText("📢 Kanalga joylanadigan anime ID yoki nomini yuboring:", r) : null; });
adminAsk("admin:broadcast", "broadcast", async () => "📣 Barcha foydalanuvchilarga yuboriladigan xabarni yozing (matn, rasm yoki video):");

bot.callbackQuery("admin:toggle_autopost", async (ctx) => {
  if (!(await guard(ctx))) return;
  autoPost = !autoPost;
  await q.setFlag("autopost", autoPost);
  await edit(ctx, "🛠 <b>ANIQUE DUBBING ADMIN PANEL</b>", adminMenu());
  await ctx.answerCallbackQuery({ text: autoPost ? "🟢 Avto-post yoqildi" : "🔴 Avto-post o'chirildi" });
});

bot.callbackQuery("admin:stats", async (ctx) => {
  if (!(await guard(ctx))) return;
  const s = await q.getStats();
  await edit(ctx, `📊 <b>Statistika</b>\n\n👥 Foydalanuvchilar: <b>${s.users}</b>\n🎬 Anime: <b>${s.anime}</b>\n📺 Qismlar: <b>${s.episodes}</b>\n▶️ Ko'rishlar: <b>${s.views}</b>`, adminMenu());
  await ctx.answerCallbackQuery();
});

// ---------- Holatga bog'liq xabarlar (admin jarayonlari, qidiruv, taklif) ----------
const go = (st, step, patch = {}) => { st.step = step; Object.assign(st.data, patch); };
const YEAR_ASK = "📅 Yil (masalan: 2026, noma'lum bo'lsa 0):";
const parseYear = (s) => (/^\d{1,4}$/.test(s) && Number(s) <= 2100 ? Number(s) : null);
const parsePositive = (s) => (/^\d+$/.test(s) && Number(s) > 0 ? Number(s) : null);
const requireText = async (ctx, label = "Nomni") => {
  const t = txt(ctx);
  if (!t) await ctx.reply(`❌ ${label} matn bilan yozing.`);
  return t;
};

// Admin ID yoki nom yuboradi. Topilsa anime qaytadi; topilmasa/bir nechta bo'lsa javob yozib null qaytaradi.
async function pickAnime(ctx) {
  const t = txt(ctx);
  if (!t) { await ctx.reply("❌ ID yoki nomni matn bilan yozing."); return null; }
  const id = parsePositive(t);
  if (id !== null) {
    const a = Number.isSafeInteger(id) ? await q.getAnime(id) : null;
    if (!a) await ctx.reply("❌ Anime topilmadi.");
    return a ?? null;
  }
  const rows = await q.searchAnimes(t);
  const exact = rows.find((r) => r.title.toLowerCase() === t.toLowerCase());
  if (exact || rows.length === 1) return exact ?? rows[0];
  await ctx.reply(rows.length ? listText("🔎 Bir nechta topildi, ID sini yuboring:", rows) : "❌ Hech narsa topilmadi.");
  return null;
}

const steps = {
  async search(ctx) {
    const s = txt(ctx);
    if (!s) return ctx.reply("❌ Anime nomini matn ko'rinishida yozing.");
    states.delete(ctx.from.id);
    let filters; try{filters=parseSearch(s);}catch(e){return ctx.reply(e.message);}
    const rows = await q.searchAnimes(filters.query,filters.genre,filters.year);
    await ctx.reply(`🔎 <b>${esc(s)}</b> bo'yicha natijalar:`, { reply_markup: rows.length ? animeKeyboard(rows) : new InlineKeyboard().text("💬 Taklif yuborish", "suggest").text("⬅️ Menyu","home") });
  },
  async suggest(ctx) {
    const s = txt(ctx);
    if (!s) return ctx.reply("❌ Taklifni matn ko'rinishida yozing.");
    states.delete(ctx.from.id);
    const name = [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(" ");
    for (const aid of ADMIN_IDS) {
      try { await ctx.api.sendMessage(aid, `💬 <b>Yangi taklif</b>\n\n👤 ${esc(name)}\n🆔 <code>${ctx.from.id}</code>\n📩 ${esc(s)}`); } catch { /* ignore */ }
    }
    await ctx.reply("✅ Taklifingiz adminlarga yuborildi.", { reply_markup: mainMenu() });
  },

  // --- Anime qo'shish ---
  async aa_title(ctx, st) { const t = await requireText(ctx); if (!t) return; go(st, "aa_desc", { title: t }); await ctx.reply("📝 Tavsif (kerak bo'lmasa -):"); },
  async aa_desc(ctx, st) { const t = txt(ctx); go(st, "aa_genre", { description: t === "-" ? "" : t }); await ctx.reply("🎭 Janrlar (masalan: Action, Fantasy):"); },
  async aa_genre(ctx, st) { go(st, "aa_year", { genre: txt(ctx) }); await ctx.reply(YEAR_ASK); },
  async aa_year(ctx, st) {
    const y = parseYear(txt(ctx));
    if (y === null) return ctx.reply("❌ Yil 0 yoki to'g'ri raqam bo'lsin.");
    go(st, "aa_status", { year: y }); await ctx.reply("📌 Holat: Ongoing / Completed / Hiatus");
  },
  async aa_status(ctx, st) { go(st, "aa_poster", { status: txt(ctx) || "Ongoing" }); await ctx.reply("🖼 Poster rasmini yuboring. Kerak bo'lmasa <code>-</code> yuboring."); },
  async aa_poster(ctx, st) {
    const photo = ctx.msg.photo?.at(-1)?.file_id;
    if (!photo && txt(ctx) !== "-") return ctx.reply("❌ Rasm yuboring yoki - yuboring.");
    const d = st.data;
    const aid = await q.createAnime(d.title, d.description, photo || "", d.genre, d.year, d.status);
    states.delete(ctx.from.id);
    const a = { id: aid, title: d.title, description: d.description, poster_file_id: photo || "", genre: d.genre, year: d.year, status: d.status };
    const note = await autoPostNote(() => postAnime(a));
    await ctx.reply(`✅ Anime qo'shildi! ID: <code>${aid}</code>${note}`, { reply_markup: adminMenu() });
  },

  // --- Qism qo'shish ---
  async ae_aid(ctx, st) {
    const a = await pickAnime(ctx);
    if (!a) return;
    go(st, "ae_season", { anime_id: a.id }); await ctx.reply(`🎬 <b>${esc(a.title)}</b>\n\n📀 Fasl raqami:`);
  },
  async ae_season(ctx, st) {
    const n = parsePositive(txt(ctx));
    if (!n) return ctx.reply("❌ Musbat son.");
    go(st, "ae_ep", { season: n }); await ctx.reply("🎬 Qism raqami:");
  },
  async ae_ep(ctx, st) {
    const n = parsePositive(txt(ctx));
    if (!n) return ctx.reply("❌ Musbat son.");
    go(st, "ae_title", { episode: n }); await ctx.reply("📝 Qism nomi (- bo'lsa nomsiz):");
  },
  async ae_title(ctx, st) { const t = txt(ctx); go(st, "ae_file", { title: t === "-" ? "" : t }); await ctx.reply("🎥 Videoni yuboring:"); },
  async ae_file(ctx, st) {
    if (!ctx.msg.video) return ctx.reply("❌ Videoni Telegram video sifatida yuboring.");
    const d = {...st.data};
    const existing=(await q.getEpisodes(d.anime_id)).some(e=>e.season===d.season&&e.episode===d.episode);
    if(existing)return ctx.reply('❌ Bu fasl/qism mavjud. /cancel qilib boshqa raqam tanlang.');
    const archive=await archiveVideo(ctx);
    const eid = await q.createEpisode(d.anime_id, d.season, d.episode, d.title, ctx.msg.video.file_id,archive);
    if(!d.bulk)states.delete(ctx.from.id);
    const users = await q.notifyUsers(d.anime_id);
    const anime = await q.getAnime(d.anime_id);
    background(async () => {
      for (const uid of users) {
        try { await ctx.api.sendMessage(uid, `🔔 <b>Yangi qism chiqdi!</b>\n\n🎬 ${esc(anime.title)}\n📺 S${pad(d.season)} • E${pad(d.episode)}`, {reply_markup:new InlineKeyboard().url("▶️ Ko‘rish",deepLink(`ep_${eid}`))}); } catch(e) { if(e.error_code!==403)await alertError(bot.api,e); }
        await sleep(50);
      }
    });
    const note = await autoPostNote(() => postEpisode(anime, { id: eid, season: d.season, episode: d.episode, title: d.title }));
    if(d.bulk)st.data.episode++;
    await ctx.reply(`✅ Qism qo'shildi! ID: <code>${eid}</code>\n🔔 Kuzatuvchilarga xabar yuborilmoqda: ${users.length}${note}`, { reply_markup: adminMenu() });
  },

  // --- Mavjud animeni kanalga joylash (avto-post o'chiq bo'lsa ham ishlaydi) ---
  async post_aid(ctx) {
    const a = await pickAnime(ctx);
    if (!a) return;
    states.delete(ctx.from.id);
    const r = await postAnime(a);
    await ctx.reply(r.ok ? `📢 <b>${esc(a.title)}</b> kanalga joylandi.` : `⚠️ Kanalga joylanmadi: ${esc(r.error)}`, { reply_markup: adminMenu() });
  },

  // --- O'chirish ---
  async del(ctx) {
    const a = await pickAnime(ctx);
    if (!a) return;
    states.set(ctx.from.id,{step:'v3_confirm',data:{kind:'anime',id:a.id}});
    await ctx.reply(`🗑 <b>${esc(a.title)}</b> va barcha qismlari o‘chirilsinmi?`,{reply_markup:new InlineKeyboard().text('Ha, o‘chirish',`confirm:anime:${a.id}`).text('Bekor','home')});
  },

  // --- Tahrirlash ---
  async ed_aid(ctx, st) {
    const a = await pickAnime(ctx);
    if (!a) return;
    go(st, "ed_title", { anime_id: a.id, old: a }); await ctx.reply(`✏️ Yangi nom (${esc(a.title)}):`);
  },
  async ed_title(ctx, st) { const t = await requireText(ctx); if (!t) return; go(st, "ed_desc", { title: t }); await ctx.reply("📝 Yangi tavsif (- = bo'sh):"); },
  async ed_desc(ctx, st) { const t = txt(ctx); go(st, "ed_genre", { description: t === "-" ? "" : t }); await ctx.reply("🎭 Yangi janrlar:"); },
  async ed_genre(ctx, st) { go(st, "ed_year", { genre: txt(ctx) }); await ctx.reply("📅 Yangi yil (0 = noma'lum):"); },
  async ed_year(ctx, st) {
    const y = parseYear(txt(ctx));
    if (y === null) return ctx.reply("❌ Noto'g'ri yil.");
    go(st, "ed_status", { year: y }); await ctx.reply("📌 Yangi holat:");
  },
  async ed_status(ctx, st) {
    go(st, "ed_poster", { status: txt(ctx) || "Ongoing" });
    await ctx.reply("🖼 Yangi poster yuboring, <code>-</code> (posterni olib tashlash) yoki /skip (poster o'zgarmasin).");
  },
  async ed_poster(ctx, st) {
    const d = st.data, t = txt(ctx);
    let poster;
    if (ctx.msg.photo) poster = ctx.msg.photo.at(-1).file_id;
    else if (t === "/skip") poster = d.old.poster_file_id || "";
    else if (t === "-") poster = "";
    else return ctx.reply("❌ Rasm yuboring, - yoki /skip.");
    await q.updateAnime(d.anime_id, d.title, d.description, poster, d.genre, d.year, d.status);
    states.delete(ctx.from.id);
    await ctx.reply("✅ Anime yangilandi.", { reply_markup: adminMenu() });
  },

  // --- Broadcast (copyMessage: formatlash, rasm va videoni saqlaydi) ---
  async broadcast(ctx) {
    if(!ctx.msg.text&&!ctx.msg.photo&&!ctx.msg.video)return ctx.reply('Matn, rasm yoki video yuboring.');
    q.check(await q.supabase.from('jobs').insert({owner_id:ctx.from.id,kind:'broadcast',run_at:new Date().toISOString(),source_chat:String(ctx.chat.id),source_message:ctx.msg.message_id}));
    states.delete(ctx.from.id);await ctx.reply('📣 Yuborish navbatga qo‘shildi. /jobs orqali holatini ko‘ring.');
  },
};

bot.on("message", async (ctx, next) => {
  const st = states.get(ctx.from.id);
  if (!st) return next();
  const handler = steps[st.step];
  if (!handler) { states.delete(ctx.from.id); return next(); }
  if (st.step.match(/^(aa|ae|ed|del|post|broadcast)/) && !isAdmin(ctx.from.id)) { states.delete(ctx.from.id); return; }
  await handler(ctx, st);
});

bot.catch(async err => {
  await alertError(bot.api,err.error??err);
  await err.ctx.reply('⚠️ Amal bajarilmadi. Qayta urinib ko‘ring yoki /cancel bosing.').catch(()=>{});
});

// ---------- Ishga tushirish ----------
const mode=process.env.BOT_MODE||'polling';
let runner,webhook;
if(mode==='webhook'){
  const url=process.env.WEBHOOK_URL,secret=process.env.WEBHOOK_SECRET;
  if(!url?.startsWith('https://')||!secret||!/^[A-Za-z0-9_-]{16,256}$/.test(secret))throw new Error('WEBHOOK_URL va WEBHOOK_SECRET (16+ belgi) kerak.');
  webhook=webhookCallback(bot,'http',{secretToken:secret,timeoutMilliseconds:60000});
  await bot.api.setWebhook(url,{secret_token:secret,allowed_updates:['message','callback_query','my_chat_member']});
}else{
  await bot.api.deleteWebhook({drop_pending_updates:false});
  runner=run(bot,{runner:{fetch:{allowed_updates:['message','callback_query','my_chat_member']}}});
  runner.task()?.catch(async e=>{await alertError(bot.api,e);process.exit(1);});
}
const server=http.createServer(async(req,res)=>{
  if(webhook && req.method==='POST' && req.url===new URL(process.env.WEBHOOK_URL).pathname)return webhook(req,res);
  if(req.method!=='GET'&&req.method!=='HEAD'){res.writeHead(404);return res.end();}
  try{await q.ping();res.writeHead(200);res.end(req.method==='HEAD'?undefined:'Anique Dubbing OK');}
  catch{res.writeHead(503);res.end('Database unavailable');}
}).listen(PORT);
const stopScheduler=startScheduler(bot);
let stopping=false;
async function shutdown(){if(stopping)return;stopping=true;stopScheduler();if(runner)await runner.stop();server.close();await q.closeDb();process.exit(0);}
process.once('SIGINT',shutdown);process.once('SIGTERM',shutdown);
console.log(`Anique Dubbing: @${bot.botInfo.username}, ${mode}`);
