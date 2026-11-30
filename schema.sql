-- Anique Dubbing bot: Supabase (Postgres) sxemasi, v3
-- Supabase -> SQL Editor -> New query -> shu kodni qo'yib Run bosing.
-- Fayl qayta ishga tushirishga xavfsiz: yangi loyihada hammasini yaratadi, eski (v2) bazani esa v3 ga yangilaydi.
-- MUHIM: supabase-js jadval yarata olmaydi, shuning uchun bu faylni QO'LDA ishga tushirish shart.

CREATE TABLE IF NOT EXISTS users(
  user_id BIGINT PRIMARY KEY,
  username TEXT,
  first_name TEXT,
  created_at TIMESTAMPTZ DEFAULT now()
);
ALTER TABLE users ADD COLUMN IF NOT EXISTS blocked BOOLEAN NOT NULL DEFAULT false;   -- botni bloklagan
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_seen TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS referred_by BIGINT;                       -- kim taklif qilgan
CREATE INDEX IF NOT EXISTS users_referred_by_idx ON users(referred_by) WHERE referred_by IS NOT NULL;

CREATE TABLE IF NOT EXISTS anime(
  id BIGSERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  poster_file_id TEXT DEFAULT '',
  genre TEXT DEFAULT '',
  year INTEGER DEFAULT 0,
  status TEXT DEFAULT 'Ongoing',
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS episodes(
  id BIGSERIAL PRIMARY KEY,
  anime_id BIGINT NOT NULL REFERENCES anime(id) ON DELETE CASCADE,
  season INTEGER NOT NULL DEFAULT 1,
  episode INTEGER NOT NULL,
  title TEXT DEFAULT '',
  file_id TEXT DEFAULT '',
  created_at TIMESTAMPTZ DEFAULT now()
);
-- Arxiv kanal: video yopiq kanalda turadi, bot copyMessage bilan yuboradi (token almashsa ham ishlaydi)
ALTER TABLE episodes ADD COLUMN IF NOT EXISTS archive_chat_id BIGINT;
ALTER TABLE episodes ADD COLUMN IF NOT EXISTS archive_msg_id BIGINT;
ALTER TABLE episodes ALTER COLUMN file_id DROP NOT NULL;
ALTER TABLE episodes ALTER COLUMN file_id SET DEFAULT '';
CREATE INDEX IF NOT EXISTS episodes_created_idx ON episodes(created_at DESC);

-- Bir xil (anime, fasl, qism) ikki marta bo'lmasin. Eski dublikatlar tozalanadi: eng birinchi kiritilgani qoladi,
-- dublikatni ko'rgan foydalanuvchilar progressi qolgan qismga o'tkaziladi.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'episodes_anime_season_episode_key') THEN
    IF to_regclass('public.progress') IS NOT NULL THEN
      UPDATE progress p SET episode_id = d.keep_id
      FROM (SELECT id, MIN(id) OVER (PARTITION BY anime_id, season, episode) AS keep_id FROM episodes) d
      WHERE p.episode_id = d.id AND d.id <> d.keep_id;
    END IF;
    DELETE FROM episodes e USING episodes k
      WHERE e.anime_id = k.anime_id AND e.season = k.season AND e.episode = k.episode AND e.id > k.id;
    ALTER TABLE episodes ADD CONSTRAINT episodes_anime_season_episode_key UNIQUE (anime_id, season, episode);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS stats(
  key TEXT PRIMARY KEY,
  value BIGINT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS favorites(
  user_id BIGINT NOT NULL,
  anime_id BIGINT NOT NULL REFERENCES anime(id) ON DELETE CASCADE,
  PRIMARY KEY(user_id, anime_id)
);

CREATE TABLE IF NOT EXISTS progress(
  user_id BIGINT NOT NULL,
  anime_id BIGINT NOT NULL REFERENCES anime(id) ON DELETE CASCADE,
  episode_id BIGINT NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT now(),
  PRIMARY KEY(user_id, anime_id)
);

CREATE TABLE IF NOT EXISTS ratings(
  user_id BIGINT NOT NULL,
  anime_id BIGINT NOT NULL REFERENCES anime(id) ON DELETE CASCADE,
  rating INTEGER NOT NULL,
  PRIMARY KEY(user_id, anime_id)
);

CREATE TABLE IF NOT EXISTS notifications(
  user_id BIGINT NOT NULL,
  anime_id BIGINT NOT NULL REFERENCES anime(id) ON DELETE CASCADE,
  PRIMARY KEY(user_id, anime_id)
);

-- ---- v3: yangi jadvallar ----
-- Bot ichidan qo'shilgan adminlar (ADMIN_IDS dagilar "bosh admin", ular bu yerda bo'lmasa ham admin)
CREATE TABLE IF NOT EXISTS admins(
  user_id BIGINT PRIMARY KEY,
  added_by BIGINT,
  created_at TIMESTAMPTZ DEFAULT now()
);

