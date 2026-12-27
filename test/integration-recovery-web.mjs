// Local static build test. All account endpoints are mocked; no email is sent.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const origin=process.env.SABHA_TEST_ORIGIN??'http://127.0.0.1:4174/';
const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
const context=await browser.newContext();
const page=await context.newPage();
const errors=[], requests=[];
page.on('pageerror',e=>errors.push(e.message));
await context.route('**/*.supabase.co/**',async route=>{
 const req=route.request(),url=new URL(req.url());
 requests.push({method:req.method(),path:url.pathname,query:url.search,body:req.postDataJSON?.()});
 if(req.method()==='OPTIONS')return route.fulfill({status:200,headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,PUT,OPTIONS'},body:''});
 const expired=url.pathname==='/auth/v1/user'&&req.method()==='GET'&&req.headers()['authorization']==='Bearer expired';
 return route.fulfill({status:expired?401:200,headers:{'access-control-allow-origin':'*','content-type':'application/json'},body:JSON.stringify(expired?{message:'Expired'}:url.pathname==='/auth/v1/verify'?{access_token:'fake-jwt'}:{id:'test'})});
});
try{
 const manifest=await page.request.get(new URL('manifest.webmanifest',origin).href);
 assert.equal(manifest.status(),200);
 const manifestData=await manifest.json();
 assert.equal(manifestData.display,'standalone');
 for(const icon of manifestData.icons){const response=await page.request.get(new URL(icon.src,origin).href);assert.equal(response.status(),200);}
 await page.goto(new URL('recover.html#access_token=example-token&type=recovery',origin).href);
 assert.equal(new URL(page.url()).hash,'');
 await page.locator('#reset-status').getByText('Recovery link received').waitFor();
 await page.locator('#password').fill('NewPassword1234!');
 await page.locator('#confirm').fill('NewPassword1234!');
 await page.locator('#reset button').click();
 await page.getByText('Success! Your Sabha account password was changed.').waitFor();
 assert.equal(requests.filter(r=>r.path==='/auth/v1/user'&&r.method==='PUT').length,1);
 assert.equal(requests.filter(r=>r.path==='/auth/v1/recover').length,0);
 await page.locator('#email').fill('test@example.com');
 await page.locator('#request button').click();
 await page.getByText('Request submitted.').waitFor();
 const recover=requests.find(r=>r.path==='/auth/v1/recover');
 assert.equal(new URLSearchParams(recover.query).get('redirect_to'),new URL('recover.html',origin).href);
 const supabase='https://xbmmzghvsovycsnqfrcg.supabase.co/auth/v1/verify?token=mock-hash&type=recovery';
 // Never send a password change or token verification for a mismatched pair
 // or a foreign verification host, even when an email-link field is populated.
 await page.locator('#link').fill('https://untrusted.example/auth/v1/verify?token=mock-hash&type=recovery');
 await page.locator('#password').fill('NewPassword1234!');
 await page.locator('#confirm').fill('OtherPassword1234!');
 await page.locator('#reset button').click();
 await page.getByText('New passwords do not match.').waitFor();
 await page.locator('#confirm').fill('NewPassword1234!');
 await page.locator('#reset button').click();
 await page.getByText('Paste the Supabase recovery email link').waitFor();
 assert.equal(requests.filter(r=>r.path==='/auth/v1/user'&&r.method==='PUT').length,1);
 assert.equal(requests.filter(r=>r.path==='/auth/v1/verify').length,0);
 // A copied default Supabase email link contains a one-time token hash; it
 // should be exchanged by POST without navigating the browser to that link.
 await page.locator('#link').fill(supabase);
 await page.locator('#reset button').click();
 await page.getByText('Success! Your Sabha account password was changed.').waitFor();
 assert.deepEqual(requests.filter(r=>r.path==='/auth/v1/verify').map(r=>r.body),[{token_hash:'mock-hash',type:'recovery'}]);
 assert.equal(requests.filter(r=>r.path==='/auth/v1/user'&&r.method==='PUT').length,2);
 // An expired callback token must not block a newly pasted recovery link in
 // the same tab; the fresh link takes priority and the expired token is ignored.
 await page.goto(new URL('recover.html#access_token=expired&type=recovery',origin).href);
 await page.locator('#password').fill('AnotherPassword1234!');
 await page.locator('#confirm').fill('AnotherPassword1234!');
 await page.locator('#reset button').click();
 await page.getByText('This localhost recovery session has expired.').waitFor();
 await page.locator('#link').fill(supabase);
 await page.locator('#reset button').click();
 await page.getByText('Success! Your Sabha account password was changed.').waitFor();
 assert.equal(requests.filter(r=>r.path==='/auth/v1/user'&&r.method==='GET').length,2);
 assert.equal(requests.filter(r=>r.path==='/auth/v1/user'&&r.method==='PUT').length,3);
 assert.deepEqual(errors,[]);
 console.log('PASS: install icons; recovery callback, copied hash link, expired-token retry, mismatch and foreign-host rejection (mocked; no real email)');
}catch(e){console.error('FAIL',e,errors);process.exitCode=1;}
finally{await context.close();await browser.close();}
