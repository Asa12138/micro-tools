'use strict';
const assert=require('node:assert/strict');
const create=require('../features/english/english-service');
const desktopStorage=require('../features/english/english-desktop-storage');
const values=new Map();
let reject=false;
const storage=desktopStorage({dbStorage:{
 getItem:key=>structuredClone(values.get(key)),
 setItem(key,value){
  if(reject)return {error:'test disk full'};
  values.set(key,structuredClone(value));
 }
}});
const api=create(storage),other=create(storage),id=api.list()[0].id;
const initial={index:0,mode:'dictation',seconds:120,results:{
 0:{favorite:true,notes:'existing note',modes:{study:{draft:{typed:['old']}}}},
 1:{notes:'before concurrent edit',modes:{}}
}};
api.saveProgress(id,initial);
const patch={index:0,mode:'typing',seconds:125,results:{
 0:{favorite:true,notes:'existing note',modes:{typing:{complete:true,attempts:2,errors:1,draft:{typed:['updated']}}}}
}};
const later=other.progress(id);
later.results[1].notes='edited in a second session';later.seconds=130;
other.saveProgress(id,later);
reject=true;
assert.throws(()=>api.saveProgress(id,patch,true),/disk full/);
assert.deepEqual(api.progress(id),later);
reject=false;
api.saveProgress(id,patch,true);api.saveProgress(id,patch,true);
const read=other.progress(id);
assert.equal(read.results[0].modes.typing.attempts,2);
assert.deepEqual(read.results[0].modes.typing.draft.typed,['updated']);
assert.equal(read.results[0].favorite,true);assert.equal(read.seconds,130);
assert.deepEqual(read.results[1],later.results[1]);
api.saveProgress(id,{index:1,mode:'speaking',seconds:133,results:{}},true);
assert.deepEqual(api.progress(id).results,read.results);
api.saveProgress(id,{results:{}});
assert.deepEqual(api.progress(id).results,{},'full replacement is still available to backup and import callers');
console.log('PASS per-sentence patches, concurrent rows, old progress, explicit replacement and rejected native writes.');
