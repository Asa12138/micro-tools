// Repeatable sentence-input and submit measurements with actual shipped materials.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..');
const materialRoot=process.env.ENGLISH_PERF_MATERIALS||'/Users/asa/Documents/GitHub/Asa12138.github.io/apps/research-english/materials/v1';
const url=process.env.ENGLISH_PERF_URL||'http://127.0.0.1:8794/apps/research-english/';
const output=process.env.ENGLISH_PERF_OUTPUT;
const courses=fs.readdirSync(path.join(materialRoot,'courses')).filter(f=>f.endsWith('.json')).map(f=>JSON.parse(fs.readFileSync(path.join(materialRoot,'courses',f))));
const book=JSON.parse(fs.readFileSync(path.join(materialRoot,'wordbooks/monash-biomedical-cn.json')));
const quantile=(values,q)=>[...values].sort((a,b)=>a-b)[Math.min(values.length-1,Math.floor(values.length*q))]||0;
async function main(){
 const browser=await chromium.launch({headless:true,executablePath:process.env.ENGLISH_WEB_CHROME||'/Users/asa/Library/Caches/ms-playwright/chromium_headless_shell-1228/chrome-headless-shell-mac-arm64/chrome-headless-shell',args:['--js-flags=--expose-gc']});
 try{
  const context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(url);await page.waitForFunction(()=>window.englishApi&&document.getElementById('webLoading')===null);await page.locator('.en-course').first().waitFor();
  const fixture=await page.evaluate(async({courses,book})=>{
   const ids=[];for(const course of courses)ids.push((await englishApi.save(course)).id);
   await englishApi.wordbooks('import',{title:book.title,rows:book.words.map(w=>[w.term,w.meaning,w.usphone||'',w.ukphone||'']),preview:false});
   await englishApi.settings({autoPlay:false,preload:false,autoAnalysis:true,celebrate:false,sounds:{enabled:false}});
   return {ids,sentence:courses[0].sentences[0].en,title:courses[0].title};
  },{courses,book});
  await page.reload();await page.waitForFunction(()=>window.englishApi&&document.getElementById('webLoading')===null);await page.locator('#enCourses .en-course').first().waitFor();
  await page.evaluate(()=>{
   window.__perf={calls:[],mutations:0,longTasks:[],inputs:[],submits:[]};
   for(const name of ['activity','achievements','saveProgress']){const original=englishApi[name].bind(englishApi);englishApi[name]=async(...args)=>{const start=performance.now();try{return await original(...args)}finally{__perf.calls.push({name,action:args[0],ms:performance.now()-start})}}}
   const observer=new MutationObserver(records=>__perf.mutations+=records.reduce((n,r)=>n+r.addedNodes.length+r.removedNodes.length,0));observer.observe(document.getElementById('enActivityWeek'),{childList:true,subtree:true});
   new PerformanceObserver(list=>__perf.longTasks.push(...list.getEntries().map(e=>e.duration))).observe({entryTypes:['longtask']});
  });
  await page.locator('#enCourses .en-course[data-lesson-id="'+fixture.ids[0]+'"]').click();await page.locator('#enAnswer input').first().waitFor();await page.locator('#enMode').selectOption('typing');
  await page.waitForTimeout(500);await page.evaluate(()=>{__perf.calls=[];__perf.mutations=0;__perf.longTasks=[]});
  const cdp=await context.newCDPSession(page);await cdp.send('HeapProfiler.collectGarbage');const beforeHeap=await cdp.send('Runtime.getHeapUsage');
  for(let cycle=0;cycle<5;cycle++){
   if(cycle)await page.locator('#enRetry').click();
   await page.evaluate(async sentence=>{
    const inputs=[...document.querySelectorAll('#enAnswer input')],words=EnglishCore.words(sentence);if(inputs.length!==words.length)throw Error('Sentence input count differs from the real course');
    for(let i=0;i<inputs.length;i++){
     const input=inputs[i];input.focus();input.value='';
     for(const char of words[i]){const start=performance.now();input.value+=char;input.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:char}));__perf.inputs.push(performance.now()-start)}
    }
    await new Promise(r=>setTimeout(r,300));
    const start=performance.now();inputs.at(-1).dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));__perf.submits.push(performance.now()-start);
   },fixture.sentence);
   await page.waitForFunction(()=>document.getElementById('enFeedback').textContent.includes('整句正确'));
   await page.waitForTimeout(350);
  }
  await page.waitForTimeout(600);await cdp.send('HeapProfiler.collectGarbage');const afterHeap=await cdp.send('Runtime.getHeapUsage');
  const data=await page.evaluate(()=>({version:window.RESEARCH_ENGLISH_BUILD?.version,sourceHash:window.RESEARCH_ENGLISH_BUILD?.sourceHash,...__perf,domNodes:document.getElementsByTagName('*').length}));
  assert.deepEqual(errors,[]);assert.equal(data.submits.length,5);
  if(process.env.ENGLISH_PERF_ASSERT_OPTIMIZED==='1'){
   assert.equal(data.mutations,0,'hidden attendance charts do not rebuild during typing');
   assert(await page.evaluate(()=>EnglishCore===EnglishModules('/features/english/english-core.js')&&EnglishMaterial===EnglishModules('/features/english/english-material.js')&&CommunityDomains===EnglishModules('/features/english/english-domains.js')),'UI and service reuse the same contract modules');
  }
  // Hold one real save, then edit again, change sentence and leave before its
  // response. Coalescing must preserve the latest draft, position and notes.
  await page.locator('#enRetry').click();
  await page.evaluate(()=>{const original=englishApi.saveProgress;window.__releaseSave=null;const gate=new Promise(r=>window.__releaseSave=r);let first=true;englishApi.saveProgress=async(...args)=>{if(first){first=false;window.__saveHeld=true;await gate}return original(...args)}});
  const first=page.locator('#enAnswer input').first();await first.fill('Mi');await page.waitForFunction(()=>window.__saveHeld===true);await first.fill('Mic');await page.waitForTimeout(450);
  await page.locator('#enNext').click();await page.locator('#enMode').selectOption('speaking');await page.locator('#enSpeakingDetails summary').click();await page.locator('#enNotes').fill('Persistence round-trip check');await page.locator('#enPracticeBack').click();await page.evaluate(()=>window.__releaseSave());
  await page.waitForFunction(()=>!document.getElementById('enHub').hidden);
  const saved=await page.evaluate(id=>englishApi.progress(id),fixture.ids[0]);assert.equal(saved.index,1);assert.equal(saved.results[0].modes.typing.draft.typed[0],'Mic');assert.equal(saved.results[1].notes,'Persistence round-trip check');
  await page.locator('#enSettingsTab').click();await page.locator('#enPrefTab-activity').click();await page.locator('#enActivityWeek button').first().waitFor();assert(await page.locator('#enActivityWeek button').count()>=28,'attendance is rendered when its pane opens');
  await page.reload();await page.waitForFunction(()=>window.englishApi&&document.getElementById('webLoading')===null);const reloaded=await page.evaluate(id=>englishApi.progress(id),fixture.ids[0]);assert.equal(reloaded.index,1);assert.equal(reloaded.results[0].modes.typing.draft.typed[0],'Mic');assert.equal(reloaded.results[1].notes,'Persistence round-trip check');assert.deepEqual(errors,[]);
  const result={url,version:data.version,sourceHash:data.sourceHash,materials:{courses:courses.length,sentences:courses.reduce((n,c)=>n+c.sentences.length,0),wordbookWords:book.words.length},input:{count:data.inputs.length,medianMs:quantile(data.inputs,.5),p95Ms:quantile(data.inputs,.95)},submitPaint:{medianMs:quantile(data.submits,.5),p95Ms:quantile(data.submits,.95),samplesMs:data.submits},calls:Object.fromEntries(['activity','achievements','saveProgress'].map(name=>{const calls=data.calls.filter(c=>c.name===name);return [name,{count:calls.length,totalMs:calls.reduce((n,c)=>n+c.ms,0),p95Ms:quantile(calls.map(c=>c.ms),.95)}]})),hiddenCalendarNodeMutations:data.mutations,longTasks:data.longTasks,domNodes:data.domNodes,heapBeforeBytes:beforeHeap.usedSize,heapAfterBytes:afterHeap.usedSize,notes:'Actual official 4×60-sentence materials and 3290-word Monash book; five typing/submission cycles in isolated browser storage. Input times measure synchronous input handlers; submit time ends after two animation frames. JS heap is GC-collected, not whole browser RSS. Voice preloading disabled to isolate interaction.'};
  if(output){fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(result,null,2)+'\n')}
  console.log(JSON.stringify(result,null,2));await context.close();
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
