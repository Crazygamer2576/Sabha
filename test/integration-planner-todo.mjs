// Mocked browser flow only. No real account, native installation, or cloud is proven.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin=process.env.SABHA_TEST_ORIGIN??'http://127.0.0.1:4174/';
const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
const headers={'access-control-allow-origin':'*','access-control-allow-headers':'authorization,apikey,content-type,x-client-info,prefer','access-control-allow-methods':'GET,POST,OPTIONS','content-type':'application/json'};
const user={id:'14a86e92-243f-4f01-a9f7-f1744de4dcb4',email:'test@example.com',aud:'authenticated',role:'authenticated',app_metadata:{provider:'email',providers:['email']},user_metadata:{},created_at:new Date().toISOString()};
const today=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'}),rows=new Map();
const context=await browser.newContext();
await context.route('**/*.supabase.co/**',async route=>{
 const request=route.request(),path=new URL(request.url()).pathname;
 if(request.method()==='OPTIONS')return route.fulfill({status:200,headers,body:''});
 let body={},status=200;
 if(path==='/auth/v1/token')body={access_token:'fake-jwt-for-browser-test',refresh_token:'refresh-for-browser-test',expires_in:3600,token_type:'bearer',user};
 else if(path==='/auth/v1/user')body=user;
 else if(path==='/rest/v1/sabha_ritual_events')body=[{kind:'morning',ist_day:today,recorded_at:new Date().toISOString()}];
 else if(path==='/rest/v1/sabha_original_sync')body=[...rows.values()];
 else if(path==='/rest/v1/rpc/sabha_put_original'){
  const input=request.postDataJSON(),old=rows.get(input.p_slot),expected=old?.version??0;
  if(expected!==input.p_expected_version){status=409;body={message:'SYNC_CONFLICT'};}
  else{body=expected+1;rows.set(input.p_slot,{slot:input.p_slot,version:body,salt:input.p_salt,nonce:input.p_nonce,ciphertext:input.p_ciphertext});}
 }else{status=404;body={message:`Missing mock ${path}`};}
 return route.fulfill({status,headers,body:JSON.stringify(body)});
});
const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
try{
 await page.goto(origin);
 await page.locator('#ritual-login input[name=email]').fill(user.email);
 await page.locator('#ritual-login input[name=password]').fill('testpassword123');
 await page.locator('#ritual-login button[type=submit]').click();
 await page.locator('#sync-pass').waitFor({timeout:12000});
 await page.locator('#sync-pass').fill('VeryPrivateTestPhrase2026!');
 await page.locator('#sync-repeat').fill('VeryPrivateTestPhrase2026!');
 await page.locator('#sync-unlock-button').click();
 await page.locator('.sabha-main').waitFor({timeout:25000});
 const week=await page.evaluate(()=>{const d=new Date(),today=new Date(d.toLocaleString('en-US',{timeZone:'Asia/Kolkata'}));
  const monday=new Date(today);monday.setDate(today.getDate()-((today.getDay()+6)%7)+(today.getDay()===0?7:0));
  const fmt=d=>d.toLocaleDateString('en-IN',{day:'numeric',month:'short'}),sun=new Date(monday);sun.setDate(monday.getDate()+6);
  const date=`${monday.getFullYear()}-${String(monday.getMonth()+1).padStart(2,'0')}-${String(monday.getDate()).padStart(2,'0')}`;
  const raw=JSON.stringify({'week-date':`${fmt(monday)} – ${fmt(sun)} ${sun.getFullYear()}`,'mon-t1':'Mock browser battle','mon-t2':'Already complete','mon-d2':true});
  localStorage.setItem('mahabharata-yatra',raw);return {date,raw};});
 page.on('dialog',dialog=>dialog.accept());
 const button=page.locator('[data-action=copy-plan]');await button.click();
 await page.getByText('1 copied locally',{exact:false}).waitFor({timeout:15000});
 const key=`dharmaTodo::day:${week.date}`;
 const first=await page.evaluate(key=>localStorage.getItem(key),key);
 assert.deepEqual(JSON.parse(first).tasks.map(t=>t.name),['Mock browser battle']);
 assert.equal(await page.evaluate(()=>localStorage.getItem('mahabharata-yatra')),week.raw);
 const copies=await page.evaluate(()=>new Promise((resolve,reject)=>{const r=indexedDB.open('sabha-encrypted-recovery');r.onsuccess=()=>{const q=r.result.transaction('copies').objectStore('copies').getAll();q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error)};r.onerror=()=>reject(r.error)}));
 assert.ok(copies.some(c=>c.slot==='todo'&&c.source==='this device'),'must archive To-Do before copy');
 assert.equal(JSON.stringify(copies).includes('Mock browser battle'),false,'backups must not store plaintext battles');
 await button.click();await page.getByText('0 copied locally, 1 already present',{exact:false}).waitFor({timeout:15000});
 assert.equal(await page.evaluate(key=>localStorage.getItem(key),key),first,'repeat must not modify To-Do');
 assert.deepEqual(errors,[]);
 console.log('PASS: confirmed Planner -> To-Do browser copy, verified encrypted backup, skipped completed battle, repeat idempotence, original Planner untouched; mock account only');
}catch(e){console.error('FAIL:',e,'page errors:',errors);process.exitCode=1;}
finally{await context.close();await browser.close();}
