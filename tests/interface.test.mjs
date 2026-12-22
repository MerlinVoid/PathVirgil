import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {Window} from 'happy-dom';
import 'fake-indexeddb/auto';
import {readFile} from 'node:fs/promises';
import {get,put,allReports,saveReport,deleteReport} from '../public/app/storage.js';
const win=new Window({url:'https://harbor.test/app/index.html'});
win.document.write(await readFile('public/app/index.html','utf8'));
for(const k of ['window','document','location','navigator','FormData','requestAnimationFrame'])Object.defineProperty(globalThis,k,{value:k==='window'?win:win[k],configurable:true,writable:true});
const interval=globalThis.setInterval;globalThis.setInterval=(...v)=>{const id=interval(...v);id.unref?.();return id;};
let mockOnline=false;
Object.defineProperty(win.navigator,'onLine',{get:()=>mockOnline,configurable:true});
globalThis.fetch=async url=>{if(String(url).includes('data/'))return new Response(await readFile('public/app/'+String(url).replace('./','')));throw new Error('Offline test');};
await import('../public/app/app.js');
const settle=()=>new Promise(r=>setTimeout(r,60));
const click=selector=>{const el=document.querySelector(selector);assert.ok(el,selector);el.click();return el;};
async function route(page){location.hash=page;await settle();}
after(()=>{win.happyDOM.abort();win.close();});
test('offline interface renders, translates and opens essential guidance',async()=>{await settle();assert.match(document.body.textContent,/PathVirgil/);const lang=document.querySelector('#language');lang.value='ta';lang.dispatchEvent(new win.Event('change',{bubbles:true}));await settle();assert.equal(document.documentElement.lang,'ta');click('[data-action="guide:flood"]');assert.match(document.querySelector('#modal').textContent,/வெள்ளநீரில்/);click('[data-action="close"]');assert.equal(await get('lang'),'ta');});
test('offline report stays queued until an actual server acknowledgement',async()=>{await route('report');const f=document.querySelector('#report-form');f.elements.landmark.value='Offline test bridge';f.elements.description.value='Simulated broken approach in an offline queue test.';click('[data-action="approximate-report-location"]');f.dispatchEvent(new win.Event('submit',{bubbles:true,cancelable:true}));await settle();const reports=await allReports();assert.equal(reports.length,1);assert.equal(reports[0].serverId,undefined);assert.equal(reports[0].status,'pending');assert.equal(location.hash,'#community');});
test('simulation decisions remain separate from live public reports',async()=>{click('[data-action="demo"]');await settle();await route('review');const f=document.querySelector('.review-form');assert.ok(f);f.elements.status.value='reviewed';f.elements.note.value='Training: checked local authority confirmation fixture.';f.elements.independentEvidence.checked=true;f.dispatchEvent(new win.Event('submit',{bubbles:true,cancelable:true}));await settle();const s=await get('scenario');assert.equal(s.reports[0].status,'reviewed');click('[data-action="live"]');await settle();await route('community');assert.doesNotMatch(document.querySelector('main').textContent,/Practice bridge/);});
test('offline hotel card saves and stays available without network',async()=>{await route('offline');const f=document.querySelector('#hotel-form');f.elements.name.value='Test hotel';f.elements.address.value='Test address';f.dispatchEvent(new win.Event('submit',{bubbles:true,cancelable:true}));await settle();assert.equal((await get('hotel')).name,'Test hotel');click('[data-action="help-card"]');assert.match(document.querySelector('#modal').textContent,/Test hotel/);});

test('new reporting form omits coordinate widgets, requires explicit location',async()=>{await route('report');const f=document.querySelector('#report-form');assert.equal(f.querySelector('#lat').type,'hidden');assert.equal(f.querySelector('#lon').type,'hidden');assert.ok(f.querySelector('[data-action="form-locate"]'));assert.ok(f.querySelector('[data-action="approximate-report-location"]'));assert.ok([...f.elements.category.options].some(o=>o.value==='other'));});

