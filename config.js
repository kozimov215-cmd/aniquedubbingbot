// .env faylini o'qish (Node 20.12+ da o'rnatilgan, dotenv kerak emas)
import { createHash } from "node:crypto";
try { process.loadEnvFile(); } catch { /* .env yo'q bo'lsa, tizim env ishlatiladi (Render) */ }

const env = (k, d = "") => String(process.env[k] ?? d).trim();
const ids = (s) => s.split(",").map((x) => x.trim()).filter((x) => /^\d+$/.test(x)).map(Number);

export const BOT_TOKEN = env("BOT_TOKEN");
// Bosh adminlar: ularni bot ichidan olib tashlab bo'lmaydi, adminlar va kanallarni faqat ular boshqaradi
export const SUPER_ADMIN_IDS = new Set(ids(env("ADMIN_IDS")));
export const REQUIRED_CHANNEL = env("REQUIRED_CHANNEL");
// Avto-post yuboriladigan kanal: @username yoki -100... ID. Bo'sh bo'lsa REQUIRED_CHANNEL ishlatiladi.
export const POST_CHANNEL = env("POST_CHANNEL") || REQUIRED_CHANNEL;
// Yopiq arxiv kanal (-100... ID): videolar shu yerda saqlanadi va copyMessage bilan yuboriladi
export const ARCHIVE_CHANNEL = env("ARCHIVE_CHANNEL");
export const SUPABASE_URL = env("SUPABASE_URL").replace(/\/+$/, "");
export const SUPABASE_SERVICE_ROLE_KEY = env("SUPABASE_SERVICE_ROLE_KEY");
export const PORT = Number(process.env.PORT) || 3000; // Render PORT ni o'zi beradi
export let CHANNEL_URL = env("CHANNEL_URL");
if (!CHANNEL_URL && REQUIRED_CHANNEL.startsWith("@")) CHANNEL_URL = "https://t.me/" + REQUIRED_CHANNEL.slice(1);

// Vaqt zonasi (soat). Toshkent = 5. Rejalashtirish va kunlik statistika shu bo'yicha.
export const TZ_OFFSET = Number(env("TZ_OFFSET", "5")) || 0;

// Webhook: WEBHOOK_URL berilsa yoki USE_WEBHOOK=1 bo'lsa (Render RENDER_EXTERNAL_URL ni o'zi beradi). Aks holda polling.
export const WEBHOOK_URL = (env("WEBHOOK_URL") || (env("USE_WEBHOOK") === "1" ? env("RENDER_EXTERNAL_URL") : "")).replace(/\/+$/, "");
export const WEBHOOK_PATH = "/tg-webhook";
export const WEBHOOK_SECRET = env("WEBHOOK_SECRET") || createHash("sha256").update("wh:" + BOT_TOKEN).digest("hex").slice(0, 48);

// Avtomatik zaxira nusxa: necha kunda bir marta bosh adminlarga yuboriladi (0 = o'chiq)
export const BACKUP_DAYS = Number(env("BACKUP_DAYS", "7")) || 0;

// Bitta foydalanuvchidan 10 soniyada qabul qilinadigan so'rovlar soni (spamdan himoya)
export const RATE_LIMIT = Number(env("RATE_LIMIT", "20")) || 20;

// Faqat sinov uchun: soxta Telegram API manzili
export const TELEGRAM_API_ROOT = env("TELEGRAM_API_ROOT") || undefined;
