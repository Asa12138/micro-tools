// Run against a local ZPX. ZTools and every test record use a disposable profile.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const {spawn} = require('node:child_process');
const {chromium} = require('playwright');

const version = require('../plugin.json').version;
const archive = process.argv[2] || path.resolve(__dirname, '../../micro-tools-v' + version + '.zpx');
const baseline = process.argv.includes('--baseline');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'micro-tools-optimize-'));
const plugin = path.join(profile, 'plugins/micro-tools-test.asar');
const pause = ms => new Promise(done => setTimeout(done, ms));
async function until(get) {
  for (let i = 0; i < 400; i++) { const value = get(); if (value) return value; await pause(50); }
  throw Error('Timed out waiting for the isolated plugin');
}

async function journalQueries(page) {
  return page.evaluate(async()=>{
    const terms=['Nature','nat','N Engl J Med','CVPR','人工智能','0028-0836','laboratory medicine','anthropology',
      'NAT. IMMUNOL.','Proceedings of the National Academy','cell biology','Neur IPS','environmental health','农业',
      'zzunknownzz','2041-1723','science','Genomics'];
    journalApi.ensureLoaded();
    const samples=[],matches=[];
    for(let round=0;round<4;round++)for(const term of terms){
      const start=performance.now(),result=journalApi.search(term,60,'all');
      if(round)samples.push(performance.now()-start);else matches.push(result.map(r=>r._i));
    }
    for(const filter of ['journal','conf'])for(const term of terms)matches.push(journalApi.search(term,60,filter).map(r=>r._i));
    const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(matches)));
    const digest=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
    samples.sort((a,b)=>a-b);
    return {records:journalApi.allTotal,samples:samples.length,medianMs:samples[Math.ceil(samples.length/2)-1],digest};
  });
}

async function wordPractice(page) {
  const book = require('../materials/english/source/wordbooks/monash-biomedical-cn.json');
  const id = await page.evaluate(async book => {
    const result = await englishApi.wordbooks('import', {title:book.title, rows:book.words.map(w => [w.term,w.meaning]), preview:false});
    await englishApi.wordbooks('preferences', {value:{autoPronounce:false}});
    return result.id;
  }, book);
  await page.locator('[data-open=english]').click();
  await page.locator('#enWordsTab').click();
  await page.locator('[data-wordbook-id="'+id+'"]').click();
  await page.getByRole('button', {name:'开始打字练习',exact:true}).click();
  const practice=page.locator('#enWordPractice');
  await practice.getByRole('button', {name:'暂停',exact:true}).click();
  await page.evaluate(() => {
    window.idleProgressWrites=0;
    const setItem=ztools.dbStorage.setItem;
    ztools.dbStorage.setItem=function(key,value){
      if(key.startsWith('english-wordbook-progress:'))idleProgressWrites++;
      return setItem.call(this,key,value);
    };
  });
  await page.waitForTimeout(3200);
  const idleWrites=await page.evaluate(()=>idleProgressWrites);
  await practice.getByRole('button', {name:'继续',exact:true}).click();
  const charUpdates=await page.evaluate(() => {
    const target=document.querySelector('.en-word-target'),input=document.querySelector('.en-word-keystrokes');
    const original=target.firstChild,term=target.textContent;
    const observer=new MutationObserver(()=>{});observer.observe(target,{childList:true});
    for(let i=1;i<=term.length;i++){input.value=term.slice(0,i);input.dispatchEvent(new Event('input',{bubbles:true}));}
    const replacements=observer.takeRecords().reduce((n,r)=>n+r.addedNodes.length+r.removedNodes.length,0);
    observer.disconnect();
    if(!document.querySelector('#enWordTypingHint').textContent.includes('正确'))throw Error('Spelling result missing');
    return {letters:term.length,replacements,sameFirstLetter:target.firstChild===original};
  });
  await practice.getByRole('button',{name:'‹ 返回单词本',exact:true}).click();
  await page.locator('#enHub').waitFor({state:'visible'});
  if(!baseline){assert.equal(idleWrites,0);assert.equal(charUpdates.replacements,0);assert.equal(charUpdates.sameFirstLetter,true);}
  return {words:book.words.length,idleSeconds:3.2,idleWrites,...charUpdates};
}

