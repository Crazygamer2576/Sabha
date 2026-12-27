// Production-bundle browser regression. Auth, ritual receipts and QR camera
// stream are MOCKED; no real account, device camera, mail, or server writes.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const origin=process.env.SABHA_TEST_ORIGIN??'http://127.0.0.1:4174/';
const qr='data:image/png;base64,'+(await readFile(new URL('../wake-marker/qr.png',import.meta.url))).toString('base64');
const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
const context=await browser.newContext();
const page=await context.newPage();
await context.addInitScript(()=>{window.androidBridge={};}); // Simulated Android gate; server and camera remain mocked.

const errors=[],requests=[],events=[],rows=new Map();
let receiptBlocked=false,failLogout=true;
const today=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
const user={id:'ef34b5f9-1c2c-4c98-9a37-d223f979a022',email:'qr-fixture@example.com',aud:'authenticated',role:'authenticated',app_metadata:{provider:'email',providers:['email']},user_metadata:{},created_at:new Date().toISOString()};
const h={'access-control-allow-origin':'*','access-control-allow-headers':'authorization,apikey,content-type,x-client-info,prefer','access-control-allow-methods':'GET,POST,OPTIONS','content-type':'application/json'};
page.on('pageerror',error=>errors.push(error.message));
await context.addInitScript(qrData=>{
 window.__qrMode='blank'; window.__tracks=[];
 Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:async()=>{
   const canvas=document.createElement('canvas');canvas.width=canvas.height=1176;
   const ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,1176,1176);
   if(window.__qrMode==='valid'){
     const image=new Image();image.src=qrData;await image.decode();ctx.drawImage(image,0,0);
   }
   const stream=canvas.captureStream(15);
   window.__tracks.push(...stream.getTracks());
   return stream;
 }}});
},qr);
await context.route('**/*.supabase.co/**',async route=>{
 const req=route.request(),path=new URL(req.url()).pathname;
 if(req.method()==='OPTIONS')return route.fulfill({status:200,headers:h,body:''});
 requests.push({path,method:req.method()});
 let status=200,body={};
 if(path==='/auth/v1/token'){
   if(req.postDataJSON()?.password==='bad-password'){status=400;body={message:'Invalid login credentials',error:'invalid_grant'};}
   else body={access_token:'fake-jwt-same-qr',refresh_token:'fake-refresh-same-qr',expires_in:3600,token_type:'bearer',user};
 }else if(path==='/auth/v1/signup')body={user,session:null};
 else if(path==='/auth/v1/user')body=user;
 else if(path==='/rest/v1/sabha_ritual_events'){
   if(receiptBlocked){status=503;body={message:'Temporary receipt fetch failure'};}
   else body=events;
 }else if(path==='/rest/v1/rpc/sabha_record_ritual'){
   const kind=req.postDataJSON().p_kind;
   assert.ok(kind==='morning'||kind==='night');
   const event={kind,ist_day:today,recorded_at:new Date().toISOString()};events.push(event);body=event;
   if(kind==='morning')receiptBlocked=true;
 }else if(path==='/rest/v1/sabha_original_sync')body=[...rows.values()];
 else if(path==='/rest/v1/rpc/sabha_put_original'){
   const data=req.postDataJSON(),version=(rows.get(data.p_slot)?.version??0)+1;
   rows.set(data.p_slot,{slot:data.p_slot,version,salt:data.p_salt,nonce:data.p_nonce,ciphertext:data.p_ciphertext});body=version;
 }else if(path==='/auth/v1/logout'){
   if(failLogout){failLogout=false;status=503;body={message:'Temporary logout failure'};}
   else {status=204;body='';}
 }else {status=404;body={message:`Unexpected request ${path}`};}
 return route.fulfill({status,headers:h,body:status===204?'':JSON.stringify(body)});
});
const countRitual=()=>requests.filter(r=>r.path==='/rest/v1/rpc/sabha_record_ritual').length;
try{
 await page.goto(origin);
 assert.equal(await page.locator('.original-frame').count(),0);
 assert.equal(await page.locator('#ritual-video').count(),0,'camera not started on sign-in');
 await page.locator('#ritual-login input[name=email]').fill(user.email);
 await page.locator('#ritual-login input[name=password]').fill('SignupFixturePasswordOnly!');
 await page.locator('[data-ritual=signup]').click();
 await page.getByText('Check your email for confirmation',{exact:false}).waitFor();
 assert.equal(await page.locator('.original-frame').count(),0,'signup request is not a sign-in');
 assert.equal(countRitual(),0);
 await page.locator('#ritual-login input[name=password]').fill('bad-password');
 await page.locator('#ritual-login button[type=submit]').click();
 await page.getByText('Invalid login credentials',{exact:false}).waitFor();
 assert.equal(await page.locator('.original-frame').count(),0);
 assert.equal(countRitual(),0);
 await page.locator('#ritual-login input[name=password]').fill('correct-test-only-password');
 await page.locator('#ritual-login button[type=submit]').click();
 await page.locator('[data-ritual=start-camera]').waitFor({timeout:15000});
 assert.equal(await page.locator('#ritual-camera-idle').textContent(),'Camera off');
 assert.equal(countRitual(),0);
 await page.locator('[data-ritual=start-camera]').click();
 await page.waitForFunction(()=>window.__tracks.length===1);
 await page.waitForTimeout(400);
 assert.equal(countRitual(),0,'an unrecognized frame must not record the ritual');
 await page.locator('[data-ritual=stop-camera]').click();
 await page.waitForFunction(()=>window.__tracks[0].readyState==='ended');
 await page.evaluate(()=>window.__qrMode='valid');
 await page.locator('[data-ritual=start-camera]').click();
 await page.getByText('server accepted the QR',{exact:false}).waitFor({timeout:15000});
 assert.equal(countRitual(),1);
 assert.equal(await page.locator('.ritual-gate').isHidden(),false,'unverified receipt must not open app');
 assert.equal(await page.evaluate(()=>window.__tracks.at(-1).readyState),'ended','camera stops after QR match');
 receiptBlocked=false;
 await page.locator('[data-ritual=refresh]').click();
 await page.locator('#sync-pass').waitFor({timeout:15000});
 assert.equal(countRitual(),1,'retry must only fetch existing receipt');
 await page.locator('#sync-pass').fill('QRBrowserFixtureOnlyPhrase!');
 await page.locator('#sync-repeat').fill('QRBrowserFixtureOnlyPhrase!');
 await page.locator('#sync-unlock-button').click();
 await page.locator('.sabha-main').waitFor({timeout:30000});
 assert.equal(events.filter(e=>e.kind==='morning').length,1);
 await page.locator('[data-action=night-scan]').click();
 await page.locator('[data-ritual=start-camera]').click();
 await page.getByText('Use the synced-record retry button before any new scan.',{exact:false}).waitFor({timeout:20000});
 assert.equal(countRitual(),2,'night uses the same actual QR pixels as morning');
 assert.equal(await page.evaluate(()=>window.__tracks.at(-1).readyState),'ended');
 await page.locator('[data-ritual=cancel]').click();
 await page.getByText('Night QR is already recorded. Retry safe sign-out',{exact:false}).waitFor();
 assert.equal(await page.locator('.ritual-gate').isHidden(),false,'night receipt must block re-entry');
 await page.locator('[data-ritual=refresh]').click();
 await page.getByText('The day is closed.').waitFor({timeout:30000});
 assert.equal(countRitual(),2,'safe sign-out retry must not rescan/record');
 assert.equal(requests.filter(r=>r.path==='/auth/v1/logout').length,2);
 assert.deepEqual(errors,[]);
 console.log('PASS: real saved QR pixels decoded by camera loop on morning and night; wrong login/blank frames refused, receipt retry fetched only, camera stopped, night exit blocked until safe sign-out (mocked server).');
}catch(error){console.error('FAIL: login/same-QR',error,'requests',requests.map(r=>r.path),'body',(await page.locator('body').innerText()).slice(0,1000),'page errors',errors);process.exitCode=1;}
finally{await context.close();await browser.close();}
