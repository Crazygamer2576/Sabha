// Run only against an intentionally built VITE_PAGE_SYNC=true static bundle.
// Entire Supabase API is mocked: this does NOT validate real schema, RLS or devices.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const origin=process.env.SABHA_TEST_ORIGIN??'http://127.0.0.1:4174/';
const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
const user={id:'14a86e92-243f-4f01-a9f7-f1744de4dcb4',email:'pages@example.com',aud:'authenticated',role:'authenticated',app_metadata:{provider:'email',providers:['email']},user_metadata:{},created_at:new Date().toISOString()};
const today=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
const headers={'access-control-allow-origin':'*','access-control-allow-headers':'authorization,apikey,content-type,x-client-info,prefer','access-control-allow-methods':'GET,POST,OPTIONS','content-type':'application/json'};
let row=null;const originals=new Map(),errors=[];
async function makePage(){
 const context=await browser.newContext(),page=await context.newPage();
 page.on('pageerror',e=>errors.push(e.message));
 await context.route('**/*.supabase.co/**',async route=>{
  const req=route.request(),path=new URL(req.url()).pathname;
  if(req.method()==='OPTIONS')return route.fulfill({status:200,headers,body:''});
  let body={},status=200;
  if(path==='/auth/v1/token')body={access_token:'mock-jwt-page-test',refresh_token:'mock-refresh',expires_in:3600,token_type:'bearer',user};
  else if(path==='/auth/v1/user')body=user;
  else if(path==='/rest/v1/sabha_ritual_events')body=[{kind:'morning',ist_day:today,recorded_at:new Date().toISOString()}];
  else if(path==='/rest/v1/sabha_original_sync')body=[...originals.values()];
  else if(path==='/rest/v1/sabha_private_pages')body=row;
  else if(path==='/rest/v1/rpc/sabha_put_original'){
   const data=req.postDataJSON(),version=(originals.get(data.p_slot)?.version??0)+1;
   originals.set(data.p_slot,{slot:data.p_slot,version,salt:data.p_salt,nonce:data.p_nonce,ciphertext:data.p_ciphertext});body=version;
  }else if(path==='/rest/v1/rpc/sabha_put_pages'){
   const data=req.postDataJSON(),version=(row?.version??0)+1;
   if(version-1!==data.p_expected_version){status=409;body={message:'PAGES_SYNC_CONFLICT'};}
   else{row={version,salt:data.p_salt,nonce:data.p_nonce,ciphertext:data.p_ciphertext};body=version;}
  }else{status=404;body={message:`Unmocked: ${path}`};}
  return route.fulfill({status,headers,body:JSON.stringify(body)});
 });
 await page.goto(origin);
 await page.locator('#ritual-login input[name=email]').fill('pages@example.com');
 await page.locator('#ritual-login input[name=password]').fill('mockpassword123');
 await page.locator('#ritual-login button[type=submit]').click();
 await page.locator('#sync-pass').fill('PagesMockPassphrase2026!');
 if(await page.locator('#sync-repeat').isVisible())await page.locator('#sync-repeat').fill('PagesMockPassphrase2026!');
 await page.locator('#sync-unlock-button').click();
 try{await page.locator('.sabha-score').waitFor({timeout:30000});}
 catch(error){console.error('Page-sync test gate state:',(await page.locator('body').innerText()).slice(0,2200));throw error;}
 return {context,page};
}
try{
 const a=await makePage();
 assert.match(await a.page.locator('.sabha-read p').innerText(),/Encrypted account sync/);
 // Quota failure must not falsely claim success OR let the queued background
 // page-sync timer upload an unsaved in-memory count.
 await a.page.evaluate(()=>{
  window.__pageSetter=Storage.prototype.setItem;
  Storage.prototype.setItem=function(key,value){
   if(key==='sadhana::suite::v1')throw new DOMException('Quota full','QuotaExceededError');
   return window.__pageSetter.call(this,key,value);
  };
 });
 await a.page.locator('#pages-today').fill('50');
 await a.page.locator('[data-action=pages]').click();
 await a.page.getByText('Page count could not be saved to this device',{exact:false}).waitFor({timeout:15000});
 await a.page.waitForTimeout(1500); // the debounced cloud-sync timer has now run
 assert.equal(row,null,'an unsaved in-memory page report must never reach the account');
 await a.page.evaluate(()=>{Storage.prototype.setItem=window.__pageSetter;});
 await a.page.locator('[data-unsaved-retry]').click();
 await a.page.locator('.suite-unsaved').waitFor({state:'detached'});
 await a.page.locator('[data-action=retry-pages]').click();
 await a.page.waitForFunction(()=>JSON.parse(localStorage.getItem('sadhana::suite::v1')??'{}').sabha?.pagesSync?.version===1,{timeout:15000});
 assert.equal(row.version,1);
 assert.equal(JSON.stringify(row).includes('"pages"'),false);
 const b=await makePage();
 await b.page.waitForFunction(()=>document.querySelector('#pages-today')?.value==='50',{timeout:15000});
 assert.equal(await b.page.locator('#pages-today').inputValue(),'50');
 await b.page.locator('#pages-today').fill('25');
 await b.page.locator('[data-action=pages]').click();
 await b.page.waitForFunction(()=>JSON.parse(localStorage.getItem('sadhana::suite::v1')??'{}').sabha?.pagesSync?.version===2,{timeout:15000});
 await a.page.locator('[data-action=retry-pages]').click();
 await a.page.waitForFunction(()=>document.querySelector('#pages-today')?.value==='25',{timeout:15000});
 assert.equal(await a.page.locator('#pages-today').inputValue(),'25');
 // Deliberate same-day divergence must pause; user chooses only after both
 // encrypted recovery copies have been saved and verified on this device.
 await a.page.locator('#pages-today').fill('30');
 await a.page.locator('[data-action=pages]').click();
 await a.page.waitForFunction(()=>JSON.parse(localStorage.getItem('sadhana::suite::v1')??'{}').sabha?.pagesSync?.version===3,{timeout:15000});
 await b.page.locator('#pages-today').fill('40');
 await b.page.locator('[data-action=pages]').click();
 await b.page.locator('[data-action=review-pages]').waitFor({timeout:15000});
 assert.equal(row.version,3,'conflict must not overwrite online copy');
 await b.page.locator('[data-action=review-pages]').click();
 await b.page.locator('.page-sync-modal input[value=local]').check();
 await b.page.locator('[data-page-review=resolve]').click();
 await b.page.locator('.page-sync-modal').waitFor({state:'detached',timeout:15000});
 assert.equal(row.version,4);
 assert.equal(await b.page.locator('#pages-today').inputValue(),'40');
 const rescue=await b.page.evaluate(()=>new Promise((resolve,reject)=>{
  const req=indexedDB.open('sabha-page-rescue');
  req.onsuccess=()=>{const all=req.result.transaction('copies').objectStore('copies').getAll();
   all.onsuccess=()=>resolve(all.result);all.onerror=()=>reject(all.error);};req.onerror=()=>reject(req.error);
 }));
 assert.equal(rescue.length,6,'two normal merges archived four copies, then conflict review archived both divergent versions');
 assert.equal(JSON.stringify(rescue).includes(`\"${today}\":30`),false,'rescue must not store plaintext count maps');
 b.page.on('dialog',dialog=>dialog.accept());
 await b.page.locator('[data-action=page-recovery]').click();
 await b.page.locator('.page-sync-modal .sync-review-item').filter({hasText:'online copy'}).first().locator('button').click();
 await b.page.waitForFunction(()=>JSON.parse(localStorage.getItem('sadhana::suite::v1')??'{}').sabha?.pagesSync?.version===5,{timeout:15000});
 assert.equal(await b.page.locator('#pages-today').inputValue(),'30');
 assert.deepEqual(errors,[]);
 console.log('PASS: mocked two-browser encrypted page sync, safe conflict choice and encrypted recovery restoration');
 await a.context.close();await b.context.close();
}catch(e){console.error('FAIL',e,'row',row,'errors',errors);process.exitCode=1;}
finally{await browser.close();}
