# v3.1 tezlik tuzatishi

v3 o‘rnatilgan bo‘lsa yangi SQL kerak emas: kodni almashtiring, `npm ci --omit=dev`, restart. v2 dan o‘tishda quyidagi migratsiya qadamlarini bajaring.

- Har bosishda adminlar, foydalanuvchi, faollik va holat uchun ketma-ket so‘rovlar olib tashlandi.
- Admin ro‘yxati 30 soniya keshlanadi; bot ichida o‘zgartirilganda darhol yangilanadi. Bazadan qo‘lda o‘zgartirilsa 30 soniyagacha kechikishi mumkin.
- Foydalanuvchi faolligi daqiqada bir, kun almashganda darhol yoziladi. Oxirgi faollik vaqti aniqligi 1 daqiqa.
- Jarayon holati 5 daqiqa keshlanadi, faqat o‘zgarganda bazaga yoziladi. Restartdan keyin bazadan qayta olinadi; o‘chirish tasdiqlari saqlanadi.
- Keshlarda ko‘pi bilan 5000 foydalanuvchi; bir foydalanuvchining parallel yangilanishlari tartib bilan bajariladi. Bitta replica talabi saqlanadi.
- Anime sahifasi mustaqil ma’lumotlarni parallel oladi. Qismlar soni uchun butun video ro‘yxati yuklanmaydi.
- Testda faol kesh bilan ketma-ket ikki oddiy tugma bosilishi umumiy middleware uchun 0 ta DB so‘rovi qilishi tekshirildi. Sahifaning o‘z ma’lumot so‘rovlari bundan alohida.

Bu koddagi ortiqcha kutishlarni kamaytiradi; haqiqiy server/Telegram tarmoq kechikishlari bu muhitda o‘lchanmagan.

# Anique Dubbing v3.1

Node.js + grammY + Supabase Telegram anime katalogi. Interfeys o‘zbekcha.

## Mavjud v2 dan yangilash

1. Eski botni to‘xtating. Supabase bazangizdan zaxira oling.
2. Supabase SQL Editor’da **migration-v3.sql** ni ishga tushiring. Yangi loyiha bo‘lsa avval **schema.sql**, keyin **migration-v3.sql**.
3. Fayllarni yangilang. `_env.example` ni `.env` qilib nusxalang, o‘zingizning sozlamalaringizni kiriting. Render’da Environment bo‘limidan kiriting.
4. `npm ci --omit=dev`, keyin `npm start`. Node 24.21+ kerak. Render Build: `npm ci --omit=dev`; Start: `npm start`.
5. Telegram’da asosiy admin /start, /admin yuborsin. Admin xabar olishi uchun botni avval ochgan bo‘lishi kerak.

Migratsiya anime va foydalanuvchilarni saqlaydi. `(anime_id,season,episode)` dublikatlaridan eng kichik ID qoladi; qolgan yozuvlar `episode_duplicates_backup` ga nusxalanadi, progress qolgan qismga yo‘naltiriladi. Migratsiyani qayta ishlatish mumkin. Botni migratsiya tugagandan keyin ishga tushiring.

## Qo‘shilgan imkoniyatlar

