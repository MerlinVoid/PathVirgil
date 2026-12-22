import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFile,writeFile,unlink,readdir} from 'node:fs/promises';
import {validateReport,coordinate,equalHex,safeJsonParse,imageType,pointInPolygon,publicReport} from '../lib/domain.ts';
import {parseCap,collectCapAlerts,normalizeMetForecast,cached,weather,officialAlerts,satellite,satelliteImage} from '../lib/sources.ts';
import {createHarborHandlers} from '../lib/api-handlers.ts';
const sql=new DatabaseSync(':memory:');for(const f of (await readdir('drizzle')).filter(v=>v.endsWith('.sql')).sort())sql.exec(await readFile('drizzle/'+f,'utf8'));
class Statement{constructor(text){this.text=text;this.params=[];}bind(...p){this.params=p;return this;}async first(){return sql.prepare(this.text).get(...this.params)||null;}async all(){return {results:sql.prepare(this.text).all(...this.params)};}async run(){const r=sql.prepare(this.text).run(...this.params);return {meta:{changes:Number(r.changes)}};}}
const db={prepare:s=>new Statement(s),batch:async statements=>{sql.exec('BEGIN');try{const r=[];for(const s of statements)r.push(await s.run());sql.exec('COMMIT');return r;}catch(e){sql.exec('ROLLBACK');throw e;}}};
const objects=new Map();
globalThis.__harborTestEnv={DB:db,BUCKET:{put:async(k,b)=>objects.set(k,b),get:async k=>objects.has(k)?{body:objects.get(k)}:null,delete:async k=>objects.delete(k)},MODERATOR_ACCESS_TOKEN:'t'.repeat(64),JUDGE_ACCESS_TOKEN:'j'.repeat(64),PUBLIC_APP_ORIGIN:'https://harbor.test'};
const routePath='app/api/[...path]/_test-route.ts';await writeFile(routePath,(await readFile('app/api/[...path]/route.ts','utf8')).replace("import { env } from 'cloudflare:workers';","const env = globalThis.__harborTestEnv;"));
const {GET,POST}=await import('../'+routePath);
after(async()=>{await unlink(routePath);sql.close();});
const now=Date.now(),base={clientId:crypto.randomUUID(),receipt:'a'.repeat(64),category:'bridge',landmark:'Test approach',description:'Simulated damaged bridge approach for automated validation.',lat:12.62,lon:80.19,observedAt:new Date(now).toISOString(),demo:true};
let id;
const request=(path,options={})=>new Request('https://harbor.test/api/'+path,options);
function submission(v=base,photo){const form=new FormData();form.set('report',JSON.stringify(v));if(photo)form.set('photo',photo,'test.png');return request('reports',{method:'POST',body:form});}
function decision(v={},headers={}){return request('review/'+id,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify({status:'reviewed',version:1,note:'Independent incident details checked in test fixture.',hours:6,...v})});}
const owner={'Authorization':'Bearer '+'t'.repeat(64)};
const judge={'Authorization':'Bearer '+'j'.repeat(64)};
test('validation rejects impossible time, coordinates, category and short description',()=>{assert.equal(validateReport(base,now).category,'bridge');for(const v of [{observedAt:new Date(now+600000).toISOString()},{observedAt:new Date(now-8*86400000).toISOString()},{lat:91},{lon:null},{category:'unknown'},{description:'short'}])assert.throws(()=>validateReport({...base,...v},now));assert.equal(imageType(new TextEncoder().encode('<svg>')),null);assert.equal(pointInPolygon(12.6,80.2,[[12,80],[13,80],[13,81],[12,81]]),true);});
test('submission is public only as anonymized unverified community observation',async()=>{const response=await POST(submission());assert.equal(response.status,201);id=(await response.json()).id;assert.ok(id);const list=await(await GET(request('reports?demo=1'))).json();assert.equal(list.reports.length,1);const report=list.reports[0];assert.equal(report.status,'pending');assert.notEqual(report.description,base.description);assert.notEqual(report.landmark,base.landmark);assert.equal(report.lat,12.62);assert.equal(report.lon,80.19);});
test('retry returns the same report and cannot duplicate rows',async()=>{const responses=await Promise.all([POST(submission()),POST(submission())]);for(const r of responses)assert.equal((await r.json()).id,id);assert.equal(sql.prepare('SELECT count(*) n FROM reports').get().n,1);assert.throws(()=>sql.prepare('INSERT INTO reports SELECT * FROM reports').run());});
test('private report and photo require receipt or moderator',async()=>{assert.equal((await GET(request('reports/'+id))).status,403);assert.equal((await GET(request('reports/'+id,{headers:{Authorization:'Bearer '+'b'.repeat(64)}}))).status,403);const good=await GET(request('reports/'+id,{headers:{Authorization:'Bearer '+base.receipt}}));assert.equal(good.status,200);const payload=await good.json();assert.equal(payload.receiptHash,undefined);assert.equal(payload.reviewer,undefined);assert.equal(payload.description,base.description);});
test('judge may read reports and photos but cannot change moderation or notices',async()=>{
 const session=await(await GET(request('session',{headers:judge}))).json();assert.equal(session.role,'judge');assert.equal(session.canModerate,false);
 const moderator=await(await GET(request('session',{headers:owner}))).json();assert.equal(moderator.role,'moderator');assert.equal(moderator.canModerate,true);
 const guest=await(await GET(request('session'))).json();assert.equal(guest.role,null);
 const review=await(await GET(request('review',{headers:judge}))).json();assert.equal(review.role,'judge');assert.equal(review.reports[0].description,base.description);
 assert.equal((await POST(decision({independentEvidence:true},judge))).status,403);
 const notice={kind:'shelter',name:'Testing shelter only',detail:'Test data is not real',sourceUrl:'https://example.test/',lat:12.62,lon:80.19,availability:'unknown'};
 assert.equal((await POST(request('notices',{method:'POST',headers:{...judge,'Content-Type':'application/json'},body:JSON.stringify(notice)}))).status,403);
});
test('moderator gate rejects anonymous review and confirmation without evidence',async()=>{assert.equal((await POST(decision())).status,403);assert.equal((await POST(decision({},owner))).status,400);assert.equal((await GET(request('review'))).status,403);});
test('review publishes a caution, writes audit and rejects stale concurrent edits',async()=>{assert.equal((await POST(decision({independentEvidence:true},owner))).status,200);const publicFeed=await(await GET(request('reports?demo=1'))).json();assert.equal(publicFeed.reports[0].status,'reviewed');assert.equal(publicFeed.reports[0].receipt_hash,undefined);assert.equal(sql.prepare('SELECT count(*) n FROM audit').get().n,1);assert.equal((await POST(decision({independentEvidence:true},owner))).status,409);assert.equal(sql.prepare('SELECT count(*) n FROM audit').get().n,1);});
test('withdrawal removes a caution immediately',async()=>{assert.equal((await POST(decision({status:'withdrawn',version:2},owner))).status,200);assert.equal((await(await GET(request('reports?demo=1'))).json()).reports.length,0);});
test('same-millisecond stale and concurrent reviews never write duplicate audit rows',async()=>{
 const origNow=Date.now,origISO=Date.prototype.toISOString;
 const fixedMs=Date.parse('2026-12-22T12:00:00.123Z'),fixedISO='2026-12-22T12:00:00.123Z';
 Date.now=()=>fixedMs;Date.prototype.toISOString=()=>fixedISO;
 try{
  const sub=await POST(submission({...base,clientId:crypto.randomUUID(),observedAt:fixedISO}));
  assert.equal(sub.status,201);
  const rid=(await sub.json()).id;
  const reviewAt=(v,headers=owner)=>request('review/'+rid,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify({status:'reviewed',version:1,independentEvidence:true,note:'Same-ms concurrency audit test fixture.',hours:6,...v})});
  // Sequential same-ms requests with identical version
  const seq1=await POST(reviewAt({note:'First winner review at frozen timestamp.'}));
  const seq2=await POST(reviewAt({note:'Second stale review at frozen timestamp.'}));
  assert.deepEqual([seq1.status,seq2.status],[200,409]);
  assert.equal(sql.prepare('SELECT count(*) n FROM audit WHERE report_id=?').get(rid).n,1);
  // Concurrent same-ms requests against version 2
  const [c1,c2]=await Promise.all([
   POST(reviewAt({status:'corroborated',version:2,note:'Concurrent edit A at frozen timestamp.'})),
   POST(reviewAt({status:'rejected',version:2,note:'Concurrent edit B at frozen timestamp.'}))
  ]);
  assert.deepEqual([c1.status,c2.status].sort((a,b)=>a-b),[200,409]);
  assert.equal(sql.prepare('SELECT count(*) n FROM audit WHERE report_id=?').get(rid).n,2);
  // Legitimate subsequent review adds exactly one audit row and keeps chronological insertion order
  const seq3=await POST(reviewAt({status:'withdrawn',version:3,note:'Legitimate withdrawal at same frozen ms.'}));
  assert.equal(seq3.status,200);
  assert.equal(sql.prepare('SELECT count(*) n FROM audit WHERE report_id=?').get(rid).n,3);
  const expectedOrder=sql.prepare('SELECT action FROM audit WHERE report_id=? ORDER BY created_at ASC, id ASC').all(rid).map(r=>r.action);
  const auditRes1=await(await GET(request('reports/'+rid+'/audit',{headers:owner}))).json();
  const auditRes2=await(await GET(request('reports/'+rid+'/audit',{headers:owner}))).json();
  assert.equal(auditRes1.events.length,3);
  assert.deepEqual(auditRes1.events.map(e=>e.action),expectedOrder);
  assert.deepEqual(auditRes2.events,auditRes1.events);
 }finally{
  Date.now=origNow;Date.prototype.toISOString=origISO;
 }
});
test('review rejects non-boolean independentEvidence and invalid validity hours',async()=>{
 const sub=await POST(submission({...base,clientId:crypto.randomUUID()}));
 assert.equal(sub.status,201);
 const rid=(await sub.json()).id;
 const send=(body)=>POST(request('review/'+rid,{method:'POST',headers:{'Content-Type':'application/json',...owner},body:JSON.stringify({status:'reviewed',version:1,note:'Validation test for review input rules.',...body})}));
 for(const badEv of [undefined,null,false,'false','0',1,{}]){
  assert.equal((await send({independentEvidence:badEv,hours:6})).status,400,`independentEvidence=${JSON.stringify(badEv)} must be rejected`);
 }
 for(const badHours of [0,-5,49,999,'abc','NaN','Infinity','-Infinity','',null,true,false]){
  assert.equal((await send({independentEvidence:true,hours:badHours})).status,400,`hours=${String(badHours)} must be rejected`);
 }
 // Valid numeric string (HTML FormData) and valid number boundaries pass
 assert.equal((await send({independentEvidence:true,hours:'6'})).status,200);
 assert.equal((await send({independentEvidence:true,version:2,hours:1})).status,200);
 assert.equal((await send({independentEvidence:true,version:3,hours:48})).status,200);
 // Omitted hours uses default 6
 assert.equal((await send({independentEvidence:true,version:4})).status,200);
});
test('image evidence stores privately and flags exact duplicate without confirming truth',async()=>{const photo=new File([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')],'test.png',{type:'image/png'});let p;for(let i=0;i<2;i++){const r=await POST(submission({...base,clientId:crypto.randomUUID()},photo));assert.equal(r.status,201);p=await r.json();assert.equal(p.checks.duplicate.found,!!i);assert.equal(p.checks.ai.status,'not_run');assert.equal(p.status,'pending');}assert.equal((await GET(request('reports/'+p.id+'/photo'))).status,403);assert.equal((await GET(request('reports/'+p.id+'/photo',{headers:{Authorization:'Bearer '+base.receipt}}))).status,200);assert.equal((await GET(request('reports/'+p.id+'/photo',{headers:judge}))).status,200);});
test('rejects wrong origins, invalid image bytes and oversize content',async()=>{assert.equal((await POST(request('reports',{method:'POST',headers:{Origin:'https://untrusted.test'}}))).status,403);assert.equal((await POST(submission({...base,clientId:crypto.randomUUID()},new File(['not-an-image'],'bad.png',{type:'image/png'})))).status,400);assert.equal((await POST(request('reports',{method:'POST',headers:{'Content-Length':'9999999'}}))).status,413);});
test('shelter notices need authenticated source and valid availability',async()=>{const post=(body,headers={})=>POST(request('notices',{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)}));const data={kind:'shelter',name:'TEST — no actual shelter',detail:'Automated test only',sourceUrl:'https://example.test/',lat:12.62,lon:80.19,availability:'unknown',demo:true};assert.equal((await post(data)).status,403);assert.equal((await post({...data,sourceUrl:'javascript:alert(1)'},owner)).status,400);assert.equal((await post(data,owner)).status,201);});
test('shelter notices persist valid address and remain backwards compatible without one',async()=>{
 const post=(body)=>POST(request('notices',{method:'POST',headers:{'Content-Type':'application/json',...owner},body:JSON.stringify(body)}));
 const baseNotice={kind:'shelter',name:'TEST — shelter with address',detail:'Automated persistence check only',sourceUrl:'https://example.test/',lat:12.62,lon:80.19,availability:'unknown',demo:true};
 const withAddressRes=await post({...baseNotice,address:'  15 East Coast Road, Mamallapuram, TN 603104  '});
 assert.equal(withAddressRes.status,201);
 const withAddressId=(await withAddressRes.json()).id;
 const withoutAddressRes=await post({...baseNotice,name:'TEST — shelter without address'});
 assert.equal(withoutAddressRes.status,201);
 const withoutAddressId=(await withoutAddressRes.json()).id;
 const blankAddressRes=await post({...baseNotice,name:'TEST — shelter blank address',address:'   '});
 assert.equal(blankAddressRes.status,201);
 const blankAddressId=(await blankAddressRes.json()).id;
 assert.equal((await post({...baseNotice,address:12345})).status,400);
 assert.equal((await post({...baseNotice,address:'x'.repeat(301)})).status,400);
 const legacyId=crypto.randomUUID(),nowIso=new Date().toISOString(),laterIso=new Date(Date.now()+3600000).toISOString();
 sql.prepare('INSERT INTO notices(id,kind,body,created_at,expires_at,status) VALUES(?,?,?,?,?,?)').run(legacyId,'shelter',JSON.stringify({name:'TEST — legacy notice',detail:'Stored before address field',sourceUrl:'https://example.test/',lat:12.62,lon:80.19,availability:'unknown',sourceType:'app_reviewed',demo:true}),nowIso,laterIso,'active');
 const list=await(await GET(request('notices?demo=1'))).json();
 assert.ok(typeof list.fetchedAt==='string'&&Number.isFinite(Date.parse(list.fetchedAt)));
 const foundWith=list.notices.find(n=>n.id===withAddressId);
 const foundWithout=list.notices.find(n=>n.id===withoutAddressId);
 const foundBlank=list.notices.find(n=>n.id===blankAddressId);
 const foundLegacy=list.notices.find(n=>n.id===legacyId);
 assert.ok(foundWith);assert.equal(foundWith.body.address,'15 East Coast Road, Mamallapuram, TN 603104');
 assert.ok(foundWithout);assert.equal(foundWithout.body.address,undefined);assert.equal('address' in foundWithout.body,false);
 assert.ok(foundBlank);assert.equal('address' in foundBlank.body,false);
 assert.ok(foundLegacy);assert.equal(foundLegacy.body.name,'TEST — legacy notice');assert.equal(foundLegacy.body.address,undefined);
 const liveList=await(await GET(request('notices'))).json();
 assert.equal(liveList.notices.find(n=>n.id===withAddressId),undefined,'demo notice must not appear in live feed');
});
test('coordinate rejects invalid types, whitespace and out-of-range values',()=>{
 assert.equal(coordinate(12.62,-90,90),12.62);
 assert.equal(coordinate(' 12.62 ',-90,90),12.62);
 assert.equal(coordinate('-80.19',-180,180),-80.19);
 assert.equal(coordinate(0,-90,90),0);
 for(const bad of ['','   ',null,undefined,true,false,[],[12],{},NaN,Infinity,-Infinity,91,-91,'abc']){
  assert.throws(()=>coordinate(bad,-90,90),`lat=${JSON.stringify(bad)} must throw`);
 }
 assert.throws(()=>coordinate(181,-180,180));
 assert.throws(()=>coordinate(-181,-180,180));
});
test('malformed JSON, non-object bodies and invalid query coordinates return 400',async()=>{
 for(const route of ['weather','air-quality','alerts']){
  assert.equal((await GET(request(route))).status,400,`${route} missing coords`);
  assert.equal((await GET(request(route+'?lat=abc&lon=80'))).status,400,`${route} alpha lat`);
  assert.equal((await GET(request(route+'?lat=%20&lon=80'))).status,400,`${route} whitespace lat`);
  assert.equal((await GET(request(route+'?lat=99&lon=80'))).status,400,`${route} out-of-range lat`);
 }
 assert.equal((await GET(request('reports?lat=abc&lon=80'))).status,400,'reports invalid lat');
 assert.equal((await GET(request('reports?lat=%20&lon=80'))).status,400,'reports whitespace lat');
 for(const badBody of ['{bad json','null','[]','"str"','123']){
  const rev=await POST(request('review/'+id,{method:'POST',headers:{'Content-Type':'application/json',...owner},body:badBody}));
  assert.equal(rev.status,400,`review body ${badBody}`);
  const not=await POST(request('notices',{method:'POST',headers:{'Content-Type':'application/json',...owner},body:badBody}));
  assert.equal(not.status,400,`notices body ${badBody}`);
 }
 // Review missing/non-string/oversize note returns 400
 assert.equal((await POST(request('review/'+id,{method:'POST',headers:{'Content-Type':'application/json',...owner},body:JSON.stringify({status:'corroborated',version:2,note:12345})}))).status,400);
 assert.equal((await POST(request('review/'+id,{method:'POST',headers:{'Content-Type':'application/json',...owner},body:JSON.stringify({status:'corroborated',version:2,note:'x'.repeat(801)})}))).status,400);
});
test('notices enforce detail bounds, HTTPS URL rules, legacy live handling and SQL filtering before LIMIT 30',async()=>{
 const postNotice=(body)=>POST(request('notices',{method:'POST',headers:{'Content-Type':'application/json',...owner},body:JSON.stringify(body)}));
 const baseN={kind:'shelter',name:'Valid Shelter',detail:'Valid detail text with enough characters.',sourceUrl:'https://example.test/shelter',lat:12.62,lon:80.19,availability:'unknown',demo:false};
 assert.equal((await postNotice({...baseN,detail:'short'})).status,400,'detail < 10 chars');
 assert.equal((await postNotice({...baseN,detail:'x'.repeat(801)})).status,400,'detail > 800 chars');
 assert.equal((await postNotice({...baseN,detail:123})).status,400,'non-string detail');
 for(const badUrl of ['https://','https://bad url','http://example.test/','javascript:alert(1)','https://user:pass@example.test/','not-a-url']){
  assert.equal((await postNotice({...baseN,sourceUrl:badUrl})).status,400,`sourceUrl=${badUrl}`);
 }
 for(const badCoord of ['   ',false,[],{},91]){
  assert.equal((await postNotice({...baseN,lat:badCoord})).status,400,`notice lat=${JSON.stringify(badCoord)}`);
 }
 // Insert a legacy live notice with NO demo property + 35 newer demo notices to prove SQL filters BEFORE LIMIT 30
 const laterIso=new Date(Date.now()+3600000).toISOString();
 const legacyLiveId=crypto.randomUUID();
 sql.prepare('INSERT INTO notices(id,kind,body,created_at,expires_at,status) VALUES(?,?,?,?,?,?)').run(legacyLiveId,'shelter',JSON.stringify({name:'Legacy Live Notice',detail:'Pre-demo-field live shelter record.',sourceUrl:'https://example.test/',lat:12.62,lon:80.19,availability:'unknown',sourceType:'app_reviewed'}),'2026-01-01T00:00:00.000Z',laterIso,'active');
 for(let i=0;i<35;i++){
  sql.prepare('INSERT INTO notices(id,kind,body,created_at,expires_at,status) VALUES(?,?,?,?,?,?)').run(crypto.randomUUID(),'shelter',JSON.stringify({name:'Demo '+i,detail:'Fictional demo shelter for LIMIT test.',sourceUrl:'https://example.test/',lat:12.62,lon:80.19,availability:'unknown',sourceType:'app_reviewed',demo:true}),new Date(Date.now()+i*1000).toISOString(),laterIso,'active');
 }
 const liveRes=await(await GET(request('notices'))).json();
 assert.ok(typeof liveRes.fetchedAt==='string'&&Number.isFinite(Date.parse(liveRes.fetchedAt)));
 assert.ok(liveRes.notices.some(n=>n.id===legacyLiveId),'legacy live notice missing despite 35 newer demo rows');
 assert.ok(liveRes.notices.every(n=>!n.body.demo),'live notices feed must exclude demo rows');
 const demoRes=await(await GET(request('notices?demo=1'))).json();
 assert.equal(demoRes.notices.length,30,'demo feed should cap at LIMIT 30');
 assert.ok(demoRes.notices.every(n=>n.body.demo===true),'demo feed must contain only demo rows');
});
test('CAP accepts only relevant actual unexpired alerts',()=>{const cap=(type='Alert',status='Actual',area='Chengalpattu',expiry=new Date(now+3600000).toISOString())=>'<alert><identifier>test</identifier><status>'+status+'</status><msgType>'+type+'</msgType><sent>'+new Date(now).toISOString()+'</sent><info><language>en-IN</language><event>Thunderstorm</event><expires>'+expiry+'</expires><area><areaDesc>'+area+'</areaDesc></area></info></alert>';assert.equal(parseCap(cap(),12.62,80.19,'Chengalpattu').category,'storm');assert.equal(parseCap(cap('Cancel'),12.62,80.19,'Chengalpattu'),null);assert.equal(parseCap(cap('Alert','Test'),12.62,80.19,'Chengalpattu'),null);assert.equal(parseCap(cap('Alert','Actual','Elsewhere'),12.62,80.19,'Chengalpattu'),null);assert.equal(parseCap(cap('Alert','Actual','Chengalpattu',new Date(now-1000).toISOString()),12.62,80.19,'Chengalpattu'),null);});
test('source failure preserves last data and explicitly marks stale',async()=>{await cached(db,'fixture',0,async()=>({data:{temperature:30}}));const fallback=await cached(db,'fixture',0,async()=>{throw new Error('Network down');});assert.equal(fallback.data.temperature,30);assert.equal(fallback.stale,true);assert.equal(fallback.sourceError,true);});
test('expiry removes old reviewed reports',async()=>{sql.prepare("UPDATE reports SET status='reviewed',expires_at=?").run(new Date(now-1000).toISOString());assert.ok(!(await(await GET(request('reports?demo=1'))).json()).reports.some(r=>r.status==='reviewed'));});
test('rate limit rejects excess submissions',async()=>{let limited=false;for(let i=0;i<15;i++){const r=await POST(submission({...base,clientId:crypto.randomUUID()}));if(r.status===429){limited=true;break;}}assert.equal(limited,true);});

test('CAP cancellation removes a referenced alert',()=>{const expiry=new Date(Date.now()+3600000).toISOString();const active='<alert><identifier>old</identifier><status>Actual</status><msgType>Alert</msgType><sent>'+new Date().toISOString()+'</sent><info><event>Rain</event><expires>'+expiry+'</expires><area><areaDesc>Chengalpattu</areaDesc></area></info></alert>';const cancel='<alert><identifier>cancel</identifier><status>Actual</status><msgType>Cancel</msgType><references>sender,old,time</references></alert>';assert.equal(collectCapAlerts([active,cancel],12.62,80.19,'Chengalpattu').length,0);});

test('fallback forecast keeps source time, converts units and does not invent probability',()=>{const time=new Date(now-600000).toISOString();const d=normalizeMetForecast({properties:{timeseries:[{time,data:{instant:{details:{air_temperature:30,relative_humidity:70,cloud_area_fraction:45,wind_speed:5}},next_1_hours:{summary:{symbol_code:'rain'},details:{precipitation_amount:2}}}}]}},now);assert.equal(d.current.wind_speed_10m,18);assert.equal(d.current.precipitation,2);assert.equal(d.hourly.precipitation_probability[0],null);assert.equal(d.current.time,new Date(Date.parse(time)+19800000).toISOString().slice(0,16));});
test('provider cache expiry prevents premature refetch',async()=>{let n=0;await cached(db,'expiry-fixture',0,async()=>({upstreamExpiresAt:new Date(Date.now()+600000).toISOString(),data:'kept'}));const d=await cached(db,'expiry-fixture',0,async()=>{n++;return {data:'new'};});assert.equal(n,0);assert.equal(d.data,'kept');});
test('cross-mode retries return 409 on initial and recovery lookups without leaking IDs',async()=>{
 const localSql=new DatabaseSync(':memory:');
 for(const f of (await readdir('drizzle')).filter(v=>v.endsWith('.sql')).sort())localSql.exec(await readFile('drizzle/'+f,'utf8'));
 const makeStmt=(text)=>({text,params:[],bind(...p){this.params=p;return this;},async first(){return localSql.prepare(this.text).get(...this.params)||null;},async all(){return {results:localSql.prepare(this.text).all(...this.params)};},async run(){const r=localSql.prepare(this.text).run(...this.params);return {meta:{changes:Number(r.changes)}};}});
 const localDb={prepare:s=>makeStmt(s),batch:async stmts=>{localSql.exec('BEGIN');try{const out=[];for(const s of stmts)out.push(await s.run());localSql.exec('COMMIT');return out;}catch(e){localSql.exec('ROLLBACK');throw e;}}};
 const api=createHarborHandlers({DB:localDb,PUBLIC_APP_ORIGIN:'https://harbor.test'});
 const submit=(payload)=>api.POST(submission(payload));
 // Demo report created first; live retry with same (clientId, receipt) must return 409
 const pairA={...base,clientId:crypto.randomUUID(),receipt:'1'.repeat(64),demo:true};
 const resA=await submit(pairA);assert.equal(resA.status,201);const idA=(await resA.json()).id;
 const sameA=await submit(pairA);assert.equal(sameA.status,200);const sameBodyA=await sameA.json();assert.equal(sameBodyA.id,idA);assert.equal(sameBodyA.duplicateSubmission,true);
 const crossA=await submit({...pairA,demo:false});assert.equal(crossA.status,409);assert.equal((await crossA.json()).id,undefined);
 // Live report created first; demo retry with same (clientId, receipt) must return 409
 const pairB={...base,clientId:crypto.randomUUID(),receipt:'2'.repeat(64),demo:false};
 const resB=await submit(pairB);assert.equal(resB.status,201);const idB=(await resB.json()).id;
 const crossB=await submit({...pairB,demo:true});assert.equal(crossB.status,409);assert.equal((await crossB.json()).id,undefined);
 // Concurrent same-mode duplicates still create exactly one row
 const pairC={...base,clientId:crypto.randomUUID(),receipt:'3'.repeat(64),demo:false};
 const [c1,c2]=await Promise.all([submit(pairC),submit(pairC)]);
 const [b1,b2]=await Promise.all([c1.json(),c2.json()]);
 assert.equal(b1.id,b2.id);
 assert.equal(localSql.prepare('SELECT count(*) n FROM reports WHERE client_id=?').get(pairC.clientId).n,1);
 // Recovery lookup inside catch also enforces demo/live mode when initial SELECT misses
 let initialMissDone=false;
 const raceDb={
  prepare(text){
   const st=makeStmt(text);
   if(text.includes('SELECT id,status,demo FROM reports WHERE client_id=?')&&!initialMissDone){
    st.first=async()=>{initialMissDone=true;return null;};
   }
   return st;
  },
  batch:localDb.batch
 };
 const raceApi=createHarborHandlers({DB:raceDb,PUBLIC_APP_ORIGIN:'https://harbor.test'});
 const raceCross=await raceApi.POST(submission({...pairA,demo:false}));
 assert.equal(raceCross.status,409,'recovery lookup must reject cross-mode match');
 assert.equal((await raceCross.json()).id,undefined);
 localSql.close();
});
test('invalid photos do not consume rate limit, expired buckets prune safely and concurrent requests enforce limit',async()=>{
 const localSql=new DatabaseSync(':memory:');
 for(const f of (await readdir('drizzle')).filter(v=>v.endsWith('.sql')).sort())localSql.exec(await readFile('drizzle/'+f,'utf8'));
 let failPrune=false;
 const makeStmt=(text)=>({text,params:[],bind(...p){this.params=p;return this;},async first(){return localSql.prepare(this.text).get(...this.params)||null;},async all(){return {results:localSql.prepare(this.text).all(...this.params)};},async run(){if(failPrune&&this.text.includes('DELETE FROM rate_limits'))throw new Error('prune boom');const r=localSql.prepare(this.text).run(...this.params);return {meta:{changes:Number(r.changes)}};}});
 const localDb={prepare:s=>makeStmt(s)};
 const api=createHarborHandlers({DB:localDb,PUBLIC_APP_ORIGIN:'https://harbor.test'});
 // Insert expired rate_limits entry
 localSql.prepare('INSERT INTO rate_limits(id,count,expires_at) VALUES(?,?,?)').run('expired-bucket',12,new Date(Date.now()-60000).toISOString());
 // Invalid magic-byte photo and oversized D1 photo must NOT consume rate limit
 for(let i=0;i<5;i++){
  assert.equal((await api.POST(submission({...base,clientId:crypto.randomUUID()},new File(['not-an-image'],'bad.png',{type:'image/png'})))).status,400);
  const pngHeader=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.alloc(310000)]);
  assert.equal((await api.POST(submission({...base,clientId:crypto.randomUUID()},new File([pngHeader],'big.png',{type:'image/png'})))).status,413);
 }
 assert.equal(localSql.prepare('SELECT count(*) n FROM rate_limits WHERE id!=?').get('expired-bucket').n,0,'invalid photo requests must not increment quota');
 // First valid request increments quota and prunes expired bucket
 assert.equal((await api.POST(submission({...base,clientId:crypto.randomUUID()}))).status,201);
 assert.equal(localSql.prepare('SELECT count(*) n FROM rate_limits WHERE id=?').get('expired-bucket').n,0,'expired rate_limits row should be pruned');
 assert.equal(localSql.prepare('SELECT sum(count) n FROM rate_limits').get().n,1);
 // Pruning failure must not block a valid report submission
 failPrune=true;
 assert.equal((await api.POST(submission({...base,clientId:crypto.randomUUID()}))).status,201);
 failPrune=false;
 // 15 concurrent requests with 10 remaining quota must never allow >12 total accepted
 const concurrent=await Promise.all(Array.from({length:15},()=>api.POST(submission({...base,clientId:crypto.randomUUID()}))));
 const statuses=concurrent.map(r=>r.status);
 assert.equal(statuses.filter(s=>s===201).length,10,'atomic rate limit must cap total at 12');
 assert.equal(statuses.filter(s=>s===429).length,5);
 localSql.close();
});
test('R2 delete failure preserves original D1 error and recovery lookup still executes',async()=>{
 const png=new File([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')],'test.png',{type:'image/png'});
 const deletedKeys=[],putKeys=[];
 const origWarn=console.warn,origErr=console.error;console.warn=()=>{};console.error=()=>{};
 try{
  // Case 1: D1 insert throws + R2 delete throws -> R2 error does not mask D1 error and client gets redacted 500
  const failDb={prepare:(text)=>({bind(){return this;},async first(){return text.includes('rate_limits')?{count:1}:null;},async all(){return {results:[]};},async run(){if(text.includes('INSERT INTO reports'))throw new Error('D1_INSERT_ORIGINAL');return {meta:{changes:1}};}})};
  const failBucket={put:async(k)=>{putKeys.push(k);},delete:async(k)=>{deletedKeys.push(k);throw new Error('R2_DELETE_BOOM');}};
  const res1=await createHarborHandlers({DB:failDb,BUCKET:failBucket,PUBLIC_APP_ORIGIN:'https://harbor.test'}).POST(submission({...base,clientId:crypto.randomUUID()},png));
  assert.equal(res1.status,500);
  assert.deepEqual(await res1.json(),{error:'Request failed'},'unexpected 500 must return generic redacted message');
  assert.equal(deletedKeys.length,1);
  // Case 2: D1 insert throws + R2 delete throws + recovery lookup finds same-mode row -> recovers cleanly
  let recoveryCalled=false,firstLookupDone=false;
  const recDb={prepare:(text)=>({bind(){return this;},async first(){if(text.includes('rate_limits'))return {count:1};if(text.includes('SELECT id,status,demo FROM reports')){if(!firstLookupDone){firstLookupDone=true;return null;}recoveryCalled=true;return {id:'recovered-id',status:'pending',demo:1};}return null;},async all(){return {results:[]};},async run(){if(text.includes('INSERT INTO reports'))throw new Error('UNIQUE constraint');return {meta:{changes:1}};}})};
  const res2=await createHarborHandlers({DB:recDb,BUCKET:failBucket,PUBLIC_APP_ORIGIN:'https://harbor.test'}).POST(submission({...base,clientId:crypto.randomUUID(),demo:true},png));
  assert.equal(recoveryCalled,true,'recovery lookup must still execute after R2 delete failure');
  assert.equal(res2.status,200);
  assert.deepEqual(await res2.json(),{id:'recovered-id',status:'pending',duplicateSubmission:true});
  // Case 3: Normal cleanup when R2 delete succeeds
  const cleanDeleted=[];
  const cleanBucket={put:async()=>{},delete:async(k)=>{cleanDeleted.push(k);}};
  const res3=await createHarborHandlers({DB:failDb,BUCKET:cleanBucket,PUBLIC_APP_ORIGIN:'https://harbor.test'}).POST(submission({...base,clientId:crypto.randomUUID()},png));
  assert.equal(res3.status,500);
  assert.equal(cleanDeleted.length,1);
  assert.match(cleanDeleted[0],/^reports\//);
 }finally{console.warn=origWarn;console.error=origErr;}
});
test('equalHex performs fixed-length validated SHA-256 hex comparison',()=>{
 const a='a'.repeat(64),b='b'.repeat(64),upper='A'.repeat(64);
 assert.equal(equalHex(a,a),true);
 assert.equal(equalHex(a,upper),true);
 assert.equal(equalHex(a,b),false);
 for(const bad of ['a'.repeat(63),'a'.repeat(65),'z'.repeat(64),'',null,undefined,123,{}]){
  assert.equal(equalHex(a,bad),false);
  assert.equal(equalHex(bad,a),false);
 }
});
test('safeJsonParse isolates malformed notices.body, reports.checks and source_cache.body',async()=>{
 const origWarn=console.warn;console.warn=()=>{};
 try{
  assert.equal(safeJsonParse('{bad'),null);
  assert.equal(safeJsonParse(''),null);
  assert.equal(safeJsonParse('"string"'),null);
  assert.equal(safeJsonParse('null'),null);
  assert.equal(safeJsonParse('123'),null);
  assert.equal(safeJsonParse('[]'),null);
  assert.equal(safeJsonParse('[{"id":"x"}]'),null);
  assert.deepEqual(safeJsonParse('{}'),{});
  assert.deepEqual(safeJsonParse('{"ok":true}'),{ok:true});
  // Corrupt notice rows (malformed syntax and JSON array) are skipped while valid notice still returns
  const localSql=new DatabaseSync(':memory:');
  for(const f of (await readdir('drizzle')).filter(v=>v.endsWith('.sql')).sort())localSql.exec(await readFile('drizzle/'+f,'utf8'));
  const makeStmt=(text)=>({text,params:[],bind(...p){this.params=p;return this;},async first(){return localSql.prepare(this.text).get(...this.params)||null;},async all(){return {results:localSql.prepare(this.text).all(...this.params)};},async run(){const r=localSql.prepare(this.text).run(...this.params);return {meta:{changes:Number(r.changes)}};}});
  const localDb={prepare:s=>makeStmt(s)};
  const future=new Date(Date.now()+3600000).toISOString(),nowIso=new Date().toISOString();
  localSql.prepare('INSERT INTO notices(id,kind,body,created_at,expires_at,status) VALUES(?,?,?,?,?,?)').run('bad-notice','shelter','{not valid json',nowIso,future,'active');
  localSql.prepare('INSERT INTO notices(id,kind,body,created_at,expires_at,status) VALUES(?,?,?,?,?,?)').run('array-notice','shelter','[]',nowIso,future,'active');
  localSql.prepare('INSERT INTO notices(id,kind,body,created_at,expires_at,status) VALUES(?,?,?,?,?,?)').run('good-notice','shelter',JSON.stringify({name:'Valid Shelter',detail:'Open for test check.',sourceUrl:'https://example.test/',lat:12.62,lon:80.19,availability:'unknown',demo:false}),nowIso,future,'active');
  const api=createHarborHandlers({DB:localDb,MODERATOR_ACCESS_TOKEN:'t'.repeat(64),PUBLIC_APP_ORIGIN:'https://harbor.test'});
  const notRes=await api.GET(request('notices'));
  assert.equal(notRes.status,200);
  const notBody=await notRes.json();
  assert.equal(notBody.notices.length,1);
  assert.equal(notBody.notices[0].id,'good-notice');
  // Corrupt reports.checks returns null (not 503 and not fake empty checks) on /review and /reports/:id
  const repId=crypto.randomUUID();
  localSql.prepare('INSERT INTO reports(id,client_id,receipt_hash,category,description,landmark,lat,lon,observed_at,created_at,updated_at,expires_at,status,checks,demo) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(repId,crypto.randomUUID(),'c'.repeat(64),'flood','Corrupt checks test report description.','Pier',12.62,80.19,nowIso,nowIso,nowIso,future,'pending','{broken',0);
  const revRes=await api.GET(request('review',{headers:owner}));
  assert.equal(revRes.status,200);
  assert.equal((await revRes.json()).reports[0].checks,null);
  const detRes=await api.GET(request('reports/'+repId,{headers:owner}));
  assert.equal(detRes.status,200);
  assert.equal((await detRes.json()).checks,null);
  // Corrupt source_cache.body is treated as cache miss and overwritten on refetch
  localSql.prepare('INSERT INTO source_cache(id,body,etag,fetched_at) VALUES(?,?,?,?)').run('bad-cache','{corrupt',null,nowIso);
  let refetched=0;
  const fresh=await cached(localDb,'bad-cache',600000,async()=>{refetched++;return {data:{recovered:true}};});
  assert.equal(refetched,1);
  assert.equal(fresh.data.recovered,true);
  assert.deepEqual(JSON.parse(localSql.prepare('SELECT body FROM source_cache WHERE id=?').get('bad-cache').body).data,{recovered:true});
  localSql.close();
 }finally{console.warn=origWarn;}
});
test('internal errors are redacted, satellite image sends nosniff and public/_headers is configured',async()=>{
 const origErr=console.error,origFetch=globalThis.fetch;console.error=()=>{};
 try{
  const brokenDb={prepare:()=>({bind(){return this;},async first(){throw new Error('SQLITE_SECRET_DETAIL');},async all(){throw new Error('SQLITE_SECRET_DETAIL');},async run(){throw new Error('SQLITE_SECRET_DETAIL');}})};
  const api=createHarborHandlers({DB:brokenDb,PUBLIC_APP_ORIGIN:'https://harbor.test'});
  const gRes=await api.GET(request('notices'));
  assert.equal(gRes.status,503);
  assert.deepEqual(await gRes.json(),{error:'Source unavailable'});
  const pRes=await api.POST(request('reports',{method:'POST',headers:{'Content-Type':'multipart/form-data'}}));
  assert.equal(pRes.status,500);
  assert.deepEqual(await pRes.json(),{error:'Request failed'});
  // Validation error messages remain preserved
  const vRes=await api.GET(request('weather?lat=abc&lon=80'));
  assert.equal(vRes.status,400);
  assert.equal((await vRes.json()).error,'Invalid coordinates');
  // Satellite image proxy sends X-Content-Type-Options: nosniff
  globalThis.fetch=async()=>new Response(new Uint8Array([137,80,78,71]),{status:200,headers:{'Content-Type':'image/png'}});
  const satRes=await api.GET(request('satellite/image?time='+encodeURIComponent(new Date().toISOString())));
  assert.equal(satRes.status,200);
  assert.equal(satRes.headers.get('X-Content-Type-Options'),'nosniff');
  // Verify public/_headers security directives
  const headersFile=await readFile('public/_headers','utf8');
  assert.match(headersFile,/X-Content-Type-Options:\s*nosniff/);
  assert.match(headersFile,/X-Frame-Options:\s*DENY/);
  assert.match(headersFile,/Referrer-Policy:\s*strict-origin-when-cross-origin/);
  assert.match(headersFile,/Permissions-Policy:.*geolocation=\(self\)/);
  assert.match(headersFile,/Content-Security-Policy:.*default-src 'self'/);
  assert.match(headersFile,/script-src 'self' 'wasm-unsafe-eval'/);
  assert.doesNotMatch(headersFile,/script-src[^;]*unsafe-inline/);
  assert.doesNotMatch(headersFile,/script-src[^;]*'unsafe-eval'/);
 }finally{console.error=origErr;globalThis.fetch=origFetch;}
});
test('permitted-origin error responses include CORS, disallowed origins do not, and streamed >5 MB body returns 413',async()=>{
 const allowed='https://harbor.test';
 const blocked='https://evil.test';
 const api=createHarborHandlers({DB:db,PUBLIC_APP_ORIGIN:allowed});
 // Permitted-origin error responses carry Access-Control-Allow-Origin
 for(const req of [
  request('weather?lat=bad&lon=80',{headers:{Origin:allowed}}),
  request('missing-route',{headers:{Origin:allowed}}),
  request('reports/00000000-0000-0000-0000-000000000000',{headers:{Origin:allowed}})
 ]){
  const res=await api.GET(req);
  assert.ok([400,403,404].includes(res.status));
  assert.equal(res.headers.get('Access-Control-Allow-Origin'),allowed,req.url);
  assert.equal(res.headers.get('Vary'),'Origin');
 }
 const badPost=await api.POST(request('notices',{method:'POST',headers:{'Content-Type':'application/json',Origin:allowed},body:'{bad'}));
 assert.equal(badPost.status,403);
 assert.equal(badPost.headers.get('Access-Control-Allow-Origin'),allowed);
 // Disallowed origin is rejected with 403 and NO Access-Control-Allow-Origin
 const evilRes=await api.POST(request('reports',{method:'POST',headers:{Origin:blocked}}));
 assert.equal(evilRes.status,403);
 assert.equal(evilRes.headers.get('Access-Control-Allow-Origin'),null);
 // Streamed request WITHOUT Content-Length exceeding 5 MB returns 413 safely
 const chunk=new Uint8Array(1024*1024);
 let sent=0;
 const bigStream=new ReadableStream({pull(controller){if(sent>=6){controller.close();return;}sent++;controller.enqueue(chunk);}});
 const streamedReq=new Request('https://harbor.test/api/reports',{method:'POST',headers:{'Content-Type':'multipart/form-data; boundary=----test',Origin:allowed},body:bigStream,duplex:'half'});
 assert.equal(streamedReq.headers.get('content-length'),null,'test request must omit Content-Length');
 const bigRes=await api.POST(streamedReq);
 assert.equal(bigRes.status,413);
 assert.equal(bigRes.headers.get('Access-Control-Allow-Origin'),allowed);
});
test('reports older than 24h are rejected while 23h-old report stays accepted with >6h flag',async()=>{
 const tNow=Date.now();
 assert.throws(()=>validateReport({...base,observedAt:new Date(tNow-25*3600000).toISOString()},tNow),/24 hours/);
 assert.throws(()=>validateReport({...base,observedAt:new Date(tNow-7*86400000).toISOString()},tNow),/24 hours/);
 const localSql=new DatabaseSync(':memory:');
 for(const f of (await readdir('drizzle')).filter(v=>v.endsWith('.sql')).sort())localSql.exec(await readFile('drizzle/'+f,'utf8'));
 const localDb={prepare:(t)=>({t,p:[],bind(...a){this.p=a;return this;},async first(){return localSql.prepare(this.t).get(...this.p)||null;},async all(){return {results:localSql.prepare(this.t).all(...this.p)};},async run(){const r=localSql.prepare(this.t).run(...this.p);return {meta:{changes:Number(r.changes)}};}})};
 const api=createHarborHandlers({DB:localDb,PUBLIC_APP_ORIGIN:'https://harbor.test'});
 const oldOk=new Date(tNow-23*3600000).toISOString();
 const sub=await api.POST(submission({...base,clientId:crypto.randomUUID(),observedAt:oldOk}));
 assert.equal(sub.status,201);
 const body=await sub.json();
 assert.ok(body.checks.flags.some(f=>/6 hours old/i.test(f)));
 const tooOld=await api.POST(submission({...base,clientId:crypto.randomUUID(),observedAt:new Date(tNow-25*3600000).toISOString()}));
 assert.equal(tooOld.status,400);
 localSql.close();
});
test('malformed CAP expires and regex district chars never crash alert collection',async()=>{
 const badCap='<alert><identifier>bad-exp</identifier><status>Actual</status><msgType>Alert</msgType><sent>'+new Date().toISOString()+'</sent><info><event>Rain</event><expires>NOT-A-DATE</expires><area><areaDesc>Chengalpattu</areaDesc></area></info></alert>';
 const goodExpiry=new Date(Date.now()+3600000).toISOString();
 const goodCap='<alert><identifier>good-1</identifier><status>Actual</status><msgType>Alert</msgType><sent>'+new Date().toISOString()+'</sent><info><event>Rain</event><expires>'+goodExpiry+'</expires><area><areaDesc>Chengalpattu</areaDesc></area></info></alert>';
 assert.equal(parseCap(badCap,12.62,80.19,'Chengalpattu'),null);
 const collected=collectCapAlerts([badCap,goodCap],12.62,80.19,'Chengalpattu');
 assert.equal(collected.length,1);
 assert.equal(collected[0].id,'good-1');
 // Regex metacharacters in district name must not throw
 const origFetch=globalThis.fetch;
 try{
  const localSql=new DatabaseSync(':memory:');
  for(const f of (await readdir('drizzle')).filter(v=>v.endsWith('.sql')).sort())localSql.exec(await readFile('drizzle/'+f,'utf8'));
  const localDb={prepare:(t)=>({t,p:[],bind(...a){this.p=a;return this;},async first(){return localSql.prepare(this.t).get(...this.p)||null;},async all(){return {results:localSql.prepare(this.t).all(...this.p)};},async run(){const r=localSql.prepare(this.t).run(...this.p);return {meta:{changes:Number(r.changes)}};}})};
  const rss='<rss><channel><item><title>Flood alert</title><description>Test</description><link>https://sachet.ndma.gov.in/cap_public_website/FetchXMLFile?id=1</link></item></channel></rss>';
  globalThis.fetch=async(u)=>String(u).includes('rss_india')?new Response(rss,{status:200}):new Response(goodCap,{status:200});
  const res=await officialAlerts(localDb,12.62,80.19,'Chengalpattu (South)+[1]');
  assert.ok(Array.isArray(res.alerts));
  localSql.close();
 }finally{globalThis.fetch=origFetch;}
});
test('GET /api/reports SQL bounding box finds nearby report despite 110 newer distant rows and wraps antimeridian',async()=>{
 const localSql=new DatabaseSync(':memory:');
 for(const f of (await readdir('drizzle')).filter(v=>v.endsWith('.sql')).sort())localSql.exec(await readFile('drizzle/'+f,'utf8'));
 const localDb={prepare:(t)=>({t,p:[],bind(...a){this.p=a;return this;},async first(){return localSql.prepare(this.t).get(...this.p)||null;},async all(){return {results:localSql.prepare(this.t).all(...this.p)};},async run(){const r=localSql.prepare(this.t).run(...this.p);return {meta:{changes:Number(r.changes)}};}})};
 const api=createHarborHandlers({DB:localDb,PUBLIC_APP_ORIGIN:'https://harbor.test'});
 const future=new Date(Date.now()+3600000).toISOString();
 const ins=localSql.prepare('INSERT INTO reports(id,client_id,receipt_hash,category,description,landmark,lat,lon,observed_at,created_at,updated_at,expires_at,status,checks,demo) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
 // Older nearby report (Mamallapuram)
 ins.run('nearby-1',crypto.randomUUID(),'a'.repeat(64),'flood','Standing water near temple gate road.','Temple Road',12.62,80.19,'2026-12-22T10:00:00.000Z','2026-12-22T10:00:00.000Z','2026-12-22T10:00:00.000Z',future,'reviewed','{}',0);
 // 110 newer distant reports (Delhi area)
 for(let i=0;i<110;i++){
  const ts=new Date(Date.now()+i*1000).toISOString();
  ins.run('far-'+i,crypto.randomUUID(),'b'.repeat(64),'flood','Distant report outside bounding box.','Far Road',28.61,77.20,ts,ts,ts,future,'reviewed','{}',0);
 }
 const res=await(await api.GET(request('reports?lat=12.62&lon=80.19'))).json();
 assert.ok(res.reports.some(r=>r.id==='nearby-1'),'nearby report must not be crowded out by 110 newer distant reports');
 // Antimeridian wrap test: report at lon=-179.95 is visible from query lon=179.95
 ins.run('wrap-1',crypto.randomUUID(),'c'.repeat(64),'storm','Antimeridian storm report fixture.','Dateline',0,-179.95,'2026-12-22T10:00:00.000Z','2026-12-22T10:00:00.000Z','2026-12-22T10:00:00.000Z',future,'reviewed','{}',0);
 const wrapRes=await(await api.GET(request('reports?lat=0&lon=179.95'))).json();
 assert.ok(wrapRes.reports.some(r=>r.id==='wrap-1'),'antimeridian nearby report must be returned');
 localSql.close();
});
