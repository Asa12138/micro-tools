/* Keep one snapshot per tab; check a small revision before each locked operation. */
const NAME='research-english-web-v1',VERSION=2,META='meta';
const clone=value=>value==null?value:structuredClone(value);
function open(){return new Promise((resolve,reject)=>{
 const q=indexedDB.open(NAME,VERSION);let blocked=false;
 q.onupgradeneeded=()=>{for(const name of ['kv',META])if(!q.result.objectStoreNames.contains(name))q.result.createObjectStore(name)};
 q.onsuccess=()=>{if(blocked)q.result.close();else resolve(q.result)};
 q.onerror=()=>reject(Error('无法打开浏览器数据库，请退出隐私模式或允许此网站存储数据'));
 q.onblocked=()=>{blocked=true;reject(Error('数据库升级被旧标签页阻止，请关闭其他科研英语页面后重试'))};
})}
module.exports=async function createStorage(){
 if(!navigator.locks)throw Error('当前浏览器缺少 Web Locks，请更新至近期 Chrome、Edge、Firefox 或 Safari 后使用');
 const database=await open();let values=new Map(),changed=new Map(),before=new Map(),queue=Promise.resolve(),revision,loaded=false,closed=false;
 function close(){closed=true;database.close();values.clear();changed.clear();before.clear()}
 database.onversionchange=close;
 const storage={
  getItem:key=>clone(values.get(key)),
  setItem(key,value){
   if(closed)throw Error('浏览器数据库已关闭，请刷新科研英语页面后重试');
   if(values.has(key)&&Object.is(values.get(key),value))return;
   const copy=clone(value);
   if(!before.has(key))before.set(key,{exists:values.has(key),value:values.get(key)});
   values.set(key,copy);changed.set(key,copy);
  }
 };
 function currentRevision(){return new Promise((resolve,reject)=>{
  const tx=database.transaction(META),q=tx.objectStore(META).get('revision');
  tx.oncomplete=()=>resolve(q.result??0);tx.onabort=tx.onerror=()=>reject(tx.error||Error('无法读取浏览器数据版本'));
 })}
 function read(){return new Promise((resolve,reject)=>{
  const tx=database.transaction(['kv',META]),store=tx.objectStore('kv'),keys=store.getAllKeys(),all=store.getAll(),version=tx.objectStore(META).get('revision');
  tx.oncomplete=()=>{values=new Map(keys.result.map((key,index)=>[key,all.result[index]]));revision=version.result??0;loaded=true;changed.clear();before.clear();resolve()};
  tx.onabort=tx.onerror=()=>reject(tx.error||Error('无法读取浏览器学习数据'));
 })}
 async function refresh(){if(closed)throw Error('浏览器数据库已关闭，请刷新科研英语页面后重试');if(!loaded||await currentRevision()!==revision)await read()}
 function rollback(){for(const [key,old]of before)if(old.exists)values.set(key,old.value);else values.delete(key);changed.clear();before.clear()}
 async function commit(){
  if(!changed.size)return;
  const next=revision+1;
  await new Promise((resolve,reject)=>{
   const tx=database.transaction(['kv',META],'readwrite'),store=tx.objectStore('kv');
   tx.oncomplete=resolve;
   tx.onabort=tx.onerror=()=>reject(Error('保存失败：浏览器存储空间不足或访问被阻止；本次改动未写入，请先导出备份'));
   try{for(const [key,value]of changed)store.put(value,key);tx.objectStore(META).put(next,'revision')}catch(error){tx.abort();reject(error)}
  });
  revision=next;changed.clear();before.clear();
 }
 function run(operation){
  const work=queue.then(()=>navigator.locks.request(NAME,async()=>{
   await refresh();
   try{const result=clone(await operation());await commit();return result}catch(error){rollback();throw error}
  }));
  queue=work.catch(()=>{});return work;
 }
 await run(()=>{});
 return {storage,run,
  export:()=>run(()=>Object.fromEntries([...values].filter(([key])=>!key.startsWith('web-ai')&&!key.startsWith('web-translation')&&!key.includes('cache')&&!key.includes('community')))),
  restore:input=>run(()=>{for(const [key,value]of Object.entries(input))storage.setItem(key,value)}),
  snapshot:()=>new Map([...values].map(([key,value])=>[key,clone(value)])),close
 };
};
