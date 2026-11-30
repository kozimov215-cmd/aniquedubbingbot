// Zaxira nusxadan tiklash: node restore.js anique-backup-2026-12-01.json.gz
// .env (yoki env) dagi SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY bazasiga yozadi.
// Avval yangi bazada schema.sql ni ishga tushiring. Mavjud qatorlar ustidan yoziladi (upsert), hech narsa o'chirilmaydi.
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { supabase } from "./db.js";

const file = process.argv[2];
if (!file) { console.error("Foydalanish: node restore.js <backup.json.gz>"); process.exit(1); }
const raw = readFileSync(file);
const data = JSON.parse((file.endsWith(".gz") ? gunzipSync(raw) : raw).toString("utf8"));

// Tartib muhim: avval bog'lanadigan jadvallar
const ORDER = [
  ["users", "user_id"], ["anime", "id"], ["episodes", "id"], ["stats", "key"],
  ["favorites", "user_id,anime_id"], ["progress", "user_id,anime_id"], ["ratings", "user_id,anime_id"],
  ["notifications", "user_id,anime_id"], ["admins", "user_id"], ["channels", "chat"], ["episode_views", "episode_id"],
];
for (const [table, key] of ORDER) {
  const rows = data.tables?.[table] ?? [];
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await supabase.from(table).upsert(rows.slice(i, i + 500), { onConflict: key });
    if (error) { console.error(`${table}: ${error.message}`); process.exit(1); }
  }
  console.log(`${table}: ${rows.length}`);
}
console.log(`
Tayyor. Endi Supabase SQL Editor'da ID hisoblagichlarini to'g'rilang:
  SELECT setval('anime_id_seq', COALESCE((SELECT MAX(id) FROM anime), 1));
  SELECT setval('episodes_id_seq', COALESCE((SELECT MAX(id) FROM episodes), 1));`);
