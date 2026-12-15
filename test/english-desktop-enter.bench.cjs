// NODE_PATH=<playwright modules> node test/english-desktop-enter.bench.cjs <plugin.zpx> <report.json>
// Starts a separate ZTools instance. All course imports and simulated practice
// history go into its disposable data directory. No installed plugin is opened.
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),zlib=require('node:zlib');
const {spawn}=require('node:child_process'),{chromium}=require('playwright');
const [archive,report]=process.argv.slice(2);
if(!archive||!report)throw Error('Provide the ZPX to test and a report path');
const root=path.resolve(__dirname,'..'),packs=process.env.ENGLISH_COMMUNITY_PACKS||path.join(root,'../asa-english-community/packs');
const courses=fs.readdirSync(packs).sort().filter(name=>name.endsWith('.json')).map(name=>JSON.parse(fs.readFileSync(path.join(packs,name))).content).filter(c=>c?.sentences?.length===60).slice(0,16);
assert.equal(courses.length,16);
const wordbook=require('../materials/english/source/wordbooks/monash-biomedical-cn.json');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'ztools-enter-'));
const plugin=path.join(profile,'plugins','micro-tools-benchmark.asar');
fs.mkdirSync(path.dirname(plugin));
fs.writeFileSync(plugin,zlib.brotliDecompressSync(fs.readFileSync(archive)));
// The normal launcher hides its native window on blur. ZTools' own E2E
// mode keeps it shown while testing the real plugin and native dbStorage.
const host=spawn(process.env.ZTOOLS_EXECUTABLE||'/Applications/ZTools.app/Contents/MacOS/ZTools',[
 '--user-data-dir='+profile,'--remote-debugging-address=127.0.0.1','--remote-debugging-port=0',
 '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost','--no-proxy-server',
 '--disable-background-networking','--disable-renderer-backgrounding','--disable-background-timer-throttling'
],{env:{...process.env,ZTOOLS_DATA_ROOT:profile,ZTOOLS_E2E:'1'},stdio:'ignore'});
const exited=new Promise(resolve=>{host.once('exit',resolve);host.once('error',resolve)});
async function until(fn,label){
 for(let i=0;i<400;i++){const result=await fn();if(result)return result;await sleep(50)}
 throw Error('Timed out: '+label);
}
function monitorPractice(){
 const probe=window.enterProbe={events:[],longTasks:[],reads:0,writes:0,outline:0};
 for(const [method,count]of [['getItem','reads'],['setItem','writes']]){
  const fn=ztools.dbStorage[method];
  ztools.dbStorage[method]=function(...args){probe[count]++;return fn.apply(this,args)};
 }
 new PerformanceObserver(list=>probe.longTasks.push(...list.getEntries().map(e=>e.duration))).observe({type:'longtask'});
 new MutationObserver(records=>{for(const r of records)probe.outline+=r.addedNodes.length+r.removedNodes.length}).observe(document.getElementById('enOutline'),{childList:true});
 window.addEventListener('keydown',e=>{
  if(e.key!=='Enter'||!probe.kind)return;
  const start=performance.now(),sample={kind:probe.kind,visibility:document.visibilityState,focused:document.hasFocus()};
  performance.mark('sentence-enter-'+probe.events.length+'-'+probe.kind);
  probe.events.push(sample);
  window.addEventListener('keydown',()=>{sample.handlerMs=performance.now()-start},{once:true});
  // The task after rAF samples the first opportunity to paint the feedback.
  requestAnimationFrame(()=>{sample.rafMs=performance.now()-start;setTimeout(()=>{sample.frameMs=performance.now()-start},0)});
 },true);
}
async function pressAndMeasure(page,kind,text,i){
 await page.evaluate(({kind,text})=>{
  document.querySelector('dialog.en-course-reward-card[open] .en-reward-close')?.click();
  window.enterProbe.kind=kind;
  const inputs=[...document.querySelectorAll('#enAnswer input')],words=EnglishCore.words(text);
  if(inputs.length!==words.length)throw Error('wrong sentence');
  if(kind!=='next')inputs.forEach((input,j)=>{
   input.value=kind==='wrong'&&j===0?'incorrect':words[j];
   input.dispatchEvent(new Event('input',{bubbles:true}));
  });
  inputs.at(-1).focus();
 },{kind,text});
 await page.keyboard.press('Enter');
 await page.waitForFunction(({kind,i})=>kind==='next'
  ?document.getElementById('enPosition').textContent.startsWith((i+2)+' /')
  :document.getElementById('enFeedback').textContent.includes(kind==='correct'?'整句正确':'个词正确'),{kind,i}).catch(error=>{throw Error('Sentence '+(i+1)+' '+kind+': '+error.message)});
 await page.waitForFunction(()=>Number.isFinite(enterProbe.events.at(-1)?.frameMs));
 await page.waitForTimeout(80);
 await page.evaluate(()=>{const dialog=document.querySelector('dialog.en-course-reward-card[open]');if(dialog)document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))});
}
function summarizeFrames(events){
 const metrics={};
 for(const kind of new Set(events.map(event=>event.kind))){
  const values=events.filter(e=>e.kind===kind).map(e=>e.frameMs).sort((a,b)=>a-b);
  metrics[kind]={count:values.length,medianMs:values[Math.ceil(values.length*.5)-1],p95Ms:values[Math.ceil(values.length*.95)-1],maxMs:values.at(-1)};
 }
 return metrics;
}
function assertResponsive(sample){
 assert.equal(sample.foregroundStorageReads,0,'Synchronous storage reads on the practice screen');
 assert.equal(sample.foregroundStorageWrites,0,'Synchronous storage writes on the practice screen');
 assert.equal(sample.closedOutlineMutations,0,'A collapsed sentence outline was updated');
 assert.ok(sample.events.every(e=>e.visibility==='visible'&&e.focused),'The practice window lost focus during the benchmark');
 assert.deepEqual(sample.foregroundLongTasksMs,[],'A foreground task occupied the practice screen for at least 50 ms');
 for(const [kind,metric] of Object.entries(sample.metrics)){
  assert.ok(metric.maxMs<50,kind+' feedback took up to '+metric.maxMs.toFixed(1)+' ms');
 }
}
async function checkDesktopResume(page,context){
 const fixture=await page.evaluate(async()=>{
  const first=(await englishApi.list()).find(c=>c.builtin);
  const sentence=(await englishApi.get(first.id)).sentences[0].en;
  await englishApi.settings({...await englishApi.settings(),voice:'andrew',preload:true,allowOnline:false,autoPlay:true,celebrate:false});
  return {id:first.id,sentence};
 });
 await page.reload();await page.waitForFunction(()=>window.EnglishUI&&window.englishApi);
 await page.evaluate(()=>document.querySelector('[data-open=english]').click());
 await page.locator('#enSearch').fill('基础表达');
 await page.locator('.en-course[data-lesson-id="english-collection-builtin"]').click();
 await page.waitForFunction(()=>document.getElementById('enAudioStatus').textContent.includes('附带音频'));
 const oldWorker=await until(()=>context.pages().find(p=>p.url().includes('/english-study-host.html')),'study worker');
 // Send wrong, correct, held-key repeats and next in one task. Reload while
 // the last edit is still inside the 400-ms draft debounce.
 await page.evaluate(sentence=>{
  const inputs=[...document.querySelectorAll('#enAnswer input')],words=EnglishCore.words(sentence);
  const enter=(target,repeat=false)=>target.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true,repeat}));
  const edit=(input,value)=>{input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}))};
  inputs.forEach((input,i)=>edit(input,i===0?'incorrect':words[i]));
  enter(inputs[0]);enter(inputs[0],true);edit(inputs[0],words[0]);enter(inputs[0]);enter(inputs[0],true);
  if(!document.getElementById('enPosition').textContent.startsWith('1 /'))throw Error('A held Enter advanced twice');
  enter(inputs[0]);edit(document.querySelector('#enAnswer input'),'unfinished latest');
  location.reload();
 },fixture.sentence);
 await page.waitForFunction(()=>window.englishApi&&document.getElementById('view-english').hidden);
 await until(()=>oldWorker.isClosed(),'previous study worker closing on reload');
 const saved=await page.evaluate(async id=>{
  const progress=await englishApi.progress(id),meta=await englishApi.progress('english-collection-builtin');
  const backup=await englishApi.exportFullBackup();
  return {progress,meta,evidence:backup.data['english-achievements-v1'].rows[id+':0'],today:(await englishApi.activity()).todaySentences};
 },fixture.id);
 assert.equal(saved.progress.results[0].modes.dictation.attempts,2);
 assert.equal(saved.progress.results[0].modes.dictation.errors,1);
 assert.equal(saved.progress.results[0].modes.dictation.complete,true);
 assert.equal(saved.progress.results[1].modes.dictation.draft.typed[0],'unfinished latest');
 assert.equal(saved.meta.index,1);assert.equal(saved.progress.index,1);
 assert.equal(saved.evidence.errors,1);assert.equal(saved.evidence.practice.attempts,2);
 assert.equal(saved.evidence.first.correct,false);assert.equal(saved.evidence.completed,true);
 assert.equal(saved.today,37);
 // Reopen the combined course with its normal autoplay and preloading.
 // Check that actual bundled speech is playing before each pair of keys.
 const sentences=await page.evaluate(async()=>{
  const courses=(await englishApi.list()).filter(c=>c.builtin);
  return (await englishApi.getMany(courses.map(c=>c.id))).flatMap(c=>c.sentences.map(s=>s.en));
 });
 await page.evaluate(()=>document.querySelector('[data-open=english]').click());
 await page.evaluate(()=>ztools.showMainWindow());
 await page.bringToFront();
 await page.locator('#enSearch').fill('基础表达');
 await page.locator('.en-course[data-lesson-id="english-collection-builtin"]').click();
 await page.waitForFunction(()=>document.getElementById('enPosition').textContent.startsWith('2 /'));
 await page.evaluate(monitorPractice);
 for(let i=1;i<=12;i++){
  await page.waitForFunction(()=>document.getElementById('enAudioStatus').textContent.includes('附带音频')&&document.getElementById('enPlay').getAttribute('aria-pressed')==='true');
  await pressAndMeasure(page,'correct',sentences[i],i);
  await pressAndMeasure(page,'next',sentences[i],i);
 }
 const probe=await page.evaluate(()=>window.enterProbe);
 return {metrics:summarizeFrames(probe.events),foregroundStorageReads:probe.reads,foregroundStorageWrites:probe.writes,
  closedOutlineMutations:probe.outline,foregroundLongTasksMs:probe.longTasks,events:probe.events};
}

