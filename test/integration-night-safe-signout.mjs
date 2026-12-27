// Mocked server browser regression: an already-confirmed night QR must never
// silently sign out and leave readable original data when private sync is locked.
// Run against the built site at http://127.0.0.1:4174/.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const origin=process.env.SABHA_TEST_ORIGIN??'http://127.0.0.1:4174/';
const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
const ctx=await browser.newContext();
const page=await ctx.newPage();
await ctx.addInitScript(()=>{window.androidBridge={};}); // Simulated Android gate, not a real device.

const user={id:'14a86e92-243f-4f01-a9f7-f1744de4dcb4',email:'test@example.com',aud:'authenticated',role:'authenticated',app_metadata:{provider:'email',providers:['email']},user_metadata:{},created_at:new Date().toISOString()};
const today=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
const headers={'access-control-allow-origin':'*','access-control-allow-headers':'authorization,apikey,content-type,x-client-info,prefer','access-control-allow-methods':'GET,POST,OPTIONS','content-type':'application/json'};
const rows=new Map(),writes=[],errors=[];
page.on('pageerror',e=>errors.push(e.message));
await ctx.addInitScript(()=>{
 if(!sessionStorage.getItem('sabha-test-plaintext-once')){
  sessionStorage.setItem('sabha-test-plaintext-once','yes');
  localStorage.setItem('jaya-journal','night-check-in-private-original');
 }
});
await ctx.route('**/*.supabase.co/**',async route=>{
 const req=route.request(),path=new URL(req.url()).pathname;
 if(req.method()==='OPTIONS')return route.fulfill({status:200,headers,body:''});
 if(req.method()!=='GET')writes.push(path);
 let body={},status=200;
 if(path==='/auth/v1/token')body={access_token:'fake-jwt-night-test',refresh_token:'fake-refresh-night-test',expires_in:3600,token_type:'bearer',user};
 else if(path==='/auth/v1/user')body=user;
 else if(path==='/auth/v1/logout'){status=204;body='';}
 else if(path==='/rest/v1/sabha_ritual_events')body=[{kind:'morning',ist_day:today,recorded_at:new Date().toISOString()},{kind:'night',ist_day:today,recorded_at:new Date().toISOString()}];
 else if(path==='/rest/v1/sabha_original_sync')body=[...rows.values()];
 else if(path==='/rest/v1/rpc/sabha_put_original'){
  const data=req.postDataJSON();
  const version=(rows.get(data.p_slot)?.version??0)+1;
  rows.set(data.p_slot,{slot:data.p_slot,version,salt:data.p_salt,nonce:data.p_nonce,ciphertext:data.p_ciphertext});
  body=version;
 }else{status=404;body={message:`Unmocked: ${path}`};}
 return route.fulfill({status,headers,body:status===204?'':JSON.stringify(body)});
});
try {
 await page.goto(origin);
 await page.locator('#ritual-login input[name=email]').fill('test@example.com');
 await page.locator('#ritual-login input[name=password]').fill('testpassword123');
 await page.locator('#ritual-login button[type=submit]').click();
 await page.getByText('Night QR is already recorded, but readable data could not be sealed',{exact:false}).waitFor({timeout:10000});
 assert.equal(writes.filter(p=>p==='/auth/v1/logout').length,0);
 assert.equal(await page.evaluate(()=>localStorage.getItem('jaya-journal')),'night-check-in-private-original');
 await page.locator('[data-ritual=unlock-for-signout]').click();
 await page.locator('#sync-pass').fill('NightMockPassphrase2026!');
 await page.locator('#sync-repeat').fill('NightMockPassphrase2026!');
 await page.locator('#sync-unlock-button').click();
 await page.getByText('The day is closed.',{exact:true}).waitFor({timeout:30000});
 assert.equal(writes.filter(p=>p==='/auth/v1/logout').length,1);
 assert.equal(await page.evaluate(()=>localStorage.getItem('jaya-journal')),null);
 assert.equal(JSON.stringify([...rows.values()]).includes('night-check-in-private-original'),false);
 assert.deepEqual(errors,[]);
 console.log('PASS: already-synced night QR refuses unsafe sign-out; passphrase unlock syncs and seals original before sign-out');
} catch(e){console.error('FAIL',e,'writes',writes,'errors',errors);process.exitCode=1;}
finally{await ctx.close();await browser.close();}
