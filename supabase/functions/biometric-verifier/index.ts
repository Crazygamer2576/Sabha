// Supabase Edge handler. Deploy as one bundle with attestation.mjs,
// signature.mjs and the pinned google-attestation-roots.json.
// Fail closed: a mobile prompt never writes a receipt on its own.
import {createClient} from 'npm:@supabase/supabase-js@2.109.0';
import {verifyAttestation,fetchRevocations,requireNotRevoked} from './attestation.mjs';
import {verifyEnrolledSignature} from './signature.mjs';
const url=Deno.env.get('SUPABASE_URL')!,secret=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const admin=createClient(url,secret,{auth:{persistSession:false,autoRefreshToken:false}});
const signer='3eec32546ebbb9fb318bc6d71190d9bd2c65b8daac00a3595ca6aa44ff6e9978';
const allowed=new Set(['https://localhost','capacitor://localhost']);
function response(request:Request,body:Record<string,unknown>,code=200):Response{
 const origin=request.headers.get('origin');
 const headers:Record<string,string>={'Content-Type':'application/json','Cache-Control':'no-store'};
 if(origin&&allowed.has(origin)){headers['Access-Control-Allow-Origin']=origin;headers['Vary']='Origin';headers['Access-Control-Allow-Headers']='authorization, apikey, x-client-info, content-type';headers['Access-Control-Allow-Methods']='POST, OPTIONS';}
 // Fetch/WebView disallows response bodies for 204. A body here makes every
 // CORS preflight return 500 before the authenticated request can be sent.
 return new Response(code===204?null:JSON.stringify(body),{status:code,headers});
}
function assert(value:unknown):asserts value {if(!value)throw new Error('Server proof unavailable. No biometric event recorded.');}
Deno.serve(async(request:Request):Promise<Response>=>{
 if(request.method==='OPTIONS')return response(request,{},204);
 if(request.method!=='POST')return response(request,{error:'POST required'},405);
 try{
  const token=request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
  assert(token&&token.length<6000);
  const {data:{user},error:authError}=await admin.auth.getUser(token);
  if(authError||!user)throw new Error('Sign in to your account first.');
  const raw=await request.text();if(raw.length>120000)throw new Error('Proof request too large.');
  const input=JSON.parse(raw);
  if(!input||typeof input!=='object')throw new Error('Invalid proof request.');
  if(input.action==='status'){
   const {data:key,error}=await admin.from('sabha_biometric_keys').select('id')
     .eq('user_id',user.id).is('revoked_at',null).maybeSingle();
   if(error)throw new Error('Verified key status unavailable.');
   return response(request,{key_id:key?.id??null});
  }
  if(input.action==='enroll'){
   if(typeof input.nonce!=='string'||!Array.isArray(input.chain))throw new Error('Invalid enrollment evidence.');
   const {data:c,error}=await admin.from('sabha_biometric_challenges').select('nonce')
    .eq('user_id',user.id).eq('purpose','enroll').eq('nonce',input.nonce)
    .is('consumed_at',null).gt('expires_at',new Date().toISOString()).maybeSingle();
   if(error||!c)throw new Error('Enrollment challenge expired. Start again.');
   const revoked=await fetchRevocations();
   const verified=await verifyAttestation(input.chain,user.id,input.nonce,signer,revoked);
   const {data:id,error:saveError}=await admin.rpc('sabha_bio_enroll_verified',{
     p_user:user.id,p_nonce:input.nonce,p_spki:verified.public_key_spki,
     p_fingerprint:verified.attestation_fingerprint,p_serials:verified.cert_serials});
   if(saveError||typeof id!=='string')throw new Error(saveError?.message||'Verified key registration failed.');
   return response(request,{key_id:id});
  }
  if(input.action==='punch'){
   if(!['morning','night'].includes(input.kind)||typeof input.nonce!=='string'||
      typeof input.key_id!=='string'||typeof input.signature!=='string')throw new Error('Invalid punch evidence.');
   const {data:c,error:challengeError}=await admin.from('sabha_biometric_challenges').select('nonce')
    .eq('user_id',user.id).eq('purpose',input.kind).eq('nonce',input.nonce)
    .is('consumed_at',null).gt('expires_at',new Date().toISOString()).maybeSingle();
   if(challengeError||!c)throw new Error('Punch challenge expired. Start again.');
   const {data:key,error:keyError}=await admin.from('sabha_biometric_keys')
    .select('public_key_spki,cert_serials').eq('user_id',user.id)
    .eq('id',input.key_id).is('revoked_at',null).maybeSingle();
   if(keyError||!key)throw new Error('This account has no active verified biometric key. Use QR.');
   const revoked=await fetchRevocations();
   requireNotRevoked(key.cert_serials,revoked);
   if(!await verifyEnrolledSignature(key.public_key_spki,input.signature,user.id,input.kind,input.nonce))
    throw new Error('Biometric signature does not match this account and challenge.');
   const {data:receipt,error:saveError}=await admin.rpc('sabha_bio_punch_verified',{
     p_user:user.id,p_nonce:input.nonce,p_key:input.key_id,p_kind:input.kind});
   if(saveError||receipt?.method!=='biometric'||receipt?.user_id!==user.id)
    throw new Error(saveError?.message||'No verified biometric receipt was written.');
   return response(request,{kind:receipt.kind,ist_day:receipt.ist_day,recorded_at:receipt.recorded_at,method:'biometric'});
  }
  if(input.action==='revoke'){
   if(typeof input.key_id!=='string')throw new Error('Invalid key.');
   const {data,error}=await admin.rpc('sabha_bio_revoke_verified',{p_user:user.id,p_key:input.key_id});
   if(error||data!==true)throw new Error(error?.message||'Key was not active for this account.');
   return response(request,{revoked:true});
  }
  return response(request,{error:'Unknown action'},400);
 }catch(e){
  // No secrets, certificate details, private user records or credentials in errors.
  return response(request,{error:e instanceof Error?e.message:'Biometric proof failed; use QR.'},400);
 }
});
