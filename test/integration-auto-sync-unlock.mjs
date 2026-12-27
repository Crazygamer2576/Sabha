// Production-bundle UI regression. All Android plugins and Supabase requests
// are mocked: no real biometric prompt, account, QR, punch, or local key.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin=process.env.SABHA_TEST_ORIGIN??'http://127.0.0.1:4174/';
const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
const context=await browser.newContext({viewport:{width:390,height:760},isMobile:true,hasTouch:true});
const page=await context.newPage();
const errors=[],writes=[],rows=new Map();
const today=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
const user={id:'ce5caf1e-e541-41dd-817f-3b713a932114',email:'auto-unlock-fixture@example.com',aud:'authenticated',role:'authenticated',app_metadata:{provider:'email',providers:['email']},user_metadata:{},created_at:new Date().toISOString()};
const headers={'access-control-allow-origin':'*','access-control-allow-headers':'authorization,apikey,content-type,x-client-info,prefer','access-control-allow-methods':'GET,POST,OPTIONS','content-type':'application/json'};
await context.addInitScript(()=>{
 window.androidBridge={};window.__vaultSaved=localStorage.getItem('fixture-saved')==='yes';window.__vaultPass=localStorage.getItem('fixture-pass');window.__promptCalls=Number(localStorage.getItem('fixture-prompts')??0);window.__cancelNext=localStorage.getItem('fixture-cancel')==='yes';
 window.Capacitor={PluginHeaders:[
  {name:'SabhaBiometricVault',methods:['availability','save','unlock','forget'].map(name=>({name,rtype:'promise'}))},
  {name:'SabhaBiometricProof',methods:[{name:'capability',rtype:'promise'}]},
 ],nativePromise:async(name,action,options)=>{
  if(name==='SabhaBiometricVault'){
   if(action==='availability')return {saved:window.__vaultSaved};
   if(action==='save'){window.__vaultSaved=true;window.__vaultPass=options.passphrase;localStorage.setItem('fixture-saved','yes');localStorage.setItem('fixture-pass',options.passphrase);return {};}
   if(action==='unlock'){
    window.__promptCalls++;localStorage.setItem('fixture-prompts',String(window.__promptCalls));
    if(window.__cancelNext){window.__cancelNext=false;localStorage.removeItem('fixture-cancel');throw new Error('User cancelled');}
    return {passphrase:window.__vaultPass};
   }
   if(action==='forget'){window.__vaultSaved=false;localStorage.removeItem('fixture-saved');return {};}
  }
  if(name==='SabhaBiometricProof'&&action==='capability')return {strong:true,enrolledKey:false};
  throw new Error(`Unexpected mocked native method ${name}.${action}`);
 }};
});
page.on('pageerror',error=>errors.push(error.message));
await context.route('**/*.supabase.co/**',async route=>{
 const req=route.request(),path=new URL(req.url()).pathname;
 if(req.method()==='OPTIONS')return route.fulfill({status:200,headers,body:''});
 if(req.method()!=='GET')writes.push(path);
 let status=200,body={};
 if(path==='/auth/v1/token')body={access_token:'fake-jwt-auto-sync',refresh_token:'fake-refresh-auto-sync',expires_in:3600,token_type:'bearer',user};
 else if(path==='/auth/v1/user')body=user;
 else if(path==='/rest/v1/sabha_ritual_events')body=[{kind:'morning',ist_day:today,recorded_at:new Date().toISOString(),method:'qr'}];
 else if(path==='/rest/v1/sabha_original_sync')body=[...rows.values()];
 else if(path==='/rest/v1/rpc/sabha_put_original'){
  const data=req.postDataJSON(),version=(rows.get(data.p_slot)?.version??0)+1;
  rows.set(data.p_slot,{slot:data.p_slot,version,salt:data.p_salt,nonce:data.p_nonce,ciphertext:data.p_ciphertext});body=version;
 }else{status=404;body={message:`Unexpected ${path}`};}
 return route.fulfill({status,headers,body:JSON.stringify(body)});
});
const pass='ExactlyTwelve';
try{
 await page.goto(origin);
 assert.equal(await page.locator('#ritual-login').isVisible(),true);
 if(process.env.SABHA_SCREENSHOTS)await page.screenshot({path:process.env.SABHA_SCREENSHOTS+'/login-mobile.png'});
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'mobile login must not scroll sideways');
 await page.locator('#ritual-login input[name=email]').fill(user.email);
 await page.locator('#ritual-login input[name=password]').fill('test-account-password');
 await page.locator('#ritual-login button[type=submit]').click();
 await page.locator('#sync-pass').waitFor({timeout:15000});
 await page.locator('#sync-unlock-button:not([disabled])').waitFor();
 if(process.env.SABHA_SCREENSHOTS)await page.screenshot({path:process.env.SABHA_SCREENSHOTS+'/sync-mobile.png'});
 assert.equal(await page.locator('#sync-biometric-unlock').isHidden(),true,'no auto prompt before opt-in');
 await page.locator('#sync-pass').fill(pass);
 await page.locator('#sync-repeat').fill(pass);
 await page.locator('#sync-biometric-remember').check();
 await page.locator('#sync-unlock-button').click();
 await page.locator('.sabha-main').waitFor({timeout:30000});
 assert.equal(await page.evaluate(()=>window.__vaultSaved),true);
 assert.equal(await page.evaluate(()=>window.__promptCalls),0);
 assert.ok(rows.size>0,'a protected cloud row must exist on next opening');
 // First reopening cancels: one prompt, no re-prompt loop on focus/visibility,
 // and a working manual passphrase fallback.
 await page.evaluate(()=>localStorage.setItem('fixture-cancel','yes'));
 await page.reload();
 await page.locator('#sync-biometric-unlock:not([hidden])').waitFor({timeout:15000});
 await page.getByText('Fingerprint unlock failed:',{exact:false}).waitFor();
 assert.equal(await page.evaluate(()=>window.__promptCalls),1);
 await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
 await page.waitForTimeout(120);
 assert.equal(await page.evaluate(()=>window.__promptCalls),1,'cancel must not retry itself');
 assert.equal(await page.locator('#sync-unlock-button').isEnabled(),true);
 await page.locator('#sync-pass').fill(pass);
 await page.locator('#sync-unlock-button').click();
 await page.locator('.sabha-main').waitFor({timeout:30000});
 // Next opening prompts without tapping the screen; success follows the same
 // encrypted decrypt/restore pipeline, never a ritual punch endpoint.
 await page.reload();
 await page.locator('.sabha-main').waitFor({timeout:30000});
 assert.equal(await page.evaluate(()=>window.__promptCalls),2);
 assert.equal(writes.includes('/rest/v1/rpc/sabha_record_ritual'),false);
 assert.equal(writes.some(path=>path.includes('biometric-verifier')),false);
 assert.deepEqual(errors,[]);
 console.log('PASS: mobile login, opt-in, automatic prompt, cancelled-prompt fallback without loop, and automatic encrypted unlock (mocked Android/server).');
}catch(error){console.error('FAIL: auto private-sync browser regression',error,'rows',rows.size,'writes',writes,'body',(await page.locator('body').innerText()).slice(0,1600),'errors',errors);process.exitCode=1;}
finally{await context.close();await browser.close();}
