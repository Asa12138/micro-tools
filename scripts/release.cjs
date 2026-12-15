'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {createHash} = require('node:crypto');
const root = path.resolve(__dirname,'..');
process.chdir(root);
const mode = process.argv[2];
const publish = mode==='push';
const repo = 'Asa12138/micro-tools';
const website = 'Asa12138/Asa12138.github.io';
const site = path.resolve(process.env.MICRO_TOOLS_SITE || path.join(os.homedir(),'Documents/GitHub/Asa12138.github.io'));
const app = 'apps/research-english';
const dist = path.join(root,'dist');
const version = require('../plugin.json').version;
const tag = 'v'+version;
const zpx = 'micro-tools-'+tag+'.zpx';
const sha = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const run = (cwd,cmd,...args) => execFileSync(cmd,args,{cwd,encoding:'utf8',maxBuffer:8*1024*1024}).trim();
const git = (cwd,...args) => run(cwd,'git',...args);
const gh = (...args) => run(root,'gh',...args);
const read = file => fs.readFileSync(file,'utf8');
const json = file => JSON.parse(read(file));
const head = dir => git(dir,'rev-parse','HEAD');

function setup(){
  const hook = path.resolve(git(root,'rev-parse','--git-path','hooks/pre-push'));
  const local = path.resolve(git(root,'rev-parse','--git-common-dir'),'hooks/pre-push');
  assert.equal(hook,local,'已使用自定义 hooks，请合并 scripts/pre-push');
  if (fs.existsSync(hook)) assert.equal(read(hook),read('scripts/pre-push'),'已有 pre-push，请手动合并');
  else fs.copyFileSync('scripts/pre-push',hook,fs.constants.COPYFILE_EXCL);
  fs.chmodSync(hook,0o755);
  console.log('已启用本机 main 推送检查');
}
function checkOrigin(dir,slug) {
  for(const opts of [[],['--push']]){
    const url = git(dir,'remote','get-url',...opts,'origin').replace(/\.git$/,'');
    assert(['https://github.com/'+slug,'git@github.com:'+slug].includes(url),'请核对 origin '+slug);
  }
  assert.equal(git(dir,'branch','--show-current'),'main',slug+' 需要切到 main');
  assert(!git(dir,'status','--porcelain','--untracked-files=no','--',dir===site?app:'.'),slug+' 发布范围内有未提交文件');
  git(dir,'fetch','origin','main','--tags');
  if(dir===site && !git(dir,'rev-list','origin/main..HEAD')) git(dir,'merge','--ff-only','origin/main');
  git(dir,'merge-base','--is-ancestor','origin/main','HEAD');
}
function checkMaterials(dir){
  const file = path.join(dir,'catalog.json');
  assert.equal(sha(file),sha('assets/data/english-catalog-default.json'),'桌面与网站课程目录不同，请先核对素材版本');
  const catalog = json(file);
  for (const row of [...catalog.courses,...catalog.wordbooks]) {
    for (const asset of [row,row.audio].filter(Boolean)){
      const target = path.resolve(dir,asset.url);
      assert(target.startsWith(dir+path.sep));
      assert.equal(sha(target),asset.sha256,asset.url);
    }
  }
}
function build(commit,stage){
  assert(/^\d+\.\d+\.\d+$/.test(version));
  assert(read('README.md').includes('**'+version+'**'));
  assert(read('CHANGELOG.md').match(/^## (\S+) - /m)?.[1]===version,'请同步 CHANGELOG.md');
  const web = path.join(stage,'research-english');
  const materials = path.join(site,app,'materials');
  if (publish || fs.existsSync(materials)) checkMaterials(materials);
  require('./companions.cjs')(version,publish);
  run(root,process.execPath,'test/dual-platform-contract.test.cjs');
  run(root,process.execPath,'test/english-practice-writes.test.cjs');
  run(root,'bash','pack.sh',path.join(stage,zpx));
  const files = require('./check-package.cjs').archive(path.join(stage,zpx));
  assert.equal(JSON.parse(files.get('plugin.json')).version,version);
  for(const [name,bytes] of files) assert(bytes.equals(fs.readFileSync(name)),name);
  const env = {...process.env, ENGLISH_SPEECH_RELAY_URL:'',
    ENGLISH_TRANSLATION_RELAY_URL:'https://asa-voice-lab-beta.vercel.app/api/public/translate'};
  if(commit) Object.assign(env,{MICRO_TOOLS_COMMIT:commit,MICRO_TOOLS_BUILD_TIME:git(root,'show','-s','--format=%cI',commit)});
  execFileSync(process.execPath,['scripts/build-english-web.cjs',web],{env});
  const meta = json(path.join(web,'sync-manifest.json'));
  assert.equal(meta.version,version);
  for(const [file,hash] of Object.entries(meta.files)) assert.equal(sha(file),hash,file);
  run(root,process.execPath,'--check',path.join(web,'browser-runtime.js'));
  const names = fs.readdirSync(web,{recursive:true}).filter(n=>fs.statSync(path.join(web,n)).isFile());
  assert(names.every(n=>!n.startsWith('materials/')));
  fs.cpSync(web,path.join(dist,app),{recursive:true});
  if(fs.existsSync(materials)) fs.cpSync(materials,path.join(dist,app,'materials'),{recursive:true,filter:f=>!f.endsWith('.DS_Store')});
  fs.copyFileSync(path.join(stage,zpx),path.join(dist,zpx));
  fs.writeFileSync(path.join(dist,'SHA256SUMS'),sha(path.join(dist,zpx))+'  '+zpx+'\n');
  console.log(tag+' 安装包、网页、'+Object.keys(meta.files).length+' 个共享文件校验通过');
  return {web,names};
}

function verifyRelease(){
  const release = JSON.parse(gh('api','repos/'+repo+'/releases/tags/'+tag));
  assert(!release.draft && !release.prerelease);
  for (const name of [zpx,'SHA256SUMS']) {
    assert.equal(release.assets.find(x=>x.name===name)?.digest,'sha256:'+sha(path.join(dist,name)),name+' 已发布内容不同，请升级版本');
  }
}
function pushSource(commit) {
  assert.equal(head(root),commit);
  assert(!git(root,'status','--porcelain','--untracked-files=no'));
  execFileSync('git',['push','origin',commit+':refs/heads/main'],{stdio:'inherit',env:{...process.env,MICRO_TOOLS_RELEASE_SHA:commit}});
  assert.equal(git(root,'ls-remote','origin','refs/heads/main').split(/\s/)[0],commit);
}
function market() {
  console.log('ZTools 插件市场',require('./marketplace.cjs').submit(version));
}
function push(commit,{web,names}){
  // A retry may encounter an already-published commit. Never move a public tag.
  const existing = git(root,'tag','--list',tag);
  if(existing) {
    assert.equal(git(root,'rev-list','-n','1',tag),commit,'此版本号已用，请更新 plugin.json、README 和 CHANGELOG');
    verifyRelease();
  } else {
    const latest = gh('api','repos/'+repo+'/releases/latest','--jq','.tag_name');
    assert(tag.localeCompare(latest,'en',{numeric:true})>0,'请使用高于 '+latest+' 的版本');
  }
  assert.equal(head(root),commit);
  assert(!git(root,'status','--porcelain','--untracked-files=no'));
  const paths = names.map(n=>app+'/'+n);
  assert(!git(site,'status','--porcelain','--',app),'请先核对网站目录内的修改');
  const siteBase = head(site);
  const pending = git(site,'diff','--name-only','origin/main','HEAD').split('\n').filter(Boolean);
  assert(pending.every(file=>paths.includes(file)),'网站有其他待推送提交');
  if(pending.length) assert.equal(git(site,'rev-list','--count','origin/main..HEAD'),'1');
  for (const file of names){
    const target = path.join(site,app,file);
    fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.copyFileSync(path.join(web,file),target);
    assert.equal(sha(target),sha(path.join(web,file)));
  }
  git(site,'add','--',...paths);
  if(git(site,'diff','--cached','--name-only','--',...paths)){
    assert.equal(head(site),siteBase);
    git(site,'commit','--only','-m','Sync research English '+tag+' from micro-tools '+commit.slice(0,12),'--',...paths);
  }
  const webCommit = head(site);
  if(webCommit!==siteBase) assert.equal(git(site,'rev-parse','HEAD^'),siteBase);
  assert(git(site,'diff','--name-only','origin/main',webCommit).split('\n').filter(Boolean).every(file=>paths.includes(file)));
  pushSource(commit);
  git(site,'push','origin',webCommit+':refs/heads/main');
  for(const dir of [root,site]){
    assert.equal(git(dir,'ls-remote','origin','refs/heads/main').split(/\s/)[0],head(dir));
  }
  if(!existing){
    const notes = read('CHANGELOG.md').split(/^## /m)[1].split('\n').slice(1).join('\n').trim();
    gh('release','create',tag,'--repo',repo,'--target',commit,'--title','科研小盒 '+tag,
      '--notes',notes+'\n\n[科研英语网页版](https://asa12138.github.io/apps/research-english/) · [完整更新记录](https://github.com/'+repo+'/blob/'+tag+'/CHANGELOG.md)',
      path.join(dist,zpx),path.join(dist,'SHA256SUMS'));
  }
  verifyRelease();
  console.log('已核验两个远端 main 与 GitHub Release。正在核验 Pages…');
  const base = 'https://asa12138.github.io/'+app+'/';
  const get = file => run(root,'curl','-fsSL','--max-time','10',base+file+'?verify='+Date.now());
  const expected = json(path.join(web,'sync-manifest.json'));
  const until = Date.now()+180000;
  do {
    try {
      const live = JSON.parse(get('sync-manifest.json'));
      if(live.sourceCommit===commit && live.buildHash===expected.buildHash && live.version===version &&
         get('index.html').includes(expected.buildHash)){
        console.log('已确认线上网页 '+tag+' · '+commit);
        return;
      }
    } catch(error) { console.warn(error.message); }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,8000);
  } while(Date.now()<until);
  throw Error('两个仓库及 Release 已推送，尚未核实 Pages 的目标版本');
}

function main(){
  if(mode==='setup') return setup();
  if(mode==='market') return market();
  assert(['build','push'].includes(mode));
  let commit = null;
  if(publish){
    checkOrigin(root,repo);
    commit = head(root);
    // A tooling-only change does not create a new product release or move a tag.
    if(git(root,'tag','--list',tag) && git(root,'rev-list','-n','1',tag)!==commit) {
      git(root,'merge-base','--is-ancestor',tag,commit);
      const changed = git(root,'diff','--no-renames','--name-only',tag,commit).split('\n');
      const allowed = new Set(['package.json','scripts/marketplace.cjs','scripts/release.cjs',
        'test/marketplace.test.cjs','docs/release.md']);
      assert(changed.every(name=>allowed.has(name)),'发布内容有变化，请升级版本号');
      run(root,process.execPath,'--test','test/marketplace.test.cjs');
      verifyRelease();
      pushSource(commit);
      console.log('已同步发布工具，保留 '+tag+' 的安装包和网站。');
      market();
      return;
    }
    checkOrigin(site,website);
    const pending = git(site,'diff','--name-only','origin/main','HEAD');
    if(pending){
      assert(pending.split('\n').every(n=>n.startsWith(app+'/')&&!n.startsWith(app+'/materials/')));
      assert.equal(git(site,'log','-1','--format=%s'),'Sync research English '+tag+' from micro-tools '+commit.slice(0,12));
    }
    assert(!git(root,'ls-files','--others','--exclude-standard','--','features','web','scripts','assets','shared','vendor'),'请先提交新增运行文件');
    gh('auth','status','--active','--hostname','github.com');
  }
  fs.mkdirSync(dist,{recursive:true});
  const stage = fs.mkdtempSync(path.join(dist,'.release-'));
  try {
    const output = build(commit,stage);
    if(publish) {
      push(commit,output);
      market();
    }
  } finally { fs.rmSync(stage,{force:true,recursive:true}); }
}
main();
