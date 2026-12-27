import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {verifyAttestation,fetchRevocations,requireNotRevoked} from './attestation.mjs';
const fixture=fs.readFileSync(new URL('./fixtures/google-example-tee-2026.pem',import.meta.url),'utf8');
const chain=[...fixture.matchAll(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g)]
  .map(x=>Buffer.from(x[0].replace(/-----BEGIN CERTIFICATE-----|-----END CERTIFICATE-----|\s/g,''),'base64').toString('base64'));
const id='ce5caf1e-e541-41dd-817f-3b713a932114',digest='3eec32546ebbb9fb318bc6d71190d9bd2c65b8daac00a3595ca6aa44ff6e9978';
const args=[id,'f'.repeat(64),digest,{},new Date('2026-02-25T12:00:00Z')];
test('Google sample chain reaches app/challenge policy; mismatched app/challenge rejected',async()=>{
 await assert.rejects(verifyAttestation(chain,...args),/wrong enrollment challenge/);
});
test('unknown issuer, forged leaf, missing link and expired attestation rejected',async()=>{
 await assert.rejects(verifyAttestation(chain.slice(0,-1),...args),/unknown trust anchor/);
 await assert.rejects(verifyAttestation([...chain].reverse(),...args),/unknown trust anchor/);
 const forged=[...chain]; forged[0]=chain[1];
 await assert.rejects(verifyAttestation(forged,...args),/broken certificate chain/);
 await assert.rejects(verifyAttestation(chain,id,args[1],digest,{},new Date('2026-10-25T12:00:00Z')),/certificate expired/);
});
test('revocation status failures fail closed',async()=>{
 assert.throws(()=>requireNotRevoked(['12'],{'12':{status:'REVOKED'}}),/certificate status REVOKED/);
 assert.throws(()=>requireNotRevoked(['12'],{'12':{status:'SUSPENDED'}}),/certificate status SUSPENDED/);
 assert.doesNotThrow(()=>requireNotRevoked(['12'],{}));
 await assert.rejects(fetchRevocations(async()=>({ok:false})),/revocation service unavailable/);
 await assert.rejects(fetchRevocations(async()=>({ok:true,text:async()=>'{"entries":42}'})),/invalid revocation list/);
});

test('same pinned Google root public key accepts an old self-signed factory chain, but never bypasses challenge',async()=>{
 const old=fs.readFileSync(new URL('./fixtures/google-factory-old-root.pem',import.meta.url),'utf8');
 const historical=[...old.matchAll(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g)]
  .map(x=>Buffer.from(x[0].replace(/-----BEGIN CERTIFICATE-----|-----END CERTIFICATE-----|\s/g,''),'base64').toString('base64'));
 await assert.rejects(verifyAttestation(historical,id,'f'.repeat(64),digest,{},new Date('2026-10-25')),/wrong enrollment challenge/);
 const forged=[...historical];forged[0]=historical[1];
 await assert.rejects(verifyAttestation(forged,id,'f'.repeat(64),digest,{},new Date('2026-10-25')),/broken certificate chain/);
});
