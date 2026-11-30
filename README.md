# Anique Dubbing Telegram Bot (Node.js + Supabase)

Node.js **24.21.0**, baza: **Supabase (Postgres)**, hosting: **Render (Web Service, Free)**,
uyg'oq tutish: **UptimeRobot**.

## Imkoniyatlar
Katalog, mashhur, yangi, janrlar, qidirish (kirill/lotin), anime -> fasl/qism -> video, sevimlilar,
yangi qism kuzatuvi, reyting, "davom ettirish", admin panel (qo'shish/tahrirlash/o'chirish, statistika),
takliflar, kanalga obuna tekshiruvi (har bir xabar/tugmada), qismlar orasida ◀️ ▶️ o'tish, **kanalga avtomatik post**, broadcast (matn/rasm/video), /id, /cancel.

## 1. Supabase
1. supabase.com -> New project. **Database password** ni yaxshilab saqlang.
2. Loyiha ichida yuqoridagi **Connect** tugmasi -> **Session pooler** connection string'ni nusxalang.
   - `[YOUR-PASSWORD]` o'rniga parolni qo'ying (maxsus belgilar bo'lsa URL-kodlash kerak: `@` -> `%40`).
   - Render IPv4 ishlatadi, shuning uchun to'g'ridan-to'g'ri `db.xxx.supabase.co` manzili **ishlamaydi**, pooler kerak.
3. Jadvallarni qo'lda yaratish shart emas: bot birinchi ishga tushganda o'zi yaratadi va RLS ni yoqadi.

## 2. GitHub
Loyihani GitHub'ga yuklang (`.env` va `node_modules` `.gitignore` da, tokenni hech qachon yuklamang).

## 3. Render
New -> **Web Service** -> reponi tanlang.
- Build Command: `npm install`
- Start Command: `npm start`
- Instance Type: **Free**
- Environment variables:

| Nomi | Qiymati |
|---|---|
| `NODE_VERSION` | `24.21.0` |
| `BOT_TOKEN` | BotFather tokeni |
| `ADMIN_IDS` | Telegram ID'ingiz (vergul bilan bir nechta) |
| `SUPABASE_URL` | Supabase -> Project Settings -> API -> Project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | o'sha sahifadagi `service_role` kaliti (sir saqlang!) |
| `REQUIRED_CHANNEL` | ixtiyoriy, masalan `@kanal` |
| `POST_CHANNEL` | ixtiyoriy, avto-post kanali (`@kanal` yoki `-100...`). Bo'sh bo'lsa `REQUIRED_CHANNEL` olinadi |
| `CHANNEL_URL` | kanal havolasi |

`PORT` ni Render o'zi beradi. Logs'da `Anique Dubbing bot ishga tushdi: @...` chiqishi kerak.

## 4. UptimeRobot
uptimerobot.com -> Add New Monitor -> **HTTP(s)**, URL: `https://SIZNING-NOM.onrender.com`,
interval: **5 daqiqa**. Bepul Render servisi 15 daqiqa so'rovsiz qolsa uxlaydi, UptimeRobot buni oldini oladi.

## Lokal ishga tushirish
```bash
npm install
cp _env.example .env    # to'ldiring
npm start
```
Lokal va Render'dagi bot **bir vaqtda** ishlamasin (bitta token bilan ikki polling = 409 xatosi).

## Cheklovlar
- Render bepul servisini vaqti-vaqti bilan (deploy, texnik ish) qayta ishga tushirishi mumkin. Baza Supabase'da, shuning uchun ma'lumot yo'qolmaydi, lekin admin yarim yo'lda turgan jarayon (masalan, anime qo'shish) bekor bo'ladi, `/admin` dan qayta boshlanadi.
- Bepul workspace'da oyiga 750 soat bor: bu bitta servisni 24/7 ushlashga yetadi, ikkinchi bepul servis qo'shmang.
- Ro'yxatlar (katalog, yangi, mashhur, janr, sevimlilar) 10 tadan sahifalanadi, shuning uchun Telegramning 100 tugma chegarasi muammo emas. Qidiruv natijasi eng ko'pi bilan 40 ta.

## Kanalga avtomatik post
`POST_CHANNEL` (yoki `REQUIRED_CHANNEL`) berilgan bo'lsa, bot kanalga o'zi post joylaydi:
- admin **yangi anime** qo'shganda: poster + janr/yil/holat/tavsif + «▶️ Botda ko'rish» tugmasi;
- admin **yangi qism** qo'shganda: «🔔 Yangi qism chiqdi!» posti + «▶️ Ko'rish» tugmasi (video kanalga tashlanmaydi, bot orqali ochiladi).

Tugmalar `t.me/BOT?start=anime_ID` / `ep_ID` havolasiga olib boradi, `/start` buni taniydi.

Sozlash: botni kanalga **admin** qilib qo'shing (kamida "Xabar yuborish" huquqi bilan).
Admin panelda:
- **🟢/🔴 Avto-post** - yoqish/o'chirish (bazada saqlanadi). Eski qismlarni ko'plab kiritayotganda o'chirib qo'ying, aks holda kanal to'lib ketadi.
- **📢 Kanalga post** - mavjud animeni ID bo'yicha qo'lda joylash (avto-post o'chiq bo'lsa ham ishlaydi).

## Obuna tekshiruvi
`REQUIRED_CHANNEL` berilsa, obuna **har bir xabar va tugma bosilganda** tekshiriladi (natija 1 daqiqa keshlanadi), faqat bir marta `/start`da emas. Adminlar tekshiruvdan o'tkaziladi.
Agar bot kanalda admin bo'lmasa yoki kanal noto'g'ri yozilgan bo'lsa (Telegram 400/403 qaytaradi), hamma bloklanadi va Logs'da `Obuna tekshiruvi xatosi` chiqadi. Tarmoq yoki Telegram'dagi vaqtinchalik xatoda esa foydalanuvchi bloklanmaydi.

## Qismlar orasida o'tish
Har bir video ostida **◀️ Oldingi / Keyingi ▶️** (fasllar bo'ylab ham), **📺 Qismlar** va **🎬 Anime** tugmalari bor. Ko'rilgan video hech qachon o'chirilmaydi; keyingi qismga o'tganda eski videodagi tugmalar olib tashlanadi.

## Admin: ID yoki nom
Qism qo'shish, tahrirlash, o'chirish va kanalga post uchun anime **ID** sini yoki **nomini** yozish mumkin. Bir nechta mos kelsa, bot ID'lari bilan ro'yxat ko'rsatadi. Ro'yxat 3900 belgidan oshsa, endi jimgina kesilmaydi, nom bo'yicha qidirish taklif qilinadi.
