// Browser test: Settings can sign out a local preview; no fake night QR record.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
const page=await browser.newPage();
const user={id:'14a86e92-243f-4f01-a9f7-f1744de4dcb4',email:'test@example.com',aud:'authenticated',role:'authenticated',app_metadata:{provider:'email',providers:['email']},user_metadata:{},created_at:new Date().toISOString()};
let writes=[],errors=[];
page.on('pageerror',e=>errors.push(e.message));
const headers={'access-control-allow-origin':'*','access-control-allow-headers':'authorization,apikey,content-type,x-client-info,prefer','access-control-allow-methods':'GET,POST,OPTIONS','content-type':'application/json'};
await page.route('**/*.supabase.co/**',async route=>{
 const req=route.request(),path=new URL(req.url()).pathname;
 if(req.method()==='OPTIONS')return route.fulfill({status:200,headers,body:''});
 if(req.method()!=='GET')writes.push({path,method:req.method()});
 const result=path==='/auth/v1/token'?{access_token:'fake-jwt-test',refresh_token:'fake-refresh',expires_in:3600,token_type:'bearer',user}:path==='/auth/v1/user'?user:path==='/rest/v1/sabha_ritual_events'?[]:{};
 return route.fulfill({status:path==='/auth/v1/logout'?204:200,headers,body:path==='/auth/v1/logout'?'':JSON.stringify(result)});
});
try{
 await page.goto('http://127.0.0.1:5174/');
 await page.locator('#ritual-login input[name=email]').fill('test@example.com');
 await page.locator('#ritual-login input[name=password]').fill('secret-test-password');
 await page.locator('#ritual-login button[type=submit]').click();
 await page.locator('[data-ritual=preview]').waitFor({timeout:10000});
 await page.locator('[data-ritual=preview]').click();
 await page.locator('.sabha-preview-note').waitFor();
 await page.evaluate(()=>location.hash='#/settings');
 await page.locator('[data-settings=ask-signout]').waitFor();
 await page.locator('[data-settings=ask-signout]').click();
 assert.equal(await page.locator('.settings-confirm').isVisible(),true);
 await page.locator('[data-settings=confirm-signout]').click();
 await page.getByText('Local data could not be safely locked',{exact:false}).waitFor({timeout:10000});
 assert.equal(writes.filter(x=>x.path==='/auth/v1/logout').length,0,'unsafe default sign-out must fail closed');
 await page.locator('[data-settings=force-signout]').click(); // explicit preview-only fallback
 await page.locator('#ritual-login').waitFor({timeout:10000});
 assert.equal(await page.locator('#sabha-preview-label').count(),0);
 assert.equal(await page.evaluate(()=>sessionStorage.getItem('sabha::entered-on')),null);
 assert.equal(writes.filter(x=>x.path==='/rest/v1/rpc/sabha_record_ritual').length,0);
 assert.equal(writes.filter(x=>x.path==='/auth/v1/logout').length,1);
 assert.deepEqual(errors,[]);
 console.log('PASS: Settings refuses unsafe default sign-out; explicit preview fallback logs out without fake night QR; no JS errors');
}catch(e){console.error('FAIL',e,'writes',writes,'errors',errors);process.exitCode=1;}finally{await browser.close();}
