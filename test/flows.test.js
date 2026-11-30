import test from 'node:test';
import assert from 'node:assert/strict';
process.env.SUPABASE_URL='https://example.supabase.co';process.env.SUPABASE_SERVICE_ROLE_KEY='test';process.env.ADMIN_IDS='1';
const {Bot}=await import('grammy');
const q=await import('../db.js');
const {installFeatures}=await import('../features.js');
const {ADMIN_IDS}=await import('../config.js');

test('Admin huquqi, restartdan keyin holat, bulk va o‘chirish tasdig‘i',async()=>{
  const data={users:[],bot_states:[],bot_admins:[],daily_activity:[],anime:[{id:7,title:'Naruto'}],episodes:[{id:9,anime_id:7,season:1,episode:1}],referrals:[]};
  let queries=0;
  const original=q.supabase.from;
  q.supabase.from=(table)=>{
    queries++;
    let filters=[],op='select',value,single=false;
    const chain={select(){return this;},eq(k,v){filters.push(r=>String(r[k])===String(v));return this;},order(){return this;},limit(){return this;},range(){return this;},maybeSingle(){single=true;return this;},single(){single=true;return this;},upsert(v){op='upsert';value=v;return this;},insert(v){op='insert';value=v;return this;},delete(){op='delete';return this;},update(v){op='update';value=v;return this;},then(resolve,reject){
      try{
        const rows=data[table] ||= [],matches=rows.filter(r=>filters.every(f=>f(r)));
        if(op==='upsert'){const old=rows.find(r=>r.user_id===value.user_id);if(old)Object.assign(old,structuredClone(value));else rows.push(structuredClone(value));}
        if(op==='insert')rows.push(structuredClone(value));
        if(op==='update')matches.forEach(r=>Object.assign(r,value));
        if(op==='delete')data[table]=rows.filter(r=>!matches.includes(r));
        return Promise.resolve({data:structuredClone(single?matches[0]||null:matches),error:null}).then(resolve,reject);
      }catch(e){return Promise.reject(e).then(resolve,reject);}
    }};return chain;
  };
  try{
    const info={id:999,is_bot:true,first_name:'Test',username:'test_bot'},sent=[];
    const make=async()=>{
      const bot=new Bot('123:test',{botInfo:info}),states=new Map();
      bot.api.config.use(async(_,method,payload)=>{sent.push({method,payload});return {ok:true,result:method==='answerCallbackQuery'?true:{message_id:100,chat:{id:payload.chat_id,type:'private'},date:0,text:payload.text}};});
      await installFeatures(bot,states,{isAdmin:id=>ADMIN_IDS.has(id),sendEpisode:async()=>({ok:true}),showAnime:async()=>{},mainMenu:()=>({inline_keyboard:[]})});
      return bot;
    };
    let bot=await make(),update=0;
    const callback=async(uid,value)=>bot.handleUpdate({update_id:++update,callback_query:{id:String(update),from:{id:uid,is_bot:false,first_name:'T'},chat_instance:'1',data:value,message:{message_id:1,date:0,chat:{id:uid,type:'private'},text:'menu'}}});
    const message=async(uid,text)=>bot.handleUpdate({update_id:++update,message:{message_id:update,date:0,chat:{id:uid,type:'private'},from:{id:uid,is_bot:false,first_name:'T'},text}});
    await callback(2,'v3:bulk');assert.equal(data.bot_states.length,0);
    const before=queries;
    await callback(2,'noop');await callback(2,'noop');
    assert.equal(queries,before,'Repeated idle navigation must issue zero middleware DB queries');
    await callback(1,'v3:bulk');assert.equal(data.bot_states[0].state.step,'v3_bulk');
    bot=await make(); // New process-like state map; DB remains.
    await message(1,'7 | 2 | 5');assert.equal(data.bot_states[0].state.step,'ae_file');assert.equal(data.bot_states[0].state.data.episode,5);
    await callback(1,'confirm:episode:9');assert.equal(data.episodes.length,1);
    await callback(1,'v3:epdelete');await message(1,'9');assert.equal(data.episodes.length,1);
    await callback(1,'confirm:episode:9');assert.equal(data.episodes.length,0);
    await callback(1,'v3:admins');await message(1,'+2');assert(ADMIN_IDS.has(2));
    await callback(2,'v3:admins');await message(2,'+3');assert(!ADMIN_IDS.has(3));
    assert(sent.some(s=>s.payload.text?.includes('Faqat ADMIN_IDS')));
  }finally{q.supabase.from=original;}
});
