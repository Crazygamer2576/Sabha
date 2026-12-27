// Isolated no-sign-in Sabha HTML preview; never touches owner account/data.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
let failed=false;
for(const width of [1200,390]){
 const ctx=await browser.newContext({viewport:{width,height:844},isMobile:width===390,hasTouch:width===390});
 const page=await ctx.newPage();
 const errors=[],external=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.on('request',r=>{if(!r.url().startsWith('http://127.0.0.1:4177/')&&!r.url().startsWith('about:'))external.push(r.url())});
 try{
  await page.goto('http://127.0.0.1:4177/');
  await page.locator('.sabha-main').waitFor({timeout:15000});
  assert.equal(await page.locator('#ritual-login,.ritual-gate').count(),0);
  assert.match(await page.locator('#sabha-preview-label').innerText(),/NO SIGN-IN/);
  assert.equal(await page.locator('.nav:visible').count(),0);
  assert.equal(await page.locator('.sabha-world').count(),4);
  assert.equal(await page.locator('.sandbox-peek').count(),0);
  assert.equal(await page.locator('.sandbox-todo').count(),1);
  assert.deepEqual(await page.locator('.sabha-main > *').evaluateAll(elements=>elements.slice(0,3).map(e=>e.className)),['sabha-preview-note','sabha-heading','sandbox-todo'],'compact To-Do belongs immediately under the Home heading');
  assert.match(await page.locator('.sabha-preview-note').innerText(),/No account, QR or sync.*may be lost/);
  assert.equal(await page.locator('.sabha-worlds .sabha-section-head h3').innerText(),'Apps');
  assert.equal(await page.locator('.sabha-punch,.sabha-score,.sabha-plan-copy,.sabha-side').count(),0,'irrelevant sandbox-only Home sections removed');
  assert.match(await page.locator('.sandbox-todo').innerText(),/Sample tasks · not saved/);
  assert.deepEqual((await page.locator('.sandbox-todo li').allTextContents()).map(text=>text.trim()),['Buy groceries','Pay electricity bill']);
  const appearance=await page.locator('.sandbox-todo').evaluate(el=>({image:getComputedStyle(el).backgroundImage,title:getComputedStyle(el.querySelector('h2')).fontFamily,task:getComputedStyle(el.querySelector('li span')).fontFamily,taskSize:getComputedStyle(el.querySelector('li span')).fontSize,button:getComputedStyle(el.querySelector('button')).fontFamily,height:el.getBoundingClientRect().height}));
  assert.match(appearance.image,/rgb\(91, 36, 35\).*rgb\(54, 27, 33\).*rgb\(33, 21, 28\)/,'sample keeps the Morning card background');
  assert.ok(appearance.height<200,'sample Home To-Do stays compact');
  assert.match(appearance.title,/Yatra One/);
  assert.match(appearance.task,/Crimson Pro/);
  assert.equal(appearance.taskSize,'16px','sample task text remains readable in the compact Home view');
  assert.match(appearance.button,/Comfortaa/);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,'sample To-Do must fit screen');
  const firstTask=page.locator('.sandbox-todo input[type="checkbox"]').first();
  assert.equal(await firstTask.isChecked(),false);
  await firstTask.check();
  assert.equal(await firstTask.isChecked(),true);
  assert.equal(await page.locator('.sandbox-todo li').first().evaluate(li=>li.classList.contains('is-done')),true);
  await firstTask.uncheck();
  assert.equal(await firstTask.isChecked(),false,'sample tasks can be reopened');
  await firstTask.check();
  await page.locator('.sandbox-todo button').click();
  await page.locator('.module-karm .original-frame').waitFor();
  await page.locator('.original-back').click();
  await page.locator('.sandbox-todo').waitFor();
  assert.equal(await page.locator('.sandbox-todo input').first().isChecked(),true,'preview-only tick survives navigating away and back');
  for(const [route,index] of [['kahaani',0],['karm',1],['yatra',2],['kathaa',3]]){
   await page.locator('.sabha-world').nth(index).click();
   const frame=page.locator('.module-original .original-frame');
   await frame.waitFor({timeout:12000});
   assert.equal(await page.evaluate(()=>location.hash),'#/'+route);
   await page.locator('.original-back').click();
   await page.locator('.sabha-main').waitFor({timeout:12000});
  }
  await page.reload();
  await page.locator('.sandbox-todo input').first().waitFor();
  assert.equal(await page.locator('.sandbox-todo input').first().isChecked(),false,'sample checkmarks reset on refresh and are never saved');
  if(width===390){
   const cdp=await ctx.newCDPSession(page);
   // Start on the Home heading, not a task checkbox or app button.
   const headingRect=await page.locator('.sabha-heading').boundingBox();
   const swipeY=Math.round(headingRect.y+headingRect.height/2);
   await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:265,y:swipeY}]});
   await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:170,y:swipeY+2}]});
   await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:75,y:swipeY+3}]});
   await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
   await page.locator('.module-kahaani .original-frame').waitFor({timeout:10000});
   await page.locator('.original-back').click();
   await page.locator('.sabha-world').nth(3).click();
   await page.locator('.module-kathaa .original-frame').waitFor();
   const book=await page.frameLocator('.original-frame').locator('.grantha:not(.add)').first().boundingBox();
   assert.ok(book && book.width>100,'Notes book cover is available');
   const by=Math.round(book.y+Math.min(120,book.height/2)),bx=Math.round(book.x+110);
   await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:bx,y:by}]});
   await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:bx+28,y:by+1}]});
   await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:bx+65,y:by+2}]});
   await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
   await page.locator('.module-yatra .original-frame').waitFor({timeout:10000});
   await cdp.detach();
  }
  assert.deepEqual(errors,[],`script errors at ${width}px`);
  assert.deepEqual(external,[],`external requests at ${width}px`);
  console.log(`PASS: standalone HTML ${width}px opens without sign-in, four originals/back, no external requests${width===390?', left swipe':''}`);
 }catch(e){failed=true;console.error(`FAIL standalone HTML ${width}px`,e,errors,external)}
 finally{await ctx.close()}
}
await browser.close();
if(failed)process.exitCode=1;
