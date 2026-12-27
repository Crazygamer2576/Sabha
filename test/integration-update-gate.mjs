// Mock Electron-style preload, in a browser-only local production build.
// This checks the UPDATE escape hatch without signing in or bypassing the QR.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const origin=process.env.SABHA_TEST_ORIGIN??'http://127.0.0.1:4174/';
const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
const context=await browser.newContext();
const page=await context.newPage();
const errors=[];
page.on('pageerror',error=>errors.push(error.message));
await page.addInitScript(()=>{
  window.__checks=0;
  window.sabhaUpdates={check:async()=>{
    window.__checks++;
    return {website:'unavailable',nativeApp:'disabled'};
  }};
});
await context.route('**/*.supabase.co/**',route=>route.abort());
try {
  await page.goto(origin);
  const button=page.locator('.ritual-panel .ritual-update-check [data-update-check]');
  await button.waitFor({state:'visible'});
  assert.equal(await page.locator('.original-frame').count(),0);
  assert.equal(await page.evaluate(()=>localStorage.getItem('sadhana::suite::v1')),null);
  await button.click();
  await page.waitForFunction(()=>window.__checks===1);
  assert.match(await page.locator('.ritual-update-check .update-feedback').innerText(),/unpublished or invalid/);
  assert.equal(await page.locator('#ritual-login').count(),1,'update check must not bypass sign-in');
  assert.deepEqual(errors,[]);
  console.log('PASS: locked account screen can check without entering originals or bypassing login (mocked preload)');
}catch(err){console.error('FAIL',err,errors);process.exitCode=1;}
finally{await context.close();await browser.close();}
