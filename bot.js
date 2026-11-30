import http from "node:http";
import { webhookCallback } from "grammy";
import { run } from "@grammyjs/runner";
import {
  BOT_TOKEN, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, PORT, WEBHOOK_URL, WEBHOOK_PATH, WEBHOOK_SECRET,
} from "./config.js";
import { reportError } from "./core.js";
import * as q from "./db.js";
import { errText } from "./util.js";
import { setup } from "./app.js";
import { startScheduler } from "./jobs.js";

if (!BOT_TOKEN) { console.error("BOT_TOKEN ko'rsatilmagan."); process.exit(1); }
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) { console.error("SUPABASE_URL va SUPABASE_SERVICE_ROLE_KEY ko'rsatilmagan."); process.exit(1); }

const ALLOWED_UPDATES = ["message", "callback_query", "my_chat_member"];

// Kutilmagan xatolar ham adminga boradi (bot yiqilmaydi)
process.on("unhandledRejection", (e) => reportError("unhandledRejection", e));
process.on("uncaughtException", (e) => reportError("uncaughtException", e));

// Render (Web Service) port kutadi, shuning uchun server bazadan oldin ochiladi
let handleUpdate = null; // webhook rejimida to'ldiriladi
const server = http.createServer(async (req, res) => {
  if (req.method === "POST" && req.url === WEBHOOK_PATH) {
    if (!handleUpdate) { res.writeHead(503); return res.end(); } // hali ishga tushmagan: Telegram qayta yuboradi
    return handleUpdate(req, res);
  }
  // UptimeRobot / health-check: bazaga yengil so'rov (Supabase bepul loyiha "faolsiz" deb to'xtatilmasligi uchun ham)
  try { await q.ping(); } catch (e) { reportError("health: baza", e); }
  res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
  res.end(req.method === "HEAD" ? undefined : "Anique Dubbing bot ishlayapti");
});
server.listen(PORT, () => console.log(`HTTP server: port ${PORT}`));

let bot;
try {
  bot = await setup();
} catch (e) {
  console.error("Ishga tushmadi:", errText(e));
  process.exit(1);
}
startScheduler();

let runner = null;
if (WEBHOOK_URL) {
  // Webhook: Telegram yangilanishlarni o'zi yuboradi (polling'dan tejamkor, ko'p foydalanuvchida tezroq)
  handleUpdate = webhookCallback(bot, "http", { secretToken: WEBHOOK_SECRET, onTimeout: "return", timeoutMilliseconds: 25_000 });
  await bot.api.setWebhook(WEBHOOK_URL + WEBHOOK_PATH, { secret_token: WEBHOOK_SECRET, allowed_updates: ALLOWED_UPDATES, max_connections: 40 });
  console.log(`Anique Dubbing bot ishga tushdi (webhook): @${bot.botInfo.username}`);
} else {
  // Polling (runner): yangilanishlar parallel ishlanadi, bir chat ichida esa navbat bilan
  await bot.api.deleteWebhook();
  runner = run(bot, { runner: { fetch: { allowed_updates: ALLOWED_UPDATES } } });
  console.log(`Anique Dubbing bot ishga tushdi (polling): @${bot.botInfo.username}`);
  runner.task()?.catch((e) => { reportError("polling", e); setTimeout(() => process.exit(1), 2000); });
}

let stopping = false;
const shutdown = async () => {
  if (stopping) return;
  stopping = true;
  try { if (runner?.isRunning()) await runner.stop(); server.close(); } catch { /* ignore */ }
  process.exit(0);
};
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