async function mediaFixture(write) {
  const db=await new Promise((resolve,reject)=>{
    const q=indexedDB.open('micro-tools-english-media',1);
    q.onupgradeneeded=()=>q.result.createObjectStore('media');
    q.onerror=()=>reject(q.error);q.onsuccess=()=>resolve(q.result);
  });
  try{
    if(write)await new Promise((resolve,reject)=>{
      const tx=db.transaction('media','readwrite'),store=tx.objectStore('media');
      store.put(new Blob([new Uint8Array(1024)]),'speech-v2:andrew|Sample A');
      store.put(new Blob([new Uint8Array(2048)]),'speech-v2:emma|Sample B');
      store.put(new Blob(['my recording']),'record:example:0');
      store.put({id:'recording-1'},'record:example:0:meta');
      store.put(new Blob(['prior recording']),'previous:record:example:0');
      store.put({id:'recording-0'},'previous:record:example:0:meta');
      store.put({label:'keep'},'speech-v20:other');
      tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
    });
    const rows=await new Promise((resolve,reject)=>{
      const tx=db.transaction('media'),cursor=tx.objectStore('media').openCursor(),records=[];
      cursor.onsuccess=()=>{const item=cursor.result;if(item){records.push([item.key,item.value]);item.continue();}};
      tx.oncomplete=()=>resolve(records);tx.onabort=()=>reject(tx.error);
    });
    return Promise.all(rows.map(async ([key,value])=>[key,value instanceof Blob?await value.text():value]));
  }finally{db.close();}
}

async function settings(page) {
  const directory=path.join(profile,'micro-tools-local','english-audio');
  const packaged=require('../assets/audio/english-starter-audio.json');
  const pair=Object.entries(packaged.entries)[0];
  const offlinePack={...packaged,entries:Object.fromEntries([pair])};
  require('../features/english/english-prepared-audio')({directory}).install(offlinePack,[{en:pair[1].text}]);
  const download=path.join(directory,fs.readdirSync(directory)[0]);
  const downloadBytes=fs.readFileSync(download);
  const before=await page.evaluate(async()=>{
    const {id}=await englishApi.save({title:'Settings QA',sentences:[{en:'The note stays.'}]});
    await englishApi.saveProgress(id,{seconds:13,results:{0:{notes:'kept',favorite:true,modes:{typing:{complete:true}}}}});
    const bundled=(await englishApi.list()).find(c=>c.builtin);
    const text=(await englishApi.get(bundled.id)).sentences[0].en;
    const audio=await englishApi.preparedAudio(text,'andrew');
    if(!audio)throw Error('Expected bundled Andrew audio before cleanup');
    return {backup:(await englishApi.exportFullBackup()).data,text,audio};
  });
  const media=await page.evaluate(mediaFixture,true);
  const protectedRows=media.filter(([key])=>!key.startsWith('speech-v2:'));
  await page.locator('#backBtn').click();
  await page.locator('[data-open=journal]').click();
  await page.locator('#jSearch').fill('Nature');
  await page.waitForFunction(()=>document.querySelector('#jResults .card__name')?.textContent==='NATURE');
  const records=await page.evaluate(()=>journalApi.allTotal);
  await page.locator('#settingsBtn').click();
  const button=page.getByRole('button',{name:'一键优化',exact:true});
  await page.waitForFunction(()=>document.getElementById('optimizationSummary').textContent.includes('3 KB'));
  await page.setViewportSize({width:390,height:844});
  await button.scrollIntoViewIfNeeded();
  assert.ok(await button.evaluate(b=>{const r=b.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth;}));
  await button.click();
  await page.waitForFunction(()=>document.getElementById('optimizationStatus').textContent.includes('已清理 2 条朗读缓存'));
  const result=await page.locator('#optimizationStatus').innerText();
  assert.match(result,/3 KB/);assert.ok(result.includes(records.toLocaleString('zh-CN')));
  assert.equal(await page.evaluate(()=>journalApi.loaded),false);
  assert.deepEqual(await page.evaluate(mediaFixture,false),protectedRows);
  const after=await page.evaluate(async text=>({backup:(await englishApi.exportFullBackup()).data,audio:await englishApi.preparedAudio(text,'andrew')}),before.text);
  assert.deepEqual(after.backup,before.backup);assert.equal(after.audio,before.audio);
  assert.deepEqual(fs.readFileSync(download),downloadBytes);
  await button.click();
  await page.waitForFunction(()=>document.getElementById('optimizationStatus').textContent.includes('当前无需清理'));
  await page.evaluate(mediaFixture,true);
  await page.evaluate(()=>{
    const original=IDBObjectStore.prototype.openCursor;
    IDBObjectStore.prototype.openCursor=function(...args){
      const request=original.apply(this,args);
      if(this.name==='media'&&this.transaction.mode==='readwrite'){
        IDBObjectStore.prototype.openCursor=original;
        queueMicrotask(()=>this.transaction.abort());
      }
      return request;
    };
  });
  await button.click();
  await page.waitForFunction(()=>document.getElementById('optimizationStatus').textContent.includes('清理失败'));
  assert.deepEqual(await page.evaluate(mediaFixture,false),media,'aborted cleanup is atomic');
  await button.click();
  await page.waitForFunction(()=>document.getElementById('optimizationStatus').textContent.includes('已清理 2 条'));
  assert.deepEqual(await page.evaluate(mediaFixture,false),protectedRows);
  await page.locator('#backBtn').click();
  await page.locator('[data-open=journal]').click();
  await page.waitForFunction(()=>document.querySelector('#jResults .card__name')?.textContent==='NATURE');
  assert.equal(await page.evaluate(()=>journalApi.loaded),true);
  return result;
}

