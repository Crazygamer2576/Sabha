// Local, isolated browser regression for the owner-approved diary layout.
// The Supabase account is mocked. No owner entries or deployment are touched.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin=process.env.SABHA_TEST_ORIGIN??'http://127.0.0.1:4174/';
const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
const user={id:'cda09610-7caa-4013-b981-644f7012ee02',email:'diary-test@example.com',aud:'authenticated',role:'authenticated',app_metadata:{provider:'email',providers:['email']},user_metadata:{},created_at:new Date().toISOString()};
const headers={'access-control-allow-origin':'*','access-control-allow-headers':'authorization,apikey,content-type,x-client-info,prefer','access-control-allow-methods':'GET,POST,OPTIONS','content-type':'application/json'};
const today=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
for(const width of [1200,390]){
 const context=await browser.newContext({viewport:{width,height:850}});
 const page=await context.newPage();
 const errors=[],rows=new Map();page.on('pageerror',error=>errors.push(error.message));
 await context.route('**/*.supabase.co/**',async route=>{
  const req=route.request(),path=new URL(req.url()).pathname;
  if(req.method()==='OPTIONS')return route.fulfill({status:200,headers,body:''});
  let body={},status=200;
  if(path==='/auth/v1/token')body={access_token:'fake-jwt-diary-test',refresh_token:'fake-refresh-diary-test',expires_in:3600,token_type:'bearer',user};
  else if(path==='/auth/v1/user')body=user;
  else if(path==='/rest/v1/sabha_ritual_events')body=[{kind:'morning',ist_day:today,recorded_at:new Date().toISOString()}];
  else if(path==='/rest/v1/sabha_original_sync')body=[...rows.values()];
  else if(path==='/rest/v1/rpc/sabha_put_original'){
   const input=req.postDataJSON(),prior=rows.get(input.p_slot);
   if((prior?.version??0)!==input.p_expected_version){status=409;body={message:'SYNC_CONFLICT'};}
   else{const version=(prior?.version??0)+1;rows.set(input.p_slot,{slot:input.p_slot,version,salt:input.p_salt,nonce:input.p_nonce,ciphertext:input.p_ciphertext});body=version;}
  }else{status=404;body={message:'Unmocked endpoint '+path};}
  return route.fulfill({status,headers,body:JSON.stringify(body)});
 });
 try{
  await page.goto(origin);
  await page.locator('#ritual-login input[name=email]').fill(user.email);
  await page.locator('#ritual-login input[name=password]').fill('local-fixture-only');
  await page.locator('#ritual-login button[type=submit]').click();
  await page.locator('#sync-pass').waitFor({timeout:15000});
  await page.locator('#sync-pass').fill('DiaryRegressionOnlyNeverARealPassphrase!');
  await page.locator('#sync-repeat').fill('DiaryRegressionOnlyNeverARealPassphrase!');
  await page.locator('#sync-unlock-button').click();
  await page.locator('.sabha-main').waitFor({timeout:30000});
  const oldBody='A first paragraph from an existing entry.\n\nA second paragraph that must not disappear.';
  const oldEntry={id:101,ts:new Date().toISOString(),title:'Existing diary chapter',body:oldBody,mood:'',tags:[],rating:0};
  await page.evaluate(({entry,draft})=>{
   localStorage.setItem('jaya-journal',JSON.stringify([entry]));
   localStorage.setItem('akk-draft',JSON.stringify(draft));
   localStorage.setItem('akk-user',JSON.stringify({name:'Existing Writer'}));
  },{entry:oldEntry,draft:{title:'Older two-box draft',body:'Legacy draft on first page',body2:'Legacy draft on second page'}});
  const open=async()=>{
   await page.evaluate(()=>{location.hash='#/kahaani'});
   const frame=page.frameLocator('.module-original .original-frame');
   await frame.locator('#open-btn').waitFor({state:'visible',timeout:15000});
   await frame.locator('#open-btn').click();
   await frame.locator('#home-write').waitFor({state:'visible',timeout:10000});
   return frame;
  };
  let diary=await open();
  await diary.locator('#home-read').click();
  await diary.locator('#view-read .entry.compact').click();
  await diary.locator('#view-read [title="Sudhaaro yeh adhyaya"]').click();
  await diary.locator('#view-write').waitFor({state:'visible'});
  const content=()=>diary.locator('#writing-pages textarea.body-input:not([aria-hidden])').evaluateAll(nodes=>nodes.map(n=>(n.dataset.leadingBreak||'')+n.value).join(''));
  assert.equal(await content(),oldBody,'editing an existing entry must restore the entire saved story');
  await diary.locator('#save').click();
  let stored=await page.evaluate(()=>JSON.parse(localStorage.getItem('jaya-journal')));
  assert.equal(stored.length,1);assert.equal(stored[0].id,101);assert.equal(stored[0].body,oldBody);
  assert.ok(await page.evaluate(()=>localStorage.getItem('akk-draft')),'editing must not discard an unrelated old draft');
  await page.evaluate(()=>{location.hash='#/home'});
  diary=await open();
  await diary.locator('#home-write').click();
  assert.equal(await content(),'Legacy draft on first page\n\nLegacy draft on second page','old two-box draft must be restored without losing a paragraph');
  await diary.locator('#draft-discard').click();
  const story=Array.from({length:26},(_,i)=>`Line ${i+1}`).join('\n');
  const firstTop=await diary.locator('#body').evaluate(el=>el.getBoundingClientRect().top);
  await diary.locator('#body').fill(story);
  if(width===390){
    await diary.locator('#spread-prev').click();
    assert.deepEqual(await diary.locator('#writing-pages textarea.body-input:not([aria-hidden])').evaluateAll(nodes=>nodes.map((n,i)=>n.parentElement.hidden?null:i+1).filter(Boolean)),[1]);
    await diary.locator('#spread-next').click();
    assert.deepEqual(await diary.locator('#writing-pages textarea.body-input:not([aria-hidden])').evaluateAll(nodes=>nodes.map((n,i)=>n.parentElement.hidden?null:i+1).filter(Boolean)),[2]);
  }
  await diary.locator('#body2').evaluate(el=>{el.focus();el.setSelectionRange(el.value.length,el.value.length)});
  await page.keyboard.press('Enter');
  const visible=await diary.locator('#writing-pages textarea.body-input:not([aria-hidden])').evaluateAll(nodes=>nodes.map((n,i)=>n.parentElement.hidden?null:i+1).filter(Boolean));
  assert.deepEqual(visible,width===390?[3]:[3,4],'page 3 must replace earlier pages without stacking beneath them');
  const third=diary.locator('#writing-pages textarea.body-input:not([aria-hidden])').nth(2);
  assert.ok(Math.abs((await third.evaluate(el=>el.getBoundingClientRect().top))-firstTop)<5,'page 3 must appear in the same position');
  assert.equal(await third.getAttribute('data-leading-break'),'\n');
  await page.keyboard.type('First line on page three');
  assert.equal(await third.inputValue(),'First line on page three');
  const finalStory=story+'\nFirst line on page three';
  assert.equal(await content(),finalStory);
  const lines=await diary.locator('#writing-pages textarea.body-input:not([aria-hidden])').evaluateAll(nodes=>
   nodes.map(el=>({height:el.clientHeight,scroll:el.scrollHeight,line:getComputedStyle(el).lineHeight,outline:getComputedStyle(el).outlineStyle})));
  assert.ok(lines.every(x=>x.scroll<=x.height+1&&x.line==='32px'&&x.outline==='none'),
   'every page must keep writing on its ruled lines without an internal scroll or box');
  await diary.locator('#save').click();
  stored=await page.evaluate(()=>JSON.parse(localStorage.getItem('jaya-journal')));
  assert.equal(stored.length,2);assert.equal(stored[0].body,finalStory);assert.equal(stored[1].body,oldBody);
  assert.equal(await page.evaluate(()=>localStorage.getItem('akk-draft')),null);
  assert.equal(await page.evaluate(()=>Object.keys(localStorage).some(k=>k.startsWith('akk-writing-preview'))),false);
  assert.deepEqual(errors,[],errors.join('; '));
  console.log(`PASS: Sabha diary ${width}px: legacy entry/edit, old draft, same-position flip, save, original storage; mocked account.`);
 }catch(error){console.error('FAIL diary writing integration',width,error,errors);process.exitCode=1}
 finally{await context.close()}
}
await browser.close();