async function measure(){
 const portFile=path.join(profile,'DevToolsActivePort');
 await until(()=>fs.existsSync(portFile),'isolated ZTools startup');
 const port=fs.readFileSync(portFile,'utf8').split('\n')[0];
 const browser=await chromium.connectOverCDP('http://127.0.0.1:'+port);
 try{
  const context=browser.contexts()[0];
  const main=await until(()=>context.pages().find(p=>p.url().endsWith('/out/renderer/index.html')),'host window');
  await main.waitForFunction(()=>typeof window.ztools?.launch==='function');
  const launched=await main.evaluate(p=>ztools.launch({path:p,type:'plugin',featureCode:'english',name:'科研英语'}),plugin);
  assert(launched.success,launched.error);
  const page=await until(()=>context.pages().find(p=>decodeURI(p.url()).endsWith('/micro-tools-benchmark.asar/index.html')),'plugin');
  page.setDefaultTimeout(20000);
  await page.waitForFunction(()=>window.EnglishUI&&window.englishApi);
  assert.equal(fs.realpathSync(await page.evaluate(()=>ztools.getPath('userData'))),fs.realpathSync(profile));
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  const courseId=await page.evaluate(async({courses,wordbook})=>{
   let first;
   for(const c of courses){
    const {id}=await englishApi.save(c);first||=id;
    const results={};
    for(let i=15;i<c.sentences.length;i++)results[i]={
     favorite:i%3===0,notes:'test note '+i,modes:{dictation:{complete:true,corrected:true,attempts:1,errors:0,
      completedAt:'2026-10-12T12:00:00Z',draft:{typed:EnglishCore.words(c.sentences[i].en),chosen:[],helped:false}}}
    };
    await englishApi.saveProgress(id,{seconds:1200,index:0,mode:'dictation',results});
   }
   const book=await englishApi.wordbooks('import',{title:wordbook.title,rows:wordbook.words.map(w=>[w.term,w.meaning]),preview:false});
   const words=(await englishApi.wordbooks('get',{id:book.id})).words;
   await englishApi.wordbooks('progress',{id:book.id,value:{seconds:3000,completed:words.slice(0,2200).map(w=>w.id)}});
   await englishApi.settings({voice:'system',autoPlay:false,preload:false,allowOnline:false,autoAnalysis:true,celebrate:true,sounds:{enabled:true}});
   return first;
  },{courses,wordbook});
  await page.reload();await page.waitForFunction(()=>window.EnglishUI&&window.englishApi);
  await page.evaluate(()=>document.querySelector('[data-open=english]').click());
  await page.evaluate(()=>ztools.showMainWindow());
  await page.bringToFront();
  await page.locator('#enSearch').fill(courses[0].title);
  await page.locator('.en-course[data-lesson-id="'+courseId+'"]').click();
  await page.waitForFunction(()=>!document.getElementById('enPractice').hidden);
  await page.waitForTimeout(400);
  const traceFile=process.env.ENGLISH_ENTER_TRACE;
  const cdp=traceFile?await context.newCDPSession(page):null;
  const traceEvents=[];
  if(cdp){
   cdp.on('Tracing.dataCollected',({value})=>traceEvents.push(...value));
   await cdp.send('Tracing.start',{categories:'devtools.timeline,blink.user_timing,cc,benchmark',transferMode:'ReportEvents'});
  }
  await page.evaluate(monitorPractice);
  const cycles=36;
  for(let i=0;i<cycles;i++){
   const kinds=i%2===0?['wrong','correct','next']:['correct','next'];
   for(const kind of kinds)await pressAndMeasure(page,kind,courses[0].sentences[i].en,i);
  }
  if(cdp){
   const complete=new Promise(resolve=>cdp.once('Tracing.tracingComplete',resolve));
   await cdp.send('Tracing.end');await complete;fs.writeFileSync(traceFile,JSON.stringify(traceEvents));
  }
  const data=await page.evaluate(()=>({...enterProbe,version:microToolsVersion}));
  await page.locator('#enPracticeBack').click();
  await page.waitForFunction(()=>!document.getElementById('enHub').hidden);
  await page.reload();await page.waitForFunction(()=>window.englishApi);
  const persisted=await page.evaluate(async id=>({progress:await englishApi.progress(id),activity:await englishApi.activity(),awards:await englishApi.achievements()}),courseId);
  assert.equal(persisted.progress.index,cycles);
  for(let i=0;i<cycles;i++){
   const old=i>=15?1:0,m=persisted.progress.results[i].modes.dictation;
   assert.equal(m.attempts,old+(i%2===0?2:1));assert.equal(m.errors,i%2===0?1:0);assert.equal(m.complete,true);
   if(old)assert.equal(persisted.progress.results[i].notes,'test note '+i);
  }
  assert.equal(persisted.activity.todaySentences,cycles);
  assert.equal(persisted.activity.totalWords,2200);assert.equal(persisted.awards.catalog.length,24);assert.deepEqual(errors,[]);
  const metrics=summarizeFrames(data.events);
  const resumeChecked=await page.evaluate(()=>typeof englishApi.finishStudy==='function');
  const bundledAudio=resumeChecked?await checkDesktopResume(page,context):undefined;
  const result={version:data.version,hostPresentation:'ZTOOLS_E2E=1',immediateReloadVerified:resumeChecked,packageSHA256:require('node:crypto').createHash('sha256').update(fs.readFileSync(archive)).digest('hex'),
   fixture:{courses:16,sentences:960,previouslyPracticed:720,wordbookWords:wordbook.words.length,previouslySpelled:2200},
   metrics,foregroundStorageReads:data.reads,foregroundStorageWrites:data.writes,closedOutlineMutations:data.outline,
   foregroundLongTasksMs:data.longTasks,events:data.events,persistenceVerified:true,bundledAudio};
  fs.writeFileSync(report,JSON.stringify(result,null,2)+'\n');
  console.log(JSON.stringify({...result,events:undefined,bundledAudio:bundledAudio&&{...bundledAudio,events:undefined}},null,2));
  if(process.env.ENGLISH_ENTER_ASSERT_OPTIMIZED==='1'){
   assert.ok(resumeChecked&&bundledAudio,'Desktop practice storage did not use its background service');
   assertResponsive(result);
   assertResponsive(bundledAudio);
  }
 }finally{await browser.close()}
}
measure().catch(error=>{console.error(error);process.exitCode=1}).finally(async()=>{
 host.kill();
 const force=setTimeout(()=>host.kill('SIGKILL'),1500);
 await exited;clearTimeout(force);
 fs.rmSync(profile,{recursive:true,force:true,maxRetries:3,retryDelay:200});
});
