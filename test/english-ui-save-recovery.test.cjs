'use strict';
// Exercise real controls and real IndexedDB; inject one rejected save without
// replacing the implementation under test or touching an existing browser profile.
const assert=require('node:assert/strict'),{chromium}=require('playwright');
const origin=process.env.ENGLISH_WEB_TEST_URL||'http://127.0.0.1:8795';
const target=new URL('/apps/research-english/',origin).href;
const executablePath=process.env.ENGLISH_WEB_CHROME||'/Users/asa/Library/Caches/ms-playwright/chromium_headless_shell-1228/chrome-headless-shell-mac-arm64/chrome-headless-shell';

async function prepare(browser){
 const context=await browser.newContext(),page=await context.newPage(),errors=[];page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.message));
 await context.route('**/*',route=>new URL(route.request().url()).origin===new URL(origin).origin?route.continue():route.abort());
 await page.goto(target);await page.waitForFunction(()=>window.ResearchEnglishWeb&&window.EnglishUI&&!document.getElementById('webLoading'));
 await page.evaluate(()=>englishApi.settings({voice:'system',preload:false,autoPlay:false,autoAnalysis:false,celebrate:false,allowOnline:false}));
 await page.reload();await page.waitForFunction(()=>window.ResearchEnglishWeb&&window.EnglishUI&&!document.getElementById('webLoading'));
 await page.locator('button.en-course[data-lesson-id="english-collection-builtin"]').click();await page.locator('#enAnswer input').first().waitFor();
 // Freeze measured study time so retrying an unchanged attendance snapshot really
 // exercises queue recovery, rather than accidentally creating a newer signature.
 await page.locator('#enTimer').click();
 await page.waitForFunction(()=>document.getElementById('enTimer').title.includes('手动暂停'));
 await page.locator('#enMode').selectOption('speaking');await page.locator('#enSpoken').waitFor({state:'visible'});await page.locator('#enSpeakingDetails > summary').click();
 await page.evaluate(()=>englishApi.activity());
 return {context,page,errors};
}

async function progressRecovery(browser){
 const {context,page,errors}=await prepare(browser);
 try{
  await page.evaluate(()=>{const real=englishApi.saveProgress;window.__progressFailures=0;window.__progressSuccesses=[];englishApi.saveProgress=async(id,value,...options)=>{if(!window.__progressFailures++){throw Error('Injected one progress save failure')}const result=await real(id,value,...options);window.__progressSuccesses.push({id,value});return result}});
  await page.locator('#enNotes').fill('First note before a rejected save');
  await page.waitForFunction(()=>document.getElementById('enNotice').textContent.includes('Injected one progress save failure'));
  await page.locator('#enNotes').fill('Latest note after retry');
  await page.waitForFunction(()=>window.__progressSuccesses.some(x=>Object.values(x.value.results||{}).some(r=>r.notes==='Latest note after retry')));
  const result=await page.evaluate(async()=>{const first=(await englishApi.list()).find(c=>c.id==='english-starter-environment');return {id:first.id,progress:await englishApi.progress(first.id)}});
  assert.equal(result.progress.results[0].notes,'Latest note after retry');
  await page.reload();await page.waitForFunction(()=>window.ResearchEnglishWeb&&!document.getElementById('webLoading'));
  assert.equal(await page.evaluate(id=>englishApi.progress(id).then(p=>p.results[0].notes),result.id),'Latest note after retry');
  assert.deepEqual(errors,[]);console.log('PASS real UI: rejected collection progress save recovers on the next edit and latest notes survive reload.');
 }finally{await context.close()}
}

async function attendanceRecovery(browser){
 const {context,page,errors}=await prepare(browser);
 try{
  await page.evaluate(()=>{const real=englishApi.activity;window.__activityRecords=[];englishApi.activity=async(action,...args)=>{if(action==='record'){window.__activityRecords.push(structuredClone(args[0]));if(window.__activityRecords.length===1)return new Promise((resolve,reject)=>{window.__rejectFirstAttendance=reject})}return real(action,...args)}});
  await page.locator('#enSpoken').click();
  await page.waitForFunction(()=>typeof window.__rejectFirstAttendance==='function');
  await page.locator('#enNext').click();await page.locator('#enSpoken').click();
  await page.waitForFunction(()=>document.getElementById('enDone').textContent.startsWith('2 /'));
  await page.evaluate(()=>window.__rejectFirstAttendance(Error('Injected one attendance save failure')));
  await page.waitForFunction(()=>document.getElementById('enActivityNote').textContent.includes('Injected one attendance save failure'));
  // Notes cause an explicit save with the same cumulative attendance snapshot.
  await page.locator('#enNotes').fill('Retry the unchanged attendance snapshot');
  await page.waitForFunction(()=>window.__activityRecords.length>=2);
  await page.waitForFunction(async()=>(await englishApi.activity()).todaySentences===2);
  const records=await page.evaluate(()=>window.__activityRecords);
  assert.equal(Object.values(records[0].sentences).flat().length,1);
  assert.equal(Object.values(records.at(-1).sentences).flat().length,2);
  await page.reload();await page.waitForFunction(()=>window.ResearchEnglishWeb&&!document.getElementById('webLoading'));
  assert.equal(await page.evaluate(()=>englishApi.activity().then(a=>a.todaySentences)),2);
  assert.deepEqual(errors,[]);console.log('PASS real UI: a newer attendance snapshot queued during a rejected request retries unchanged and both completions survive reload.');
 }finally{await context.close()}
}

(async()=>{const browser=await chromium.launch({headless:true,executablePath});try{await progressRecovery(browser);await attendanceRecovery(browser)}finally{await browser.close()}})().catch(error=>{console.error(error);process.exitCode=1});
