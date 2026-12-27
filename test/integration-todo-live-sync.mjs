// Mocked account + two isolated browsers. Never touches an owner's real data.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const origin=process.env.SABHA_TEST_ORIGIN??'http://127.0.0.1:4174/';
const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
const rows=new Map();
const user={id:'14a86e92-243f-4f01-a9f7-f1744de4dcb4',email:'test@example.com',aud:'authenticated',role:'authenticated',app_metadata:{provider:'email',providers:['email']},user_metadata:{},created_at:new Date().toISOString()};
const today=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
const headers={'access-control-allow-origin':'*','access-control-allow-headers':'authorization,apikey,content-type,x-client-info,prefer','access-control-allow-methods':'GET,POST,OPTIONS','content-type':'application/json'};
const contexts=[];
async function mock(route){
 const req=route.request(),path=new URL(req.url()).pathname;
 if(req.method()==='OPTIONS')return route.fulfill({status:200,headers,body:''});
 let result={},status=200;
 if(path==='/auth/v1/token')result={access_token:'mock-jwt',refresh_token:'mock-refresh',expires_in:3600,token_type:'bearer',user};
 else if(path==='/auth/v1/user')result=user;
 else if(path==='/rest/v1/sabha_ritual_events')result=[{kind:'morning',ist_day:today,recorded_at:new Date().toISOString()}];
 else if(path==='/rest/v1/sabha_original_sync')result=[...rows.values()];
 else if(path==='/rest/v1/rpc/sabha_put_original'){
   const body=req.postDataJSON(),old=rows.get(body.p_slot),version=old?.version??0;
   if(version!==body.p_expected_version){status=409;result={message:'SYNC_CONFLICT'};}
   else {result=version+1;rows.set(body.p_slot,{slot:body.p_slot,version:result,salt:body.p_salt,nonce:body.p_nonce,ciphertext:body.p_ciphertext});}
 }else{status=404;result={message:`Unmocked request: ${path}`};}
 await route.fulfill({status,headers,body:JSON.stringify(result)});
}
async function start(fresh){
 const ctx=await browser.newContext();contexts.push(ctx);await ctx.route('**/*.supabase.co/**',mock);
 const page=await ctx.newPage();await page.goto(origin);
 await page.locator('#ritual-login input[name=email]').fill(user.email);
 await page.locator('#ritual-login input[name=password]').fill('mock-only-password');
 await page.locator('#ritual-login button[type=submit]').click();
 await page.locator('#sync-pass').waitFor();
 await page.locator('#sync-pass').fill('MockOnlyPrivatePassphrase2026!');
 if(fresh)await page.locator('#sync-repeat').fill('MockOnlyPrivatePassphrase2026!');
 await page.locator('#sync-unlock-button').click();
 await page.locator('.sabha-main').waitFor({timeout:30000});
 await page.evaluate(()=>{location.hash='#/karm';});
 await page.locator('.module-karm .original-frame').waitFor();
 return page;
}
async function addTask(page,name){
 await page.locator('.original-task-fab').click();
 const todo=page.frameLocator('.original-frame');
 await todo.locator('#addPanel.show #taskInput').fill(name);
 await todo.locator('#addPanel .add-btn').click();
 await todo.getByText(name,{exact:true}).waitFor({timeout:10000});
}
async function untilVersion(slot,version){
 const begin=Date.now();while((rows.get(slot)?.version??0)<version){
   if(Date.now()-begin>12000)throw new Error(`Mock cloud never reached ${slot} version ${version}`);
   await new Promise(resolve=>setTimeout(resolve,200));
 }
}
try{
 const phone=await start(true);
 await addTask(phone,'Already synced task');await untilVersion('todo',1);
 const website=await start(false);
 const webTodo=website.frameLocator('.original-frame');
 await webTodo.locator('.hero').click();
 await webTodo.getByText('Already synced task',{exact:true}).waitFor({timeout:10000});
 // Website remains inside To-Do, but its form is not open. This previously
 // showed a false success even though it deferred applying the phone's edit.
 await addTask(phone,'Phone task visible without leaving To-Do');
 await untilVersion('todo',2);
 await webTodo.getByText('Phone task visible without leaving To-Do',{exact:true}).waitFor({timeout:18000});
 assert.equal(await website.evaluate(()=>Object.keys(localStorage).some(k=>k.startsWith('dharmaTodo::day:')&&localStorage.getItem(k)?.includes('Phone task visible without leaving To-Do'))),true);
 console.log('PASS: mocked phone task appears in active website To-Do without navigation; encrypted remote version 2; no real account/data');
}catch(error){console.error('FAIL live To-Do sync:',error,'versions',Object.fromEntries([...rows].map(([k,v])=>[k,v.version])));process.exitCode=1;}
finally{for(const ctx of contexts)await ctx.close();await browser.close();}
