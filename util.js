// Umumiy yordamchi funksiyalar (Telegram va bazaga bog'liq emas, alohida sinash mumkin)

export const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export const pad = (n) => String(n).padStart(2, "0");
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const clip = (s, n) => { s = String(s ?? ""); return s.length <= n ? s : s.slice(0, n - 1) + "…"; };
export const errText = (e) => String(e?.description || e?.message || e);
export const epLabel = (e) => `S${pad(e.season)} • E${pad(e.episode)}`;

// Foydalanuvchi botni bloklagan / akkaunti o'chirilgan: unga boshqa yozib bo'lmaydi
export const isGoneError = (e) =>
  e?.error_code === 403 || /chat not found|user is deactivated|bot was blocked|PEER_ID_INVALID/i.test(errText(e));

// ---- Vaqt (Toshkent: UTC+5, yozgi vaqt yo'q) ----
const H = 3600_000;
// Berilgan lahzadagi mahalliy sana: "YYYY-MM-DD"
export function localDay(offsetHours, now = Date.now()) {
  return new Date(now + offsetHours * H).toISOString().slice(0, 10);
}
// Mahalliy kun boshi (00:00) UTC dagi lahza sifatida
export function localDayStart(offsetHours, now = Date.now()) {
  return new Date(Date.parse(localDay(offsetHours, now) + "T00:00:00Z") - offsetHours * H);
}
export function formatLocal(date, offsetHours) {
  const d = new Date(date.getTime() + offsetHours * H);
  return `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)}.${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

// Admin yozgan vaqtni tushunadi. Qaytaradi: { date } yoki { error }.
// Qabul qilinadi: "20:00", "bugun 20:00", "ertaga 20:00", "indinga 9:30",
//   "05.12 20:00", "05.12.2026 20:00", "2026-12-05 20:00", "+30 daqiqa", "+2 soat", "+45m", "+3h"
export function parseWhen(input, offsetHours, now = Date.now()) {
  const s = String(input ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  if (!s) return { error: "Vaqt yozilmadi." };

  const rel = s.match(/^\+?\s*(\d{1,4})\s*(m|min|daq|daqiqa|minut|h|soat|s|d|kun)(dan keyin)?$/);
  if (rel) {
    const n = Number(rel[1]);
    const unit = rel[2];
    const ms = ["h", "soat", "s"].includes(unit) ? n * H : ["d", "kun"].includes(unit) ? n * 24 * H : n * 60_000;
    if (n <= 0) return { error: "Vaqt 0 dan katta bo'lsin." };
    return { date: new Date(now + ms) };
  }

  const local = new Date(now + offsetHours * H); // "mahalliy" vaqtni UTC maydonlari orqali o'qiymiz
  let y = local.getUTCFullYear(), mo = local.getUTCMonth() + 1, d = local.getUTCDate();
  let explicitDay = false, rest = s, m;

  if ((m = rest.match(/^(bugun|ertaga|indinga)\s+(.*)$/))) {
    const add = { bugun: 0, ertaga: 1, indinga: 2 }[m[1]];
    const t = new Date(Date.UTC(y, mo - 1, d + add));
    y = t.getUTCFullYear(); mo = t.getUTCMonth() + 1; d = t.getUTCDate();
    explicitDay = true; rest = m[2];
  } else if ((m = rest.match(/^(\d{4})-(\d{1,2})-(\d{1,2})\s+(.*)$/))) {
    y = +m[1]; mo = +m[2]; d = +m[3]; explicitDay = true; rest = m[4];
  } else if ((m = rest.match(/^(\d{1,2})[./](\d{1,2})(?:[./](\d{2,4}))?\s+(.*)$/))) {
    d = +m[1]; mo = +m[2];
    if (m[3]) y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    explicitDay = true; rest = m[4];
  }

  const tm = rest.match(/^(?:soat\s+)?(\d{1,2})[:.](\d{2})$/);
  if (!tm) return { error: "Vaqtni tushunmadim. Masalan: <code>ertaga 20:00</code>, <code>05.12 18:30</code> yoki <code>+2 soat</code>." };
  const hh = +tm[1], mm = +tm[2];
  if (hh > 23 || mm > 59 || mo < 1 || mo > 12 || d < 1 || d > 31) return { error: "Sana yoki vaqt noto'g'ri." };

  let ts = Date.UTC(y, mo - 1, d, hh, mm) - offsetHours * H;
  const check = new Date(ts + offsetHours * H);
  if (check.getUTCDate() !== d) return { error: "Bunday sana yo'q." }; // 31.02 kabi
  if (!explicitDay && ts <= now) ts += 24 * H; // faqat "20:00" va u o'tib ketgan bo'lsa -> ertaga
  if (ts <= now - 60_000) return { error: "Bu vaqt allaqachon o'tib ketgan." };
  if (ts > now + 366 * 24 * H) return { error: "Bir yildan uzoq muddatga rejalashtirib bo'lmaydi." };
  return { date: new Date(ts) };
}
