import { InlineKeyboard, InputFile } from 'grammy';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import * as q from './db.js';
import { ADMIN_IDS, POST_CHANNEL } from './config.js';
import { createCache } from './cache.js';
import { parseSchedule } from './search.js';
const db=q.supabase, check=q.check;
export const archiveChannel=process.env.ARCHIVE_CHANNEL?.trim();
export const protectContent=process.env.PROTECT_CONTENT==='true';
const owners=new Set(ADMIN_IDS);
const escape=s=>String(s).replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
const adminCache=createCache({ttl:30000,max:1});
export async function refreshAdmins(force=false){
  if(force)adminCache.delete('admins');
  const rows=await adminCache.load('admins',async()=>check(await db.from('bot_admins').select('*')));
  ADMIN_IDS.clear(); for(const id of owners) ADMIN_IDS.add(id);
  for(const r of rows) ADMIN_IDS.add(Number(r.user_id));
}
export async function alertError(api,error){
  const raw=String(error?.description||error?.message||error).replace(/\b\d{6,}:[A-Za-z0-9_-]+/g,'[TOKEN]').replace(/eyJ[\w.-]+/g,'[KEY]');
  const fingerprint=createHash('sha256').update(raw.replace(/\d+/g,'#')).digest('hex');
  try {
    if(!check(await db.rpc('claim_error',{p_fingerprint:fingerprint}))) return;
    for(const id of ADMIN_IDS) await api.sendMessage(id,`⚠️ Bot xatosi\n<pre>${escape(raw.slice(0,2500))}</pre>`).catch(()=>{});
  }catch(e){console.error('Alert saqlanmadi:',e.message);}
}
export async function archiveVideo(ctx){
  if(!archiveChannel) return {};
  const m=await ctx.api.copyMessage(archiveChannel,ctx.chat.id,ctx.msg.message_id);
  return {archive_chat_id:archiveChannel,archive_message_id:m.message_id};
}
export async function installFeatures(bot,states,{isAdmin,sendEpisode,showAnime,mainMenu}){
  await refreshAdmins(true);
  const stateCache=createCache({ttl:300000,max:5000});
  const activityCache=createCache({ttl:60000,max:5000});
  // One replica; sequentialize keeps updates from the same user in order.
  bot.use(async(ctx,next)=>{
    if(!ctx.from || ctx.chat?.type!=='private') return;
    if(ctx.myChatMember){activityCache.delete(ctx.from.id);return next();}
    const uid=ctx.from.id;
    const ref=ctx.msg?.text?.match(/^\/start(?:@\w+)? ref_(\d+)$/);
    const day=new Date(Date.now()+18000000).toISOString().slice(0,10);
    const touch=async()=>{
      if(activityCache.get(uid)===day)return;
      const previous=ref ? check(await db.from('users').select('user_id').eq('user_id',uid).maybeSingle()) : null;
      await Promise.all([
        q.saveUser(ctx.from),
        (async()=>check(await db.from('daily_activity').upsert({user_id:uid,day},{onConflict:'user_id,day'})))()
      ]);
      if(ref && !previous && Number(ref[1])!==uid){
        const inviter=check(await db.from('users').select('user_id').eq('user_id',ref[1]).maybeSingle());
        if(inviter)check(await db.from('referrals').insert({user_id:uid,referrer_id:Number(ref[1])}));
      }
      activityCache.set(uid,day);
    };
    const [saved]=await Promise.all([
      stateCache.load(uid,async()=>check(await db.from('bot_states').select('state').eq('user_id',uid).maybeSingle())?.state??null),
      refreshAdmins(),touch()
    ]);
    if(saved)states.set(uid,structuredClone(saved));else states.delete(uid);
    const before=JSON.stringify(saved);
    try {await next();} finally {
      const state=states.get(uid)??null;
      try {
        if(JSON.stringify(state)!==before){
          if(state)check(await db.from('bot_states').upsert({user_id:uid,state,updated_at:new Date().toISOString()}));
          else check(await db.from('bot_states').delete().eq('user_id',uid));
        }
        stateCache.set(uid,structuredClone(state));
      }catch(e){stateCache.delete(uid);throw e;}
      finally {states.delete(uid);}
    }
  });
  bot.on('my_chat_member',async ctx=>{check(await db.from('users').update({blocked:['kicked','left'].includes(ctx.myChatMember.new_chat_member.status)}).eq('user_id',ctx.from.id));});
  bot.callbackQuery('random',async ctx=>{
    const rows=await q.getAnimes();
    if(!rows.length)return ctx.answerCallbackQuery({text:'Katalog bo‘sh.'});
    return showAnime(ctx,rows[Math.floor(Math.random()*rows.length)].id);
  });
  bot.callbackQuery('latest',async ctx=>{
    const rows=check(await db.from('episodes').select('id,season,episode,anime(title)').order('created_at',{ascending:false}).order('id',{ascending:false}).limit(20));
    const kb=new InlineKeyboard();for(const e of rows)kb.text(`${e.anime?.title} S${e.season} E${e.episode}`,`episode:${e.id}`).row();
    await ctx.reply(rows.length?'🆕 So‘nggi qismlar':'Hali qismlar yo‘q.',{reply_markup:kb.text('⬅️ Menyu','home')});await ctx.answerCallbackQuery();
  });
  bot.callbackQuery(/^resume:(\d+)$/,async ctx=>{
    const aid=Number(ctx.match[1]),eps=await q.getEpisodes(aid),progress=(await q.getProgress(ctx.from.id)).find(p=>p.anime_id===aid);
    const i=eps.findIndex(e=>e.id===progress?.episode_id),ep=eps[i+1]||eps[i]||eps[0];
    if(!ep)return ctx.answerCallbackQuery({text:'Hali qism yo‘q.'});
    await ctx.answerCallbackQuery();const r=await sendEpisode(ctx,ep.id);if(!r.ok)await ctx.reply(r.text);
  });
  bot.callbackQuery('referral',async ctx=>{
    const {count,error}=await db.from('referrals').select('*',{count:'exact',head:true}).eq('referrer_id',ctx.from.id);if(error)throw error;
    await ctx.reply(`👥 Taklif qilingan yangi foydalanuvchilar: ${count}\nhttps://t.me/${bot.botInfo.username}?start=ref_${ctx.from.id}`);await ctx.answerCallbackQuery();
  });
  const prompts={bulk:'Anime ID | fasl | boshlang‘ich qism (masalan: 1 | 1 | 5)',epedit:'Tahrirlanadigan qism ID sini yuboring.',epdelete:'O‘chiriladigan qism ID sini yuboring.',admins:'Admin ID: qo‘shish uchun +123456; olish uchun -123456.',schedule:'post yoki broadcast yozing.',archive:'Eski videolarni arxivlash uchun HA yozing.'};
  bot.callbackQuery(/^v3:(bulk|epedit|epdelete|admins|schedule|archive)$/,async ctx=>{
    if(!isAdmin(ctx.from.id))return ctx.answerCallbackQuery({text:'Ruxsat yo‘q'});
    states.set(ctx.from.id,{step:`v3_${ctx.match[1]}`,data:{}});await ctx.reply(prompts[ctx.match[1]]+'\n/cancel — bekor qilish');await ctx.answerCallbackQuery();
  });
  bot.callbackQuery(/^confirm:(anime|episode):(\d+)$/,async ctx=>{
    if(!isAdmin(ctx.from.id))return ctx.answerCallbackQuery({text:'Ruxsat yo‘q'});
    const st=states.get(ctx.from.id),kind=ctx.match[1],id=Number(ctx.match[2]);
    if(st?.step!=='v3_confirm'||st.data.kind!==kind||st.data.id!==id)return ctx.answerCallbackQuery({text:'Tasdiq eskirgan.'});
    if(kind==='anime')await q.deleteAnime(id);else{
      check(await db.from('episodes').delete().eq('id',id));check(await db.from('progress').delete().eq('episode_id',id));
    }
    states.delete(ctx.from.id);await ctx.editMessageText('✅ O‘chirildi.');await ctx.answerCallbackQuery();
  });
  bot.callbackQuery('v3:stats',async ctx=>{
    if(!isAdmin(ctx.from.id))return ctx.answerCallbackQuery({text:'Ruxsat yo‘q'});
    const users=await q.fetchAll(()=>db.from('users').select('user_id,blocked').order('user_id'));
    const day=new Date(Date.now()+18000000).toISOString().slice(0,10);
    const activityResult=await db.from('daily_activity').select('user_id',{count:'exact',head:true}).eq('day',day);check(activityResult);const active=activityResult.count||0;
    const views=await q.fetchAll(()=>db.from('episode_views').select('id,episode_id').order('id'));
    const counts=new Map();for(const v of views)counts.set(v.episode_id,(counts.get(v.episode_id)||0)+1);
    const top=[...counts].sort((a,b)=>b[1]-a[1]).slice(0,10);
    let text=`📊 Faol (bloklamagan): ${users.filter(u=>!u.blocked).length}\nKetgan: ${users.filter(u=>u.blocked).length}\nBugun faol: ${active}\n\nEng ko‘p yuborilgan qismlar:\n`;
    for(const [id,n] of top){const e=await q.getEpisode(id);text+=`${escape(e?.anime_title||id)} S${e?.season} E${e?.episode}: ${n}\n`;}
    await ctx.reply(text);await ctx.answerCallbackQuery();
  });
  bot.callbackQuery('v3:export',async ctx=>{
    if(!owners.has(ctx.from.id))return ctx.answerCallbackQuery({text:'Faqat asosiy admin.'});
    await ctx.answerCallbackQuery({text:'Eksport tayyorlanmoqda'});
    const tables=['users','anime','episodes','stats','favorites','progress','ratings','notifications','bot_states','bot_admins','referrals','daily_activity','episode_views','jobs','job_deliveries','episode_duplicates_backup'];
    const snapshot={version:3,created_at:new Date().toISOString(),tables:{}};
    for(const table of tables)snapshot.tables[table]=await q.fetchAll(()=>db.from(table).select('*').order(table==='stats'?'key': ['anime','episodes','episode_views','jobs','episode_duplicates_backup'].includes(table)?'id':table==='job_deliveries'?'job_id':'user_id'));
    const data=gzipSync(JSON.stringify(snapshot));
    if(data.length>45*1024*1024)return ctx.reply('Eksport 45 MB dan katta. README dagi pg_dump usulidan foydalaning.');
    await ctx.replyWithDocument(new InputFile(data,`anique-backup-${Date.now()}.json.gz`),{protect_content:true});
  });
  bot.on('message',async(ctx,next)=>{
    const st=states.get(ctx.from.id);if(!st?.step.startsWith('v3_'))return next();
    if(/^\/(cancel|admin|start)(?:\s|$)/.test(ctx.msg.text||''))return next();
    if(!isAdmin(ctx.from.id)){states.delete(ctx.from.id);return;}
    const t=(ctx.msg.text||'').trim(),d=st.data;
    if(st.step==='v3_bulk'){
      const nums=t.split('|').map(x=>Number(x.trim()));
      if(nums.length!==3||nums.some(n=>!Number.isSafeInteger(n)||n<1)||!await q.getAnime(nums[0]))return ctx.reply('Anime ID | fasl | boshlang‘ich qism ni to‘g‘ri kiriting.');
      st.step='ae_file';Object.assign(d,{anime_id:nums[0],season:nums[1],episode:nums[2],title:'',bulk:true});return ctx.reply('Videolarni ketma-ket yuboring. /cancel — tugatish.');
    }
    if(st.step==='v3_epedit'||st.step==='v3_epdelete'){
      if(!/^\d+$/.test(t))return ctx.reply('Qism ID raqamini kiriting.');
      const ep=await q.getEpisode(Number(t));if(!ep)return ctx.reply('Qism topilmadi.');
      if(st.step==='v3_epdelete'){
        st.step='v3_confirm';st.data={kind:'episode',id:ep.id};
        return ctx.reply(`🗑 ${escape(ep.anime_title)} S${ep.season} E${ep.episode} o‘chirilsinmi?`,{reply_markup:new InlineKeyboard().text('Ha, o‘chirish',`confirm:episode:${ep.id}`).text('Bekor','home')});
      }
      st.step='v3_epmeta';st.data={id:ep.id};return ctx.reply('fasl | qism | yangi nom (nomsiz: -)');
    }
    if(st.step==='v3_epmeta'){
      const [season,episode,...title]=t.split('|').map(x=>x.trim());
      if(!/^[1-9]\d*$/.test(season)||!/^[1-9]\d*$/.test(episode)||!title.length)return ctx.reply('Format: 1 | 2 | Qism nomi');
      Object.assign(d,{season:Number(season),episode:Number(episode),title:title.join('|')==='-'?'':title.join('|')});st.step='v3_epvideo';return ctx.reply('Yangi video yoki /skip yuboring.');
    }
    if(st.step==='v3_epvideo'){
      if(!ctx.msg.video && t!=='/skip')return ctx.reply('Video yoki /skip yuboring.');
      const {id,...patch}=d;
      if(ctx.msg.video)Object.assign(patch,{file_id:ctx.msg.video.file_id,archive_chat_id:null,archive_message_id:null},await archiveVideo(ctx));
      const r=await db.from('episodes').update(patch).eq('id',id);if(r.error?.code==='23505')return ctx.reply('Bu fasl/qism mavjud. /cancel qilib qayta tanlang.');check(r);states.delete(ctx.from.id);return ctx.reply('✅ Qism yangilandi.');
    }
    if(st.step==='v3_admins'){
      if(!owners.has(ctx.from.id))return ctx.reply('Faqat ADMIN_IDS dagi asosiy admin boshqaradi.');
      if(!/^[+-]\d+$/.test(t))return ctx.reply('+ID yoki -ID kiriting.');
      const id=Number(t.slice(1));if(!Number.isSafeInteger(id)||id<1)return ctx.reply('ID noto‘g‘ri.');
      if(owners.has(id))return ctx.reply('Asosiy adminni faqat ADMIN_IDS orqali o‘zgartirish mumkin.');
      check(t[0]==='+'?await db.from('bot_admins').upsert({user_id:id}):await db.from('bot_admins').delete().eq('user_id',id));await refreshAdmins(true);states.delete(ctx.from.id);return ctx.reply('✅ Adminlar yangilandi.');
    }
    if(st.step==='v3_schedule'){
      if(!['post','broadcast'].includes(t))return ctx.reply('post yoki broadcast yozing.');
      if(t==='post'&&!POST_CHANNEL)return ctx.reply('POST_CHANNEL sozlanmagan.');
      d.kind=t;st.step='v3_time';return ctx.reply('Toshkent vaqti: YYYY-MM-DD HH:mm. Masalan: 2026-12-01 20:00');
    }
    if(st.step==='v3_time'){
      try{d.run_at=parseSchedule(t);}catch(e){return ctx.reply(e.message);}
      st.step='v3_content';return ctx.reply('Rejalashtiriladigan matn, rasm yoki videoni yuboring.');
    }
    if(st.step==='v3_content'){
      if(!ctx.msg.text&&!ctx.msg.photo&&!ctx.msg.video)return ctx.reply('Matn, rasm yoki video yuboring.');
      let source_chat=String(ctx.chat.id),source_message=ctx.msg.message_id;
      if(archiveChannel){const m=await ctx.api.copyMessage(archiveChannel,ctx.chat.id,source_message);source_chat=archiveChannel;source_message=m.message_id;}
      check(await db.from('jobs').insert({...d,owner_id:ctx.from.id,source_chat,source_message}));states.delete(ctx.from.id);return ctx.reply('✅ Reja saqlandi. /jobs — ko‘rish; /canceljob ID — bekor qilish.');
    }
    if(st.step==='v3_archive'){
      if(!archiveChannel)return ctx.reply('ARCHIVE_CHANNEL sozlanmagan.');
      if(t!=='HA')return ctx.reply('HA yozing yoki /cancel.');
      let n=0;
      for(const a of await q.getAnimes())for(const ep of await q.getEpisodes(a.id))if(!ep.archive_message_id){
        const m=await ctx.api.sendVideo(archiveChannel,ep.file_id);
        check(await db.from('episodes').update({archive_chat_id:archiveChannel,archive_message_id:m.message_id}).eq('id',ep.id));n++;
      }
      states.delete(ctx.from.id);return ctx.reply(`✅ ${n} ta video arxivlandi.`);
    }
    return ctx.reply('Tasdiqlash tugmasini bosing yoki /cancel.');
  });
  bot.command('jobs',async ctx=>{
    if(!isAdmin(ctx.from.id))return;
    const rows=check(await db.from('jobs').select('*').order('id',{ascending:false}).limit(30));
    await ctx.reply(rows.map(j=>`#${j.id} ${j.kind} ${j.status}${j.last_error ? " ⚠️ "+escape(j.last_error) : ""} ${new Date(j.run_at).toLocaleString('uz-UZ',{timeZone:'Asia/Tashkent'})}`).join('\n')||'Rejalar yo‘q.');
  });
  bot.command('canceljob',async ctx=>{
    if(!isAdmin(ctx.from.id)||!/^\d+$/.test(ctx.match))return;
    check(await db.from('jobs').update({status:'cancelled'}).eq('id',Number(ctx.match)).in('status',['pending','running']));await ctx.reply('Reja bekor qilindi (yuborilgan xabarlar qoladi).');
  });
}

