// End-to-end *local browser* preservation test, with account API MOCKED.
// No real owner data, device installation, Supabase account or deployment.
// Owner-requested Diary and Notes layouts are reviewed edits; Week matches its upload; To-Do includes approved separate sections.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const origin=process.env.SABHA_TEST_ORIGIN??'http://127.0.0.1:4174/';
const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
const context=await browser.newContext();
const page=await context.newPage();
const errors=[],rows=new Map(),ritualWrites=[];
const testSignout=process.env.SABHA_TEST_SIGNOUT==='1';
page.on('pageerror',error=>errors.push(error.message));
const user={id:'ce5caf1e-e541-41dd-817f-3b713a932114',email:'preserve-test@example.com',aud:'authenticated',role:'authenticated',app_metadata:{provider:'email',providers:['email']},user_metadata:{},created_at:new Date().toISOString()};
const today=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
const headers={'access-control-allow-origin':'*','access-control-allow-headers':'authorization,apikey,content-type,x-client-info,prefer','access-control-allow-methods':'GET,POST,OPTIONS','content-type':'application/json'};
await context.route('**/*.supabase.co/**',async route=>{
 const req=route.request(),path=new URL(req.url()).pathname;
 if(req.method()==='OPTIONS')return route.fulfill({status:200,headers,body:''});
 let body={},status=200;
 if(path==='/auth/v1/token')body={access_token:'fake-jwt-preservation-test',refresh_token:'fake-refresh-preservation-test',expires_in:3600,token_type:'bearer',user};
 else if(path==='/auth/v1/user')body=user;
 else if(path==='/auth/v1/logout'){status=204;body='';}
 else if(path==='/rest/v1/rpc/sabha_record_ritual'){ritualWrites.push(req.postDataJSON());status=400;body={message:'Manual sign-out must never record a QR event'};}
 else if(path==='/rest/v1/sabha_ritual_events')body=[{kind:'morning',ist_day:today,recorded_at:new Date().toISOString()}];
 else if(path==='/rest/v1/sabha_original_sync')body=[...rows.values()];
 else if(path==='/rest/v1/rpc/sabha_put_original'){
  const request=req.postDataJSON(),previous=rows.get(request.p_slot);
  if((previous?.version??0)!==request.p_expected_version){status=409;body={message:'SYNC_CONFLICT'};}
  else{const version=(previous?.version??0)+1;rows.set(request.p_slot,{slot:request.p_slot,version,salt:request.p_salt,nonce:request.p_nonce,ciphertext:request.p_ciphertext});body=version;}
 }else{status=404;body={message:'Unmocked request'};}
 return route.fulfill({status,headers,body:status===204?'':JSON.stringify(body)});
});
const originalFiles={kahaani:'diary.html',karm:'todo.html',yatra:'planner.html',kathaa:'kathaa.html'};
async function open(route){
 await page.evaluate(id=>{location.hash='#/'+id;},route);
 await page.locator('.module-original .original-frame').waitFor({timeout:10000});
 await page.locator('.original-back[aria-label="Back to Sabha"]').waitFor({timeout:10000});
 assert.equal(await page.locator('.original-back').getAttribute('href'),'#/home');
 const filename=originalFiles[route];
 const srcdoc=await page.locator('.original-frame').evaluate(frame=>frame.srcdoc);
 const upload=JSON.parse(await readFile(new URL('../original-manifest.json',import.meta.url),'utf8'))[filename].original;
 const reviewed=filename==='diary.html'||filename==='kathaa.html'||filename==='todo.html'
   ?new URL('../src/originals/'+filename,import.meta.url)
   :new URL('../provenance/originals/'+encodeURIComponent(upload),import.meta.url);
 assert.equal(srcdoc,await readFile(reviewed,'utf8'),`${route} does not mount its reviewed source document`);
 const frame=page.frameLocator('.original-frame');
 await frame.locator('body').waitFor({timeout:10000});
 return frame;
}
try {
 await page.goto(origin);
 assert.equal(await page.locator('.original-frame').count(),0,'originals must remain gated before login');
 await page.locator('#ritual-login input[name=email]').fill(user.email);
 await page.locator('#ritual-login input[name=password]').fill('local-browser-fixture-only');
 await page.locator('#ritual-login button[type=submit]').click();
 await page.locator('#sync-pass').waitFor({timeout:15000});
 await page.locator('#sync-pass').fill('OriginalsTestPhraseNeverARealPassword!');
 await page.locator('#sync-repeat').fill('OriginalsTestPhraseNeverARealPassword!');
 await page.locator('#sync-unlock-button').click();
 await page.locator('.sabha-main').waitFor({timeout:30000});

 const diary=await open('kahaani');
 await diary.locator('#setup-name').fill('Preservation Tester');
 await diary.locator('#setup-btn').click();
 await diary.locator('#home-write').click();
 await diary.locator('#title').fill('Harmless diary preservation entry');
 await diary.locator('#body').fill('A test sentence only, created in an isolated browser.');
 await diary.locator('#save').click();
 await page.waitForFunction(()=>localStorage.getItem('jaya-journal')?.includes('Harmless diary preservation entry'));

 const todo=await open('karm');
 await page.locator('.original-task-fab').click();
 await todo.locator('#addPanel.show #taskInput').fill('Harmless To-Do preservation task');
 await todo.locator('#addPanel .add-btn').click();
 await page.waitForFunction(()=>Object.keys(localStorage).some(k=>k.startsWith('dharmaTodo::day:')&&localStorage.getItem(k)?.includes('Harmless To-Do preservation task')));
 // New sections are independent; routine/checklist ticks must not change the original day task JSON.
 const beforeSections=await page.evaluate(()=>localStorage.getItem('dharmaTodo::day:'+new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'})));
 await todo.locator('[data-workshop-tab="dawn"]').click();
 page.once('dialog',dialog=>dialog.accept('Morning routine fixture'));
 await todo.getByRole('button',{name:/Add to morning routine/}).click();
 await todo.locator('.task .tchk').first().click();
 await todo.locator('[data-workshop-tab="day"]').click();
 page.once('dialog',dialog=>dialog.accept('Separate Day fixture'));
 await todo.getByRole('button',{name:/Add checklist item/}).click();
 await todo.locator('.task .tchk').first().click();
 assert.equal(await page.evaluate(()=>localStorage.getItem('dharmaTodo::day:'+new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'}))),beforeSections);
 assert.ok(await page.evaluate(()=>localStorage.getItem('dharmaTodo::routineTemplates')?.includes('Morning routine fixture')));
 assert.ok(await page.evaluate(()=>localStorage.getItem('dharmaTodo::dayChecklist:'+new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'}))?.includes('Separate Day fixture')));
 await todo.locator('[data-workshop-tab="today"]').click();
 await todo.getByRole('button',{name:/Reminder call/}).click();
 await todo.locator('#callDate').fill('2099-01-01');
 await todo.locator('#callTime').fill('10:00');
 await todo.getByRole('button',{name:'Save reminder'}).click();
 // The one-year limit is explicit, not a silent unscheduled website alarm.
 assert.ok((await todo.locator('#callMessage').textContent()).includes('within one year'));
 await todo.locator('#callDate').fill(new Date(Date.now()+2*86400000+330*60000).toISOString().slice(0,10));
 await todo.locator('#callTime').fill('12:00');
 await todo.getByRole('button',{name:'Save reminder'}).click();
 await page.waitForFunction(()=>localStorage.getItem('dharmaTodo::callReminders')?.includes('Harmless To-Do preservation task'));
 // The outside To-Do overview supports shell swipes; inside swipes switch its four sections.
 await todo.locator('#workshop-exit').click();
 const swipe=async(direction)=>page.frameLocator('.original-frame').locator('body').evaluate((el,dir)=>{
   const start=dir===1?window.innerWidth-50:50,end=start-dir*120;
   const point=x=>new Touch({identifier:3,target:el,clientX:x,clientY:80});
   el.dispatchEvent(new TouchEvent('touchstart',{bubbles:true,touches:[point(start)],changedTouches:[point(start)]}));
   el.dispatchEvent(new TouchEvent('touchend',{bubbles:true,touches:[],changedTouches:[point(end)]}));
 },direction);
 await swipe(1);
 await page.locator('.module-yatra .original-frame').waitFor();
 await page.waitForFunction(()=>document.querySelector('.module-yatra .original-frame')?.contentDocument?.readyState==='complete');
 await swipe(-1);
 await page.locator('.module-karm .original-frame').waitFor();
 assert.equal(await page.locator('.original-switch').count(),0,'navigation dock must be gone');

 const planner=await open('yatra');
 await planner.locator('[data-id="week-sankalpa"]').fill('Harmless Planner preservation goal');
 await planner.locator('[data-id="mon-t1"]').fill('Harmless Planner preservation battle');
 await planner.locator('[data-id="mon-t1"]').blur();
 await page.waitForFunction(()=>localStorage.getItem('mahabharata-yatra')?.includes('Harmless Planner preservation battle'));

 const kathaa=await open('kathaa');
 await kathaa.locator('.grantha.add').click();
 await kathaa.locator('#bt').fill('Harmless Kathaa preservation book');
 await kathaa.locator('#ok').click();
 await page.waitForFunction(()=>localStorage.getItem('kathaa.v2')?.includes('Harmless Kathaa preservation book'));

 const keys=await page.evaluate(()=>({diary:localStorage.getItem('jaya-journal'),
   todo:(()=>{const key=Object.keys(localStorage).find(k=>k.startsWith('dharmaTodo::day:')&&localStorage.getItem(k)?.includes('Harmless To-Do preservation task'));return key?{key,value:localStorage.getItem(key)}:null;})(),
   planner:localStorage.getItem('mahabharata-yatra'),kathaa:localStorage.getItem('kathaa.v2')}));
 assert.ok(keys.diary&&keys.todo&&keys.planner&&keys.kathaa);
 // A cold page reload is not an explicit safe sign-out; saved originals should
 // remain at the same origin, with private sync requiring unlock again.
 await page.reload();
 await page.locator('#sync-pass').waitFor({timeout:20000});
 await page.locator('#sync-pass').fill('OriginalsTestPhraseNeverARealPassword!');
 await page.locator('#sync-unlock-button').click();
 await page.locator('#root .module-original .original-frame').waitFor({timeout:30000});
 assert.equal(await page.locator('.ritual-gate').isHidden(),true,'shell must be unlocked after refresh');
 assert.equal(await page.evaluate(()=>localStorage.getItem('jaya-journal')),keys.diary);
 assert.equal(await page.evaluate(key=>localStorage.getItem(key),keys.todo.key),keys.todo.value);
 assert.equal(await page.evaluate(()=>localStorage.getItem('mahabharata-yatra')),keys.planner);
 assert.equal(await page.evaluate(()=>localStorage.getItem('kathaa.v2')),keys.kathaa);
 const reopenedDiary=await open('kahaani');
 await reopenedDiary.locator('#open-btn').click();
 await reopenedDiary.locator('#toc').getByText('Harmless diary preservation entry').waitFor();
 const reopenedTodo=await open('karm');
 await reopenedTodo.locator('.hero').click();
 await reopenedTodo.locator('.task .tname').getByText('Harmless To-Do preservation task').waitFor();
 const reopenedPlanner=await open('yatra');
 // The untouched original starts in Week mode after Sunday when a plan exists;
 // Monday's plan inputs are only mounted in Plan mode. Do not assume the
 // current day or modify the original app just to make this test pass.
 await reopenedPlanner.locator('#btn-plan').click();
 assert.equal(await reopenedPlanner.locator('[data-id="mon-t1"]').inputValue(),'Harmless Planner preservation battle');
 const reopenedKathaa=await open('kathaa');
 await reopenedKathaa.getByText('Harmless Kathaa preservation book').waitFor();
 await page.locator('.original-back').click();
 await page.locator('.sabha-main').waitFor();
 if(testSignout){
   await page.evaluate(()=>{location.hash='#/settings';});
   await page.locator('[data-settings=ask-signout]').waitFor();
   await page.locator('[data-settings=ask-signout]').click();
   await page.locator('[data-settings=confirm-signout]').click();
   await page.locator('#ritual-login').waitFor({timeout:25000});
   assert.equal(ritualWrites.length,0,'manual sign-out must not fake a night QR');
   const sealed=await page.evaluate(key=>({
     diary:localStorage.getItem('jaya-journal'),todo:localStorage.getItem(key),
     planner:localStorage.getItem('mahabharata-yatra'),kathaa:localStorage.getItem('kathaa.v2'),
     suite:localStorage.getItem('sadhana::suite::v1'),
   }),keys.todo.key);
   assert.deepEqual(sealed,{diary:null,todo:null,planner:null,kathaa:null,suite:null},'no plaintext originals may remain after safe sign-out');
   const vault=await page.evaluate(account=>new Promise((resolve,reject)=>{
     const req=indexedDB.open('sabha-local-vault');
     req.onsuccess=()=>{const q=req.result.transaction('records').objectStore('records').get(account);
       q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error);};req.onerror=()=>reject(req.error);
   }),user.id);
   assert.ok(vault?.encrypted?.ciphertext,'verified encrypted local backup must exist');
   assert.equal(JSON.stringify(vault).includes('Harmless diary preservation entry'),false);
   assert.equal(JSON.stringify(vault).includes('Harmless Kathaa preservation book'),false);
   await page.locator('#ritual-login input[name=email]').fill(user.email);
   await page.locator('#ritual-login input[name=password]').fill('local-browser-fixture-only');
   await page.locator('#ritual-login button[type=submit]').click();
   await page.locator('#sync-pass').waitFor({timeout:15000});
   await page.locator('#sync-pass').fill('A wrong recovery passphrase!');
   await page.locator('#sync-unlock-button').click();
   await page.locator('#sync-unlock-button').waitFor({state:'visible'});
   await page.waitForFunction(()=>!document.querySelector('#sync-unlock-button')?.disabled);
   assert.equal(await page.evaluate(()=>localStorage.getItem('jaya-journal')),null,'wrong passphrase must keep originals sealed');
   assert.equal(await page.locator('.sabha-main').count(),0);
   await page.locator('#sync-pass').fill('OriginalsTestPhraseNeverARealPassword!');
   await page.locator('#sync-unlock-button').click();
   await page.locator('.sabha-main').waitFor({timeout:30000});
   assert.equal(await page.evaluate(()=>localStorage.getItem('jaya-journal')),keys.diary);
   assert.equal(await page.evaluate(key=>localStorage.getItem(key),keys.todo.key),keys.todo.value);
   assert.equal(await page.evaluate(()=>localStorage.getItem('mahabharata-yatra')),keys.planner);
   assert.equal(await page.evaluate(()=>localStorage.getItem('kathaa.v2')),keys.kathaa);
   assert.equal(ritualWrites.length,0);
 }
 assert.deepEqual(errors,[]);
 console.log(testSignout
   ?'PASS: harmless entries in all four owner app UIs (reviewed Diary/Notes layouts) were sealed on manual sign-out, absent while signed out, and restored byte-for-byte after account login and private unlock; no fake night QR (mocked account/browser).'
   :'PASS: four app documents opened (unchanged Week; reviewed Diary/Notes/To-Do), created harmless entries in their own UI and kept entries after cold browser reload (mocked account; no real devices).');
}catch(error){console.error('FAIL: four originals',error,'browser errors',errors);process.exitCode=1;}
finally{await context.close();await browser.close();}
