import {chromium} from 'playwright';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const html=await readFile(new URL('../src/originals/todo.html',import.meta.url),'utf8');
const browser=await chromium.launch({headless:true});
try{
 const page=await browser.newPage({viewport:{width:390,height:844}});
 await page.goto('http://127.0.0.1:4174/recover.html');
 await page.setContent(html,{waitUntil:'domcontentloaded'});
 await page.evaluate(()=>openReminderEditor());
 assert.equal(await page.locator('#callSource').inputValue(),'custom');
 assert.equal(await page.locator('#callTaskWrap').isVisible(),false);
 await page.locator('#callCustomTitle').fill('Call the doctor at noon');
 await page.evaluate(()=>saveReminderCall());
 const rows=await page.evaluate(()=>JSON.parse(localStorage.getItem('dharmaTodo::callReminders')));
 assert.equal(rows.length,1);
 assert.equal(rows[0].source,'custom');
 assert.equal(rows[0].taskName,'Call the doctor at noon');
 assert.equal(rows[0].taskId.startsWith('custom:'),true);
 assert.equal(await page.evaluate(()=>JSON.stringify(localStorage.getItem('dharmaTodo::tasks')??'')),'""');
 // A task-linked reminder must remain untouched when a custom one is edited.
 await page.evaluate(()=>{
   const key='dharmaTodo::callReminders',records=JSON.parse(localStorage.getItem(key));
   records.push({taskId:'existing-task',taskName:'Existing task',source:'task',date:'2030-01-01',time:'12:00',when:1893472200000,status:'scheduled'});
   localStorage.setItem(key,JSON.stringify(records));
 });
 await page.evaluate(()=>openReminderEditor());
 await page.locator('#callCustomSelect').selectOption(rows[0].taskId);
 assert.equal(await page.locator('#callCustomTitle').inputValue(),'Call the doctor at noon');
 await page.locator('#callCustomTitle').fill('Call the doctor tomorrow');
 await page.evaluate(()=>saveReminderCall());
 const edited=await page.evaluate(()=>JSON.parse(localStorage.getItem('dharmaTodo::callReminders')));
 assert.equal(edited.length,2);
 assert.equal(edited.find(r=>r.taskId===rows[0].taskId).taskName,'Call the doctor tomorrow');
 assert.equal(edited.find(r=>r.taskId==='existing-task').taskName,'Existing task');
 await page.evaluate(()=>openReminderEditor());
 await page.locator('#callCustomSelect').selectOption(rows[0].taskId);
 await page.evaluate(()=>previewReminderCall());
 assert.equal(await page.locator('#incomingTask').textContent(),'Call the doctor tomorrow');
 await page.getByRole('button',{name:'Decline reminder'}).click();
 assert.equal(await page.locator('#callScreen').isVisible(),false);
 await page.evaluate(()=>openReminderEditor());
 await page.locator('#callCustomSelect').selectOption(rows[0].taskId);
 await page.evaluate(()=>removeReminderCall());
 const after=await page.evaluate(()=>JSON.parse(localStorage.getItem('dharmaTodo::callReminders')));
 assert.equal(after.length,1);
 assert.equal(after[0].taskId,'existing-task');
 console.log('PASS: independent custom reminder created, edited, previewed, declined and removed without modifying task-linked reminder.');
}finally{await browser.close()}
