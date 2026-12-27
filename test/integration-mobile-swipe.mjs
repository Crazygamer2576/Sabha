// Mobile Chromium touch emulation; mocked account only, not an Android phone.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
const page=await context.newPage();
const user={id:'14a86e92-243f-4f01-a9f7-f1744de4dcb4',email:'test@example.com',aud:'authenticated',role:'authenticated',app_metadata:{provider:'email',providers:['email']},user_metadata:{},created_at:new Date().toISOString()};
const today=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
const headers={'access-control-allow-origin':'*','access-control-allow-headers':'authorization,apikey,content-type,x-client-info,prefer','access-control-allow-methods':'GET,POST,OPTIONS','content-type':'application/json'};
const rows=new Map();
await context.route('**/*.supabase.co/**',async route=>{
 const req=route.request(),path=new URL(req.url()).pathname;
 if(req.method()==='OPTIONS')return route.fulfill({status:200,headers,body:''});
 let body={},status=200;
 if(path==='/auth/v1/token')body={access_token:'mock-jwt',refresh_token:'mock-refresh',expires_in:3600,token_type:'bearer',user};
 else if(path==='/auth/v1/user')body=user;
 else if(path==='/rest/v1/sabha_ritual_events')body=[{kind:'morning',ist_day:today,recorded_at:new Date().toISOString()}];
 else if(path==='/rest/v1/sabha_original_sync')body=[...rows.values()];
 else if(path==='/rest/v1/rpc/sabha_put_original'){
  const payload=req.postDataJSON(),old=rows.get(payload.p_slot),version=old?.version??0;
  if(version!==payload.p_expected_version){status=409;body={message:'SYNC_CONFLICT'};}
  else{body=version+1;rows.set(payload.p_slot,{slot:payload.p_slot,version:body,salt:payload.p_salt,nonce:payload.p_nonce,ciphertext:payload.p_ciphertext});}
 }else{status=404;body={message:`Missing mock ${path}`};}
 await route.fulfill({status,headers,body:JSON.stringify(body)});
});
async function checkFit(route){
 const probe={kahaani:'#view-cover',karm:'.hero',yatra:'#btn-plan',kathaa:'.grantha'}[route];
 await page.frameLocator('.original-frame').locator(probe).first().waitFor();
 const layout=await page.locator('.original-frame').evaluate(f=>({width:f.contentDocument.documentElement.clientWidth,scroll:f.contentDocument.documentElement.scrollWidth,frame:f.clientWidth}));
 assert.ok(layout.scroll<=layout.width+1,`${route} must fit its phone frame: ${JSON.stringify(layout)}`);
}
async function fingerSwipe(x0,x1,y=340){
 const cdp=await context.newCDPSession(page);
 try{
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:x0,y}]});
  for(let i=1;i<=6;i++)await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x0+(x1-x0)*i/6,y:y+2*i/6}]});
  await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
 }finally{await cdp.detach();}
}
try{
 await page.goto('http://127.0.0.1:4174/');
 await page.locator('#ritual-login input[name=email]').fill(user.email);
 await page.locator('#ritual-login input[name=password]').fill('mock-only-password');
 await page.locator('#ritual-login button[type=submit]').click();
 await page.locator('#sync-pass').fill('MockOnlyPrivatePassphrase2026!');
 await page.locator('#sync-repeat').fill('MockOnlyPrivatePassphrase2026!');
 await page.locator('#sync-unlock-button').click();
 await page.locator('.sabha-main').waitFor({timeout:30000});
 await page.locator('.module-home').waitFor();
 await fingerSwipe(265,75);
 await page.locator('.module-kahaani .original-frame').waitFor({timeout:10000});
 await checkFit('kahaani');
 await fingerSwipe(265,75);
 await page.locator('.module-karm .original-frame').waitFor({timeout:10000});
 await checkFit('karm');
 const add=page.locator('.original-task-fab');
 assert.match(await add.textContent(),/New task/);
 const taskRect=await add.boundingBox(),backRect=await page.locator('.original-back').boundingBox();
 assert.ok(taskRect && backRect && taskRect.width>=124 && taskRect.height>=54 &&
   taskRect.x>backRect.x+backRect.width+12 && taskRect.x+taskRect.width<=390,
   'New task and Back must be distinct visible touch targets on a phone');
 await add.click();
 const frame=page.frameLocator('.original-frame');
 await frame.locator('#addPanel.show #taskInput').fill('Mock mobile touch task');
 await frame.locator('#addPanel .add-btn').click();
 await frame.getByText('Mock mobile touch task',{exact:true}).waitFor();
 await fingerSwipe(265,105,100);
 await page.locator('.module-yatra .original-frame').waitFor({timeout:10000});
 await checkFit('yatra');
 await fingerSwipe(265,105,100);
 await page.locator('.module-kathaa .original-frame').waitFor({timeout:10000});
 await checkFit('kathaa');
 await fingerSwipe(265,105,100);
 await page.locator('.module-kathaa .original-frame').waitFor({timeout:10000});
 // A large Notes book is itself a button. One short right swipe over its
 // real cover must leave for Week; tap-only still belongs to the original app.
 const bookRect=await page.frameLocator('.original-frame').locator('.grantha:not(.add)').first().boundingBox();
 assert.ok(bookRect && bookRect.width>100 && bookRect.height>100,'Notes shelf book is visible');
 const bookY=Math.round(bookRect.y+Math.min(bookRect.height/2,120));
 await fingerSwipe(Math.round(bookRect.x+110),Math.round(bookRect.x+177),bookY);
 await page.locator('.module-yatra .original-frame').waitFor({timeout:10000});
 await fingerSwipe(265,105,100);
 await page.locator('.module-kathaa .original-frame').waitFor({timeout:10000});
 await fingerSwipe(105,265,100);
 await page.locator('.module-yatra .original-frame').waitFor({timeout:10000});
 await fingerSwipe(105,265,100);
 await page.locator('.module-karm .original-frame').waitFor({timeout:10000});
 await page.locator('.original-back').click();
 await page.locator('.sabha-main').waitFor();
 assert.equal(await page.evaluate(()=>Object.keys(localStorage).some(k=>k.startsWith('dharmaTodo::day:')&&localStorage.getItem(k)?.includes('Mock mobile touch task'))),true);
 console.log('PASS: mobile touch Home → Diary → To-Do → Week → Notes, bounded left ahead/right back, New task and Back; mock data retained');
}catch(error){console.error('FAIL mobile swipe:',error);process.exitCode=1;}
finally{await context.close();await browser.close();}
