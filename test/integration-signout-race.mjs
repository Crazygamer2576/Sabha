// Browser regression: a forced sign-out cannot outrun an already-started
// original-app cloud pull. Mock account service only; not real-device proof.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const origin=process.env.SABHA_TEST_ORIGIN??'http://127.0.0.1:4174/';
const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
const ctx=await browser.newContext(),page=await ctx.newPage();
const user={id:'14a86e92-243f-4f01-a9f7-f1744de4dcb4',email:'test@example.com',aud:'authenticated',role:'authenticated',app_metadata:{provider:'email',providers:['email']},user_metadata:{},created_at:new Date().toISOString()};
const today=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
const headers={'access-control-allow-origin':'*','access-control-allow-headers':'authorization,apikey,content-type,x-client-info,prefer','access-control-allow-methods':'GET,POST,OPTIONS','content-type':'application/json'};
const rows=new Map(),errors=[];let logoutCount=0,hold=false,releasePull,announcePull,pullCount=0;
const blocked=new Promise(resolve=>{announcePull=resolve;});
const drain=new Promise(resolve=>{releasePull=resolve;});
page.on('pageerror',e=>errors.push(e.message));
await ctx.route('**/*.supabase.co/**',async route=>{
 const req=route.request(),path=new URL(req.url()).pathname;
 if(req.method()==='OPTIONS')return route.fulfill({status:200,headers,body:''});
 let body={},status=200;
 if(path==='/auth/v1/token')body={access_token:'fake-jwt-race',refresh_token:'fake-refresh-race',expires_in:3600,token_type:'bearer',user};
 else if(path==='/auth/v1/user')body=user;
 else if(path==='/auth/v1/logout'){
   logoutCount++;
   // The first sign-out fails: the original sync scheduler must resume.
   status=logoutCount===1?400:204;body=logoutCount===1?{code:'simulated_error',message:'Simulated sign-out failure'}:'';
 }
 else if(path==='/rest/v1/sabha_ritual_events')body=[{kind:'morning',ist_day:today,recorded_at:new Date().toISOString()}];
 else if(path==='/rest/v1/sabha_original_sync'){
   pullCount++;
   if(hold){hold=false;announcePull();await drain;}
   body=[...rows.values()];
 }else if(path==='/rest/v1/rpc/sabha_put_original'){
   const data=req.postDataJSON(),version=(rows.get(data.p_slot)?.version??0)+1;
   rows.set(data.p_slot,{slot:data.p_slot,version,salt:data.p_salt,nonce:data.p_nonce,ciphertext:data.p_ciphertext});body=version;
 }else{status=404;body={message:`Unmocked: ${path}`};}
 return route.fulfill({status,headers,body:status===204?'':JSON.stringify(body)});
});
try{
 await page.goto(origin);
 await page.locator('#ritual-login input[name=email]').fill('test@example.com');
 await page.locator('#ritual-login input[name=password]').fill('testpassword123');
 await page.locator('#ritual-login button[type=submit]').click();
 await page.locator('#sync-pass').fill('RaceSafetyTestPassphrase2026!');
 await page.locator('#sync-repeat').fill('RaceSafetyTestPassphrase2026!');
 await page.locator('#sync-unlock-button').click();
 await page.locator('.sabha-main').waitFor({timeout:30000});
 await page.evaluate(()=>localStorage.setItem('jaya-journal','must-be-locked-before-signout'));
 hold=true;
 await page.evaluate(()=>{location.hash='#/settings';});
 await page.locator('[data-sync=retry]').click();
 await Promise.race([blocked,new Promise((_,reject)=>setTimeout(()=>reject(new Error('No pending cloud pull')),12000))]);
 await page.evaluate(()=>{
   window.__sabhaSignoutReply='';
   window.addEventListener('sabha:settings-signout-result',e=>{window.__sabhaSignoutReply=e.detail.message;});
   window.dispatchEvent(new CustomEvent('sabha:settings-signout',{detail:{allowUnsynced:true}}));
 });
 await page.waitForTimeout(350);
 assert.equal(logoutCount,0,'account logout must wait for an already-started cloud pull');
 assert.equal(await page.evaluate(()=>localStorage.getItem('jaya-journal')),'must-be-locked-before-signout');
 releasePull();
 await page.waitForFunction(()=>window.__sabhaSignoutReply.includes('Simulated sign-out failure'),null,{timeout:20000});
 assert.equal(logoutCount,1);
 assert.equal(await page.evaluate(()=>localStorage.getItem('jaya-journal')),'must-be-locked-before-signout');
 const priorPulls=pullCount;
 await page.locator('[data-sync=retry]').click();
 await page.locator('[data-sync=retry]').waitFor({timeout:10000});
 // A retry is allowed again after a failed logout, rather than leaving sync paused.
 await page.waitForTimeout(350);
 assert.ok(pullCount>priorPulls,'cloud sync must resume after sign-out is rejected');
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('sabha:settings-signout',{detail:{allowUnsynced:true}})));
 await page.locator('#ritual-login').waitFor({timeout:20000});
 assert.equal(logoutCount,2);
 assert.equal(await page.evaluate(()=>localStorage.getItem('jaya-journal')),null,'a delayed pull must not leave plaintext after sign-out');
 assert.deepEqual(errors,[]);
 console.log('PASS: forced sign-out drains pending sync, resumes after logout error, and seals plaintext on retry');
}catch(err){releasePull?.();console.error('FAIL:',err,'logoutCount:',logoutCount,'page errors:',errors);process.exitCode=1;}
finally{await ctx.close();await browser.close();}
