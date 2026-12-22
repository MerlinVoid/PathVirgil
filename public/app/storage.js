let opened;
const connState=new WeakMap();
function closeIfIdle(d){const s=connState.get(d);if(!s||!s.closePending||s.activeTx>0)return;s.closePending=false;try{d.close();}catch{}}
function beginTx(d){const s=connState.get(d);if(s)s.activeTx++;let settled=false;return fn=>()=>{if(settled)return;settled=true;if(s)s.activeTx=Math.max(0,s.activeTx-1);closeIfIdle(d);fn();};}
export function database(){
 if(!opened){
  if(!globalThis.indexedDB)return Promise.reject(new Error('Storage unavailable'));
  let r;
  try{r=indexedDB.open('harbor-offline',1);}catch(e){return Promise.reject(e);}
  const openPromise=new Promise((resolve,reject)=>{
   const clear=()=>{if(opened===openPromise)opened=undefined;};
   r.onupgradeneeded=()=>{const d=r.result;if(!d.objectStoreNames.contains('kv'))d.createObjectStore('kv');if(!d.objectStoreNames.contains('outbox'))d.createObjectStore('outbox',{keyPath:'clientId'});};
   r.onsuccess=()=>{
    const d=r.result;
    const s={activeTx:0,closePending:false};
    connState.set(d,s);
    d.onversionchange=()=>{s.closePending=true;clear();if(s.activeTx===0)closeIfIdle(d);};
    d.onclose=()=>{s.closePending=false;clear();};
    resolve(d);
   };
   r.onerror=()=>{clear();reject(r.error||new Error('Storage open failed'));};
   r.onblocked=()=>{try{console.warn('IndexedDB open blocked by another tab; waiting for release');}catch{}};
  });
  opened=openPromise;
 }
 return opened;
}
export async function transact(store,mode,fn){const d=await database();return new Promise((resolve,reject)=>{const tx=d.transaction(store,mode),req=fn(tx.objectStore(store));let result;req.onsuccess=()=>{result=req.result;};const done=beginTx(d);tx.oncomplete=done(()=>resolve(result));tx.onerror=done(()=>reject(tx.error));tx.onabort=done(()=>reject(tx.error||new Error('Storage write failed')));});}
export const get=(key)=>transact('kv','readonly',s=>s.get(key));
export const put=(key,value)=>transact('kv','readwrite',s=>s.put(value,key));
export const allReports=()=>transact('outbox','readonly',s=>s.getAll());
export const saveReport=(value)=>transact('outbox','readwrite',s=>s.put(value));
export async function updateReportIfExists(clientId,updater){const d=await database();return new Promise((resolve,reject)=>{let updated=false,value;const tx=d.transaction('outbox','readwrite'),store=tx.objectStore('outbox'),getReq=store.get(clientId);getReq.onsuccess=()=>{const existing=getReq.result;if(!existing)return;const next=updater({...existing});if(next==null)return;value=next;updated=true;store.put(next);};const done=beginTx(d);tx.oncomplete=done(()=>resolve({updated,value}));tx.onerror=done(()=>reject(tx.error));tx.onabort=done(()=>reject(tx.error||new Error('Storage write failed')));});}
export const deleteReport=(id)=>transact('outbox','readwrite',s=>s.delete(id));
export async function proveStorage(){const token=crypto.randomUUID();await put('storage-probe',token);if(await get('storage-probe')!==token)throw new Error('Storage verification failed');return true;}
export function token(){const a=new Uint8Array(32);crypto.getRandomValues(a);return Array.from(a,v=>v.toString(16).padStart(2,'0')).join('');}
export function escapeHTML(value){return String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