- Kirill va lotin nomlari bir xil qidiruv shakliga keltiriladi: `Naruto` ↔ `Наруто`, `O‘zbekiston` ↔ `Ўзбекистон`. Bu transliteratsiya, tarjima emas: inglizcha/ruscha boshqa nomlarni alohida sinonim sifatida kiritish kerak.
- Qidiruv: `nom | janr | yil`. Masalan `Naruto | Action | 2002`, `- | Fantasy | 2024`, yoki faqat nom. Janr vergul bilan ajratilgan janrlardan biriga mos bo‘lishi kerak. Natija yo‘q bo‘lsa taklif tugmasi chiqadi.
- Anime sahifasida davom ettirish va ulashish. Davom ettirish oxirgi yuborilgan qismdan keyingisini, oxirgi qism bo‘lsa o‘sha qismni ochadi.
- Tasodifiy anime, so‘nggi qo‘shilgan 20 qism, kuzatuv xabarida Ko‘rish havolasi. Qismlar 20 tadan sahifalanadi.
- Qismlar uchun bazada UNIQUE cheklovi; anime va qism o‘chirish tasdiqlanadi.
- Qism tahriri: qism ID → fasl | qism | nom → video yoki /skip. Qism ID qo‘shilganda javobda ko‘rsatiladi; eksportdan ham topiladi.
- Ko‘p video: anime ID | fasl | boshlang‘ich qism → videolarni ketma-ket yuborish. Muvaffaqiyatli yozilganda raqam oshadi; dublikatda to‘xtaydi. /cancel tugatadi.
- Adminlar: +ID yoki -ID. Faqat ADMIN_IDS dagi asosiy adminlar boshqaradi. Qo‘shilgan adminlar bazada saqlanadi, restart kerak emas.
- Admin jarayonlari va qidiruv holati bazada saqlanadi. /cancel, /admin, /start holatni bekor qiladi.
- Bir xil normallashtirilgan xato haqida 10 daqiqada bir marta adminga xabar. Botning o‘zi Telegram yoki bazaga ulana olmasa, Telegram alerti kafolatlanmaydi; hosting loglari ham kerak.
- Faol (bloklamagan), ketgan (bloklagan), Toshkent bo‘yicha bugungi faollik va eng ko‘p yuborilgan qismlar. Bu videoning tomosha qilingan davomiyligi emas; tarixiy v2 qismlar bo‘yicha batafsil hisob v3 dan boshlanadi.
- Referal havolasi yangi foydalanuvchining birinchi kirishini hisoblaydi; o‘zini taklif qilish hisoblanmaydi. Sovrin yoki pul tizimi yo‘q.
- Bir nechta majburiy kanal: REQUIRED_CHANNELS JSON; bot har birida admin. Tekshiruv xatosida kirish yopiladi. Muvaffaqiyatli obuna 60 soniya keshlanadi.

## Arxiv kanal va videolar

Yopiq kanal yarating, botga xabar yozish huquqini bering, `ARCHIVE_CHANNEL=-100...` kiriting. Endi yangi videolar avval arxivga nusxalanadi, bazada kanal ID va xabar ID saqlanadi. Ko‘rishda copyMessage ishlaydi. `PROTECT_CONTENT=true` foydalanuvchiga yuborilgan videoni Telegram orqali saqlash/forward qilishni cheklaydi; ekran yozuviga to‘liq himoya emas.

Eski videolar uchun /admin → **Arxivga ko‘chirish** → HA. Amaldagi eski bot videolarni hali ocholayotgan paytda bajaring. Uzilsa yana boshlash mumkin: arxivlanganlari o‘tkazib yuboriladi. Arxiv xabarlarini o‘chirmang, kanalning o‘zida kontentni nusxalashni cheklamang. Yangi bot yaratilsa uni ham shu kanalga admin qilib qo‘ying.

`file_id` botga tegishli; shu bot tokenini yangilash yangi bot yaratish bilan bir xil emas. Arxiv sozlanmasa eski file_id rejimi qoladi. Oldingi botga kira olmasangiz, uning file_id larini yangi botga avtomatik o‘tkazib bo‘lmaydi. Posterlar hali file_id bilan ishlaydi; yangi botga o‘tishda posterlarni qayta yuklash kerak bo‘lishi mumkin.

## Rejalashtirish va broadcast

/admin → Rejalashtirish → `post` yoki `broadcast` → `YYYY-MM-DD HH:mm` → xabar. Vaqt **Asia/Tashkent, UTC+5**. Masalan 2026-12-01 20:00. Post POST_CHANNEL ga yuboriladi. Oddiy Broadcast ham bazadagi navbat orqali ishlaydi.

`/jobs` oxirgi 30 reja holatini, `/canceljob ID` kelgusi yuborishlarni bekor qiladi. Rejalar 15 soniyada tekshiriladi. Bot uxlab qolsa/o‘chiq bo‘lsa, uyg‘ongandan keyin muddati kelgan rejalar yuboriladi; aniq daqiqada yetkazish uchun doimiy ishlaydigan hosting kerak.