test('mobile shell exposes emergency 112 bar, help card action, bottom nav links and settings/review navigation',async()=>{
 await route('home');
 const emergencyBar=document.querySelector('.mobile-emergency');
 assert.ok(emergencyBar,'mobile emergency bar missing');
 const callBtn=emergencyBar.querySelector('a[href="tel:112"]');
 assert.ok(callBtn,'Call 112 link missing');
 assert.match(callBtn.textContent,/112/);
 const helpBtn=emergencyBar.querySelector('[data-action="help-card"]');
 assert.ok(helpBtn,'Help card button missing');
 helpBtn.click();await settle();
 assert.match(document.querySelector('#modal').textContent,/112/);
 click('[data-action="close"]');
 const utilityLinks=[...document.querySelectorAll('.mobile-utility-links a')].map(a=>a.getAttribute('href'));
 assert.deepEqual(utilityLinks,['#settings','#review']);
 const primaryLinks=[...document.querySelectorAll('nav.nav a')].map(a=>a.getAttribute('href'));
 assert.deepEqual(primaryLinks,['#home','#weather','#nearby','#community','#offline']);
 assert.equal(document.querySelector('nav.nav a[href="#home"]').getAttribute('aria-current'),'page');
 await route('settings');
 assert.equal(document.querySelector('.mobile-utility-links a[href="#settings"]').getAttribute('aria-current'),'page');
 await route('review');
 assert.equal(document.querySelector('.mobile-utility-links a[href="#review"]').getAttribute('aria-current'),'page');
 await route('offline');
 assert.doesNotMatch(document.querySelector('main').textContent,/Android APK update pending build/i);
 const css=await readFile('public/app/style.css','utf8');
 assert.match(css,/\.mobile-utility-links,\.mobile-emergency\{display:none\}/);
 assert.match(css,/@media\(max-width:900px\)\{[\s\S]*\.nav\{position:fixed;left:0;right:0;bottom:0;/);
 assert.match(css,/env\(safe-area-inset-bottom/);
 assert.match(css,/env\(safe-area-inset-top/);
 assert.match(css,/\.content\{padding-bottom:calc\(92px \+ env\(safe-area-inset-bottom|padding-bottom:calc\(104px \+ env\(safe-area-inset-bottom/);
 assert.match(css,/#toast\{bottom:calc\((?:74|88)px \+ env\(safe-area-inset-bottom/);
});

test('mobile polish removes duplicate nearby locate button, repeated offline subtitle and keeps single-column forms',async()=>{
 await route('nearby');
 assert.equal(document.querySelectorAll('main [data-action="locate"]').length,0);
 assert.equal(document.querySelectorAll('.topbar [data-action="locate"]').length,1);
 await route('offline');
 assert.equal(document.querySelectorAll('.kit-main p').length,1);
 const css=await readFile('public/app/style.css','utf8');
 assert.match(css,/\.form-grid\{grid-template-columns:minmax\(0,1fr\)/);
 assert.match(css,/input\[type=datetime-local\]\{display:block;width:100%;min-width:0;max-width:100%\}/);
 assert.match(css,/\.page-head\{flex-direction:column;align-items:flex-start/);
 assert.match(css,/#toast\{bottom:calc\(88px \+ env\(safe-area-inset-bottom/);
});

test('offline GPS attaches coordinates without network calls and reports permission/timeout errors',async()=>{
 let fetchCount=0;
 const origFetch=globalThis.fetch;
 globalThis.fetch=async()=>{fetchCount++;throw new Error('Must not call network offline');};
 const origGeo=win.navigator.geolocation;
 try{
  await route('report');
  const langSel=document.querySelector('#language');langSel.value='en';langSel.dispatchEvent(new win.Event('change',{bubbles:true}));await settle();
  await route('report');
  let mode='ok';
  Object.defineProperty(win.navigator,'geolocation',{configurable:true,value:{
   getCurrentPosition(success,error){
    if(mode==='ok')success({coords:{latitude:12.6311,longitude:80.1982,accuracy:18}});
    else if(mode==='denied')error({code:1,message:'User denied'});
    else error({code:3,message:'Timeout'});
   }
  }});
  click('[data-action="form-locate"]');await settle();
  assert.equal(fetchCount,0,'offline GPS must not trigger network requests');
  assert.equal(document.querySelector('#lat').value,'12.6311');
  assert.equal(document.querySelector('#lon').value,'80.1982');
  assert.match(document.querySelector('#report-location-status').textContent,/GPS location attached offline/i);
  assert.match(document.querySelector('#toast').textContent,/offline/i);
  mode='denied';click('[data-action="form-locate"]');await settle();
  assert.match(document.querySelector('#toast').textContent,/location|permission|Mamallapuram/i);
  mode='timeout';click('[data-action="form-locate"]');await settle();
  assert.match(document.querySelector('#toast').textContent,/timed out/i);
 }finally{
  globalThis.fetch=origFetch;
  Object.defineProperty(win.navigator,'geolocation',{configurable:true,value:origGeo});
 }
});

test('sync handles non-JSON/502/400/429 responses, preserves clientId+receipt and never resurrects deleted in-flight reports',async()=>{
 // Clear any prior outbox items from earlier tests
 for(const r of await allReports())await deleteReport(r.clientId);
 const origFetch=globalThis.fetch;
 mockOnline=true;
 const makeQueued=(id)=>({clientId:id,receipt:'c'.repeat(64),category:'flood',description:'Offline queued test report for sync check.',landmark:'Test road',lat:12.62,lon:80.19,observedAt:new Date().toISOString(),createdAt:new Date().toISOString(),status:'pending',demo:false,photo:null});
 try{
  const permId=crypto.randomUUID(),transId=crypto.randomUUID(),rateId=crypto.randomUUID(),delId=crypto.randomUUID();
  await saveReport(makeQueued(permId));
  await saveReport(makeQueued(transId));
  await saveReport(makeQueued(rateId));
  await saveReport(makeQueued(delId));

  const seenBodies=[];
  let round=1;
  let resolveDeleteUpload;
  const deleteStarted=new Promise(r=>{globalThis.__delStart=r;});
  globalThis.fetch=async(url,opts={})=>{
   const u=String(url);
   if(!u.includes('/api/reports'))return new Response(JSON.stringify({alerts:[],reports:[],notices:[]}),{status:200,headers:{'Content-Type':'application/json'}});
   const parsed=JSON.parse(opts.body.get('report'));
   seenBodies.push({round,clientId:parsed.clientId,receipt:parsed.receipt});
   if(parsed.clientId===permId){
    return new Response(JSON.stringify({error:'Observation time is too old'}),{status:400,headers:{'Content-Type':'application/json'}});
   }
   if(parsed.clientId===transId){
    if(round===1)return new Response('<html>502 Bad Gateway</html>',{status:502,headers:{'Content-Type':'text/html'}});
    if(round===2)return new Response('{bad-json',{status:503,headers:{'Content-Type':'application/json'}});
    return new Response(JSON.stringify({id:'srv-trans-1',status:'pending'}),{status:201,headers:{'Content-Type':'application/json'}});
   }
   if(parsed.clientId===rateId){
    return new Response(JSON.stringify({error:'Please wait before sending more reports.'}),{status:429,headers:{'Content-Type':'application/json','Retry-After':'120'}});
   }
   if(parsed.clientId===delId){
    globalThis.__delStart();
    await new Promise(r=>{resolveDeleteUpload=r;});
    return new Response(JSON.stringify({id:'srv-del-1',status:'pending'}),{status:201,headers:{'Content-Type':'application/json'}});
   }
   return new Response(JSON.stringify({id:'other',status:'pending'}),{status:201,headers:{'Content-Type':'application/json'}});
  };

  await route('community');
  // Kick off manual sync (round 1)
  click('[data-action="sync"]');
  await deleteStarted;
  // Delete delId WHILE its upload is in flight
  const delBtn=document.querySelector('[data-action="delete-report"][data-id="'+delId+'"]');
  assert.ok(delBtn,'delete button missing for in-flight item');
  delBtn.click();await settle();
  assert.match(document.querySelector('#toast').textContent,/server may still receive it/i);
  // Now resolve the in-flight server upload
  resolveDeleteUpload();
  await settle();

  let rows=await allReports();
  assert.equal(rows.find(x=>x.clientId===delId),undefined,'deleted in-flight report must NOT resurrect');

  const permRow=rows.find(x=>x.clientId===permId);
  assert.equal(permRow.permanentError,true);
  assert.equal(permRow.errorStatus,400);
  assert.equal(permRow.error,'Observation time is too old');
  assert.match(document.querySelector('main').textContent,/Needs attention/);

  const transRow=rows.find(x=>x.clientId===transId);
  assert.equal(transRow.permanentError,false);
  assert.equal(transRow.errorStatus,502);
  assert.doesNotMatch(transRow.error,/SyntaxError|Unexpected|html/i);
  assert.ok(transRow.nextRetryAt>Date.now()+20000,'502 should apply exponential backoff');

  const rateRow=rows.find(x=>x.clientId===rateId);
  assert.equal(rateRow.errorStatus,429);
  assert.equal(rateRow.permanentError,false);
  assert.ok(rateRow.nextRetryAt>Date.now()+100000,'429 should honor Retry-After: 120');

  // Round 2: manual sync retries transient items (ignores backoff) but skips permanent 400
  round=2;
  const beforePermCalls=seenBodies.filter(x=>x.clientId===permId).length;
  click('[data-action="sync"]');await settle();
  assert.equal(seenBodies.filter(x=>x.clientId===permId).length,beforePermCalls,'permanent 400 must not retry on general sync');

  rows=await allReports();
  const transAfter2=rows.find(x=>x.clientId===transId);
  assert.equal(transAfter2.errorStatus,503);
  assert.doesNotMatch(transAfter2.error,/SyntaxError|Unexpected|JSON/i,'malformed JSON must not leak parse error');

  // Verify stable clientId + receipt across retries
  const transCalls=seenBodies.filter(x=>x.clientId===transId);
  assert.equal(transCalls.length,2);
  assert.equal(transCalls[0].receipt,'c'.repeat(64));
  assert.equal(transCalls[1].receipt,'c'.repeat(64));

  // Round 3: explicit manual retry succeeds and marks Sent
  round=3;
  click('[data-action="sync"]');await settle();
  rows=await allReports();
  assert.equal(rows.find(x=>x.clientId===transId).serverId,'srv-trans-1');
  assert.match(document.querySelector('main').textContent,/Received by server/);
 }finally{
  globalThis.fetch=origFetch;
  delete globalThis.__delStart;
  mockOnline=false;
  for(const r of await allReports())await deleteReport(r.clientId);
 }
});

test('refresh discards stale location/mode responses, avoids duplicate timer and schedules one follow-up',async()=>{
 const appJs=await readFile('public/app/app.js','utf8');
 assert.doesNotMatch(appJs,/setTimeout\(\(\)=>refresh\(\),2000\)/,'duplicate locate refresh timer must be removed');
 const origFetch=globalThis.fetch;
 const origGeo=win.navigator.geolocation;
 const origWeather=await get('weather');
 mockOnline=true;
 const weatherCalls=[];
 const resolvers=[];
 try{
  globalThis.fetch=async(url)=>{
   const u=String(url);
   if(u.includes('/api/weather')){
    weatherCalls.push(u);
    return await new Promise(resolve=>resolvers.push({url:u,resolve}));
   }
   if(u.includes('bigdatacloud'))return new Response(JSON.stringify({locality:'TestCity'}),{status:200,headers:{'Content-Type':'application/json'}});
   return new Response(JSON.stringify({alerts:[],reports:[],notices:[],frames:[]}),{status:200,headers:{'Content-Type':'application/json'}});
  };
  let lat=12.62,lon=80.19;
  Object.defineProperty(win.navigator,'geolocation',{configurable:true,value:{
   getCurrentPosition(success){success({coords:{latitude:lat,longitude:lon,accuracy:12}});}
  }});
  await route('home');
  // Trigger first refresh for location A (12.62, 80.19)
  click('[data-action="locate"]');await settle();
  assert.equal(weatherCalls.length,1);
  const firstCall=resolvers.shift();
  assert.match(firstCall.url,/lat=12\.62000/);

  // Location changes to B (13.08, 80.27) WHILE refresh A is still in flight
  lat=13.08;lon=80.27;
  click('[data-action="locate"]');await settle();
  // Resolve stale location A response now
  firstCall.resolve(new Response(JSON.stringify({source:'STALE-A',data:{current:{temperature_2m:99,time:'2026-12-22T12:00'}}}),{status:200,headers:{'Content-Type':'application/json'}}));
  await settle();
  // Stale A MUST NOT have been persisted into IndexedDB
  const afterStale=await get('weather');
  assert.notEqual(afterStale?.source,'STALE-A','stale location response must not be persisted');
  // Follow-up refresh for location B MUST have been scheduled and sent
  assert.ok(resolvers.length>=1,'follow-up refresh for new coordinates should run');
  const secondCall=resolvers.shift();
  assert.match(secondCall.url,/lat=13\.08000/);

  // Now switch to Demo mode WHILE refresh B is still in flight
  click('[data-action="demo"]');await settle();
  const countBeforeResolve=weatherCalls.length;
  secondCall.resolve(new Response(JSON.stringify({source:'STALE-LIVE-B',data:{current:{temperature_2m:88,time:'2026-12-22T12:00'}}}),{status:200,headers:{'Content-Type':'application/json'}}));
  await settle();
  const afterModeFlip=await get('weather');
  assert.notEqual(afterModeFlip?.source,'STALE-LIVE-B','stale live response must not persist after switching to demo');
  assert.equal(weatherCalls.length,countBeforeResolve,'must not fire follow-up refresh while in demo mode');
  click('[data-action="live"]');await settle();
  while(resolvers.length)resolvers.shift().resolve(new Response(JSON.stringify({source:'OK',data:{}}),{status:200,headers:{'Content-Type':'application/json'}}));
  await settle();
 }finally{
  globalThis.fetch=origFetch;
  Object.defineProperty(win.navigator,'geolocation',{configurable:true,value:origGeo});
  mockOnline=false;
  if(origWeather!==undefined){await put('weather',origWeather);}
 }
});

test('freshness labels cover fresh, stale, failed refresh, missing timestamp, offline, previous area and demo',async()=>{
 const origFetch=globalThis.fetch;
 const origGeo=win.navigator.geolocation;
 const {createViews}=await import('../public/app/views.js');
 const {t}=await import('../public/app/i18n.js');
 const {icon:I}=await import('../public/app/icons.js');
 const {escapeHTML:h}=await import('../public/app/storage.js');
 const makeViews=(state,isOnline)=>createViews({
  S:{lang:'en',page:'community',demo:false,reports:[],notices:[],alerts:[],outbox:[],sendingIds:[],locationName:'Mamallapuram',reportsFetched:null,noticesFetched:null,reportsLocation:null,reportsStale:false,noticesStale:false,draft:{},draftRestored:false,nearbyLive:[],helpPlaces:[],...state},
  T:k=>t(k,'en'),h,I,fmt:v=>String(v).slice(0,16),steps:()=>['Stay safe'],
  activeAlerts:()=>[],publicReports:()=>[],places:()=>[],connected:()=>isOnline,localNow:()=>'2026-12-22T12:00',NATIVE:false
 });
 // 1. >15 min old reports and notices labelled stale
 const oldIso=new Date(Date.now()-20*60000).toISOString();
 const staleV=makeViews({reports:[{id:'r1'}],notices:[{id:'n1'}],reportsFetched:oldIso,noticesFetched:oldIso},true);
 assert.match(staleV.community(),/May be outdated/);
 const nearbyStale=staleV.nearby();
 assert.match(nearbyStale,/Reviewer shelter notices/);
 assert.match(nearbyStale,/May be outdated/);
 assert.match(nearbyStale,/Verify availability before travelling/);
 // 2. Missing timestamp with cached records is never presented as fresh
 const missingTsV=makeViews({reports:[{id:'r1'}],notices:[{id:'n1'}],reportsFetched:null,noticesFetched:null},true);
 assert.match(missingTsV.community(),/last update unknown/i);
 assert.doesNotMatch(missingTsV.community(),/Updated recently/);
 assert.match(missingTsV.nearby(),/last update unknown/i);
 // 3. Fresh online data labelled Updated recently
 const recentIso=new Date(Date.now()-30000).toISOString();
 const freshV=makeViews({reports:[{id:'r1'}],notices:[{id:'n1'}],reportsFetched:recentIso,noticesFetched:recentIso,reportsLocation:'Mamallapuram'},true);
 assert.match(freshV.community(),/Updated recently/);
 assert.match(freshV.home(),/Updated recently/);
 assert.match(freshV.nearby(),/Updated recently/);
 // 4. Previous location clearly identified
 const prevAreaV=makeViews({reports:[{id:'r1'}],reportsFetched:recentIso,reportsLocation:'Madurai',locationName:'Mamallapuram'},true);
 assert.match(prevAreaV.community(),/previously checked area/i);
 assert.match(prevAreaV.community(),/Madurai/);
 // 5. Offline explicitly states saved data
 const offV=makeViews({reports:[{id:'r1'}],notices:[{id:'n1'}],reportsFetched:recentIso,noticesFetched:recentIso},false);
 assert.match(offV.community(),/Offline — showing saved data/);
 assert.match(offV.nearby(),/Offline — showing saved data/);
 // 6. Simulation mode replaces live freshness labels
 const demoV=makeViews({demo:true,reportsFetched:recentIso,noticesFetched:recentIso},true);
 assert.match(demoV.community(),/Simulation data — not live reports or notices/);
 assert.doesNotMatch(demoV.community(),/Updated recently/);
 // 7. Live refresh persists server fetchedAt for reports, client timestamp for notices, and marks failed refresh stale
 const serverFetchedAt=new Date(Date.now()-45000).toISOString();
 const cachedReport={id:'srv-rep-1',category:'flood',landmark:'Shore Road',status:'reviewed',observedAt:serverFetchedAt,expiresAt:new Date(Date.now()+3600000).toISOString(),lat:12.62,lon:80.19};
 const cachedNotice={id:'srv-not-1',kind:'shelter',expires_at:new Date(Date.now()+3600000).toISOString(),body:{name:'Town Hall',lat:12.62,lon:80.19,availability:'unknown'}};
 let failFeeds=false;
 try{
  mockOnline=true;
  globalThis.fetch=async(url)=>{
   const u=String(url);
   if(u.includes('/api/reports'))return failFeeds?new Response('err',{status:503}):new Response(JSON.stringify({reports:[cachedReport],fetchedAt:serverFetchedAt}),{status:200,headers:{'Content-Type':'application/json'}});
   if(u.includes('/api/notices'))return failFeeds?new Response('err',{status:503}):new Response(JSON.stringify({notices:[cachedNotice]}),{status:200,headers:{'Content-Type':'application/json'}});
   if(u.includes('overpass'))return new Response(JSON.stringify({elements:[]}),{status:200,headers:{'Content-Type':'application/json'}});
   return new Response(JSON.stringify({alerts:[],frames:[]}),{status:200,headers:{'Content-Type':'application/json'}});
  };
  await route('home');
  click('[data-action="refresh"]');await settle();
  await route('community');
  assert.equal(await get('reportsFetchedAt'),serverFetchedAt,'must preserve server-provided reports.fetchedAt');
  assert.ok(typeof(await get('noticesFetchedAt'))==='string','must store client fetch time for notices');
  const loc=await get('reportsLocation');
  assert.ok(typeof loc==='string'&&loc.length>0,'must store human-readable reportsLocation');
  assert.doesNotMatch(loc,/\d+\.\d+,\s*\d+\.\d+/,'reportsLocation must not contain precise coordinates');
  assert.match(document.querySelector('[data-freshness="reports"]').textContent,/Updated recently/);
  // Failed refresh keeps cached records and marks stale
  failFeeds=true;
  await route('home');
  click('[data-action="refresh"]');await settle();
  await route('community');
  assert.equal((await get('reports')).length,1,'failed refresh must keep cached reports');
  assert.equal((await get('notices')).length,1,'failed refresh must keep cached notices');
  assert.match(document.querySelector('[data-freshness="reports"]').textContent,/May be outdated/);
  await route('nearby');
  assert.match(document.querySelector('[data-freshness="notices"]').textContent,/May be outdated/);
 }finally{
  globalThis.fetch=origFetch;
  Object.defineProperty(win.navigator,'geolocation',{configurable:true,value:origGeo});
  mockOnline=false;
 }
});

test('report draft persists allowlisted text, cancels debounce, isolates demo and outbox',async()=>{
 const waitDebounce=()=>new Promise(r=>setTimeout(r,330));
 const outboxId='draft-indep-outbox';
 await saveReport({clientId:outboxId,receipt:'f'.repeat(64),category:'flood',landmark:'Keep Me',description:'Existing outbox item stays intact',lat:12.62,lon:80.19,observedAt:new Date().toISOString(),createdAt:new Date().toISOString(),status:'pending',demo:false});
 try{
  await route('report');
  const f=document.querySelector('#report-form');
  // Category selection via change event is persisted
  f.elements.category.value='bridge';
  f.elements.category.dispatchEvent(new win.Event('change',{bubbles:true}));
  f.elements.landmark.value='Old Pier';
  f.elements.landmark.dispatchEvent(new win.Event('input',{bubbles:true}));
  f.elements.description.value='Bridge rail appears cracked after heavy rain.';
  f.elements.description.dispatchEvent(new win.Event('input',{bubbles:true}));
  click('[data-action="approximate-report-location"]');
  await waitDebounce();
  const saved=await get('reportDraft');
  assert.ok(saved,'draft should be persisted after debounce');
  assert.equal(saved.category,'bridge');
  assert.equal(saved.landmark,'Old Pier');
  assert.match(saved.description,/cracked/);
  // Strict allowlist: never store photo, coordinates, locationSource, receipt or clientId
  for(const forbidden of ['photo','photoURL','lat','lon','locationSource','receipt','clientId']){
   assert.equal(Object.hasOwn(saved,forbidden),false,`reportDraft must never persist ${forbidden}`);
  }
  // Simulation mode text must NOT overwrite or delete the real draft
  click('[data-action="demo"]');await settle();
  await route('report');
  const df=document.querySelector('#report-form');
  df.elements.landmark.value='FAKE DEMO LANDMARK';
  df.elements.landmark.dispatchEvent(new win.Event('input',{bubbles:true}));
  df.elements.description.value='Fake simulation description text.';
  df.elements.description.dispatchEvent(new win.Event('input',{bubbles:true}));
  await waitDebounce();
  assert.equal((await get('reportDraft')).landmark,'Old Pier','demo typing must not overwrite real draft');
  // Discarding inside demo mode must NOT delete the real draft
  click('[data-action="discard-draft"]');await settle();
  assert.equal((await get('reportDraft')).landmark,'Old Pier','demo discard must not clear real draft');
  click('[data-action="live"]');await settle();
  await route('report');
  assert.equal(document.querySelector('#report-form').elements.landmark.value,'Old Pier');
  // Debounce cancellation on explicit discard prevents resurrection
  const lf=document.querySelector('#report-form');
  lf.elements.landmark.value='Should Not Resurrect';
  lf.elements.landmark.dispatchEvent(new win.Event('input',{bubbles:true}));
  click('[data-action="discard-draft"]');
  await waitDebounce();
  assert.equal(await get('reportDraft'),null,'discard must cancel pending debounce timer');
  assert.equal((await allReports()).some(r=>r.clientId===outboxId),true,'discarding draft must not touch outbox');
  // Debounce cancellation + clearing after successful queueing
  await route('report');
  const qf=document.querySelector('#report-form');
  qf.elements.landmark.value='Queue Test Spot';
  qf.elements.landmark.dispatchEvent(new win.Event('input',{bubbles:true}));
  qf.elements.description.value='Water covering road near bus shelter for testing.';
  qf.elements.description.dispatchEvent(new win.Event('input',{bubbles:true}));
  click('[data-action="approximate-report-location"]');
  qf.dispatchEvent(new win.Event('submit',{bubbles:true,cancelable:true}));
  await waitDebounce();
  assert.equal(location.hash,'#community');
  assert.equal(await get('reportDraft'),null,'successful queue must clear persisted draft without debounce resurrection');
  // Deleting an outbox report must remain independent of draft
  await route('report');
  const nf=document.querySelector('#report-form');
  nf.elements.landmark.value='Keep Draft Alive';
  nf.elements.landmark.dispatchEvent(new win.Event('input',{bubbles:true}));
  await waitDebounce();
  await route('community');
  click('[data-action="delete-report"][data-id="'+outboxId+'"]');await settle();
  assert.equal((await get('reportDraft')).landmark,'Keep Draft Alive','deleting outbox item must not touch draft');
 }finally{
  await put('reportDraft',null);
  for(const r of await allReports())await deleteReport(r.clientId);
 }
});

test('other category caps description maxlength for prefix, preserves text and notice form caps address',async()=>{
 try{
  await route('report');
  const f=document.querySelector('#report-form');
  const desc=f.elements.description;
  assert.equal(desc.maxLength,1200,'default categories allow 1200 chars');
  f.elements.category.value='other';
  f.elements.category.dispatchEvent(new win.Event('change',{bubbles:true}));
  assert.equal(desc.maxLength,1184,'other category must reserve 16 chars for prefix');
  // Exactly 1184 chars + 16-char prefix = 1200 chars succeeds cleanly
  f.elements.landmark.value='Harbor Gate';
  desc.value='a'.repeat(1184);
  click('[data-action="approximate-report-location"]');
  f.dispatchEvent(new win.Event('submit',{bubbles:true,cancelable:true}));
  await settle();
  const rows=await allReports();
  assert.equal(rows.length,1);
  assert.equal(rows[0].description.length,1200);
  assert.ok(rows[0].description.startsWith('Other incident: '));
  // 1185 chars must NOT be silently truncated
  await deleteReport(rows[0].clientId);
  await route('report');
  const f2=document.querySelector('#report-form');
  f2.elements.category.value='other';
  f2.elements.category.dispatchEvent(new win.Event('change',{bubbles:true}));
  f2.elements.landmark.value='Harbor Gate';
  f2.elements.description.value='b'.repeat(1185);
  click('[data-action="approximate-report-location"]');
  f2.dispatchEvent(new win.Event('submit',{bubbles:true,cancelable:true}));
  await settle();
  assert.equal((await allReports()).length,0,'oversize other description must be rejected instead of silently truncated');
  assert.equal(f2.elements.description.value.length,1185,'user text must remain intact');
  // Notice address input enforces maxlength=300
  click('[data-action="demo"]');await settle();
  await route('review');
  assert.equal(document.querySelector('#notice-address')?.maxLength,300);
  click('[data-action="live"]');await settle();
 }finally{
  await put('reportDraft',null);
  for(const r of await allReports())await deleteReport(r.clientId);
 }
});
