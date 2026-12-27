// Browser-level cloud bridge exercise. This mock is NOT a real Supabase/device test.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const origin=process.env.SABHA_TEST_ORIGIN??'http://127.0.0.1:5174/';
const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
const rows=new Map();const writes=[];let errors=[];
const user={id:'14a86e92-243f-4f01-a9f7-f1744de4dcb4',email:'test@example.com',aud:'authenticated',role:'authenticated',app_metadata:{provider:'email',providers:['email']},user_metadata:{},created_at:new Date().toISOString()};
const today=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
const headers={'access-control-allow-origin':'*','access-control-allow-headers':'authorization,apikey,content-type,x-client-info,prefer','access-control-allow-methods':'GET,POST,OPTIONS','content-type':'application/json'};
async function mock(route){const req=route.request(),url=new URL(req.url());let result={};let status=200;
 if(req.method()==='OPTIONS')return route.fulfill({status:200,headers,body:''});
 if(url.pathname==='/auth/v1/token')result={access_token:'fake-jwt-for-browser-test',refresh_token:'refresh-for-browser-test',expires_in:3600,token_type:'bearer',user};
 else if(url.pathname==='/auth/v1/user')result=user;
 else if(url.pathname==='/rest/v1/sabha_ritual_events')result=[{kind:'morning',ist_day:today,recorded_at:new Date().toISOString()}];
 else if(url.pathname==='/rest/v1/sabha_original_sync')result=[...rows.values()];
 else if(url.pathname==='/rest/v1/rpc/sabha_put_original'){
   const body=req.postDataJSON();const old=rows.get(body.p_slot);const expected=old?.version??0;
   if(expected!==body.p_expected_version){status=409;result={message:'SYNC_CONFLICT'};}
   else{const next=expected+1;rows.set(body.p_slot,{slot:body.p_slot,version:next,salt:body.p_salt,nonce:body.p_nonce,ciphertext:body.p_ciphertext});writes.push(body);result=next;}
 } else {status=404;result={message:`Mock route absent ${url.pathname}`};}
 await route.fulfill({status,headers,body:JSON.stringify(result)});
}
async function device(){const ctx=await browser.newContext();await ctx.route('**/*.supabase.co/**',mock);const page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin);
 await page.locator('#ritual-login input[name=email]').fill('test@example.com');
 await page.locator('#ritual-login input[name=password]').fill('testpassword123');
 await page.locator('#ritual-login button[type=submit]').click();
 await page.locator('#sync-pass').waitFor({timeout:12000});
 return {ctx,page};
}
try{
 const first=await device();
 await first.page.locator('#sync-pass').fill('VeryPrivateTestPhrase2026!');
 await first.page.locator('#sync-repeat').fill('VeryPrivateTestPhrase2026!');
 await first.page.locator('#sync-unlock-button').click();
 await first.page.locator('.sabha-main').waitFor({timeout:25000});
 assert.equal(rows.get('diary').version,1);
 await first.page.locator('[data-to=kahaani]').first().click();
 const frame=first.page.frameLocator('iframe').first();
 await frame.locator('html').waitFor();
 await frame.locator('body').evaluate(()=>localStorage.setItem('jaya-journal','Browser test diary 🔐'));
 await first.page.waitForFunction(()=>document.querySelector('.sabha-main')===null); // iframe route active
 await first.page.waitForTimeout(3200);
 assert.equal(rows.get('diary').version,2);
 const earlierDiaryCipher={...rows.get('diary')};
 assert.equal(JSON.stringify(rows.get('diary')).includes('Browser test diary'),false);
 const second=await device();
 await second.page.locator('#sync-pass').fill('VeryPrivateTestPhrase2026!');
 await second.page.locator('#sync-unlock-button').click();
 await second.page.locator('.sabha-main').waitFor({timeout:25000});
 assert.equal(await second.page.evaluate(()=>localStorage.getItem('jaya-journal')),'Browser test diary 🔐');
 const pullRescue=await second.page.evaluate(()=>new Promise((ok,no)=>{const r=indexedDB.open('sabha-encrypted-recovery');r.onsuccess=()=>{const q=r.result.transaction('copies').objectStore('copies').getAll();q.onsuccess=()=>ok(q.result);q.onerror=()=>no(q.error);};r.onerror=()=>no(r.error);}));
 assert.equal(pullRescue.length,2,'ordinary cloud pull must archive local and remote copies first');
 assert.equal(JSON.stringify(pullRescue).includes('Browser test diary'),false);
 // Prove divergence is never silently overwritten, then explicitly review it.
 await second.page.evaluate(()=>localStorage.setItem('jaya-journal','Second-device independent edit'));
 await frame.locator('body').evaluate(()=>localStorage.setItem('jaya-journal','First-device independent edit'));
 await first.page.waitForTimeout(2800);
 assert.equal(rows.get('diary').version,3);
 await second.page.locator('[data-action=retry-sync]').click();
 await second.page.locator('[data-action=review-sync]').waitFor({timeout:18000});
 assert.equal(rows.get('diary').version,3); // Conflict did not upload second device.
 await second.page.locator('[data-action=review-sync]').click();
 await second.page.locator('.sync-review-item button[data-choice=remote]').click();
 await second.page.locator('.sync-review').waitFor({state:'detached',timeout:20000});
 assert.equal(await second.page.evaluate(()=>localStorage.getItem('jaya-journal')),'First-device independent edit');
 const rescueCount=await second.page.evaluate(()=>new Promise((ok,no)=>{const r=indexedDB.open('sabha-encrypted-recovery');r.onsuccess=()=>{const q=r.result.transaction('copies').objectStore('copies').count();q.onsuccess=()=>ok(q.result);q.onerror=()=>no(q.error);};r.onerror=()=>no(r.error);}));
 assert.equal(rescueCount,4); // Two on initial cloud pull + two on explicit conflict review.
 // A correctly encrypted but OLD payload under an ACKNOWLEDGED version must be
 // rejected, rather than falsely reporting success or overwriting its history.
 const latestDiaryCipher={...rows.get('diary')};
 rows.set('diary',{...earlierDiaryCipher,version:latestDiaryCipher.version});
 const writesBeforeTamper=writes.length;
 await second.page.locator('[data-action=retry-sync]').click();
 await second.page.getByText('Online original changed without a version increase',{exact:false}).waitFor({timeout:10000});
 assert.equal(writes.length,writesBeforeTamper);
 assert.equal(await second.page.evaluate(()=>localStorage.getItem('jaya-journal')),'First-device independent edit');
 rows.set('diary',earlierDiaryCipher); // A real rollback to version 2.
 await second.page.locator('[data-action=retry-sync]').click();
 await second.page.getByText('Online original version is invalid or rolled back',{exact:false}).waitFor({timeout:10000});
 assert.equal(writes.length,writesBeforeTamper);
 assert.equal(await second.page.evaluate(()=>localStorage.getItem('jaya-journal')),'First-device independent edit');
 rows.set('diary',latestDiaryCipher);
 const metaKey=`sabha::original-sync::${user.id}::diary`;
 const savedMeta=await second.page.evaluate(key=>{const value=localStorage.getItem(key);localStorage.setItem(key,'{corrupted');return value;},metaKey);
 await second.page.locator('[data-action=retry-sync]').click();
 await second.page.getByText('Original-app sync baseline is damaged',{exact:false}).waitFor({timeout:10000});
 assert.equal(writes.length,writesBeforeTamper);
 assert.equal(await second.page.evaluate(()=>localStorage.getItem('jaya-journal')),'First-device independent edit');
 await second.page.evaluate(([key,value])=>{if(value!==null)localStorage.setItem(key,value);},[metaKey,savedMeta]);
 await second.page.locator('[data-action=recovery]').click();
 const started=second.page.waitForEvent('download');
 await second.page.locator('[data-export-original]').click();
 const download=await started;
 const backup=await readFile(await download.path(),'utf8');
 assert.equal(backup.includes('First-device independent edit'),false,'portable backup must not contain original-app plaintext');
 const parsed=JSON.parse(backup);
 assert.equal(parsed.format,'sabha-original-recovery-v1');
 assert.ok(parsed.copies.length>=rescueCount);
 await second.page.locator('[data-import-original]').setInputFiles({name:'verified-originals.json',mimeType:'application/json',buffer:Buffer.from(backup)});
 await second.page.getByText(`Imported and verified ${parsed.copies.length} encrypted recovery copies`,{exact:false}).waitFor({timeout:20000});
 assert.equal(await second.page.evaluate(()=>localStorage.getItem('jaya-journal')),'First-device independent edit','import must not replace active original');
 await second.page.locator('[data-close]').last().click();
 // Page cloud sync remains OFF, but the owner can still transfer verified
 // encrypted physical-page self-reports without publishing them to the cloud.
 await second.page.locator('#pages-today').fill('50');
 await second.page.locator('[data-action=pages]').click();
 await second.page.locator('[data-action=page-recovery]').click();
 const pageDownloadStarted=second.page.waitForEvent('download');
 await second.page.locator('[data-export-pages]').click();
 const pageDownload=await pageDownloadStarted;
 const pageFile=await readFile(await pageDownload.path(),'utf8');
 assert.equal(JSON.parse(pageFile).format,'sabha-page-recovery-v1');
 assert.equal(pageFile.includes(`"${today}":50`),false,'page-report value must not appear as plaintext in the exported file');
 await second.page.locator('[data-import-pages]').setInputFiles({name:'page-reports.json',mimeType:'application/json',buffer:Buffer.from(pageFile)});
 await second.page.getByText('Imported and verified 1 encrypted page-report choices',{exact:false}).waitFor({timeout:20000});
 assert.equal(await second.page.locator('#pages-today').inputValue(),'50');
 console.log('PASS: encrypted two-browser sync, conflict recovery, anti-rollback, and portable original/page backup without active-data replacement; writes:',writes.length,'errors:',errors);
 await first.ctx.close();await second.ctx.close();
}catch(e){console.error('FAIL:',e,'errors',errors,'rows',[...rows.keys()]);process.exitCode=1;}
finally{await browser.close();}
