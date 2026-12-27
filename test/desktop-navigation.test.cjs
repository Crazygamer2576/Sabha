const { test }=require('node:test');
const assert=require('node:assert/strict');
const { allowedBundleNavigation, allowedNavigation, selectEntry, PINNED_SITE, PACKAGED_ENTRY }=require('../desktop/navigation.cjs');
const settings=require('../desktop/site.json');
test('Windows shell permits only its own entry and recovery pages',()=>{
 for(const url of ['sabha://bundle/index.html','sabha://bundle/index.html#/home',
  'sabha://bundle/recover.html#access_token=one-time-token&type=recovery','sabha://bundle/'])
  assert.equal(allowedBundleNavigation(url),true,url);
 for(const url of ['https://example.org/','file:///C:/secrets.txt','sabha://other/index.html',
  'sabha://bundle/originals/diary.html','sabha://bundle/private.txt',
  'sabha://bundle.evil.example/recover.html','sabha://bundle:8080/index.html',
  'sabha://username@bundle/recover.html','not a URL'])
  assert.equal(allowedBundleNavigation(url),false,url);
});
test('verified website updates retain the packaged origin; direct hosted navigation is unsafe',()=>{
 assert.equal(selectEntry(settings),PACKAGED_ENTRY);
 assert.throws(()=>selectEntry({...settings,mode:'hosted'}),/unsafe/);
 assert.throws(()=>selectEntry({...settings,site:'https://other.example/'}),/Unrecognised/);
 assert.throws(()=>selectEntry({...settings,mode:'unexpected'}),/Unrecognised/);
 for(const url of [PINNED_SITE,PINNED_SITE+'#/home',PINNED_SITE+'recover.html#access_token=test',PINNED_SITE+'index.html'])
  assert.equal(allowedNavigation(url,PINNED_SITE),true,url);
 for(const url of ['http://resplendent-tanuki-7a98c9.netlify.app/',
  'https://resplendent-tanuki-7a98c9.netlify.app.evil.example/',
  'https://different-site.netlify.app/','https://resplendent-tanuki-7a98c9.netlify.app/originals/diary.html',
  'file:///etc/passwd','sabha://bundle/index.html'])
  assert.equal(allowedNavigation(url,PINNED_SITE),false,url);
});
