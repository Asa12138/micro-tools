/* IndexedDB hot-path benchmark using the shipped four courses and Monash wordbook. */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http'),cp=require('node:child_process');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..'),report=path.resolve(root,'../reports/performance-v1.9.0-20261110');
const materials=process.env.ENGLISH_PERF_MATERIALS||'/Users/asa/Documents/GitHub/Asa12138.github.io/apps/research-english/materials/v1';
const baseline=process.argv.includes('--baseline'),source=baseline?cp.execFileSync('git',['show','c62d4a331650d03d0409fd8f358a27648f56b40d:web/english/storage.js'],{cwd:root,encoding:'utf8'}):fs.readFileSync(path.join(root,'web/english/storage.js'),'utf8');
const data=new Map(),storage={getItem:key=>structuredClone(data.get(key)),setItem:(key,value)=>data.set(key,structuredClone(value))};
const service=require('../features/english/english-service')(storage),courses=fs.readdirSync(path.join(materials,'courses')).filter(f=>f.endsWith('.json'));
for(const file of courses)service.save(JSON.parse(fs.readFileSync(path.join(materials,'courses',file))));
const wordbook=JSON.parse(fs.readFileSync(path.join(materials,'wordbooks/monash-biomedical-cn.json')));
const imported=service.wordbooks('import',{title:wordbook.title,rows:wordbook.words.map(w=>[w.term,w.meaning,w.usphone||'',w.ukphone||'']),preview:false});
const snapshot=Object.fromEntries(data),audio=fs.readdirSync(path.join(materials,'audio')).filter(f=>f.endsWith('.json')).map(file=>JSON.parse(fs.readFileSync(path.join(materials,'audio',file))));
async function main(){
 fs.mkdirSync(report,{recursive:true});
 const server=http.createServer((request,response)=>{response.setHeader('Content-Type','text/html');response.end('<!doctype html><html><body>Isolated storage benchmark</body></html>')});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({headless:true,executablePath:process.env.ENGLISH_WEB_CHROME||'/Users/asa/Library/Caches/ms-playwright/chromium_headless_shell-1228/chrome-headless-shell-mac-arm64/chrome-headless-shell',args:['--enable-precise-memory-info']}),context=await browser.newContext(),page=await context.newPage();
 try{
  const url='http://127.0.0.1:'+server.address().port;await page.goto(url);
  const result=await page.evaluate(async({source,snapshot,audio,bookId})=>{
   window.makeStore=Function('module',source+'\nreturn module.exports;')({exports:{}});
   const counts={fullScans:0,gets:0,puts:0};
   for(const method of ['openCursor','getAll','get','put']){const original=IDBObjectStore.prototype[method];IDBObjectStore.prototype[method]=function(...args){if(this.name==='kv'){if(method==='openCursor'||method==='getAll')counts.fullScans++;else if(method==='get')counts.gets++;else counts.puts++}return original.apply(this,args)}}
   const store=window.store=await makeStore();await store.restore(snapshot);
   const audioDB=await new Promise((resolve,reject)=>{const q=indexedDB.open('research-english-web-audio',1);q.onupgradeneeded=()=>q.result.createObjectStore('audio');q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error)});
   await new Promise((resolve,reject)=>{const tx=audioDB.transaction('audio','readwrite');for(const pack of audio)for(const [id,entry]of Object.entries(pack.entries))tx.objectStore('audio').put(entry.data,id);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error)});audioDB.close();
   const run=async(name,n,operation)=>{Object.keys(counts).forEach(k=>counts[k]=0);let peak=performance.memory?.usedJSHeapSize||0;const start=performance.now();for(let i=0;i<n;i++){await store.run(()=>operation(i));peak=Math.max(peak,performance.memory?.usedJSHeapSize||0)}return {operation:name,iterations:n,elapsedMs:performance.now()-start,peakHeapBytes:peak,...counts}};
   const reads=await run('read settings',40,()=>store.storage.getItem('english-settings-v1'));
   const writes=await run('save small progress',25,i=>store.storage.setItem('english-wordbook-progress:'+bookId,{index:i,completed:[],seconds:i}));
   return {reads,writes,kvKeys:store.snapshot().size,storedJsonCharacters:JSON.stringify(snapshot).length,audioPacks:audio.length};
  },{source,snapshot,audio,bookId:imported.id});
  const receipt={variant:baseline?'v1.8.3':'optimized',dataset:{courses:courses.length,sentences:240,words:wordbook.words.length,source:materials},...result};
  fs.writeFileSync(path.join(report,'web-storage-'+(baseline?'baseline':'optimized')+'.json'),JSON.stringify(receipt,null,2)+'\n');console.log(JSON.stringify(receipt,null,2));
  if(!baseline){
   const checks=await page.evaluate(async()=>{
    const second=await makeStore(),read=key=>second.run(()=>second.storage.getItem(key));
    await store.run(()=>store.storage.setItem('transaction-check',{value:1}));if((await read('transaction-check')).value!==1)throw Error('cross-instance stale read');
    await Promise.all([store.run(()=>{const n=store.storage.getItem('transaction-check');store.storage.setItem('transaction-check',{value:n.value+1})}),second.run(()=>{const n=second.storage.getItem('transaction-check');second.storage.setItem('transaction-check',{value:n.value+1})})]);if((await read('transaction-check')).value!==3)throw Error('lost update');
    const detached=await read('transaction-check');detached.value=99;if((await read('transaction-check')).value!==3)throw Error('returned value aliases cache');
    try{await store.run(()=>{store.storage.setItem('transaction-check',{value:44});throw Error('operation failure')})}catch{}if((await read('transaction-check')).value!==3)throw Error('failed operation committed');
    const put=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=function(value,key){if(this.name==='kv'&&key==='error-test')throw new DOMException('Test quota failure','QuotaExceededError');return put.call(this,value,key)};
    let rejected=false;try{await store.run(()=>{store.storage.setItem('transaction-check',{value:77});store.storage.setItem('error-test',true)})}catch{rejected=true}finally{IDBObjectStore.prototype.put=put}
    if(!rejected||(await read('transaction-check')).value!==3||await read('error-test')!==undefined)throw Error('partial transaction survived failed put');
    await store.run(()=>store.storage.setItem('transaction-check',{value:4}));if((await read('transaction-check')).value!==4)throw Error('queue did not recover');
    second.close();return {crossInstanceRefresh:true,serializedConcurrentUpdates:true,detachedValues:true,operationRollback:true,atomicQuotaFailure:true,queueRecovery:true};
   });
   const tab=await context.newPage();await tab.goto(url);await tab.evaluate(async source=>{window.store=await Function('module',source+'\nreturn module.exports;')({exports:{}})()},source);
   await Promise.all([page.evaluate(()=>store.run(()=>{const n=store.storage.getItem('transaction-check');store.storage.setItem('transaction-check',{value:n.value+1})})),tab.evaluate(()=>store.run(()=>{const n=store.storage.getItem('transaction-check');store.storage.setItem('transaction-check',{value:n.value+1})}))]);
   assert.equal(await page.evaluate(()=>store.run(()=>store.storage.getItem('transaction-check').value)),6);checks.crossTabWrites=true;await tab.close();
   const migrationContext=await browser.newContext(),migration=await migrationContext.newPage();await migration.goto(url);
   await migration.evaluate(async oldSource=>{window.legacyStore=await Function('module',oldSource+'\nreturn module.exports;')({exports:{}})();await legacyStore.restore({'english-settings-v1':{voice:'system',rate:1.25},'english-progress:preserved':{seconds:92}})},cp.execFileSync('git',['show','c62d4a331650d03d0409fd8f358a27648f56b40d:web/english/storage.js'],{cwd:root,encoding:'utf8'}));
   const migrated=await migration.evaluate(async source=>{const next=await Function('module',source+'\nreturn module.exports;')({exports:{}})();const result=await next.run(()=>[next.storage.getItem('english-settings-v1'),next.storage.getItem('english-progress:preserved')]);next.close();return result},source);assert.deepEqual(migrated,[{voice:'system',rate:1.25},{seconds:92}]);checks.existingV1DataMigration=true;await migrationContext.close();
   fs.writeFileSync(path.join(report,'web-storage-correctness.json'),JSON.stringify(checks,null,2)+'\n');console.log('PASS '+JSON.stringify(checks));
  }
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve))}
}
main().catch(error=>{console.error(error);process.exitCode=1});
