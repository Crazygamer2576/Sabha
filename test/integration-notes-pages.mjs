// Local desktop/mobile Chromium acceptance: same Notes data, one phone page at a time.
// Account API mocked; no owner entries or live account touched.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
const user={id:'b0123291-3564-4d6e-88b0-d61bd561de56',email:'notes-pages@example.com',aud:'authenticated',role:'authenticated',app_metadata:{provider:'email',providers:['email']},user_metadata:{},created_at:new Date().toISOString()};
const today=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
const headers={'access-control-allow-origin':'*','access-control-allow-headers':'authorization,apikey,content-type,x-client-info,prefer','access-control-allow-methods':'GET,POST,OPTIONS','content-type':'application/json'};
for(const width of [1200,390]){
 const ctx=await browser.newContext({viewport:{width,height:844},isMobile:width===390,hasTouch:width===390});
 const page=await ctx.newPage(),errors=[],rows=new Map();page.on('pageerror',e=>errors.push(e.message));
 await ctx.route('**/*.supabase.co/**',async route=>{
  const r=route.request(),path=new URL(r.url()).pathname;if(r.method()==='OPTIONS')return route.fulfill({status:200,headers,body:''});
  let body={},status=200;
  if(path==='/auth/v1/token')body={access_token:'mock-notes',refresh_token:'mock-refresh',expires_in:3600,token_type:'bearer',user};
  else if(path==='/auth/v1/user')body=user;
  else if(path==='/rest/v1/sabha_ritual_events')body=[{kind:'morning',ist_day:today,recorded_at:new Date().toISOString()}];
  else if(path==='/rest/v1/sabha_original_sync')body=[...rows.values()];
  else if(path==='/rest/v1/rpc/sabha_put_original'){
   const input=r.postDataJSON(),old=rows.get(input.p_slot),version=old?.version??0;
   if(version!==input.p_expected_version){status=409;body={message:'SYNC_CONFLICT'}}
   else{body=version+1;rows.set(input.p_slot,{slot:input.p_slot,version:body,salt:input.p_salt,nonce:input.p_nonce,ciphertext:input.p_ciphertext})}
  }else{status=404;body={message:`Unmocked ${path}`}}
  return route.fulfill({status,headers,body:JSON.stringify(body)});
 });
 try{
  await page.goto('http://127.0.0.1:4174/');
  await page.locator('#ritual-login input[name=email]').fill(user.email);
  await page.locator('#ritual-login input[name=password]').fill('mock-only');
  await page.locator('#ritual-login button[type=submit]').click();
  await page.locator('#sync-pass').fill('MockNotesNeverRealPassphrase2026!');
  await page.locator('#sync-repeat').fill('MockNotesNeverRealPassphrase2026!');
  await page.locator('#sync-unlock-button').click();
  await page.locator('.sabha-main').waitFor({timeout:30000});
  await page.evaluate(()=>{location.hash='#/kathaa'});
  const frame=page.frameLocator('.module-kathaa .original-frame');
  await frame.locator('.grantha').first().waitFor();
  await frame.locator('body').evaluate(()=>{location.hash='#/book/mbh/p1/_'});
  await frame.locator('.note-page-turn').waitFor({state:'attached'});
  const state=()=>frame.locator('.spread .pg').evaluateAll(nodes=>nodes.map(n=>({hidden:n.hidden,visible:!!n.getClientRects().length})));
  assert.deepEqual(await state(),width===390?[{hidden:false,visible:true},{hidden:true,visible:false}]:[{hidden:false,visible:true},{hidden:false,visible:true}]);
  await frame.locator('#nh').fill('Page-turn preservation');
  await frame.locator('#nb').fill('First page preserved');
  if(width===390){
   await frame.locator('[data-note-page=next]').click();
   assert.deepEqual(await state(),[{hidden:true,visible:false},{hidden:false,visible:true}]);
   assert.equal(await frame.locator('.note-page-label').textContent(),'Page 2 of 2');
  }
  await frame.locator('#nc').fill('Continuation preserved');
  if(width===390){await frame.locator('[data-note-page=prev]').click();assert.equal(await frame.locator('#nb').inputValue(),'First page preserved');}
  await frame.locator('#save').click();
  const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('kathaa.v2')).books.find(b=>b.id==='mbh').sections.find(s=>s.id==='p1').notes);
  assert.ok(saved.some(n=>n.title==='Page-turn preservation'&&n.body==='First page preserved'&&n.cont==='Continuation preserved'));
  assert.deepEqual(errors,[]);
  const sizes=await frame.locator('body').evaluate(el=>({scroll:el.scrollWidth,client:el.clientWidth}));
  assert.ok(sizes.scroll<=sizes.client+1,`Notes must fit ${width}px viewport: ${JSON.stringify(sizes)}`);
  console.log(`PASS: Notes ${width}px page turns, editor and persisted continuation (mock account)`);
 }catch(e){console.error(`FAIL: Notes ${width}px`,e,errors);process.exitCode=1}
 finally{await ctx.close()}
}
await browser.close();
