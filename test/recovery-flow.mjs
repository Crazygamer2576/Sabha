import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const html=readFileSync('/home/user/sabha/tools/password-recovery/index.html','utf8');
const origin=html.match(/const BASE="([^"]+)"/)?.[1];assert(origin);
const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
const page=await browser.newPage();const requests=[],errors=[];
page.on('pageerror',e=>errors.push(e.message));
await page.route('**/*.supabase.co/**',async route=>{const req=route.request();requests.push({path:new URL(req.url()).pathname,body:req.postDataJSON?.()});let response={};
 if(req.url().endsWith('/verify'))response={access_token:'test-only-access-token'};
 await route.fulfill({status:200,headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,apikey,content-type','Access-Control-Allow-Methods':'POST,PUT,OPTIONS','Content-Type':'application/json'},body:JSON.stringify(response)});
});
try {
 await page.goto('http://127.0.0.1:5181/');
 await page.locator('#email').fill('private@example.com');
 await page.locator('#request button').click();
 await page.locator('#request-status').getByText('Request submitted').waitFor();
 const badLink=`https://evil.example/auth/v1/verify?token=bad&type=recovery`;
 await page.locator('#link').fill(badLink);await page.locator('#password').fill('new-private-pass-2026');await page.locator('#confirm').fill('new-private-pass-2026');
 await page.locator('#reset button').click();assert.match(await page.locator('#reset-status').textContent(),/Paste the Supabase recovery email link/);
 assert.equal(requests.length,1,'malicious link must not be sent anywhere');
 await page.locator('#link').fill(`${origin}/auth/v1/verify?token=fake-otp-hash&type=recovery&redirect_to=http://localhost:3000`);
 await page.locator('#reset button').click();
 await page.locator('#reset-status').getByText('Success!').waitFor();
 assert.equal(requests[1].path,'/auth/v1/verify');assert.equal(requests[1].body.token_hash,'fake-otp-hash');
 assert.equal(requests[2].path,'/auth/v1/user');assert.equal(requests[2].body.password,'new-private-pass-2026');
 assert.equal(await page.locator('#password').inputValue(),'');
 // Already-clicked reset links can land on an unreachable localhost:3000 URL
 // with a recovery access token in its fragment. Handle that without a fresh email.
 await page.locator('#link').fill('http://localhost:3000/#access_token=valid-test-token&type=recovery&token_type=bearer');
 await page.locator('#password').fill('second-private-pass-2026');
 await page.locator('#confirm').fill('second-private-pass-2026');
 await page.locator('#reset button').click();
 await page.locator('#reset-status').getByText('Success!').waitFor();
 assert.equal(requests[3].path,'/auth/v1/user'); // GET validates recovery session.
 assert.equal(requests[4].path,'/auth/v1/user'); // PUT updates password.
 assert.equal(requests[4].body.password,'second-private-pass-2026');
 assert.deepEqual(errors,[]);
 console.log('PASS recovery page mock: email request, rejects wrong project link, verifies OTP hash and sets new password directly with Supabase; no page errors');
} catch(e){console.error('FAIL',e,errors);process.exitCode=1;}finally{await browser.close();}
