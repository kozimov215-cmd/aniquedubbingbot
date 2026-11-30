# Anique Dubbing Telegram Bot v3 (Node.js + Supabase)

Node.js **24**, baza: **Supabase (Postgres)**, hosting: **Render (Web Service, Free)**, uyg'oq tutish: **UptimeRobot**.

## Imkoniyatlar

**Foydalanuvchi uchun**
- Katalog, mashhur, yangi animelar, **so'nggi qismlar** (yangi qismi chiqqan animelar), janrlar, **yillar**, **🎲 tasodifiy anime**
- **Qidiruv kirill/lotin farqisiz**: "Наруто" → "Naruto", "o'lim" → "Ўлим". Janr va yil bilan birga yozish mumkin: `naruto 2007`, `action 2020`. Hech narsa yozmasdan oddiy matn yuborsa ham qidiradi.
- Topilmasa — **"📝 Shu animeni so'rash"** tugmasi: so'rov bir bosishda adminlarga boradi
- Anime sahifasida **▶️ Davom ettirish** (oxirgi ko'rilgandan keyingi qism) va **🔁 Oxirgi ko'rilgan** tugmalari, **📤 Do'stga ulashish**
- Video ostida ◀️ ▶️ (fasllar bo'ylab), qismlar ro'yxati sahifalangan (1000 qismli anime ham sig'adi)
- Sevimlilar, kuzatuv (yangi qism chiqsa poster + **▶️ Ko'rish** tugmasi bilan xabar), reyting
- **👥 Do'stni taklif qilish** (referal havola, nechta odam kelgani ko'rinadi)

**Admin uchun** (`/admin`)
- Anime qo'shish/tahrirlash (`=` — o'zgarmasin), o'chirish **tasdiq bilan**
- **📥 Ko'p video yuklash**: anime va faslni tanlaysiz, videolarni ketma-ket (albom ham bo'ladi) tashlaysiz, qism raqami o'zi oshadi, video izohi qism nomi bo'ladi. Tugagach kuzatuvchilarga va kanalga **bitta** xabar ketadi.
- **📺 Qismlarni boshqarish**: raqam/fasl, nom, videoni almashtirish, o'chirish (tasdiq bilan)
- **📣 Xabar yuborish**: matn/rasm/video/ovoz/fayl → foydalanuvchilarga yoki kanalga → **hozir** yoki **rejalashtirib** (`ertaga 20:00`, `05.12 18:30`, `+2 soat`). **🗓 Rejalashtirilganlar** dan bekor qilish mumkin.
- **👮 Adminlar**: bot ichidan qo'shish (ID yoki forward) / olib tashlash — Render'ni qayta ishga tushirish shart emas
- **🔗 Majburiy kanallar**: bir nechta kanal, bot ichidan qo'shish/olib tashlash
- **📊 Statistika**: faol / ketgan (bloklagan) foydalanuvchilar, bugun/7/30 kunda faollar, eng ko'p ko'rilgan qismlar, eng faol taklif qiluvchilar
- **📦 Eksport** (zaxira nusxa fayli) + har 7 kunda avtomatik
- **🔒 Himoya**: yoqilsa videolarni forward qilib / saqlab bo'lmaydi (`protect_content`)
- 🟢/🔴 Avto-post, 📢 mavjud animeni kanalga post

**Barqarorlik**
- Xato bo'lsa **bosh adminlarga Telegram orqali xabar** keladi (bir xil xato 10 daqiqada bir martadan ko'p emas, takrorlar soni ko'rsatiladi)
- Bir xil qism ikki marta kiritilmaydi (bazada `UNIQUE (anime_id, season, episode)`)
- Videolar **yopiq arxiv kanalda** saqlanadi va `copyMessage` bilan yuboriladi: bot tokeni almashsa ham ishlaydi
- Admin jarayonlari (anime qo'shish, ko'p yuklash va h.k.) bazada saqlanadi — restartda yo'qolmaydi
- Broadcast restartdan keyin to'xtagan joyidan davom etadi; botni bloklaganlarga urinmaydi
- `@grammyjs/runner` (parallel ishlash, bir chat ichida tartib saqlanadi), 429 da avtomatik qayta urinish, spamdan himoya, ixtiyoriy **webhook**

## v2 dan yangilash (mavjud bot uchun)
1. Supabase -> **SQL Editor** -> yangi `schema.sql` ni to'liq qo'yib **Run**. Fayl qayta ishga tushirishga xavfsiz: yangi jadval/ustunlarni qo'shadi, eski ma'lumotga tegmaydi.
   - Agar bazada **dublikat qismlar** bo'lsa, eng birinchi kiritilgani qoladi, qolganlari o'chadi (ularni ko'rganlarning progressi saqlanib qolgan qismga o'tkaziladi). Ishonch uchun avval `📦 Eksport` qilib oling (v2 da yo'q — Supabase'da Table Editor -> episodes -> Export CSV).
2. Kodni yangilang (GitHub'ga push), Render o'zi deploy qiladi.
3. (Tavsiya) Arxiv kanalini sozlang — pastda. So'ng `/admin` -> **🗄 Eski videolarni arxivga ko'chirish**.

## 1. Supabase (yangi o'rnatish)
1. supabase.com -> New project.
2. **SQL Editor** -> `schema.sql` ni qo'yib **Run**. (Bot jadvallarni o'zi yarata olmaydi, bu qadam shart.)
3. Project Settings -> API: **Project URL** va **service_role** kalitini oling.

## 2. Arxiv kanal (tavsiya etiladi)
`file_id` faqat shu bot tokeniga tegishli: token almashsa yoki yangi bot yaratilsa, eski `file_id` lar ishlamay qoladi.
Arxiv kanal bilan video kanal xabari sifatida saqlanadi va istalgan bot u yerdan nusxa ola oladi.
1. Yangi **yopiq (private)** kanal yarating, masalan "Anique Arxiv". Hech kimni qo'shmang.
2. Botni kanalga **admin** qiling ("Xabar yuborish" huquqi bilan).
3. Kanal ID sini bilish: kanalga biror xabar yozing, uni @userinfobot ga forward qiling -> `-100...` raqam.
4. Render'da `ARCHIVE_CHANNEL=-100...` qo'ying, deploy.
5. `/admin` -> **🗄 Eski videolarni arxivga ko'chirish**. Telegram kanalga daqiqasiga ~20 xabar ruxsat beradi, shuning uchun 300 qism ~16 daqiqa oladi. Tugagach xabar keladi. Qayta bossangiz, qolganlarini davom ettiradi.

Token almashganda: yangi botni arxiv kanalga admin qiling — videolar ishlashda davom etadi. (Poster rasmlar hali `file_id` da, ularni tahrirlash orqali qayta yuklash kerak bo'ladi.)

## 3. Render
New -> **Web Service** -> reponi tanlang. Build: `npm install`, Start: `npm start`, Instance: **Free**.

| Nomi | Qiymati |
|---|---|
| `NODE_VERSION` | `24.21.0` |
| `BOT_TOKEN` | BotFather tokeni |
| `ADMIN_IDS` | Bosh admin(lar) ID si, vergul bilan. Qolgan adminlarni bot ichidan qo'shasiz |
| `SUPABASE_URL` | Supabase Project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | `service_role` kaliti (sir saqlang!) |
| `REQUIRED_CHANNEL` | ixtiyoriy, asosiy majburiy kanal `@kanal`. Qo'shimchalari bot ichidan |
| `POST_CHANNEL` | ixtiyoriy, avto-post kanali. Bo'sh bo'lsa `REQUIRED_CHANNEL` |
| `CHANNEL_URL` | kanal havolasi ("📢 Yangiliklar" tugmasi) |
| `ARCHIVE_CHANNEL` | yopiq arxiv kanal ID si `-100...` |
| `USE_WEBHOOK` | ixtiyoriy, `1` — webhook rejimi (pastga qarang) |
| `TZ_OFFSET` | ixtiyoriy, standart `5` (Toshkent) |
| `BACKUP_DAYS` | ixtiyoriy, standart `7`; `0` — avtomatik zaxira o'chiq |
| `RATE_LIMIT` | ixtiyoriy, standart `20` so'rov / 10 soniya bitta foydalanuvchidan |

## 4. UptimeRobot
HTTP(s) monitor, URL: `https://SIZNING-NOM.onrender.com`, interval **5 daqiqa**. Bu bepul Render'ni uxlatmaydi va Supabase'ni "faol" tutadi.

## Polling yoki webhook
- **Polling** (standart): sozlash shart emas. `@grammyjs/runner` bilan bir vaqtda ko'p foydalanuvchiga xizmat qiladi.
- **Webhook** (`USE_WEBHOOK=1`): Telegram yangilanishlarni o'zi yuboradi, kamroq resurs ketadi. Render `RENDER_EXTERNAL_URL` ni o'zi beradi, boshqa joyda `WEBHOOK_URL=https://...` qo'ying. Yo'l: `/tg-webhook`, maxfiy token avtomatik (tokendan hosil qilinadi).
  Polling'ga qaytish: `USE_WEBHOOK` ni o'chiring — bot ishga tushganda webhook'ni o'zi o'chiradi.

Lokal va Render'dagi bot **bir vaqtda** ishlamasin (bitta token bilan ikki polling = 409 xatosi; webhook bo'lsa lokal polling uni o'chirib qo'yadi).

## Zaxira nusxa
- `/admin` -> **📦 Eksport**: barcha muhim jadvallar `.json.gz` fayl bo'lib keladi.
- Har `BACKUP_DAYS` kunda bosh adminlarga avtomatik yuboriladi.
- **Tiklash**: yangi Supabase loyihada `schema.sql` ni ishga tushiring, so'ng kompyuterda:
  ```bash
  # .env da yangi SUPABASE_URL va SUPABASE_SERVICE_ROLE_KEY
  node restore.js anique-backup-2026-12-01.json.gz
  ```
  Oxirida chiqqan ikki SQL qatorini SQL Editor'da bajaring (ID hisoblagichlari uchun).

## Rejalashtirish formatlari
Toshkent vaqti bo'yicha: `20:00` (o'tib ketgan bo'lsa ertaga), `bugun 21:30`, `ertaga 20:00`, `indinga 9:00`, `05.12 18:30`, `05.12.2026 18:30`, `2026-12-05 18:30`, `+30 daqiqa`, `+2 soat`.
Arxiv kanal sozlangan bo'lsa, xabar nusxasi arxivga olinadi — asl xabarni o'chirsangiz ham yuboriladi.

## Lokal ishga tushirish va sinov
```bash
npm install
cp _env.example .env    # to'ldiring
npm start
npm test                # soxta Telegram + xotiradagi baza bilan 23 ta sinov
```

## Cheklovlar
- Render bepul servisi uxlab qolsa, rejalashtirilgan xabar u uyg'ongach (UptimeRobot 5 daqiqada) yuboriladi.
- Bepul workspace'da oyiga 750 soat: bitta servis 24/7 uchun yetadi.
- Huquqlar: qo'shilgan adminlar anime/qism/xabar bilan ishlaydi; adminlar va majburiy kanallarni faqat `ADMIN_IDS` dagi bosh adminlar boshqaradi.
