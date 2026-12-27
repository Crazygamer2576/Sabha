// Browser-level test of dev-only local preview; Supabase is mocked, no real account used.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
const page=await browser.newPage();
await page.addInitScript(()=>{window.androidBridge={};}); // Simulated Android gate.

const user={id:'14a86e92-243f-4f01-a9f7-f1744de4dcb4',email:'preview@example.com',aud:'authenticated',role:'authenticated',app_metadata:{provider:'email',providers:['email']},user_metadata:{},created_at:new Date().toISOString()};
let writes=0, errors=[];
const h={'access-control-allow-origin':'*','access-control-allow-headers':'authorization,apikey,content-type,x-client-info,prefer','access-control-allow-methods':'GET,POST,OPTIONS','content-type':'application/json'};
await page.route('**/*.supabase.co/**',async route=>{
 const req=route.request(),path=new URL(req.url()).pathname;
 if(req.method()==='OPTIONS')return route.fulfill({status:200,headers:h,body:''});
 if(req.method()!=='GET')writes++;
 let body=path==='/auth/v1/token'?{access_token:'fake-jwt-for-preview',refresh_token:'refresh-for-preview',expires_in:3600,token_type:'bearer',user}
    :path==='/auth/v1/user'?user:path==='/rest/v1/sabha_ritual_events'?[]:{message:'Missing mock endpoint: '+path};
 await route.fulfill({status:path.includes('sabha_original_sync')||path.includes('rpc')?404:200,headers:h,body:JSON.stringify(body)});
});
page.on('pageerror',e=>errors.push(e.message));
try{
 await page.goto('http://127.0.0.1:5174/');
 await page.locator('#ritual-login input[name=email]').fill('preview@example.com');
 await page.locator('#ritual-login input[name=password]').fill('temporary-password');
 await page.locator('#ritual-login button[type=submit]').click();
 await page.locator('[data-ritual=preview]').waitFor({timeout:10000});
 assert.equal(await page.locator('#ritual-camera-idle').textContent(),'Camera off');
 const before=writes;
 await page.locator('[data-ritual=preview]').click();
 await page.locator('.sabha-preview-note').waitFor();
 assert.equal(await page.locator('[data-action=night-scan]').isDisabled(),true);
 await page.locator('[data-to=kahaani]').first().click();
 await page.frameLocator('iframe').first().locator('body').evaluate(()=>localStorage.setItem('jaya-journal','Local-only preview entry'));
 assert.equal(await page.evaluate(()=>localStorage.getItem('jaya-journal')),'Local-only preview entry');
 assert.equal(writes,before,'no ritual or encrypted original RPC writes');
 await page.reload();
 await page.locator('[data-ritual=preview]').waitFor({timeout:10000});
 assert.equal(await page.locator('#sabha-preview-label').count(),0);
 assert.equal(await page.locator('.sabha-main').count(),0);
 assert.equal(errors.length,0,errors.join(';'));
 console.log('PASS: local preview opens exact original app without check-in/sync writes; exits on reload; no JS errors');
}catch(e){console.error('FAIL',e,'errors',errors);process.exitCode=1;}finally{await browser.close();}
