/* A pending dictionary/translation request must not block practice persistence. */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http'),cp=require('node:child_process');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..'),report=path.resolve(root,'../reports/performance-v1.9.0-20261110'),site=path.join(report,'web-storage-integration'),app=path.join(site,'apps/research-english');
async function main(){
 fs.mkdirSync(report,{recursive:true});cp.execFileSync(process.execPath,[path.join(root,'scripts/build-english-web.cjs'),app],{cwd:root,stdio:'pipe'});
 const mime={'.html':'text/html','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.svg':'image/svg+xml'};
 const server=http.createServer((request,response)=>{const file=path.resolve(site,'.'+decodeURIComponent(new URL(request.url,'http://localhost').pathname));if(!file.startsWith(site+path.sep)){response.writeHead(403).end();return}const target=fs.existsSync(file)&&fs.statSync(file).isDirectory()?path.join(file,'index.html'):file;fs.readFile(target,(error,content)=>{if(error){response.writeHead(404).end();return}response.setHeader('Content-Type',mime[path.extname(target)]||'application/octet-stream');response.end(content)})});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({headless:true,executablePath:process.env.ENGLISH_WEB_CHROME||'/Users/asa/Library/Caches/ms-playwright/chromium_headless_shell-1228/chrome-headless-shell-mac-arm64/chrome-headless-shell'}),context=await browser.newContext();let release;
 try{
  await context.route('https://**/*',route=>route.abort());const page=await context.newPage();await page.goto('http://127.0.0.1:'+server.address().port+'/apps/research-english/');
  await page.waitForFunction(()=>window.ResearchEnglishWeb&&!document.getElementById('webLoading'));
  const id=await page.evaluate(async()=>{await englishApi.translationConfig({engine:'custom',providers:{custom:{endpoint:'https://translation.example/translate'}}});return (await englishApi.list())[0].id});
  let started;const requestStarted=new Promise(resolve=>started=resolve),responseAllowed=new Promise(resolve=>release=resolve);
  await context.route('https://translation.example/translate',async route=>{started();await responseAllowed;await route.fulfill({contentType:'application/json',body:JSON.stringify({translation:'研究'})})});
  const translation=page.evaluate(()=>englishApi.translate({text:'research'}));await requestStarted;
  const start=performance.now();await Promise.race([page.evaluate(id=>englishApi.saveProgress(id,{seconds:17,index:0,results:{}}),id),new Promise((_,reject)=>setTimeout(()=>reject(Error('A pending translation blocked the progress write')),1500))]);const saveWhileNetworkPendingMs=performance.now()-start;
  assert.equal(await page.evaluate(id=>englishApi.progress(id).then(p=>p.seconds),id),17);release();assert.equal((await translation).translation,'研究');
  await page.reload();await page.waitForFunction(()=>window.ResearchEnglishWeb&&!document.getElementById('webLoading'));assert.equal(await page.evaluate(id=>englishApi.progress(id).then(p=>p.seconds),id),17);
  const result={translationPendingDuringSave:true,saveWhileNetworkPendingMs,persistedAfterReload:true};fs.writeFileSync(path.join(report,'web-storage-network.json'),JSON.stringify(result,null,2)+'\n');console.log('PASS '+JSON.stringify(result));
 }finally{release?.();await browser.close();await new Promise(resolve=>server.close(resolve))}
}
main().catch(error=>{console.error(error);process.exitCode=1});
