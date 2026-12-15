'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {execFileSync} = require('node:child_process');
const {createHash} = require('node:crypto');
const {archive,validate} = require('./check-package.cjs');

const upstream = 'ZToolsCenter/ZTools-plugins';
const fork = 'Asa12138/ZTools-plugins';
const source = 'Asa12138/micro-tools';
const prefix = 'plugins/micro-tools/';
const git = (...args) => execFileSync('git',args,{maxBuffer:32*1024*1024});
function github(route,body) {
  const args = ['api','--hostname','github.com','repos/'+route];
  if (body) args.push('--input','-');
  return JSON.parse(execFileSync('gh',args,{
    input:body && JSON.stringify(body),encoding:'utf8',maxBuffer:8*1024*1024
  }));
}
const blobID = bytes => createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');

function payload(version,api) {
  assert(/^\d+\.\d+\.\d+$/.test(version));
  const tag = 'v'+version, name = 'micro-tools-'+tag+'.zpx', file = 'dist/'+name;
  const release = api(source+'/releases/tags/'+tag);
  assert(!release.draft && !release.prerelease && release.tag_name===tag);
  const digest = 'sha256:'+createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  assert.equal(release.assets.find(a=>a.name===name)?.digest,digest,'安装包与 Release 不一致');
  const commit = api(source+'/commits/'+tag).sha;
  assert.match(commit,/^[a-f0-9]{40}$/);
  const files = archive(file);
  assert.equal(validate(files).version,version);
  const count = files.size;
  for(const name of ['pack.sh','.gitignore','scripts/check-package.cjs'])
    files.set(name,git('show',commit+':'+name));
  const tracked = new Map(git('ls-tree','-rz',commit).toString().split('\0').filter(Boolean).map(line=>{
    const [meta,path] = line.split('\t');
    return [path,meta.split(' ')];
  }));
  const entries = new Map();
  for (const [path,bytes] of files) {
    const [mode,type,sha] = tracked.get(path)||[];
    assert(type==='blob' && ['100644','100755'].includes(mode) && sha===blobID(bytes),'安装包与发布源码不符 '+path);
    entries.set(path,{mode,type,sha,bytes});
  }
  return {version,tag,commit,count,entries,branch:'plugin/micro-tools-'+tag};
}

function listing(api,repo,ref){
  const tree = api(repo+'/git/trees/'+ref+':plugins/micro-tools?recursive=1');
  assert.equal(tree.truncated,false);
  return new Map(tree.tree.filter(row=>row.type!=='tree').map(row=>[row.path,row]));
}
function changes(entries,current) {
  for(const name of current.keys()) assert(entries.has(name),'市场目录存在额外文件，请先核实 '+name);
  return [...entries].filter(([name,file])=>current.get(name)?.sha!==file.sha || current.get(name)?.mode!==file.mode);
}
function checkBranch(api,sha,entries){
  assert.equal(changes(entries,listing(api,fork,sha)).length,0,'已有分支和发布文件不同，未覆盖');
  const commit = api(fork+'/git/commits/'+sha);
  assert.equal(commit.parents.length,1);
  // A retry must not propose any other plugin or repository-level edits.
  const diff = api(fork+'/compare/'+commit.parents[0].sha+'...'+sha);
  assert(diff.files.length>0 && diff.files.length<300 && diff.files.every(file=>
    file.filename.startsWith(prefix) && (!file.previous_filename || file.previous_filename.startsWith(prefix))));
  return commit.parents[0].sha;
}
function prepare(data,api=github) {
  const {version,tag,branch,entries} = data;
  const base = api(upstream+'/commits/main');
  const current = listing(api,upstream,base.sha);
  const before = JSON.parse(Buffer.from(api(upstream+'/git/blobs/'+current.get('plugin.json').sha).content,'base64')).version;
  const delta = changes(entries,current);
  if (!delta.length) return {published:true};
  assert(version.localeCompare(before,'en',{numeric:true})>0,'市场已是 '+before+'，请核对发布版本');
  assert.equal(api(fork).parent.full_name,upstream);
  const refs = api(fork+'/git/matching-refs/heads/'+branch);
  let sha = refs.find(row=>row.ref==='refs/heads/'+branch)?.object.sha;
  if(!sha) {
    const tree = delta.map(([name,{mode,type,sha,bytes}])=>{
      const item = {path:prefix+name,mode,type};
      const text = bytes.toString('utf8');
      if(bytes.length<16000 && !text.includes('\0') && Buffer.from(text).equals(bytes)) return {...item,content:text};
      const blob = api(fork+'/git/blobs',{encoding:'base64',content:bytes.toString('base64')});
      assert.equal(blob.sha,sha);
      return {...item,sha};
    });
    const root = api(fork+'/git/trees',{base_tree:base.commit.tree.sha,tree});
    sha = api(fork+'/git/commits',{message:'Update 科研小盒 '+tag,tree:root.sha,parents:[base.sha]}).sha;
    assert.equal(checkBranch(api,sha,entries),base.sha);
    const ref = 'refs/heads/'+branch;
    assert.equal(api(fork+'/git/refs',{ref,sha}).object.sha,sha);
  } else checkBranch(api,sha,entries);
  return {before,sha,branch};
}