export function startScheduler(bot){
  let busy=false;
  const tick=async()=>{
    if(busy)return;busy=true;
    try{
      const jobs=check(await db.from('jobs').select('*').in('status',['pending','running']).lte('run_at',new Date().toISOString()).order('id').limit(5));
      for(const job of jobs){
        try {
        await refreshAdmins();
        if(!ADMIN_IDS.has(Number(job.owner_id))){check(await db.from('jobs').update({status:'cancelled'}).eq('id',job.id));continue;}
        if(job.status==='pending'){
          const recipients=job.kind==='broadcast'?await q.allUserIds():[POST_CHANNEL];
          if(job.kind==='post'&&!POST_CHANNEL)throw new Error('POST_CHANNEL yo‘q');
          // Resolve @channel to numeric ID for durable delivery keys.
          for(const target of recipients){const id=String(target).startsWith('@')?(await bot.api.getChat(target)).id:Number(target);check(await db.from('job_deliveries').upsert({job_id:job.id,chat_id:id},{onConflict:'job_id,chat_id',ignoreDuplicates:true}));}
          check(await db.from('jobs').update({status:'running'}).eq('id',job.id));
        }
        const deliveries=await q.fetchAll(()=>db.from('job_deliveries').select('*').eq('job_id',job.id).eq('status','pending').order('chat_id'));
        let cancelled=false;
        for(const delivery of deliveries){
          const current=check(await db.from('jobs').select('status').eq('id',job.id).single());if(current.status==='cancelled'){cancelled=true;break;}
          const user=check(await db.from('users').select('blocked').eq('user_id',delivery.chat_id).maybeSingle());
          if(job.kind==='broadcast'&&user?.blocked){check(await db.from('job_deliveries').update({status:'blocked'}).eq('job_id',job.id).eq('chat_id',delivery.chat_id));continue;}
          try{await bot.api.copyMessage(delivery.chat_id,job.source_chat,job.source_message);check(await db.from('job_deliveries').update({status:'sent'}).eq('job_id',job.id).eq('chat_id',delivery.chat_id));}
          catch(e){if(e.error_code===403||e.error_code===400){check(await db.from('job_deliveries').update({status:'failed'}).eq('job_id',job.id).eq('chat_id',delivery.chat_id));}else throw e;}
        }
        if(!cancelled){
          const failures=await db.from('job_deliveries').select('*',{count:'exact',head:true}).eq('job_id',job.id).eq('status','failed');check(failures);
          check(await db.from('jobs').update({status:failures.count?'done_with_errors':'done',last_error:failures.count?`${failures.count} ta xabar yuborilmadi`:null}).eq('id',job.id));
        }
        } catch(e) {
          check(await db.from('jobs').update({last_error:String(e.description||e.message||e).slice(0,500)}).eq('id',job.id));
          await alertError(bot.api,e);
        }
      }
    }catch(e){await alertError(bot.api,e);}finally{busy=false;}
  };
  const timer=setInterval(()=>void tick(),15000);void tick();return ()=>clearInterval(timer);
}
