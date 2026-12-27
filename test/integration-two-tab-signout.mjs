// Browser regression: a second open tab must not flush stale plaintext after
// an authenticated tab safely signs out. Mock account service, not real device.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const origin=process.env.SABHA_TEST_ORIGIN??'http://127.0.0.1:4174/';
const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
const ctx=await browser.newContext(),first=await ctx.newPage(),errors=[];
const user={id:'14a86e92-243f-4f01-a9f7-f1744de4dcb4',email:'test@example.com',aud:'authenticated',role:'authenticated',app_metadata:{provider:'email',providers:['email']},user_metadata:{},created_at:new Date().toISOString()};
const today=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
const headers={'access-control-allow-origin':'*','access-control-allow-headers':'authorization,apikey,content-type,x-client-info,prefer','access-control-allow-methods':'GET,POST,OPTIONS','content-type':'application/json'};
const rows=new Map();let logouts=0;
await ctx.route('**/*.supabase.co/**',async route=>{
 const req=route.request(),path=new URL(req.url()).pathname;
 if(req.method()==='OPTIONS')return route.fulfill({status:200,headers,body:''});
 let body={},status=200;
 if(path==='/auth/v1/token')body={access_token:'fake-jwt-tabs',refresh_token:'fake-refresh-tabs',expires_in:3600,token_type:'bearer',user};
 else if(path==='/auth/v1/user')body=user;
 else if(path==='/auth/v1/logout'){logouts++;status=204;body='';}
 else if(path==='/rest/v1/sabha_ritual_events')body=[{kind:'morning',ist_day:today,recorded_at:new Date().toISOString()}];
 else if(path==='/rest/v1/sabha_original_sync')body=[...rows.values()];
 else if(path==='/rest/v1/rpc/sabha_put_original'){
   const data=req.postDataJSON(),version=(rows.get(data.p_slot)?.version??0)+1;
   rows.set(data.p_slot,{slot:data.p_slot,version,salt:data.p_salt,nonce:data.p_nonce,ciphertext:data.p_ciphertext});body=version;
 }else{status=404;body={message:`Unmocked: ${path}`};}
 return route.fulfill({status,headers,body:status===204?'':JSON.stringify(body)});
});
try{
 first.on('pageerror',e=>errors.push(e.message));
 await first.goto(origin);
 await first.locator('#ritual-login input[name=email]').fill('test@example.com');
 await first.locator('#ritual-login input[name=password]').fill('testpassword123');
 await first.locator('#ritual-login button[type=submit]').click();
 await first.locator('#sync-pass').fill('TwoTabPrivateTestPassphrase2026!');
 await first.locator('#sync-repeat').fill('TwoTabPrivateTestPassphrase2026!');
 await first.locator('#sync-unlock-button').click();
 await first.locator('.sabha-main').waitFor({timeout:30000});
 const second=await ctx.newPage();second.on('pageerror',e=>errors.push(e.message));
 await second.goto(origin);
 await second.locator('#sync-pass').waitFor({timeout:12000});
 await second.locator('#sync-pass').fill('TwoTabPrivateTestPassphrase2026!');
 await second.locator('#sync-unlock-button').click();
 await second.locator('.sabha-main').waitFor({timeout:30000});
 await first.evaluate(()=>{localStorage.setItem('jaya-journal','private-two-tab-data');location.hash='#/settings';});
 await first.locator('[data-settings=ask-signout]').click();
 await first.locator('[data-settings=confirm-signout]').click();
 await first.locator('#ritual-login').waitFor({timeout:20000});
 await second.waitForFunction(()=>!document.querySelector('.sabha-main')&&!localStorage.getItem('jaya-journal')&&!localStorage.getItem('sadhana::suite::v1'),null,{timeout:20000});
 assert.equal(logouts,1);
 assert.equal(await second.evaluate(()=>localStorage.getItem('jaya-journal')),null);
 assert.equal(await second.evaluate(()=>localStorage.getItem('sadhana::suite::v1')),null);
 assert.deepEqual(errors,[]);
 console.log('PASS: another open tab closes its unlocked shell and cannot flush sealed plaintext after sign-out');
}catch(error){console.error('FAIL:',error,'errors:',errors,'logouts:',logouts);process.exitCode=1;}
finally{await ctx.close();await browser.close();}
