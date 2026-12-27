const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const {createRequire}=require('node:module');
const filename=path.resolve(__dirname,'../desktop/main.cjs');
const actualRequire=createRequire(filename);
test('Windows installer keeps the existing per-user data folder, creating only if missing',()=>{
 const calls=[];
 const app={getPath:name=>{assert.equal(name,'appData');return 'C:\\Users\\owner\\AppData\\Roaming';},
  setPath:(name,folder)=>{calls.push(['setPath',name,folder]);},
  setAppUserModelId:id=>{calls.push(['appId',id]);},
  whenReady:()=>new Promise(()=>{}),on:()=>{},
 };
 vm.runInNewContext(fs.readFileSync(filename,'utf8'),{
  __dirname:path.dirname(filename),process:{platform:'win32'},console,
  require:id=>id==='electron'?{app,protocol:{registerSchemesAsPrivileged:()=>{}},BrowserWindow:{},net:{},dialog:{},shell:{},ipcMain:{}}:
    id==='node:fs'?{mkdirSync:(folder,options)=>{calls.push(['mkdir',folder,options]);}}:actualRequire(id),
 });
 assert.equal(calls.length,3);
 assert.equal(calls[0][0],'mkdir');
 assert.equal(calls[0][2].recursive,true);
 assert.equal(calls[1][0],'setPath');
 assert.equal(calls[0][1],calls[1][2]);
 assert.equal(calls[1][1],'userData');
 assert.equal(calls[2][1],'app.sabha.personal');
});
