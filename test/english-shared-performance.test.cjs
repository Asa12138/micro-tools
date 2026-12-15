'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const create=require('../features/english/english-service');
const createActivity=require('../features/english/english-activity');
function memory(){const values=new Map(),writes=[];return {values,writes,getItem:k=>values.get(k),setItem(k,v){writes.push(k);values.set(k,structuredClone(v))}}}

// Read-only calls must keep their inputs intact and return detached public data.
const store=memory(),api=create(store,{activityStorage:store});
const actual=JSON.parse(fs.readFileSync(path.join(__dirname,'../materials/english/source/courses/bioinformatics-workflow.json'),'utf8'));
const saved=api.save(actual),courseKey='research-english-library-v1';
const before=JSON.stringify(store.values.get(courseKey));
const listed=api.list().find(c=>c.id===saved.id),fetched=api.get(saved.id);
listed.title='local list edit';if(listed.source)listed.source.title='local source edit';if(listed.tags)listed.tags.push('local tag');
fetched.sentences[0].en='local sentence edit';
assert.equal(JSON.stringify(store.values.get(courseKey)),before);
const changed=structuredClone(store.values.get(courseKey));changed.find(c=>c.id===saved.id).title='Changed in another context';store.setItem(courseKey,changed);
assert.equal(api.get(saved.id).title,'Changed in another context');
assert.equal(api.list().find(c=>c.id===saved.id).title,'Changed in another context');

const book=api.wordbooks('import',{title:'Isolation check',rows:[['cell','细胞'],['soil','土壤']],preview:false});
const original=api.wordbooks('get',{id:book.id}),bookKey='english-wordbooks-v1';
const bookBefore=JSON.stringify(store.values.get(bookKey));
api.wordbooks();original.words[0].term='local edit';
assert.equal(JSON.stringify(store.values.get(bookKey)),bookBefore,'public book lookup cannot mutate storage');
assert.equal(store.values.get(bookKey)[0].kind,undefined,'derived metadata is not written into shared storage');
const fresh=api.wordbooks('get',{id:book.id});
api.wordbooks('progress',{id:book.id,value:{completed:[fresh.words[0].id],seconds:2}});
api.wordbooks('studied',{id:book.id,wordId:fresh.words[1].id});
api.wordbooks('trash',{id:book.id});
assert.deepEqual(api.wordbooks('learned'),['cell'],'historical counts retain trashed typing progress and exclude card-only practice');
assert.equal(api.activity().totalWords,1);
const added=structuredClone(store.values.get(bookKey));added[0].words.push({id:'water-id',term:'water',meaning:'水',mastered:false});store.setItem(bookKey,added);
api.wordbooks('progress',{id:book.id,value:{completed:['water-id'],seconds:3}});
assert.deepEqual(new Set(api.wordbooks('learned')),new Set(['cell','water']),'external book changes are read on every operation');
const detached=api.wordbooks('progress',{id:book.id});detached.completed.length=0;
assert.equal(api.wordbooks('progress',{id:book.id}).completed.length,2);

// Summary is read-only after the one-time legacy/default migration. Replayed
// cumulative records still deduplicate, including learned sentence/word hashes.
let date=new Date(2026,10,10,12),activity=createActivity({storage:store,now:()=>date});
activity();store.writes.length=0;activity();activity();
assert.deepEqual(store.writes,[]);
const input={session:'shared-perf',totals:{'2026-11-10':7},sentences:{'2026-11-10':['english-starter-methods:0']},words:{'2026-11-10':['Cell']}};
activity('record',input);store.writes.length=0;activity('record',input);activity();
assert.deepEqual(store.writes,[],'a replay cannot cause a redundant attendance write');
const update=structuredClone(store.values.get('english-activity-v1'));update.days['2026-11-10'].sessions.external=3;store.setItem('english-activity-v1',update);
assert.equal(activity().todaySeconds,10,'external attendance changes remain visible without stale caches');
const snapshot=JSON.stringify(store.values.get('english-activity-v1'));
assert.throws(()=>activity('record',{session:'rejected',totals:{'2026-11-10':2},words:{'2026-11-10':['']}}));
assert.equal(JSON.stringify(store.values.get('english-activity-v1')),snapshot,'a validation error does not leak partial changes');

// No-op summaries and progress reads never add writes as the UI polls them.
api.achievements();store.writes.length=0;api.activity();api.achievements();api.wordbooks();api.wordbooks('progress',{id:book.id});
assert.deepEqual(store.writes,[]);
console.log('PASS shared performance invariants: selected-value isolation, fresh external updates, historical typing counts, read-only summaries, idempotent records and atomic validation.');
