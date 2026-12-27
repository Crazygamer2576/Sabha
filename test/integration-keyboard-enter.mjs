// Production-bundle keyboard/Android-IME regression. Account and receipts are mocked.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin=process.env.SABHA_TEST_ORIGIN??'http://127.0.0.1:4174/';
const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
const page=await context.newPage();
const errors=[];page.on('pageerror',error=>errors.push(error.message));
let tokens=0;let loads=0;let rowReads=0;const rows=new Map();page.on('framenavigated',frame=>{if(frame===page.mainFrame())loads++;});
const user={id:'14a86e92-243f-4f01-a9f7-f1744de4dcb4',email:'keyboard-test@example.com',aud:'authenticated',role:'authenticated',app_metadata:{provider:'email',providers:['email']},user_metadata:{},created_at:new Date().toISOString()};
const today=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
const headers={'access-control-allow-origin':'*','access-control-allow-headers':'authorization,apikey,content-type,x-client-info,prefer','access-control-allow-methods':'GET,POST,OPTIONS','content-type':'application/json'};
await context.route('**/*.supabase.co/**',async route=>{
 const req=route.request(),path=new URL(req.url()).pathname;
 if(req.method()==='OPTIONS')return route.fulfill({status:200,headers,body:''});
 let status=200,body={};
 if(path==='/auth/v1/token'){
  tokens++;
  await new Promise(resolve=>setTimeout(resolve,220));
  if(req.postDataJSON()?.password==='bad-password'){status=400;body={message:'Invalid login credentials',error:'invalid_grant'};}
  else body={access_token:'mock-keyboard-jwt',refresh_token:'mock-keyboard-refresh',expires_in:3600,token_type:'bearer',user};
 }else if(path==='/auth/v1/user')body=user;
 else if(path==='/rest/v1/sabha_ritual_events')body=[{kind:'morning',ist_day:today,recorded_at:new Date().toISOString()}];
 else if(path==='/rest/v1/sabha_original_sync'){
  rowReads++;await new Promise(resolve=>setTimeout(resolve,100));body=[...rows.values()];
 }
 else if(path==='/rest/v1/rpc/sabha_put_original'){
  const request=req.postDataJSON(),old=rows.get(request.p_slot),version=old?.version??0;
  if(request.p_expected_version!==version){status=409;body={message:'SYNC_CONFLICT'};}
  else{body=version+1;rows.set(request.p_slot,{slot:request.p_slot,version:body,salt:request.p_salt,nonce:request.p_nonce,ciphertext:request.p_ciphertext});}
 }
 else {status=404;body={message:`Missing mock ${path}`};}
 await route.fulfill({status,headers,body:JSON.stringify(body)});
});
const savedPages=()=>page.evaluate(day=>JSON.parse(localStorage.getItem('sadhana::suite::v1'))?.sabha.days[day]?.pages,today);
try{
 await page.goto(origin);
 await page.locator('#ritual-login input[name=email]').fill(user.email);
 const password=page.locator('#ritual-login input[name=password]');
 assert.equal(await password.getAttribute('enterkeyhint'),'go');
 await password.fill('bad-password');
 await password.press('Enter');
 await page.getByText('Invalid login credentials',{exact:false}).waitFor({timeout:10000});
 assert.equal(tokens,1,'wrong-password Enter makes one request');
 await password.fill('correct-mock-password');
 await password.press('Enter');
 await password.press('Enter'); // Second Enter while pending must not reload or reauthenticate.
 await page.locator('#sync-pass').waitFor({timeout:15000});
 assert.equal(tokens,2,'held/repeated Enter does not duplicate sign-in');
 assert.equal(loads,1,'form Enter never reloads the website');
 const syncPass=page.locator('#sync-pass'),syncRepeat=page.locator('#sync-repeat');
 await syncRepeat.waitFor({state:'visible'});
 assert.equal(await syncPass.getAttribute('enterkeyhint'),'next');
 assert.equal(await syncRepeat.getAttribute('enterkeyhint'),'go');
 assert.equal(await page.locator('#sync-unlock-button').getAttribute('type'),'submit');
 const beforeInvalid=rowReads;
 await syncPass.fill('too-short');
 await syncPass.press('Enter');
 assert.equal(await syncRepeat.evaluate(el=>el===document.activeElement),true,'first-device passphrase Enter focuses repeat');
 await syncRepeat.fill('too-short');
 await syncRepeat.press('Enter');
 await page.getByText('Use a passphrase of at least 12 characters.').waitFor();
 assert.equal(rowReads,beforeInvalid,'invalid Enter does not start sync');
 await syncPass.fill('KeyboardOnlyPrivatePassphrase2026!');
 await syncRepeat.fill('not-the-same-private-phrase');
 await syncRepeat.press('Enter');
 await page.getByText('Passphrases do not match.').waitFor();
 assert.equal(rowReads,beforeInvalid,'mismatched Enter does not start sync');
 await syncRepeat.fill('KeyboardOnlyPrivatePassphrase2026!');
 await syncRepeat.press('Enter');
 await syncRepeat.press('Enter'); // Busy Enter must not start a second unlock or reload.
 const pages=page.locator('#pages-today');
 await pages.waitFor({timeout:30000});
 assert.equal(await pages.getAttribute('enterkeyhint'),'done');
 await pages.fill('23');
 await pages.press('Enter');
 await page.waitForFunction(day=>JSON.parse(localStorage.getItem('sadhana::suite::v1'))?.sabha.days[day]?.pages===23,today);
 assert.equal(await page.locator('#pages-today').inputValue(),'23');
 await page.locator('#pages-today').fill('24');
 await page.locator('[data-action=pages]').click();
 await page.waitForFunction(day=>JSON.parse(localStorage.getItem('sadhana::suite::v1'))?.sabha.days[day]?.pages===24,today);
 await page.locator('#pages-today').fill('');
 await page.locator('#pages-today').press('Enter');
 assert.equal(await savedPages(),24,'empty input cannot silently save zero');
 assert.equal(loads,1,'saving pages never reloads the website');
 // A returning device hides repeat; Enter on the sole passphrase must unlock.
 await page.reload();
 await syncPass.waitFor({timeout:15000});
 await page.waitForFunction(()=>!document.querySelector('#sync-unlock-button')?.disabled);
 assert.equal(await syncRepeat.isVisible(),false);
 assert.equal(await syncPass.getAttribute('enterkeyhint'),'go');
 await syncPass.fill('KeyboardOnlyPrivatePassphrase2026!');
 await syncPass.press('Enter');
 await page.locator('#pages-today').waitFor({timeout:30000});
 assert.equal(loads,2,'only the deliberate test reload navigated');
 assert.deepEqual(errors,[]);
 console.log('PASS: mobile mock account password Enter signs in once; new and returning private-sync passphrase Enter validates/unlocks without duplicate requests or reload; page-count Enter/button verified, blank rejected.');
}catch(error){console.error('FAIL: Enter keyboard regression',error,'errors',errors,'tokens',tokens,'loads',loads,'screen',(await page.locator('body').innerText()).slice(0,1000));process.exitCode=1;}
finally{await context.close();await browser.close();}
