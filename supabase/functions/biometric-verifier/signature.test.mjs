import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {payload,enrollmentPayload,strictEcdsaDerToRaw,verifyEnrolledSignature} from './signature.mjs';
const account='ce5caf1e-e541-41dd-817f-3b713a932114';
const other='de5caf1e-e541-41dd-817f-3b713a932114';
const nonce='a'.repeat(64);
const pair=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
const spki=pair.publicKey.export({type:'spki',format:'der'}).toString('base64');
const signed=sign('sha256',Buffer.from(payload(account,'morning',nonce)),{key:pair.privateKey,dsaEncoding:'der'}).toString('base64');
test('canonical payloads match Android protocol',()=>{
 assert.equal(payload(account,'morning',nonce),`sabha-biometric-v1\n${account}\nmorning\n${nonce}`);
 assert.equal(enrollmentPayload(account,nonce),`sabha-biometric-enroll-v1\n${account}\n${nonce}`);
 assert.throws(()=>payload(account,'enroll',nonce));assert.throws(()=>payload(account,'morning','user-nonce'));
});
test('valid Android-style DER verifies only for same account, kind and nonce',async()=>{
 assert.equal(await verifyEnrolledSignature(spki,signed,account,'morning',nonce),true);
 assert.equal(await verifyEnrolledSignature(spki,signed,account,'night',nonce),false);
 assert.equal(await verifyEnrolledSignature(spki,signed,other,'morning',nonce),false);
 assert.equal(await verifyEnrolledSignature(spki,signed,account,'morning','b'.repeat(64)),false);
 const attacker=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
 const wrong=attacker.publicKey.export({type:'spki',format:'der'}).toString('base64');
 assert.equal(await verifyEnrolledSignature(wrong,signed,account,'morning',nonce),false);
});
test('strict DER rejects trailing bytes, nonminimal, negative and malformed signatures',()=>{
 const good=Buffer.from(signed,'base64');assert.equal(strictEcdsaDerToRaw(good).length,64);
 for(const malformed of [Buffer.concat([good,Buffer.from([0])]),Buffer.from([0x30,0x06,0x02,0x01,0xff,0x02,0x01,0x01]),
   Buffer.from([0x30,0x07,0x02,0x02,0x00,0x01,0x02,0x01,0x01]),Buffer.from([0x30,0x00])])
   assert.throws(()=>strictEcdsaDerToRaw(malformed));
});
