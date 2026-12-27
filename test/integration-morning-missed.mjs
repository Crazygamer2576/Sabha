// Actual Sabha gate/home in Playwright; ALL account/server traffic is mocked.
// The review SQL is NOT installed; no real user, receipt, data or QR is used.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin=process.env.SABHA_TEST_ORIGIN??'http://127.0.0.1:5174/';
const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
const headers={'access-control-allow-origin':'*','access-control-allow-headers':'authorization,apikey,content-type,x-client-info,prefer','access-control-allow-methods':'GET,POST,OPTIONS','content-type':'application/json'};
const user={id:'14a86e92-243f-4f01-a9f7-f1744de4dcb4',email:'review-fixture@example.com',aud:'authenticated',role:'authenticated',app_metadata:{provider:'email',providers:['email']},user_metadata:{},created_at:'2025-01-01T00:00:00Z'};
const scenarios=[
 {label:'Monday 07:29:59.999',iso:'2026-10-26T01:59:59.999Z',access:'qr'},
 {label:'Monday 07:30:00',iso:'2026-10-26T02:00:00.000Z',access:'missed'},
 {label:'Friday 07:30:00',iso:'2026-10-30T02:00:00.000Z',access:'missed'},
 {label:'Saturday 08:29:59.999',iso:'2026-10-31T02:59:59.999Z',access:'qr'},
 {label:'Saturday 08:30:00',iso:'2026-10-31T03:00:00.000Z',access:'missed'},
 {label:'Sunday 08:30:00',iso:'2026-11-01T03:00:00.000Z',access:'missed'},
 {label:'missing status fails closed',iso:'2026-10-26T02:00:00.000Z',access:'fail'},
 {label:'stale status fails closed',iso:'2026-10-26T02:00:00.000Z',access:'stale'},
 {label:'inconsistent status fails closed',iso:'2026-10-26T02:00:00.000Z',access:'inconsistent'},
 {label:'receipt fetch failure fails closed',iso:'2026-10-26T02:00:00.000Z',access:'receipt-error'},
];
try{
 for(const {label,iso,access} of scenarios){
  const context=await browser.newContext(),page=await context.newPage();
  await page.clock.install({time:new Date(iso)});
  await context.addInitScript(()=>{window.androidBridge={};}); // Simulated Android gate.

  const day=new Date(new Date(iso).getTime()+330*60_000).toISOString().slice(0,10);
  const cutoff=['6','0'].includes(String(new Date(day+'T00:00:00Z').getUTCDay()))?'08:30':'07:30';
  const missed=(new Date(iso).getTime()>=new Date(day+`T${cutoff}:00+05:30`).getTime());
  const rows=new Map(),paths=[],errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await context.route('**/*.supabase.co/**',async route=>{
   const req=route.request(),path=new URL(req.url()).pathname;
   if(req.method()==='OPTIONS')return route.fulfill({status:200,headers,body:''});
   paths.push(path);
   let status=200,body={};
   if(path==='/auth/v1/token')body={access_token:'mock-jwt',refresh_token:'mock-refresh',expires_in:3600,token_type:'bearer',user};
   else if(path==='/auth/v1/user')body=user;
   else if(path==='/rest/v1/sabha_ritual_events'){
    if(access==='receipt-error'){status=503;body={message:'Receipt fetch unavailable'};}
    else body=[];
   }else if(path==='/rest/v1/rpc/sabha_morning_access_status'){
    if(access==='fail'){status=404;body={message:'RPC not installed'};}
    else body={server_time:access==='stale'?new Date(Date.parse(iso)-600_000).toISOString():iso,
      ist_day:day,cutoff,missed:access==='inconsistent'?false:missed};
   }else if(path==='/rest/v1/sabha_original_sync')body=[...rows.values()];
   else if(path==='/rest/v1/rpc/sabha_put_original'){
    const data=req.postDataJSON(),version=(rows.get(data.p_slot)?.version??0)+1;
    rows.set(data.p_slot,{slot:data.p_slot,version,salt:data.p_salt,nonce:data.p_nonce,ciphertext:data.p_ciphertext});body=version;
   }else {status=404;body={message:`Unexpected mock request ${path}`};}
   return route.fulfill({status,headers,body:JSON.stringify(body)});
  });
  try{
   await page.goto(origin);
   await page.locator('#ritual-login input[name=email]').fill(user.email);
   await page.locator('#ritual-login input[name=password]').fill('review-fixture-only');
   await page.locator('#ritual-login button[type=submit]').click();
   if(access!=='missed'){
    await page.locator('[data-ritual=start-camera]').waitFor();
    assert.equal(await page.locator('.sabha-main').count(),0,label+' opened before authorization');
    if(access==='fail')assert.match(await page.locator('.ritual-error').innerText(),/RPC not installed/);
    if(access==='stale'||access==='inconsistent')assert.match(await page.locator('.ritual-error').innerText(),/stale or inconsistent/);
    if(access==='receipt-error')assert.match(await page.locator('.ritual-error').innerText(),/Receipt fetch unavailable/);
   }else{
    await page.locator('#sync-pass').waitFor({timeout:12000});
    await page.locator('#sync-pass').fill('ReviewOnlyPassphrase#99');
    await page.locator('#sync-repeat').fill('ReviewOnlyPassphrase#99');
    await page.locator('#sync-unlock-button').click();
    await page.locator('.sabha-main').waitFor({timeout:30000});
    assert.match(await page.locator('.sabha-punch').innerText(),/MORNING MISSED · 0 POINTS/);
    assert.match(await page.locator('.sabha-punch').innerText(),/without a morning receipt/);
    assert.equal(await page.locator('.sabha-score .sabha-score-line strong').innerText(),'0');
    await page.locator('.sabha-score-details summary').click();
    assert.match(await page.locator('.sabha-score-details').innerText(),/0 server-confirmed ritual records/);
    assert.equal(await page.locator('[data-action=night-scan]').isEnabled(),true);
   }
   assert.equal(paths.filter(p=>p==='/rest/v1/rpc/sabha_record_ritual').length,0,'no forged morning receipt');
   assert.deepEqual(errors,[]);
   console.log('PASS:',label,access,'receipt writes: 0');
  }finally{await context.close();}
 }
}catch(e){console.error('FAIL: morning missed integration',e);process.exitCode=1;}
finally{await browser.close();}
