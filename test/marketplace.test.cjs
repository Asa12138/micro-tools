'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {submitPrepared,changes,payload} = require('../scripts/marketplace.cjs');
const {version} = require('../plugin.json');
const tag = 'v'+version;
const branch = 'plugin/micro-tools-'+tag;
const url = 'https://github.com/ZToolsCenter/ZTools-plugins/pull/1';
const upstream = 'ZToolsCenter/ZTools-plugins';
const fork = 'Asa12138/ZTools-plugins';
const entry = {path:'plugin.json',type:'blob',mode:'100644',sha:'new',bytes:Buffer.from('{}')};
const notes = {...entry,path:'CHANGELOG.md',bytes:Buffer.from('## '+version+' - 2026-12-15\n\n- Fix audio')};
const data = {tag,branch,version,count:2,commit:'source',entries:new Map([[entry.path,entry],[notes.path,notes]])};
const pr = {state:'open',html_url:url,head:{sha:'head',ref:branch,repo:{full_name:fork}}};
function fixture(opts={}) {
  let previous = opts.previous;
  const writes = [];
  const api = (route,body)=>{
    if(body) writes.push(route);
    if(route.includes('/pulls?state=all')) return previous?[previous]:[];
    if(route.includes('/pulls?state=open')) return opts.open||[];
    if(route===upstream+'/commits/main') return {sha:'base',commit:{tree:{sha:'root'}}};
    if(route.includes('trees/base:')) return {truncated:false,tree:[{...entry,sha:'old'},notes]};
    if(route.endsWith('/git/blobs/old')) return {content:Buffer.from('{"version":"0.1.0"}').toString('base64')};
    if(route===fork) return {parent:{full_name:upstream}};
    if(route.includes('matching-refs')) return opts.resume?[{ref:'refs/heads/'+branch,object:{sha:'head'}}]:[];
    if(route===fork+'/git/trees') {
      assert.equal(body.base_tree,'root');
      assert.deepEqual(body.tree.map(t=>t.path),['plugins/micro-tools/plugin.json']);
      return {sha:'tree'};
    }
    if(route===fork+'/git/commits') return {sha:'head'};
    if(route.includes('trees/head:')) return {truncated:false,tree:[entry,notes]};
    if(route.endsWith('/git/commits/head')) return {parents:[{sha:'base'}]};
    if(route.includes('/compare/')) return {files:[{filename:opts.foreign?'plugins/other/index.html':'plugins/micro-tools/plugin.json'}]};
    if(route===fork+'/git/refs') return {object:{sha:'head'}};
    if(route===upstream+'/pulls') {
      assert.equal(body.head,'Asa12138:'+branch);
      assert.equal(body.base,'main');
      assert.match(body.body,/Fix audio/);
      previous = pr;
      if(opts.timeout) throw Error('response lost');
      return pr;
    }
    throw Error('Unexpected call '+route);
  };
  return {run:()=>submitPrepared(data,api),writes};
}
test('submit once, then verify and reuse the open PR',()=>{
  const f = fixture();
  assert.equal(f.run(),url);
  assert.equal(f.run(),url);
  assert.deepEqual(f.writes,[fork+'/git/trees',fork+'/git/commits',fork+'/git/refs',upstream+'/pulls']);
});
test('resume branch, reconcile a lost PR response without posting twice',()=>{
  const f = fixture({resume:true,timeout:true});
  assert.equal(f.run(),url);
  assert.deepEqual(f.writes,[upstream+'/pulls']);
});
test('recognize merged version, block closed or competing submissions',()=>{
  const merged = fixture({previous:{...pr,state:'closed',merged_at:'today'}});
  assert.equal(merged.run(),url);
  assert.deepEqual(merged.writes,[]);
  assert.throws(fixture({previous:{...pr,state:'closed'}}).run,/已关闭/);
  assert.throws(fixture({open:[{...pr,head:{...pr.head,ref:'plugin/micro-tools-v0.1.0'}}]}).run,/其他版本/);
});
test('reject foreign files and unexpected marketplace contents',()=>{
  assert.throws(fixture({resume:true,foreign:true}).run);
  assert.throws(()=>changes(data.entries,new Map([['extra.js',{}]])),/额外文件/);
});
test('reject unpublished assets before making any writes',()=>{
  assert.throws(()=>payload(version,()=>({tag_name:tag,draft:true})));
});
