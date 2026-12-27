// Simulated Android Capacitor bridge and mock account. No launcher/device/account data used.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin=process.env.SABHA_TEST_ORIGIN??'http://127.0.0.1:4174/';
const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
const user={id:'14a86e92-243f-4f01-a9f7-f1744de4dcb4',email:'widget-fixture@example.com',aud:'authenticated',role:'authenticated',app_metadata:{provider:'email',providers:['email']},user_metadata:{},created_at:new Date().toISOString()};
const day=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'}),rows=new Map(),errors=[];
const headers={'access-control-allow-origin':'*','access-control-allow-headers':'authorization,apikey,content-type,x-client-info,prefer','access-control-allow-methods':'GET,POST,OPTIONS','content-type':'application/json'};
await ctx.addInitScript(()=>{
 window.androidBridge={};window.__widgetMirror=null;window.__widgetEdits=[];window.__widgetCalls=[];
 window.Capacitor={PluginHeaders:[{name:'SabhaWidgets',methods:['publish','pending','acknowledge'].map(name=>({name,rtype:'promise'}))}],
  nativePromise:async (plugin,method,args)=>{
   if(plugin!=='SabhaWidgets')throw Error('Other Android plugin not used in browser fixture');
   window.__widgetCalls.push(method);
   if(method==='publish'){window.__widgetMirror=args.snapshot;return {};}
   if(method==='pending')return {account:window.__widgetMirror?.account??'',edits:window.__widgetEdits};
   if(method==='acknowledge'){
    const before=window.__widgetEdits.length;
    window.__widgetEdits=window.__widgetEdits.filter(e=>String(e.token)!==args.token||e.account!==args.account);
    if(before===window.__widgetEdits.length)throw Error('Missing mock pending action');
    return {};
   }
  }};
});
await ctx.route('**/*.supabase.co/**',async route=>{
 const req=route.request(),path=new URL(req.url()).pathname;
 if(req.method()==='OPTIONS')return route.fulfill({status:200,headers,body:''});
 let status=200,body={};
 if(path==='/auth/v1/token')body={access_token:'mock-widget-jwt',refresh_token:'mock-widget-refresh',expires_in:3600,token_type:'bearer',user};
 else if(path==='/auth/v1/user')body=user;
 else if(path==='/rest/v1/sabha_ritual_events')body=[{kind:'morning',ist_day:day,recorded_at:new Date().toISOString()}];
 else if(path==='/rest/v1/sabha_original_sync')body=[...rows.values()];
 else if(path==='/rest/v1/rpc/sabha_put_original'){
  const data=req.postDataJSON(),version=rows.get(data.p_slot)?.version??0;
  if(data.p_expected_version!==version){status=409;body={message:'SYNC_CONFLICT'};}
  else{body=version+1;rows.set(data.p_slot,{slot:data.p_slot,version:body,salt:data.p_salt,nonce:data.p_nonce,ciphertext:data.p_ciphertext});}
 }else{status=404;body={message:`No mock ${path}`};}
 await route.fulfill({status,headers,body:JSON.stringify(body)});
});
const page=await ctx.newPage();page.on('pageerror',error=>errors.push(error.message));
try{
 await page.goto(origin);
 await page.locator('#ritual-login input[name=email]').fill(user.email);
 await page.locator('#ritual-login input[name=password]').fill('mock-password-only');
 await page.locator('#ritual-login button[type=submit]').click();
 await page.locator('#sync-pass').waitFor({timeout:15000});
 await page.locator('#sync-pass').fill('WidgetFixturePrivatePhrase2026!');
 await page.locator('#sync-repeat').fill('WidgetFixturePrivatePhrase2026!');
 await page.locator('#sync-unlock-button').click();
 await page.locator('.sabha-main').waitFor({timeout:30000});
 await page.waitForFunction(()=>window.__widgetMirror?.account&&window.__widgetMirror.day,{timeout:10000});
 assert.equal(await page.evaluate(()=>window.__widgetMirror.todo.items.length),0,'never fabricate an original task');
 await page.locator('.sabha-home-todo [data-to=karm]').click();
 await page.locator('.original-task-fab').click();
 const original=page.frameLocator('.module-karm .original-frame');
 await original.locator('#addPanel.show #taskInput').fill('Widget To-Do source');
 await original.locator('#addPanel .add-btn').click();
 await original.getByText('Widget To-Do source',{exact:true}).waitFor({timeout:10000});
 await page.waitForFunction(()=>window.__widgetMirror?.todo.items.some(t=>t.name==='Widget To-Do source'),{timeout:10000});
 const monday=await page.evaluate(()=>{
  const day=window.__widgetMirror.day;
  const date=new Date(day+'T00:00:00Z'),weekday=date.getUTCDay();
  date.setUTCDate(date.getUTCDate()-(weekday===0?6:weekday-1)+(weekday===0?7:0));
  const end=new Date(date);end.setUTCDate(date.getUTCDate()+6);
  const fmt=d=>d.toLocaleDateString('en-IN',{day:'numeric',month:'short',timeZone:'UTC'});
  return {week:`${fmt(date)} – ${fmt(end)} ${end.getUTCFullYear()}`,
   prefix:weekday===0?'mon':['sun','mon','tue','wed','thu','fri','sat'][weekday]};
 });
 await page.evaluate(({week,prefix})=>{
  localStorage.setItem('mahabharata-yatra',JSON.stringify({'week-date':week,[`${prefix}-t1`]:'Widget Planner source',[`${prefix}-d1`]:false}));
  window.dispatchEvent(new Event('sabha:sync-status')); // same-tab source write normally comes from original iframe
 },monday);
 await page.waitForFunction(()=>window.__widgetMirror?.planner.items.some(t=>t.name==='Widget Planner source'),{timeout:10000});
 await page.evaluate(()=>{location.hash='#/home';});
 await page.locator('.sabha-main').waitFor();
 await page.evaluate(()=>{
  const mirror=window.__widgetMirror,owner=mirror.account;
  for(const [type,token] of [['todo',1],['planner',2]]){
   const section=mirror[type],item=section.items[0];
   window.__widgetEdits.push({account:owner,token,type,day:section.day,id:item.id,name:item.name,
    expectedDone:item.done,targetDone:!item.done});
  }
  window.dispatchEvent(new Event('focus'));
 });
 await page.waitForFunction(()=>window.__widgetEdits.length===0,{timeout:25000});
 await page.waitForFunction(()=>window.__widgetMirror?.todo.items[0]?.done===true&&
  window.__widgetMirror?.planner.items[0]?.done===true,{timeout:10000});
 const saved=await page.evaluate(day=>({todo:JSON.parse(localStorage.getItem(`dharmaTodo::day:${day}`)),
  plan:JSON.parse(localStorage.getItem('mahabharata-yatra')),mirror:window.__widgetMirror,
  methods:window.__widgetCalls}),day);
 assert.equal(saved.todo.tasks[0].done,true);
 assert.equal(saved.plan[`${monday.prefix}-d1`],true);
 assert.equal(saved.mirror.todo.items[0].done,true);
 assert.equal(saved.mirror.planner.items[0].done,true);
 assert.ok(saved.methods.filter(x=>x==='acknowledge').length>=2);
 const copies=await page.evaluate(()=>new Promise((resolve,reject)=>{
  const r=indexedDB.open('sabha-encrypted-recovery');r.onsuccess=()=>{
   const q=r.result.transaction('copies').objectStore('copies').getAll();q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error);
  };r.onerror=()=>reject(r.error);
 }));
 assert.ok(copies.some(x=>x.slot==='todo'&&x.source==='this device'));
 assert.ok(copies.some(x=>x.slot==='planner'&&x.source==='this device'));
 assert.equal(JSON.stringify(copies).includes('Widget To-Do source'),false,'archive must be ciphertext');
 // A later rename must NOT be overwritten by an old queued widget tap.
 await page.evaluate(({day,account})=>{
  const key=`dharmaTodo::day:${day}`,data=JSON.parse(localStorage.getItem(key)),task=data.tasks[0];
  window.__widgetEdits.push({account,token:3,type:'todo',day,id:task.id,
   name:'Widget To-Do source',expectedDone:true,targetDone:false});
  task.name='Renamed after widget snapshot';localStorage.setItem(key,JSON.stringify(data));
  window.dispatchEvent(new Event('focus'));
 },{day,account:user.id});
 await page.getByText('Widget tick is still pending',{exact:false}).waitFor({timeout:12000});
 assert.equal(await page.evaluate(()=>window.__widgetEdits.length),1,'stale tick remains pending for review');
 assert.equal(await page.evaluate(day=>JSON.parse(localStorage.getItem(`dharmaTodo::day:${day}`)).tasks[0].name,day),
  'Renamed after widget snapshot');
 assert.equal(await page.evaluate(day=>JSON.parse(localStorage.getItem(`dharmaTodo::day:${day}`)).tasks[0].done,day),true);
 assert.deepEqual(errors,[]);
 console.log('PASS simulated native mirror: original iframe storage refreshes widget; queued To-Do/Planner ticks apply only after unlocked Home with encrypted per-slot backups; no real phone or account.');
}catch(error){console.error('FAIL widget bridge:',error,'page errors',errors,'screen',(await page.locator('body').innerText()).slice(0,1100));process.exitCode=1;}
finally{await ctx.close();await browser.close();}
