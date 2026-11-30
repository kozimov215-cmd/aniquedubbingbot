import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {normalize,matchesAnime,parseSearch,parseSchedule} from '../search.js';

test('Kirill/lotin va apostroflar',()=>{
  assert.equal(normalize('Наруто'),normalize('Naruto'));
  assert.equal(normalize('Ўзбекистон Ғалаба Қаҳрамон'),normalize("O‘zbekiston G‘alaba Qahramon"));
  assert.equal(normalize('Шамол'),normalize('Shamol'));
  assert(matchesAnime({title:'Наруто',genre:'Action, Fantasy',year:2002},'naruto','action',2002));
  assert(!matchesAnime({title:'Naruto',genre:'Action',year:2002},'наруто','action',2003));
  assert.deepEqual(parseSearch('- | Fantasy | 2002'),{query:'',genre:'Fantasy',year:2002});
  assert.throws(()=>parseSearch('Naruto | Action | abc'));
});
test('Toshkent vaqti va noto‘g‘ri sanalar',()=>{
  assert.equal(parseSchedule('2026-12-01 20:00',0),'2026-12-01T15:00:00.000Z');
  assert.throws(()=>parseSchedule('2026-02-30 20:00',0));
  assert.throws(()=>parseSchedule('2026-12-01 20:00',Date.UTC(2027,1,1)));
});
test('Migratsiya: dublikat zaxirasi, progress, unique, RLS va 10 daqiqalik alert',async()=>{
  const db=new PGlite();
  await db.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;');
  await db.exec(await readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  await db.exec("INSERT INTO anime(title) VALUES('Naruto'); INSERT INTO episodes(anime_id,season,episode,file_id) VALUES(1,1,1,'old'),(1,1,1,'duplicate'); INSERT INTO progress(user_id,anime_id,episode_id) VALUES(10,1,2);");
  const sql=await readFile(new URL('../migration-v3.sql',import.meta.url),'utf8');
  await db.exec(sql);await db.exec(sql);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM episodes')).rows[0].n,1);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM episode_duplicates_backup')).rows[0].n,1);
  assert.equal(Number((await db.query('SELECT episode_id FROM progress')).rows[0].episode_id),1);
  await assert.rejects(db.exec("INSERT INTO episodes(anime_id,season,episode,file_id) VALUES(1,1,1,'third')"),/duplicate key/);
  assert.equal((await db.query("SELECT claim_error('test') AS ok")).rows[0].ok,true);
  assert.equal((await db.query("SELECT claim_error('test') AS ok")).rows[0].ok,false);
  await db.exec("UPDATE error_alerts SET sent_at=now()-interval '11 minutes'");
  assert.equal((await db.query("SELECT claim_error('test') AS ok")).rows[0].ok,true);
  const tables=(await db.query("SELECT relname FROM pg_class WHERE relname IN ('jobs','bot_states','bot_admins','referrals','episode_duplicates_backup') AND relrowsecurity")).rows;
  assert.equal(tables.length,5);
  await db.close();
});