function proposal(data,before) {
  const {tag,branch,count,commit,entries} = data;
  const sections = entries.get('CHANGELOG.md').bytes.toString().split(/^## /m).slice(1);
  const notes = [];
  for(const section of sections) {
    const version = section.split(' ')[0];
    if(version.localeCompare(before,'en',{numeric:true})<=0) break;
    const line = section.split('\n').find(line=>line.startsWith('- '));
    if(line) notes.push(line);
    if(notes.length===5) break;
  }
  return {
    head:'Asa12138:'+branch,base:'main',title:'更新 科研小盒 '+tag,
    body:['将科研小盒从 v'+before+' 更新到 '+tag+'。',notes.join('\n'),
      '仅更新 `plugins/micro-tools/`。保留纯 Preload 方式，已核对 GitHub Release 安装包的 SHA256 和 '+count+' 个运行文件与发布源码的一致性。',
      '[发布记录](https://github.com/'+source+'/releases/tag/'+tag+') · [完整更新说明](https://github.com/'+source+'/blob/'+commit+'/CHANGELOG.md)'].join('\n\n')
  };
}

function submit(version,api=github) {
  return submitPrepared(payload(version,api),api);
}

function submitPrepared(data,api) {
  const route = upstream+'/pulls';
  const lookup = () => api(route+'?state=all&base=main&head='+encodeURIComponent('Asa12138:'+data.branch))[0];
  const existing = lookup();
  if(existing) {
    assert(existing.merged_at || existing.state==='open','该版本 PR 已关闭，请核对 '+existing.html_url);
    if(!existing.merged_at) checkBranch(api,existing.head.sha,data.entries);
    return existing.html_url;
  }
  for(let page=1; ;page++) {
    const pending = api(route+'?state=open&base=main&per_page=100&page='+page);
    const other = pending.find(pr=>pr.head.repo?.full_name===fork && pr.head.ref.startsWith('plugin/micro-tools'));
    assert(!other,'已有其他版本待审，请先处理 '+other?.html_url);
    if(pending.length<100) break;
  }
  const result = prepare(data,api);
  if(result.published) return '市场已包含 '+data.tag;
  let pr;
  try { pr = api(route,proposal(data,result.before)); }
  catch(error) { pr = lookup(); if(!pr) throw error; }
  assert.equal(pr.head.sha,result.sha);
  assert(pr.state==='open'||pr.merged_at);
  return pr.html_url;
}
module.exports = {payload,changes,prepare,proposal,submit,submitPrepared};
