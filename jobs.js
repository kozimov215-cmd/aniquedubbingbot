// Fon vazifalari: rejalashtirilgan broadcast/kanal postlari, avtomatik zaxira nusxa, arxivga ko'chirish
import { gzipSync } from "node:zlib";
import { InputFile } from "grammy";
import { POST_CHANNEL, SUPER_ADMIN_IDS, BACKUP_DAYS, TZ_OFFSET } from "./config.js";
import { bot, archive, reportError } from "./core.js";
import * as q from "./db.js";
import { esc, sleep, errText, isGoneError, localDay, epLabel } from "./util.js";

const running = new Set(); // shu nusxada bajarilayotgan vazifalar
let ticking = false;
let lastHousekeeping = 0;

// ---------- Broadcast / kanal posti ----------
async function runJob(job) {
  if (running.has(job.id)) return;
  running.add(job.id);
  try {
    if (job.kind === "channel") {
      if (!POST_CHANNEL) throw new Error("POST_CHANNEL sozlanmagan");
      await bot.api.copyMessage(POST_CHANNEL, job.src_chat_id, job.src_msg_id);
      await q.updateJob(job.id, { status: "done", sent: 1, finished_at: new Date().toISOString() });
      if (job.created_by) await bot.api.sendMessage(job.created_by, `📢 Vazifa #${job.id}: kanalga joylandi.`).catch(() => {});
      return;
    }
    let { cursor, sent, failed, blocked } = job;
    cursor = Number(cursor); // BIGINT matn bo'lib kelishi mumkin
    for (;;) {
      if ((await q.jobStatus(job.id)) === "cancelled") return;
      const users = await q.activeUsersAfter(cursor, 200);
      if (!users.length) break;
      let n = 0;
      for (const uid of users) {
        try { await bot.api.copyMessage(uid, job.src_chat_id, job.src_msg_id); sent++; }
        catch (e) {
          if (isGoneError(e)) { blocked++; await q.setBlocked(uid, true).catch(() => {}); }
          else if (/message to copy not found|MESSAGE_ID_INVALID/i.test(errText(e))) throw new Error("Asl xabar o'chirib yuborilgan: " + errText(e));
          else failed++;
        }
        cursor = Number(uid);
        if (++n % 25 === 0) await q.updateJob(job.id, { cursor, sent, failed, blocked }); // restartdan keyin shu joydan davom etadi
        await sleep(40); // ~25 xabar/soniya (Telegram chegarasi 30)
      }
      await q.updateJob(job.id, { cursor, sent, failed, blocked });
    }
    await q.updateJob(job.id, { status: "done", finished_at: new Date().toISOString() });
    if (job.created_by) {
      await bot.api.sendMessage(job.created_by, `📣 <b>Xabar yuborish #${job.id} tugadi</b>\n\n✅ Yetkazildi: ${sent}\n🚫 Botni bloklagan: ${blocked}\n❌ Boshqa xato: ${failed}`).catch(() => {});
    }
  } catch (e) {
    await q.updateJob(job.id, { status: "failed", error: errText(e).slice(0, 500), finished_at: new Date().toISOString() }).catch(() => {});
    reportError(`vazifa #${job.id}`, e);
  } finally {
    running.delete(job.id);
  }
}

async function tick() {
  if (ticking) return;
  ticking = true;
  try {
    for (const job of await q.claimDueJobs()) runJob(job); // parallel; har biri o'z xatosini o'zi ushlaydi
    if (Date.now() - lastHousekeeping > 3600_000) { lastHousekeeping = Date.now(); await housekeeping(); }
  } catch (e) {
    reportError("rejalashtiruvchi", e);
  } finally {
    ticking = false;
  }
}

export const kick = () => { tick(); };

export function startScheduler() {
  setInterval(tick, 20_000).unref();
  // Ishlayotgan vazifalarning "tirikligini" bildirib turish (aks holda 3 daqiqadan keyin boshqa nusxa uni oladi)
  setInterval(() => { for (const id of running) q.updateJob(id, {}).catch(() => {}); }, 60_000).unref();
  setTimeout(tick, 3000).unref();
}

// ---------- Soatlik: zaxira nusxa va tozalash ----------
async function housekeeping() {
  await q.cleanupOld(localDay(TZ_OFFSET, Date.now() - 400 * 86400_000));
  if (BACKUP_DAYS > 0 && SUPER_ADMIN_IDS.size) {
    const last = (await q.getNum("last_backup")) ?? 0; // soniyalarda
    if (Date.now() / 1000 - last >= BACKUP_DAYS * 86400) {
      await q.setNum("last_backup", Math.floor(Date.now() / 1000)); // avval belgilaymiz: xato bo'lsa har soat urinib qolmasin
      await sendBackup([...SUPER_ADMIN_IDS], "🗓 Avtomatik haftalik zaxira nusxa");
    }
  }
}

export async function sendBackup(chatIds, title = "📦 Zaxira nusxa") {
  const data = await q.exportAll();
  const buf = gzipSync(Buffer.from(JSON.stringify(data)));
  const counts = Object.entries(data.tables).map(([t, rows]) => `${t}: ${rows.length}`).join(", ");
  const name = `anique-backup-${localDay(TZ_OFFSET)}.json.gz`;
  for (const id of chatIds) {
    await bot.api.sendDocument(id, new InputFile(buf, name), {
      caption: `${title}\n\n<code>${esc(counts)}</code>\n\nTiklash: README dagi «Zaxira nusxa» bo'limiga qarang.`,
    });
  }
  return { size: buf.length, counts };
}

// ---------- Eski qismlarni arxiv kanalga ko'chirish ----------
let migrating = false;
export const isMigrating = () => migrating;
export function migrateToArchive(adminId) {
  if (migrating || !archive.chatId) return false;
  migrating = true;
  (async () => {
    let done = 0, failed = 0, afterId = 0, streak = 0;
    try {
      for (;;) {
        const eps = await q.episodesWithoutArchive(afterId, 50);
        if (!eps.length) break;
        for (const ep of eps) {
          afterId = ep.id;
          try {
            const caption = `#anime${ep.anime_id} ${esc(ep.anime?.title ?? "")} — ${epLabel(ep)}${ep.title ? " — " + esc(ep.title) : ""}`;
            const m = await bot.api.sendVideo(archive.chatId, ep.file_id, { caption });
            await q.updateEpisode(ep.id, { archive_chat_id: archive.chatId, archive_msg_id: m.message_id });
            done++; streak = 0;
          } catch (e) {
            failed++; streak++;
            console.error(`Arxivga ko'chirilmadi (qism ${ep.id}):`, errText(e));
            if (streak >= 10) throw new Error("Ketma-ket 10 ta xato, to'xtatildi. Oxirgisi: " + errText(e));
          }
          await sleep(3100); // kanalga daqiqasiga ~20 xabar chegarasi
        }
      }
      await bot.api.sendMessage(adminId, `🗄 <b>Arxivga ko'chirish tugadi</b>\n\n✅ ${done}\n❌ ${failed}${failed ? "\n\nXato bo'lganlar eski file_id bilan ishlashda davom etadi." : ""}`).catch(() => {});
    } catch (e) {
      reportError("arxivga ko'chirish", e, `Ko'chirildi: ${done}`);
    } finally {
      migrating = false;
    }
  })();
  return true;
}