-- Majburiy obuna kanallari (REQUIRED_CHANNEL env ham hisobga olinadi)
CREATE TABLE IF NOT EXISTS channels(
  chat TEXT PRIMARY KEY,          -- -100... ID
  url TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ DEFAULT now()
);

-- Admin/foydalanuvchi jarayonlari (restartda yo'qolmasligi uchun)
CREATE TABLE IF NOT EXISTS user_states(
  user_id BIGINT PRIMARY KEY,
  step TEXT NOT NULL,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ DEFAULT now()
);

-- Broadcast va kanal postlari (darhol yoki rejalashtirilgan). cursor: qaysi user_id gacha yuborilgani (restartdan keyin davom etadi)
CREATE TABLE IF NOT EXISTS jobs(
  id BIGSERIAL PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('broadcast', 'channel')),
  src_chat_id BIGINT NOT NULL,
  src_msg_id BIGINT NOT NULL,
  run_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'done', 'cancelled', 'failed')),
  cursor BIGINT NOT NULL DEFAULT 0,
  sent INTEGER NOT NULL DEFAULT 0,
  failed INTEGER NOT NULL DEFAULT 0,
  blocked INTEGER NOT NULL DEFAULT 0,
  created_by BIGINT,
  heartbeat TIMESTAMPTZ,
  error TEXT,
  created_at TIMESTAMPTZ DEFAULT now(),
  finished_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS jobs_due_idx ON jobs(run_at) WHERE status IN ('pending', 'running');

-- Kunlik faol foydalanuvchilar (har foydalanuvchi kuniga bitta qator)
CREATE TABLE IF NOT EXISTS daily_activity(
  day DATE NOT NULL,
  user_id BIGINT NOT NULL,
  PRIMARY KEY(day, user_id)
);

-- Har bir qism necha marta ochilgan
CREATE TABLE IF NOT EXISTS episode_views(
  episode_id BIGINT PRIMARY KEY REFERENCES episodes(id) ON DELETE CASCADE,
  views BIGINT NOT NULL DEFAULT 0
);

-- Xavfsizlik: ochiq REST API (anon kalit) orqali hech kim o'qiy/yoza olmasin.
-- Bot service_role kaliti bilan ulanadi, u RLS ni chetlab o'tadi.
ALTER TABLE users          ENABLE ROW LEVEL SECURITY;
ALTER TABLE anime          ENABLE ROW LEVEL SECURITY;
ALTER TABLE episodes       ENABLE ROW LEVEL SECURITY;
ALTER TABLE stats          ENABLE ROW LEVEL SECURITY;
ALTER TABLE favorites      ENABLE ROW LEVEL SECURITY;
ALTER TABLE progress       ENABLE ROW LEVEL SECURITY;
ALTER TABLE ratings        ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications  ENABLE ROW LEVEL SECURITY;
ALTER TABLE admins         ENABLE ROW LEVEL SECURITY;
ALTER TABLE channels       ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_states    ENABLE ROW LEVEL SECURITY;
ALTER TABLE jobs           ENABLE ROW LEVEL SECURITY;
ALTER TABLE daily_activity ENABLE ROW LEVEL SECURITY;
ALTER TABLE episode_views  ENABLE ROW LEVEL SECURITY;

-- ---- Bot ishlatadigan funksiyalar (RPC) ----
CREATE OR REPLACE FUNCTION add_stat(p_key TEXT, p_amount BIGINT DEFAULT 1)
RETURNS VOID LANGUAGE sql AS $$
  INSERT INTO stats(key, value) VALUES (p_key, p_amount)
  ON CONFLICT (key) DO UPDATE SET value = stats.value + excluded.value
$$;

