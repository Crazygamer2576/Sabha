// Mocked-account production bundle: original To-Do task -> compact Home -> original.
// Never touches the owner's account or invents tasks in a live session.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin=process.env.SABHA_TEST_ORIGIN??'http://127.0.0.1:4174/';
const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
const rows=new Map(),errors=[];
const user={id:'14a86e92-243f-4f01-a9f7-f1744de4dcb4',email:'mock-home-todo@example.com',aud:'authenticated',role:'authenticated',app_metadata:{provider:'email',providers:['email']},user_metadata:{},created_at:new Date().toISOString()};
const today=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'}),key=`dharmaTodo::day:${today}`;
const headers={'access-control-allow-origin':'*','access-control-allow-headers':'authorization,apikey,content-type,x-client-info,prefer','access-control-allow-methods':'GET,POST,OPTIONS','content-type':'application/json'};
await ctx.route('**/*.supabase.co/**',async route=>{
 const req=route.request(),path=new URL(req.url()).pathname;
 if(req.method()==='OPTIONS')return route.fulfill({status:200,headers,body:''});
 let body={},status=200;
 if(path==='/auth/v1/token')body={access_token:'mock-home-jwt',refresh_token:'mock-home-refresh',expires_in:3600,token_type:'bearer',user};
 else if(path==='/auth/v1/user')body=user;
 else if(path==='/rest/v1/sabha_ritual_events')body=[{kind:'morning',ist_day:today,recorded_at:new Date().toISOString()}];
 else if(path==='/rest/v1/sabha_original_sync')body=[...rows.values()];
 else if(path==='/rest/v1/rpc/sabha_put_original'){
  const input=req.postDataJSON(),prior=rows.get(input.p_slot),version=prior?.version??0;
  if(version!==input.p_expected_version){status=409;body={message:'SYNC_CONFLICT'};}
  else{body=version+1;rows.set(input.p_slot,{slot:input.p_slot,version:body,salt:input.p_salt,nonce:input.p_nonce,ciphertext:input.p_ciphertext});}
 }else{status=404;body={message:`Unmocked ${path}`};}
 await route.fulfill({status,headers,body:JSON.stringify(body)});
});
const page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));
try{
 await page.goto(origin);
 await page.locator('#ritual-login input[name=email]').fill(user.email);
 await page.locator('#ritual-login input[name=password]').fill('mock-only-password');
 await page.locator('#ritual-login button[type=submit]').click();
 await page.locator('#sync-pass').waitFor({timeout:15000});
 await page.locator('#sync-pass').fill('MockOnlyHomeTodoPassphrase2026!');
 await page.locator('#sync-repeat').fill('MockOnlyHomeTodoPassphrase2026!');
 await page.locator('#sync-unlock-button').click();
 await page.locator('.sabha-home-todo').waitFor({timeout:30000});
 assert.match(await page.locator('.sabha-home-todo').innerText(),/No tasks in the original To-Do/);
 assert.equal(await page.locator('.sabha-home-todo .sabha-task').count(),0);
 await page.locator('.sabha-home-todo [data-to=karm]').click();
 await page.locator('.original-task-fab').click();
 const original=page.frameLocator('.module-karm .original-frame');
 const task='Actual mock To-Do <read> task';
 await original.locator('#addPanel.show #taskInput').fill(task);
 await original.locator('#addPanel .add-btn').click();
 await original.getByText(task,{exact:true}).waitFor({timeout:10000});
 const before=await page.evaluate(key=>localStorage.getItem(key),key);
 assert.equal(JSON.parse(before).tasks[0].name,task);
 await page.evaluate(()=>{location.hash='#/home';});
 const card=page.locator('.sabha-home-todo');
 await card.getByText(task,{exact:true}).waitFor({timeout:10000});
 assert.equal(await card.locator('.sabha-task').count(),1);
 // Stale Home must NOT silently replace a same-tab edit from another window.
 await page.evaluate(key=>{
  const button=document.querySelector('.sabha-home-todo [data-action=todo-tick]');
  const data=JSON.parse(localStorage.getItem(key));data.extra='simulated concurrent edit';
  localStorage.setItem(key,JSON.stringify(data));button.click();
 },key);
 await page.getByText('To-Do changed since Home loaded',{exact:false}).waitFor({timeout:15000});
 assert.equal((await page.evaluate(key=>JSON.parse(localStorage.getItem(key)),key)).tasks[0].done,false);
 const checkbox=card.locator('[data-action=todo-tick]');
 await checkbox.waitFor({state:'visible'});
 await checkbox.click();
 await page.waitForFunction(key=>JSON.parse(localStorage.getItem(key)).tasks[0].done===true,key);
 assert.equal(await checkbox.getAttribute('aria-pressed'),'true');
 assert.equal((await page.evaluate(key=>JSON.parse(localStorage.getItem(key)),key)).extra,'simulated concurrent edit');
 const copies=await page.evaluate(()=>new Promise((resolve,reject)=>{const r=indexedDB.open('sabha-encrypted-recovery');r.onsuccess=()=>{const q=r.result.transaction('copies').objectStore('copies').getAll();q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error);};r.onerror=()=>reject(r.error);}));
 assert.ok(copies.some(c=>c.slot==='todo'&&c.source==='this device'),'tick archived the original To-Do before editing');
 assert.equal(JSON.stringify(copies).includes(task),false,'recovery copy is not plaintext');
 await page.locator('.sabha-home-todo [data-to=karm]').click();
 await original.locator('.hero').click(); // Original opens on its own cover.
 await original.getByText(task,{exact:true}).waitFor({timeout:10000});
 assert.equal(await original.locator('.tchk.on').count(),1,'original To-Do reads the Home completion');
 await page.evaluate(()=>{location.hash='#/home';});
 await page.locator('.sabha-home-todo [data-action=todo-tick]').click();
 await page.waitForFunction(key=>JSON.parse(localStorage.getItem(key)).tasks[0].done===false,key);
 assert.equal(await page.locator('.sabha-home-todo [data-action=todo-tick]').getAttribute('aria-pressed'),'false');
 assert.deepEqual(errors,[]);
 console.log('PASS: mobile mock account shows only original tasks; stale edit rejected; Home ticks/reopens original To-Do with encrypted pre-edit backup; no owner data.');
}catch(error){console.error('FAIL Home To-Do:',error,'page errors:',errors,'screen:',(await page.locator('body').innerText()).slice(0,1600));process.exitCode=1;}
finally{await ctx.close();await browser.close();}
