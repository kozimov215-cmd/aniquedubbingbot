// Bot obyekti va butun loyihada umumiy holat: adminlar, kanallar, sozlamalar, jarayon holatlari, xato xabarlari.
import { Bot } from "grammy";
import { autoRetry } from "@grammyjs/auto-retry";
import { BOT_TOKEN, SUPER_ADMIN_IDS, TELEGRAM_API_ROOT, ARCHIVE_CHANNEL } from "./config.js";
import * as q from "./db.js";
import { esc, clip, errText } from "./util.js";

export const bot = new Bot(BOT_TOKEN, TELEGRAM_API_ROOT ? { client: { apiRoot: TELEGRAM_API_ROOT } } : {});

// 429 (Too Many Requests) bo'lsa Telegram aytgan vaqtcha kutib, qayta yuboradi
bot.api.config.use(autoRetry({ maxRetryAttempts: 3, maxDelaySeconds: 60 }));

// Barcha xabarlarda HTML formatlash (<b>, <code>) ishlashi uchun
const HTML_METHODS = new Set(["sendMessage", "editMessageText", "sendPhoto", "sendVideo", "sendDocument", "editMessageCaption", "copyMessage"]);
bot.api.config.use((prev, method, payload, signal) => {
  if (HTML_METHODS.has(method) && payload.parse_mode === undefined && (payload.text !== undefined || payload.caption !== undefined)) {
    payload = { ...payload, parse_mode: "HTML" };
  }
  return prev(method, payload, signal);
});

// ---------- Sozlamalar (bazada saqlanadi) ----------
export const flags = { autoPost: true, protect: false };
export const archive = { chatId: null, title: "" }; // ARCHIVE_CHANNEL ning raqamli ID si (ishga tushganda aniqlanadi)

// ---------- Adminlar ----------
export const dbAdmins = new Set();
export const isSuperAdmin = (id) => SUPER_ADMIN_IDS.has(id);
export const isAdmin = (id) => SUPER_ADMIN_IDS.has(id) || dbAdmins.has(id);
export const allAdminIds = () => [...new Set([...SUPER_ADMIN_IDS, ...dbAdmins])];

// ---------- Majburiy kanallar (REQUIRED_CHANNEL + bazadagilar) ----------
export const channels = { list: [] }; // { chat, url, title }

// ---------- Xatolarni adminga yuborish ----------
// Bir xil xato 10 daqiqada bir martadan ko'p yuborilmaydi; oradagi takrorlar soni keyingi xabarda ko'rsatiladi.
const REPORT_EVERY = 10 * 60_000;
const reported = new Map(); // kalit -> { last, skipped }
export async function reportError(where, e, extra = "") {
  const msg = errText(e);
  console.error(`[${where}]`, e);
  const key = where + "|" + msg.replace(/\d+/g, "#").slice(0, 200);
  const now = Date.now();
  const rec = reported.get(key);
  if (rec && now - rec.last < REPORT_EVERY) { rec.skipped++; return; }
  const skipped = rec?.skipped ?? 0;
  reported.set(key, { last: now, skipped: 0 });
  if (reported.size > 500) for (const [k, v] of reported) if (now - v.last > REPORT_EVERY) reported.delete(k);
  const stack = e?.stack ? "\n\n<pre>" + esc(clip(String(e.stack).split("\n").slice(1, 6).join("\n"), 800)) + "</pre>" : "";
  const text = `⚠️ <b>Bot xatosi</b> (${esc(where)})\n\n<code>${esc(clip(msg, 1500))}</code>${extra ? "\n\n" + extra : ""}` +
    (skipped ? `\n\n🔁 Oldingi xabardan beri yana ${skipped} marta takrorlandi` : "") + stack;
  for (const id of SUPER_ADMIN_IDS) {
    try { await bot.api.sendMessage(id, text); } catch (err) { console.error("Adminga xato xabari yuborilmadi:", errText(err)); }
  }
}

// ---------- Jarayon holatlari (bazada ham saqlanadi, restartda yo'qolmaydi) ----------
// st = { uid, step, data }
const states = new Map();
export const getState = (uid) => states.get(uid);
export async function setState(uid, step, data = {}) {
  const st = { uid, step, data };
  states.set(uid, st);
  await q.saveState(uid, step, data);
  return st;
}
// Keyingi qadamga o'tish (data ga qo'shimcha qo'shib)
export async function go(st, step, patch = {}) {
  st.step = step;
  Object.assign(st.data, patch);
  states.set(st.uid, st);
  await q.saveState(st.uid, step, st.data);
}
export async function clearState(uid) {
  if (!states.has(uid)) return;
  states.delete(uid);
  await q.deleteState(uid);
}

// Holat qadamlari: user.js va admin.js shu obyektga qo'shadi
export const steps = {};

// ---------- Ishga tushishda bazadan yuklash ----------
export async function loadShared() {
  await q.initDb();
  flags.autoPost = (await q.getFlag("autopost")) ?? true;
  flags.protect = (await q.getFlag("protect_content")) ?? false;
  for (const a of await q.listAdmins()) dbAdmins.add(Number(a.user_id));
  channels.list = await q.listChannels();
  for (const s of await q.loadStates()) states.set(Number(s.user_id), { uid: Number(s.user_id), step: s.step, data: s.data || {} });
  if (ARCHIVE_CHANNEL) {
    try {
      const chat = await bot.api.getChat(ARCHIVE_CHANNEL);
      archive.chatId = chat.id;
      archive.title = chat.title || "";
    } catch (e) {
      await reportError("arxiv kanal", e, "ARCHIVE_CHANNEL topilmadi yoki bot u yerda admin emas. Videolar vaqtincha faqat file_id bilan saqlanadi.");
    }
  }
}
