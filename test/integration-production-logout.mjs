// Production static bundle: login, encrypted sync, Settings logout, no fake night scan.
// Run while serving the built dist/ folder at http://127.0.0.1:4174/.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const origin = process.env.SABHA_TEST_ORIGIN ?? 'http://127.0.0.1:4174/';
const browser = await chromium.launch({headless:true,args:['--no-sandbox']});
const ctx = await browser.newContext();
const page = await ctx.newPage();
const errors = [], writes = [], rows = new Map();
page.on('pageerror', e => errors.push(e.message));
const user={id:'14a86e92-243f-4f01-a9f7-f1744de4dcb4',email:'test@example.com',aud:'authenticated',role:'authenticated',app_metadata:{provider:'email',providers:['email']},user_metadata:{},created_at:new Date().toISOString()};
const today = new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
const headers = {'access-control-allow-origin':'*','access-control-allow-headers':'authorization,apikey,content-type,x-client-info,prefer','access-control-allow-methods':'GET,POST,OPTIONS','content-type':'application/json'};
await ctx.route('**/*.supabase.co/**',async route=>{
 const req=route.request(),path=new URL(req.url()).pathname;
 if(req.method()==='OPTIONS')return route.fulfill({status:200,headers,body:''});
 if(req.method()!=='GET')writes.push({path,method:req.method()});
 let body={},status=200;
 if(path==='/auth/v1/token')body={access_token:'fake-jwt-browser-test',refresh_token:'fake-refresh-browser-test',expires_in:3600,token_type:'bearer',user};
 else if(path==='/auth/v1/user')body=user;
 else if(path==='/auth/v1/logout'){status=204;body='';}
 else if(path==='/rest/v1/sabha_ritual_events')body=[{kind:'morning',ist_day:today,recorded_at:new Date().toISOString()}];
 else if(path==='/rest/v1/sabha_original_sync')body=[...rows.values()];
 else if(path==='/rest/v1/rpc/sabha_put_original'){
  const request=req.postDataJSON();
  const version=(rows.get(request.p_slot)?.version??0)+1;
  rows.set(request.p_slot,{slot:request.p_slot,version,salt:request.p_salt,nonce:request.p_nonce,ciphertext:request.p_ciphertext});
  body=version;
 }else{status=404;body={message:`Unmocked: ${path}`};}
 return route.fulfill({status,headers,body:status===204?'':JSON.stringify(body)});
});
try{
 await page.goto(origin);
 assert.equal(await page.locator('[data-ritual=preview]').count(),0);
 await page.locator('#ritual-login input[name=email]').fill('test@example.com');
 await page.locator('#ritual-login input[name=password]').fill('testpassword123');
 await page.locator('#ritual-login button[type=submit]').click();
 await page.locator('#sync-pass').waitFor({timeout:15000});
 await page.locator('#sync-pass').fill('ProductionMockPassphrase2026!');
 await page.locator('#sync-repeat').fill('ProductionMockPassphrase2026!');
 await page.locator('#sync-unlock-button').click();
 await page.locator('.sabha-main').waitFor({timeout:30000});
 const scoreCard=page.locator('.sabha-score');
 await scoreCard.waitFor();
 assert.match(await scoreCard.innerText(),/THIS WEEK/);
 assert.match(await scoreCard.innerText(),/100 points/);
 assert.equal(await scoreCard.locator('.sabha-score-details').getAttribute('open'),null,'score notes stay collapsed by default');
 // Direct original URLs must never serve a raw original. Static hosts may
 // return 404, or their SPA fallback may return the account-gated shell.
 for(const name of ['diary','todo','planner','kathaa']){
  const response=await page.request.get(new URL(`originals/${name}.html`,origin).href);
  assert.ok([200,404].includes(response.status()));
  if(response.status()===200)assert.equal(await response.text(),
    await readFile(new URL('../dist/index.html',import.meta.url),'utf8'));
 }
 const originalRoutes=[['kahaani','diary'],['karm','todo'],['yatra','planner'],['kathaa','kathaa']];
 for(const [route,name] of originalRoutes){
  await page.evaluate(r=>{location.hash=`#/${r}`},route);
  const original=page.frameLocator('.original-frame');
  await original.locator('body').waitFor({timeout:10000});
  // The four originals are loaded as exact srcdoc bytes, not directly exposed
  // URLs. A static host may instead return the gated shell as an SPA fallback.
  assert.equal(await page.locator('.original-frame').evaluate(el=>el.srcdoc),
    await readFile(new URL(`../src/originals/${name}.html`,import.meta.url),'utf8'));
  await original.locator('body').evaluate(()=>localStorage.setItem('sabha-test-shared-origin', 'yes'));
  assert.equal(await page.evaluate(()=>localStorage.getItem('sabha-test-shared-origin')),'yes');
 }
 // A page-report click must not claim a successful save while quota fails.
 // Keep its in-memory value recoverable; do not upload it before local commit.
 await page.evaluate(()=>{location.hash='#/home';});
 await page.locator('#pages-today').waitFor();
 const beforePages=await page.evaluate(day=>JSON.parse(localStorage.getItem('sadhana::suite::v1')).sabha.days[day]?.pages,today);
 await page.evaluate(()=>{
   window.__pageStoreSetter=Storage.prototype.setItem;
   Storage.prototype.setItem=function(key,value){
     if(key==='sadhana::suite::v1')throw new DOMException('Quota full','QuotaExceededError');
     return window.__pageStoreSetter.call(this,key,value);
   };
 });
 await page.locator('#pages-today').fill('19');
 await page.locator('[data-action=pages]').click();
 await page.getByText('Page count could not be saved to this device',{exact:false}).waitFor({timeout:15000});
 assert.equal(await page.evaluate(day=>JSON.parse(localStorage.getItem('sadhana::suite::v1')).sabha.days[day]?.pages,today),beforePages);
 assert.equal(writes.filter(x=>x.path==='/rest/v1/rpc/sabha_put_pages').length,0);
 await page.evaluate(()=>{Storage.prototype.setItem=window.__pageStoreSetter;});
 await page.locator('[data-unsaved-retry]').click();
 await page.locator('.suite-unsaved').waitFor({state:'detached'});
 assert.equal(await page.evaluate(day=>JSON.parse(localStorage.getItem('sadhana::suite::v1')).sabha.days[day]?.pages,today),19);
 await page.evaluate(()=>{localStorage.setItem('jaya-journal','do-not-erase-on-signout');location.hash='#/settings';});
 await page.locator('[data-settings=ask-signout]').waitFor();
 // Even an explicit sign-out must not discard in-memory suite edits when
 // localStorage cannot save them (e.g. browser quota exhaustion).
 await page.evaluate(()=>{
   window.__originalStoreSetter=Storage.prototype.setItem;
   Storage.prototype.setItem=function(key,value){
     if(key==='sadhana::suite::v1')throw new DOMException('Quota full','QuotaExceededError');
     return window.__originalStoreSetter.call(this,key,value);
   };
 });
 await page.locator('[data-settings=ask-signout]').click();
 await page.locator('[data-settings=confirm-signout]').click();
 await page.getByText('Sabha suite changes could not be saved',{exact:false}).waitFor({timeout:15000});
 await page.locator('.suite-unsaved').waitFor();
 assert.equal(writes.filter(x=>x.path==='/auth/v1/logout').length,0);
 await page.evaluate(()=>{Storage.prototype.setItem=window.__originalStoreSetter;});
 await page.locator('[data-unsaved-retry]').click();
 await page.locator('.suite-unsaved').waitFor({state:'detached'});
 await page.locator('[data-settings=confirm-signout]').click();
 await page.locator('#ritual-login').waitFor({timeout:15000});
 assert.equal(await page.evaluate(()=>localStorage.getItem('jaya-journal')),null);
 assert.equal(await page.evaluate(()=>localStorage.getItem('sadhana::suite::v1')),null);
 const encrypted=await page.evaluate(account=>new Promise((resolve,reject)=>{
  const req=indexedDB.open('sabha-local-vault');
  req.onsuccess=()=>{const q=req.result.transaction('records').objectStore('records').get(account);
   q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error);};req.onerror=()=>reject(req.error);
 }),user.id);
 assert.equal(JSON.stringify(encrypted).includes('do-not-erase-on-signout'),false);
 await page.locator('#ritual-login input[name=email]').fill('test@example.com');
 await page.locator('#ritual-login input[name=password]').fill('testpassword123');
 await page.locator('#ritual-login button[type=submit]').click();
 await page.locator('#sync-pass').waitFor({timeout:15000});
 await page.locator('#sync-pass').fill('ProductionMockPassphrase2026!');
 await page.locator('#sync-unlock-button').click();
 await page.locator('.sabha-main').waitFor({timeout:30000});
 assert.equal(await page.evaluate(()=>localStorage.getItem('jaya-journal')),'do-not-erase-on-signout');
 const consumed=await page.evaluate(account=>new Promise((resolve,reject)=>{
  const req=indexedDB.open('sabha-local-vault');req.onsuccess=()=>{
   const q=req.result.transaction('records').objectStore('records').get(account);
   q.onsuccess=()=>resolve(q.result.restoredAt);q.onerror=()=>reject(q.error);};req.onerror=()=>reject(req.error);
 }),user.id);
 assert.ok(consumed,'the vault must be marked restored so old deletions do not replay');
 await page.locator('.sabha-score-details summary').click();
 assert.match(await page.locator('.sabha-score-details').innerText(),/jaya-journal was not a readable list/);
 // A browser reload requires the private passphrase again; the old vault must
 // not resurrect an original-app entry intentionally deleted after restoration.
 await page.evaluate(()=>localStorage.removeItem('jaya-journal'));
 await page.reload();
 await page.locator('#sync-pass').waitFor({timeout:15000});
 await page.locator('#sync-pass').fill('ProductionMockPassphrase2026!');
 await page.locator('#sync-unlock-button').click();
 await page.locator('.sabha-main').waitFor({timeout:30000});
 assert.equal(await page.evaluate(()=>localStorage.getItem('jaya-journal')),null,'deleted original entries must not replay from an old logout vault');
 assert.equal(writes.filter(x=>x.path==='/auth/v1/logout').length,1);
 assert.equal(writes.filter(x=>x.path==='/rest/v1/rpc/sabha_record_ritual').length,0);
 // Damaged suite bytes must not be overwritten by a new empty migration.
 const damaged='{"partial":"irreplaceable suite entry"';
 await page.evaluate(raw=>localStorage.setItem('sadhana::suite::v1',raw),damaged);
 await page.reload();
 await page.locator('#sync-pass').waitFor({timeout:15000});
 await page.locator('#sync-pass').fill('ProductionMockPassphrase2026!');
 await page.locator('#sync-unlock-button').click();
 await page.locator('.suite-damage').waitFor({timeout:20000});
 assert.equal(await page.evaluate(()=>localStorage.getItem('sadhana::suite::v1')),damaged);
 const downloading=page.waitForEvent('download');
 await page.locator('[data-suite-download]').click();
 assert.equal(await readFile(await (await downloading).path(),'utf8'),damaged);
 await page.locator('[data-suite-signout]').click();
 await page.locator('#ritual-login').waitFor({timeout:20000});
 assert.equal(await page.evaluate(()=>localStorage.getItem('sadhana::suite::v1')),null);
 assert.equal(writes.filter(x=>x.path==='/auth/v1/logout').length,2);
 assert.deepEqual(errors,[]);
 console.log('PASS: production logout seals verified data, preserves malformed suite bytes for download, and safely signs out without fake QR');
}catch(e){console.error('FAIL',e,'screen',await page.locator('body').innerText().catch(()=>''),'suite',await page.evaluate(()=>localStorage.getItem('sadhana::suite::v1')).catch(()=>''),'writes',writes,'errors',errors);process.exitCode=1;}
finally{await ctx.close();await browser.close();}