async function delayedSpeech() {
  const Cache=require('../features/english/english-audio-loader');
  let signalStarted,finishOld;
  const entered=new Promise(resolve=>{signalStarted=resolve;});
  const oldAudio=new Promise(resolve=>{finishOld=resolve;});
  const store=new Map();
  let attempts=0;
  const cache=new Cache({
    read:key=>store.get(key),write:(key,value)=>store.set(key,value),
    request(){if(++attempts===1){signalStarted();return oldAudio;}return 'new playback';}
  });
  const old=cache.get('example','andrew');
  await entered;
  cache.discardPending();
  const fresh=await cache.get('example','andrew');
  finishOld('before cleanup');await old;
  assert.equal(fresh,'new playback');
  assert.deepEqual([...store.values()],['new playback']);
}

async function run() {
  fs.mkdirSync(path.dirname(plugin));
  fs.writeFileSync(plugin,zlib.brotliDecompressSync(fs.readFileSync(archive)));
  const host=spawn(process.env.ZTOOLS_EXECUTABLE||'/Applications/ZTools.app/Contents/MacOS/ZTools',[
    '--user-data-dir='+profile,'--remote-debugging-address=127.0.0.1','--remote-debugging-port=0',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost','--no-proxy-server','--disable-background-networking'
  ],{env:{...process.env,ZTOOLS_DATA_ROOT:profile,ZTOOLS_E2E:'1'},stdio:'ignore'});
  const exited=new Promise(resolve=>{host.once('exit',resolve);host.once('error',resolve);});
  let browser;
  try{
    const portFile=path.join(profile,'DevToolsActivePort');
    await until(()=>fs.existsSync(portFile));
    browser=await chromium.connectOverCDP('http://127.0.0.1:'+fs.readFileSync(portFile,'utf8').split('\n')[0]);
    const ctx=browser.contexts()[0],main=await until(()=>ctx.pages().find(p=>p.url().endsWith('/out/renderer/index.html')));
    await main.waitForFunction(()=>typeof window.ztools?.launch==='function');
    const launched=await main.evaluate(p=>ztools.launch({path:p,type:'plugin',featureCode:'home',name:'科研小盒'}),plugin);
    assert.ok(launched.success,launched.error);
    const page=await until(()=>ctx.pages().find(p=>p.url().endsWith('/micro-tools-test.asar/index.html')));
    page.setDefaultTimeout(15000);
    await page.waitForFunction(()=>window.EnglishUI&&window.englishApi);
    assert.equal(fs.realpathSync(await page.evaluate(()=>ztools.getPath('userData'))),fs.realpathSync(profile));
    await page.evaluate(()=>ztools.showMainWindow());await page.bringToFront();
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    const journal=await journalQueries(page),word=await wordPractice(page);
    console.log(JSON.stringify({version:await page.evaluate(()=>microToolsVersion),journal,word}));
    if(!baseline){await delayedSpeech();console.log(await settings(page));}
    assert.deepEqual(errors,[]);
  }finally{
    try{await browser?.close();}finally{
      host.kill();const force=setTimeout(()=>host.kill('SIGKILL'),1500);
      await exited;clearTimeout(force);
      fs.rmSync(profile,{recursive:true,force:true,maxRetries:3,retryDelay:200});
    }
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