CREATE OR REPLACE FUNCTION add_episode_view(p_eid BIGINT)
RETURNS VOID LANGUAGE sql AS $$
  INSERT INTO episode_views(episode_id, views)
  SELECT p_eid, 1 WHERE EXISTS (SELECT 1 FROM episodes WHERE id = p_eid)
  ON CONFLICT (episode_id) DO UPDATE SET views = episode_views.views + 1
$$;

-- Mashhur animelar (ko'rgan foydalanuvchilar soni bo'yicha, top 20)
CREATE OR REPLACE FUNCTION popular_animes()
RETURNS TABLE(id BIGINT, title TEXT, description TEXT, poster_file_id TEXT,
              genre TEXT, year INTEGER, status TEXT, views BIGINT)
LANGUAGE sql STABLE AS $$
  SELECT a.id, a.title, a.description, a.poster_file_id, a.genre, a.year, a.status,
         COUNT(p.episode_id) AS views
  FROM anime a LEFT JOIN progress p ON p.anime_id = a.id
  GROUP BY a.id
  ORDER BY views DESC, a.title
  LIMIT 20
$$;

-- Foydalanuvchi statistikasi. p_day: bugungi sana, p_since: bugun 00:00 (bot vaqt zonasida)
CREATE OR REPLACE FUNCTION user_stats(p_day DATE, p_since TIMESTAMPTZ)
RETURNS JSON LANGUAGE sql STABLE AS $$
  SELECT json_build_object(
    'total',     (SELECT COUNT(*) FROM users),
    'blocked',   (SELECT COUNT(*) FROM users WHERE blocked),
    'new_today', (SELECT COUNT(*) FROM users WHERE created_at >= p_since),
    'dau',       (SELECT COUNT(*) FROM daily_activity WHERE day = p_day),
    'wau',       (SELECT COUNT(DISTINCT user_id) FROM daily_activity WHERE day > p_day - 7),
    'mau',       (SELECT COUNT(DISTINCT user_id) FROM daily_activity WHERE day > p_day - 30),
    'referred',  (SELECT COUNT(*) FROM users WHERE referred_by IS NOT NULL)
  )
$$;

CREATE OR REPLACE FUNCTION top_referrers(p_limit INTEGER DEFAULT 5)
RETURNS TABLE(user_id BIGINT, first_name TEXT, username TEXT, invited BIGINT)
LANGUAGE sql STABLE AS $$
  SELECT r.referred_by, u.first_name, u.username, COUNT(*) AS invited
  FROM users r LEFT JOIN users u ON u.user_id = r.referred_by
  WHERE r.referred_by IS NOT NULL
  GROUP BY r.referred_by, u.first_name, u.username
  ORDER BY invited DESC
  LIMIT p_limit
$$;

-- Vaqti kelgan (yoki 3 daqiqadan beri "osilib qolgan") vazifalarni atomik egallash.
-- Ikkita bot nusxasi (deploy paytida) bir vazifani ikki marta olmaydi.
CREATE OR REPLACE FUNCTION claim_due_jobs()
RETURNS SETOF jobs LANGUAGE sql AS $$
  UPDATE jobs SET status = 'running', heartbeat = now()
  WHERE id IN (
    SELECT id FROM jobs
    WHERE (status = 'pending' AND run_at <= now())
       OR (status = 'running' AND heartbeat < now() - interval '3 minutes')
    ORDER BY run_at
    LIMIT 5
    FOR UPDATE SKIP LOCKED
  )
  RETURNING *
$$;

-- Funksiyalarni faqat bot (service_role) chaqira olsin, ochiq API orqali emas
REVOKE ALL ON FUNCTION add_stat(TEXT, BIGINT)    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION add_episode_view(BIGINT)  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION popular_animes()          FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION user_stats(DATE, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION top_referrers(INTEGER)    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION claim_due_jobs()          FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION add_stat(TEXT, BIGINT)   TO service_role;
GRANT EXECUTE ON FUNCTION add_episode_view(BIGINT) TO service_role;
GRANT EXECUTE ON FUNCTION popular_animes()         TO service_role;
GRANT EXECUTE ON FUNCTION user_stats(DATE, TIMESTAMPTZ) TO service_role;
GRANT EXECUTE ON FUNCTION top_referrers(INTEGER)   TO service_role;
GRANT EXECUTE ON FUNCTION claim_due_jobs()         TO service_role;

-- PostgREST yangi funksiya/ustunlarni darhol ko'rishi uchun
NOTIFY pgrst, 'reload schema';