Yuborilgan qabul qiluvchilar bazada belgilanadi, restartdan keyin qolganlar davom etadi. Telegram yuborishi va DB tasdig‘i orasida keskin uzilish bo‘lsa bir xabar takror yuborilishi mumkin (Telegram copyMessage idempotency kaliti bermaydi). Botni **bitta replica** bilan ishlating; bu versiya ko‘p serverli scheduler emas. Bekor qilish allaqachon yuborilgan xabarlarni qaytarmaydi. Bloklanganlar broadcast’dan chiqariladi. 429 uchun kutish va takror urinish bor.

Arxiv yoqilgan rejalashtirilgan xabar arxivda saqlanadi. Oddiy broadcast yoki arxivsiz rejada manba admin chatidagi xabar: reja tugamaguncha o‘chirmang. Reja yaratgan admin olib tashlansa, navbatdagi rejasi bekor qilinadi.

## Zaxira

/admin → **Eksport**, faqat asosiy admin. Barcha asosiy jadvallar `.json.gz` faylda Telegram orqali keladi (45 MB gacha). Bu qulay ma’lumot nusxasi, SQL schema va bitta tranzaksiyadagi snapshot emas; faol yozuvlar vaqtida jadvallar orasida farq bo‘lishi mumkin. Telegram videolarining baytlari emas, manzillari saqlanadi. Faylda foydalanuvchi ma’lumotlari bor, uni ochiq joyga yubormang.

To‘liq tiklanadigan PostgreSQL backup uchun PostgreSQL mijozini o‘rnatib, Supabase Connect bo‘limidagi direct/session pooler ulanishini `DATABASE_URL` ga bering (parolni logga chiqarmang):

```sh
pg_dump --dbname="$DATABASE_URL" --format=custom --no-owner --no-acl --schema=public --file=anique-backup.dump
# Bo‘sh sinov bazasiga tiklash:
pg_restore --dbname="$RESTORE_DATABASE_URL" --no-owner --no-acl anique-backup.dump
```

Buni o‘z serveringiz cron/hosting scheduler’ida haftalik qilib qo‘yish mumkin. Ushbu ZIP avtomatik tashqi backup jadvalini yaratmaydi; admin Eksport tugmasi tayyor. Tiklashni avval alohida sinov bazasida tekshiring. ZIP’dagi `anique.db` avvalgi versiyadan saqlangan eski SQLite fayli; v3 undan foydalanmaydi.

## Polling / webhook

Standart `BOT_MODE=polling`: @grammyjs/runner foydalanuvchilarni parallel, bitta foydalanuvchi jarayonlarini tartib bilan ishlaydi. Kiruvchi so‘rovlarda soniyalik limit, chiquvchi xabarlarda taxminan 18/s umumiy cheklov bor.

Webhook: `BOT_MODE=webhook`, `WEBHOOK_URL=https://YOUR-SERVICE.onrender.com/telegram`, `WEBHOOK_SECRET` tasodifiy 16–256 ta A–Z/a–z/0–9/_/- belgilar. Maxfiy header tekshiriladi. Polling va webhook’ni bir bot uchun bir vaqtda yoqmang. Webhook’dan polling’ga o‘tishda eski webhook avtomatik olib tashlanadi. Katta eski video arxiv migratsiyasini polling rejimida bajaring: webhook so‘rovining vaqt chegarasi bor.

Health endpoint DB ishlasa 200, ishlamasa 503 qaytaradi. Health so‘rovi bepul hostingning doim uyg‘oq ishlashini kafolatlamaydi. SUPABASE_SERVICE_ROLE_KEY faqat serverda bo‘lsin; public/publishable kalit bu bot uchun yetarli emas.

## Tekshiruv

```sh
npm ci
npm test
npm run check
```

Testlar: kirill/lotin, janr/yil, Toshkent sanalari, PostgreSQL migratsiyasini takror bajarish, dublikat zaxirasi/progress/UNIQUE/RLS, xato intervali, admin ruxsatlari, holatni qayta yuklash, bulk va o‘chirish tasdig‘i. SQL test PGlite’da, bot oqimlari Telegram/Supabase maketlari bilan bajariladi. Haqiqiy token va baza bilan jonli tekshiruv alohida talab qilinadi.

Rasmiy hujjatlar: https://core.telegram.org/bots/api#copymessage · https://grammy.dev/plugins/runner · https://grammy.dev/guide/deployment-types
