import {test} from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import vm from 'node:vm';import 'fake-indexeddb/auto';
import {put,get,saveReport,updateReportIfExists,allReports,proveStorage,deleteReport,escapeHTML} from '../public/app/storage.js';
import {MESSAGES,GUIDES,LANGUAGES,t,steps} from '../public/app/i18n.js';
test('IndexedDB round-trips offline data and photo-bearing queue',async()=>{await proveStorage();await put('lang','ta');assert.equal(await get('lang'),'ta');const r={clientId:'offline-fixture',receipt:'secret',photo:new Blob(['photo'],{type:'image/png'}),status:'pending'};await saveReport(r);let rows=await allReports();assert.equal(rows[0].clientId,r.clientId);assert.equal(rows[0].photo.size,5);await deleteReport(r.clientId);assert.equal((await allReports()).length,0);});
test('updateReportIfExists atomically prevents resurrection on concurrent delete',async()=>{
 const ackId='race-ack',failId='race-fail',keepId='race-keep';
 for(const id of [ackId,failId,keepId])await saveReport({clientId:id,receipt:'d'.repeat(64),status:'pending',attempts:0});
 // Simulate delete and upload-success update racing back-to-back on the same IndexedDB store
 const [delAck,updAck]=await Promise.all([
  deleteReport(ackId),
  updateReportIfExists(ackId,cur=>({...cur,serverId:'srv-1',status:'pending'}))
 ]);
 assert.equal(updAck.updated,false,'deleted record must not be resurrected by ack update');
 // Simulate upload-failure update queued behind delete
 const [,updFail]=await Promise.all([
  deleteReport(failId),
  updateReportIfExists(failId,cur=>({...cur,error:'502 Bad Gateway',attempts:1}))
 ]);
 assert.equal(updFail.updated,false,'deleted record must not be resurrected by failure update');
 // Verify non-deleted record updates cleanly while preserving clientId and receipt
 const updKeep=await updateReportIfExists(keepId,cur=>({...cur,serverId:'srv-keep',error:null}));
 assert.equal(updKeep.updated,true);
 // Verify update-then-delete ordering also never leaves a resurrected record
 await Promise.all([
  updateReportIfExists(keepId,cur=>({...cur,status:'reviewed'})),
  deleteReport(keepId)
 ]);
 const remaining=await allReports();
 for(const id of [ackId,failId,keepId])assert.equal(remaining.find(x=>x.clientId===id),undefined,`${id} must remain deleted`);
 // Also verify non-missing update preserves clientId & receipt verbatim
 await saveReport({clientId:'race-preserve',receipt:'e'.repeat(64),status:'pending',attempts:0});
 const res=await updateReportIfExists('race-preserve',cur=>({...cur,attempts:2,error:'Temporary failure'}));
 assert.equal(res.updated,true);
 assert.equal(res.value.clientId,'race-preserve');
 assert.equal(res.value.receipt,'e'.repeat(64));
 assert.equal(res.value.attempts,2);
 await deleteReport('race-preserve');
});
test('all interface and precaution messages have four nonempty translations',()=>{for(const [k,v] of Object.entries(MESSAGES)){assert.equal(v.length,4,k);v.forEach(s=>assert.ok(typeof s==='string'&&s.length,k));}for(const [k,group] of Object.entries(GUIDES))for(const v of group){assert.equal(v.length,4,k);v.forEach(s=>assert.ok(s.length));}assert.notEqual(t('emergency','ta'),t('emergency','en'));assert.ok(steps('bridge','hi').length);assert.equal(escapeHTML('<img onerror="x">'),'&lt;img onerror=&quot;x&quot;&gt;');});
test('pilot places data keeps valid metadata and excludes mismatched Suradeep Hospital source',async()=>{
 const places=JSON.parse(await readFile('public/app/data/places.json','utf8'));
 assert.ok(Array.isArray(places)&&places.length>0);
 for(const place of places){
  assert.ok(place.id&&place.name);
  assert.ok(Number.isFinite(place.lat)&&Number.isFinite(place.lon));
  assert.match(String(place.sourceUrl||''),/^https:\/\//,place.id);
  if(place.addressSource!=null)assert.match(String(place.addressSource),/^https:\/\//,place.id);
 }
 const suradeep=places.find(p=>p.id==='osm-2334799039');
 assert.ok(suradeep,'Suradeep Hospital entry missing');
 assert.equal(suradeep.name,'Suradeep Hospital');
 assert.equal(suradeep.sourceUrl,'https://www.openstreetmap.org/node/2334799039');
 assert.match(String(suradeep.address||''),/Mamallapuram/i);
 assert.doesNotMatch(String(suradeep.addressSource||''),/serene-life-hospital-porur/i);
});
test('retry classification parses Retry-After, flags permanent 4xx and bounds exponential backoff',async()=>{
 const appJs=await readFile('public/app/app.js','utf8');
 const helpers=appJs.match(/^class ApiError[\s\S]*?^function retryDelayMs[^\r\n]+/m)?.[0];
 assert.ok(helpers,'retry helpers missing from app.js');
 const sandbox={Date,Set,Math,Number,String,Error,RegExp};
 vm.createContext(sandbox);
 vm.runInContext(helpers+'\nglobalThis.H={ApiError,parseRetryAfter,isPermanentApiError,retryDelayMs};',sandbox);
 const {ApiError,parseRetryAfter,isPermanentApiError,retryDelayMs}=sandbox.H;
 // Numeric seconds Retry-After
 assert.equal(parseRetryAfter('45',1000),45000);
 // Capped at 1 hour
 assert.equal(parseRetryAfter('99999',1000),3600000);
 // HTTP-date Retry-After
 const now=Date.parse('2026-12-22T12:00:00Z');
 assert.equal(parseRetryAfter('Tue, 22 Dec 2026 12:02:00 GMT',now),120000);
 assert.equal(parseRetryAfter('invalid-value',now),null);
 // Permanent vs transient classification
 for(const status of [400,401,403,404,413,415,422]){
  assert.equal(isPermanentApiError(new ApiError('bad',{status})),true,`HTTP ${status} should be permanent`);
 }
 for(const status of [0,429,500,502,503,504]){
  assert.equal(isPermanentApiError(new ApiError('retry',{status})),false,`HTTP ${status} should be transient`);
 }
 // Exponential backoff bounded at 15 minutes
 assert.equal(retryDelayMs(1),30000);
 assert.equal(retryDelayMs(2),60000);
 assert.equal(retryDelayMs(3),120000);
 assert.equal(retryDelayMs(10),15*60000);
 // 429 Retry-After overrides default backoff
 assert.equal(retryDelayMs(1,90000),90000);
});
test('service worker update lifecycle avoids first-visit toast, reload loops and data loss',async()=>{
 const appJs=await readFile('public/app/app.js','utf8');
 assert.doesNotMatch(appJs,/location\.reload\s*\(/,'SW update must never force a reload');
 assert.match(appJs,/async function boot\(\)\{attachSWUpdateListener\(\);/,'listener must attach synchronously at boot start');
 const checkOfflineLine=appJs.match(/^async function checkOffline\([^\r\n]+/m)?.[0];
 assert.ok(checkOfflineLine,'checkOffline missing');
 assert.doesNotMatch(checkOfflineLine,/attachSWUpdateListener\(\)/,'checkOffline must not re-attach listener');
 const decl=appJs.match(/^function attachSWUpdateListener\(\)\{[^\r\n]+\}/m)?.[0];
 assert.ok(decl,'attachSWUpdateListener missing');
 function makeHarness(initialController){
  const listeners=new Map(),toasts=[];
  const sw={controller:initialController,addEventListener:(k,fn)=>{if(!listeners.has(k))listeners.set(k,[]);listeners.get(k).push(fn);}};
  const sandbox={
   swListenerAttached:false,hadSWController:false,swUpdateNotified:false,
   navigator:{serviceWorker:sw},
   toast:msg=>toasts.push(msg),
  };
  vm.createContext(sandbox);
  vm.runInContext(decl+'\nattachSWUpdateListener();attachSWUpdateListener();',sandbox);
  const emit=(name,...rest)=>{if(rest.length)sw.controller=rest[0];(listeners.get(name)||[]).forEach(fn=>fn());};
  return {listeners,toasts,emit};
 }
 // First visit: controller is null initially; null controllerchange and initial claim must NOT notify.
 const firstVisit=makeHarness(null);
 assert.equal((firstVisit.listeners.get('controllerchange')||[]).length,1,'listener should attach only once');
 firstVisit.emit('controllerchange',null);
 assert.equal(firstVisit.toasts.length,0,'null controllerchange must not show update toast');
 firstVisit.emit('controllerchange',{id:'v1'});
 assert.equal(firstVisit.toasts.length,0,'first visit claim must not show update toast');
 firstVisit.emit('controllerchange',{id:'v2'});
 assert.equal(firstVisit.toasts.length,1,'subsequent update after first claim should notify');
 firstVisit.emit('controllerchange',{id:'v3'});
 assert.equal(firstVisit.toasts.length,1,'duplicate controllerchange must not spam toast');
 // Normal repeat visit: existing controller; null controllerchange (unregister) stays silent.
 const repeatVisit=makeHarness({id:'v1'});
 assert.equal(repeatVisit.toasts.length,0,'repeat visit without update stays silent');
 repeatVisit.emit('controllerchange',null);
 assert.equal(repeatVisit.toasts.length,0,'controller becoming null must not trigger update toast');
 // Genuine update on active session: notifies once with exact honest message.
 repeatVisit.emit('controllerchange',{id:'v2'});
 assert.equal(repeatVisit.toasts.length,1);
 assert.equal(repeatVisit.toasts[0],'A new version of PathVirgil is ready. Finish any unsaved form first, then refresh when convenient.');
 repeatVisit.emit('controllerchange',{id:'v3'});
 assert.equal(repeatVisit.toasts.length,1);
});
test('storage database handles blocked open, error retry and per-connection versionchange',async()=>{
 const storageSrc=await readFile('public/app/storage.js','utf8');
 const makeDb=()=>{
  const db={
   closed:false,txCallbacks:null,
   objectStoreNames:{contains:()=>true},
   onversionchange:null,onclose:null,
   close(){db.closed=true;},
   transaction(){
    const tx={
     objectStore:()=>({get:()=>{const req={};queueMicrotask(()=>req.onsuccess?.());return req;}}),
     oncomplete:null,onerror:null,onabort:null
    };
    db.txCallbacks=tx;
    return tx;
   }
  };
  return db;
 };
 const requests=[],dbs=[],warnings=[];
 const fakeIDB={
  open(name,version){
   assert.equal(name,'harbor-offline');
   assert.equal(version,1);
   const db=makeDb();
   dbs.push(db);
   const req={result:db,error:null,onupgradeneeded:null,onsuccess:null,onerror:null,onblocked:null};
   requests.push(req);
   return req;
  }
 };
 const sandbox={indexedDB:fakeIDB,Promise,WeakMap,Error,Math,console:{warn:m=>warnings.push(m)},globalThis:null};
 sandbox.globalThis=sandbox;
 vm.createContext(sandbox);
 const executable=storageSrc.replace(/^export\s+/gm,'');
 vm.runInContext(executable+'\nglobalThis.S={database,transact};',sandbox);
 // 1. onerror clears cached rejected promise so next call retries.
 const firstP=sandbox.S.database();
 assert.equal(requests.length,1);
 requests[0].error=new Error('Transient open failure');
 requests[0].onerror();
 await assert.rejects(()=>firstP,/Transient open failure/);
 // 2. onblocked keeps the single pending promise; multiple callers share one open request.
 const blockedA=sandbox.S.database();
 const blockedB=sandbox.S.database();
 assert.equal(blockedA,blockedB,'concurrent callers must share the same pending open promise');
 assert.equal(requests.length,2,'onblocked must not trigger a duplicate open request');
 requests[1].onblocked();
 assert.equal(warnings.length,1,'onblocked should log a warning');
 const blockedC=sandbox.S.database();
 assert.equal(blockedC,blockedA,'caller after onblocked must still share the pending promise');
 assert.equal(requests.length,2,'caller after onblocked must not start a second open request');
 // Eventual success resolves every waiting caller with the same connection.
 requests[1].onsuccess();
 const [db1,db1b,db1c]=await Promise.all([blockedA,blockedB,blockedC]);
 assert.equal(db1,dbs[1]);
 assert.equal(db1b,db1);
 assert.equal(db1c,db1);
 // 3. versionchange during an active tx marks old connection closing and immediately stops returning it.
 const tx1Promise=sandbox.S.transact('kv','readonly',s=>s.get('x'));
 while(!db1.txCallbacks)await new Promise(r=>queueMicrotask(r));
 db1.onversionchange();
 assert.equal(db1.closed,false,'must NOT close old DB while its transaction is active');
 // 4. A new connection opens cleanly while old connection finishes its active transaction.
 const db2Promise=sandbox.S.database();
 assert.equal(requests.length,3,'versionchange must clear opened so a new connection can open');
 requests[2].onsuccess();
 const db2=await db2Promise;
 assert.notEqual(db2,db1);
 assert.equal(db2,dbs[2]);
 // 5. Old connection closing after tx finishes does NOT close or clear the new connection.
 db1.txCallbacks.oncomplete();
 await tx1Promise;
 assert.equal(db1.closed,true,'old DB should close once its active transaction completes');
 assert.equal(db2.closed,false,'old DB close must NOT close the new connection');
 db1.onclose();
 assert.equal(await sandbox.S.database(),db2,'old DB onclose must NOT clear the new connection reference');
 assert.equal(requests.length,3,'new connection reference must remain active');
 // 6. Missing indexedDB fails cleanly without caching a rejected promise.
 sandbox.indexedDB=undefined;
 db2.onversionchange();
 assert.equal(db2.closed,true,'idle connection closes immediately on versionchange');
 await assert.rejects(()=>sandbox.S.database(),/Storage unavailable/);
 sandbox.indexedDB=fakeIDB;
 const db3Promise=sandbox.S.database();
 assert.equal(requests.length,4,'retry after unavailable indexedDB must open cleanly');
 requests[3].onsuccess();
 assert.equal(await db3Promise,dbs[3]);
});
test('service worker proves cache coverage, recovers missing asset and never intercepts API',async()=>{const listeners={},stores=new Map();let online=true;const caches={open:async key=>{if(!stores.has(key))stores.set(key,new Map());const m=stores.get(key);return {match:async p=>m.get(p)?.clone?.()||m.get(p),put:async(p,r)=>m.set(p,r)};},keys:async()=>[...stores.keys()],delete:async k=>stores.delete(k)};
const sandbox={URL,Response,Headers,Request:class{constructor(path){this.url=path;}},Promise,caches,fetch:async()=>{if(!online)throw new Error('offline');const r=new Response('asset',{headers:{'Content-Encoding':'gzip','Content-Length':'999'}});Object.defineProperty(r,'redirected',{value:true});return r;},self:{location:{origin:'https://test.local'},addEventListener:(k,fn)=>listeners[k]=fn,skipWaiting:async()=>{},clients:{claim:async()=>{}}}};
vm.createContext(sandbox);vm.runInContext(await readFile('public/sw.js','utf8'),sandbox);let promise;listeners.install({waitUntil:p=>promise=p});await promise;let result;listeners.message({data:{type:'CHECK'},ports:[{postMessage:r=>result=r}],waitUntil:p=>promise=p});await promise;assert.equal(result.ready,true);const cache=[...stores.values()][0];cache.delete('/app/i18n.js');listeners.message({data:{type:'CHECK'},ports:[{postMessage:r=>result=r}],waitUntil:p=>promise=p});await promise;assert.equal(result.ready,false);assert.ok(result.missing.includes('/app/i18n.js'));listeners.message({data:{type:'SAVE'},ports:[{postMessage:r=>result=r}],waitUntil:p=>promise=p});await promise;assert.equal(result.ready,true);online=false;for(const navPath of ['/','/app','/app/','/app/index.html']){listeners.fetch({request:{url:'https://test.local'+navPath,method:'GET',mode:'navigate'},respondWith:p=>promise=p});const offlineResponse=await promise;assert.equal(offlineResponse.status,200,navPath);assert.equal(offlineResponse.redirected,false,navPath);assert.equal(offlineResponse.headers.get('content-encoding'),null,navPath);assert.equal(await offlineResponse.text(),'asset',navPath);}let unrelatedHandled=false;listeners.fetch({request:{url:'https://test.local/app-other',method:'GET',mode:'navigate'},respondWith:()=>unrelatedHandled=true});assert.equal(unrelatedHandled,false);let handled=false;listeners.fetch({request:{url:'https://test.local/api/reports',method:'GET'},respondWith:()=>handled=true});assert.equal(handled,false);});
