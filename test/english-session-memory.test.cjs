/* Session churn in an isolated browser context, using the real official library. */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..'),report=path.resolve(root,'../reports/performance-v1.9.0-20261110');
const url=process.env.ENGLISH_SESSION_TEST_URL||'http://127.0.0.1:8795/apps/research-english/';
const materials=process.env.ENGLISH_PERF_MATERIALS||'/Users/asa/Documents/GitHub/Asa12138.github.io/apps/research-english/materials/v1';
const courses=fs.readdirSync(path.join(materials,'courses')).filter(f=>f.endsWith('.json')).map(f=>JSON.parse(fs.readFileSync(path.join(materials,'courses',f)))),book=JSON.parse(fs.readFileSync(path.join(materials,'wordbooks/monash-biomedical-cn.json')));
async function main(){
 fs.mkdirSync(report,{recursive:true});const browser=await chromium.launch({headless:true,executablePath:process.env.ENGLISH_WEB_CHROME||'/Users/asa/Library/Caches/ms-playwright/chromium_headless_shell-1228/chrome-headless-shell-mac-arm64/chrome-headless-shell'}),context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage(),errors=[];
 page.on('pageerror',error=>errors.push(error.message));await context.route('**/*',route=>new URL(route.request().url()).origin===new URL(url).origin?route.continue():route.abort());
 const ready=()=>page.waitForFunction(()=>window.ResearchEnglishWeb&&!document.getElementById('webLoading'));
 try{
  await page.goto(url);await ready();assert.equal(await page.evaluate(()=>window.microToolsVersion),'1.9.0');
  const saved=await page.evaluate(async({courses,book})=>{
   await englishApi.settings({...await englishApi.settings(),voice:'system',allowOnline:false,preload:false,autoPlay:false,autoAnalysis:false,celebrate:false,showWave:false,sounds:{enabled:false}});
   const ids=[];for(const raw of courses){const result=await englishApi.save(raw);ids.push(result.id);await englishApi.saveProgress(result.id,{index:0,mode:'typing',seconds:0,results:{}})}
   const wordbook=await englishApi.wordbooks('import',{title:book.title,rows:book.words.map(w=>[w.term,w.meaning,w.usphone||'',w.ukphone||'']),preview:false});return {ids,wordbookId:wordbook.id};
  },{courses,book});
  await page.reload();await ready();await page.locator('#enLibraryTab').click();
  const client=await context.newCDPSession(page);await client.send('Performance.enable');
  const samples=[];
  async function sample(round){await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));await client.send('HeapProfiler.collectGarbage');const values=await client.send('Performance.getMetrics'),metrics=Object.fromEntries(values.metrics.map(item=>[item.name,item.value])),dom=await client.send('Memory.getDOMCounters');const result={round,usedHeapBytes:metrics.JSHeapUsedSize,totalHeapBytes:metrics.JSHeapTotalSize,documents:dom.documents,nodes:dom.nodes,eventListeners:dom.jsEventListeners};samples.push(result);console.log(JSON.stringify(result))}
  await sample(0);
  for(let round=1;round<=40;round++){
   const id=saved.ids[(round-1)%saved.ids.length];await page.locator('button.en-course[data-lesson-id="'+id+'"]:visible').first().click();await page.locator('#enPractice').waitFor({state:'visible'});
   const position=Number((await page.locator('#enPosition').innerText()).split('/')[0]);const inputs=page.locator('#enAnswer input');await inputs.first().fill('We');await inputs.first().press('Enter');await page.waitForFunction(()=>document.getElementById('enFeedback').textContent.length>0);
   await page.locator('#enNext').click();await page.waitForFunction(expected=>Number(document.getElementById('enPosition').textContent.split('/')[0])===expected,position+1);
   await page.locator('#enPracticeBack').evaluate(button=>button.onclick());await page.locator('#enHub').waitFor({state:'visible'});
   if([10,20,40].includes(round))await sample(round);
  }
  const before=await page.evaluate(async ids=>Promise.all(ids.map(async id=>({id,progress:await englishApi.progress(id)}))),saved.ids);for(const item of before){assert.equal(item.progress.index,10);assert.equal(item.progress.mode,'typing');assert(Object.keys(item.progress.results).length>=10)}
  const at20=samples.find(s=>s.round===20),at40=samples.find(s=>s.round===40),lateGrowth={usedHeapBytes:at40.usedHeapBytes-at20.usedHeapBytes,documents:at40.documents-at20.documents,nodes:at40.nodes-at20.nodes,eventListeners:at40.eventListeners-at20.eventListeners};
  assert(lateGrowth.documents<=1,'documents accumulate in later sessions');assert(lateGrowth.nodes<=Math.max(100,at20.nodes*.05),'DOM nodes accumulate in later sessions');assert(lateGrowth.eventListeners<=20,'event listeners accumulate in later sessions');assert(lateGrowth.usedHeapBytes<=Math.max(2*1024*1024,at20.usedHeapBytes*.2),'post-GC heap keeps growing in later sessions');
  await page.reload();await ready();const after=await page.evaluate(async ids=>Promise.all(ids.map(async id=>({id,progress:await englishApi.progress(id)}))),saved.ids);assert.deepEqual(after,before);assert.equal(await page.evaluate(id=>englishApi.wordbooks('get',{id}).then(b=>b.words.length),saved.wordbookId),3290);assert.deepEqual(errors,[]);
  const result={candidateVersion:'1.9.0',url,dataset:{officialCourses:courses.length,sentences:courses.reduce((n,c)=>n+c.sentences.length,0),wordbookWords:book.words.length},cycles:40,actionsPerCycle:['open course','type and submit incomplete sentence','next sentence','return to library'],measurement:'Chromium renderer JavaScript heap after CDP collectGarbage and DOM counters; not ZTools or browser-process RSS',samples,lateGrowth,lateGrowthWithinBounds:true,progressIndices:after.map(x=>({id:x.id,index:x.progress.index})),progressAndWordbookPreservedAfterReload:true,pageErrors:errors};
  fs.writeFileSync(path.join(report,'english-session-memory.json'),JSON.stringify(result,null,2)+'\n');console.log('PASS session memory, retained progress and no page errors');
 }finally{await browser.close()}
}
main().catch(error=>{console.error(error);process.exitCode=1});
