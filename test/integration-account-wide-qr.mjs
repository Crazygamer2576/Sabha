// Website has NO QR gate: private sync unlock opens Sabha regardless of a phone
// receipt. A phone night receipt appears in scoring but does not log out the website.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin=process.env.SABHA_TEST_ORIGIN??'http://127.0.0.1:4174/';
const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
const context=await browser.newContext(),page=await context.newPage();
const errors=[],writes=[],rows=new Map();
const day=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
const user={id:'7e669ad4-c9a5-4439-8348-937ef4c012ab',email:'second-device-fixture@example.com',aud:'authenticated',role:'authenticated',app_metadata:{provider:'email',providers:['email']},user_metadata:{},created_at:new Date().toISOString()};
const events=[];
const headers={'access-control-allow-origin':'*','access-control-allow-headers':'authorization,apikey,content-type,x-client-info,prefer','access-control-allow-methods':'GET,POST,OPTIONS','content-type':'application/json'};
page.on('pageerror',error=>errors.push(error.message));
await context.route('**/*.supabase.co/**',async route=>{
 const req=route.request(),path=new URL(req.url()).pathname;
 if(req.method()==='OPTIONS')return route.fulfill({status:200,headers,body:''});
 if(req.method()!=='GET')writes.push(path);
 let status=200,body={};
 if(path==='/auth/v1/token')body={access_token:'fake-jwt-second-device',refresh_token:'fake-refresh-second-device',expires_in:3600,token_type:'bearer',user};
 else if(path==='/auth/v1/user')body=user;
 else if(path==='/rest/v1/sabha_ritual_events')body=[...events];
 else if(path==='/rest/v1/sabha_original_sync')body=[...rows.values()];
 else if(path==='/rest/v1/rpc/sabha_put_original'){
  const data=req.postDataJSON(),version=(rows.get(data.p_slot)?.version??0)+1;
  rows.set(data.p_slot,{slot:data.p_slot,version,salt:data.p_salt,nonce:data.p_nonce,ciphertext:data.p_ciphertext});body=version;
 }else if(path==='/auth/v1/logout'){status=204;body='';}
 else {status=404;body={message:`Unexpected ${path}`};}
 return route.fulfill({status,headers,body:status===204?'':JSON.stringify(body)});
});
try{
 await page.goto(origin);
 await page.locator('#ritual-login input[name=email]').fill(user.email);
 await page.locator('#ritual-login input[name=password]').fill('mock-only-account-password');
 await page.locator('#ritual-login button[type=submit]').click();
 await page.locator('#sync-pass').waitFor({timeout:15000});
 assert.equal(await page.locator('[data-ritual=start-camera]').count(),0,'website has no QR control');
 assert.equal(writes.includes('/rest/v1/rpc/sabha_record_ritual'),false,'website must not invent a punch');
 await page.locator('#sync-pass').fill('SecondDeviceBrowserFixturePhrase!');
 await page.locator('#sync-repeat').fill('SecondDeviceBrowserFixturePhrase!');
 await page.locator('#sync-unlock-button').click();
 await page.locator('.sabha-main').waitFor({timeout:30000});
 assert.equal(await page.locator('.ritual-gate').isHidden(),true);
 assert.equal(writes.includes('/rest/v1/rpc/sabha_record_ritual'),false);
 assert.equal(await page.locator('[data-action=night-scan]').count(),0,'website has no night QR');
 assert.match(await page.locator('.sabha-punch').innerText(),/WEBSITE OPEN · NO PUNCH RECORDED/);
 events.push({kind:'night',ist_day:day,recorded_at:new Date().toISOString()});
 await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
 await page.waitForTimeout(300);
 assert.equal(writes.filter(p=>p==='/auth/v1/logout').length,0,'phone night ritual cannot silently sign website out');
 assert.equal(await page.locator('.sabha-main').isVisible(),true);
 await page.reload();
 await page.locator('#sync-pass').waitFor({timeout:15000});
 await page.locator('#sync-pass').fill('SecondDeviceBrowserFixturePhrase!');
 await page.locator('#sync-unlock-button').click();
 await page.locator('.sabha-main').waitFor({timeout:30000});
 assert.equal(writes.filter(p=>p==='/auth/v1/logout').length,0,'website re-entry after phone night checkout still uses only account and private sync');
 assert.equal(writes.includes('/rest/v1/rpc/sabha_record_ritual'),false);
 assert.deepEqual(errors,[]);
 console.log('PASS: website account + private sync opens without a phone punch, exposes no QR action, and stays open after a phone night receipt (mocked server).');
}catch(error){console.error('FAIL: account-wide receipt',error,'writes',writes,'body',(await page.locator('body').innerText()).slice(-1000),'nightKey',await page.evaluate(()=>localStorage.getItem('sabha::night-view')),'errors',errors);process.exitCode=1;}
finally{await context.close();await browser.close();}
