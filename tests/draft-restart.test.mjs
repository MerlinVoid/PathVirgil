import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {Window} from 'happy-dom';
import 'fake-indexeddb/auto';
import {readFile} from 'node:fs/promises';
import {put,get,allReports} from '../public/app/storage.js';

const win=new Window({url:'https://harbor.test/app/index.html#report'});
win.document.write(await readFile('public/app/index.html','utf8'));
for(const k of ['window','document','location','navigator','FormData','requestAnimationFrame']){
 Object.defineProperty(globalThis,k,{value:k==='window'?win:win[k],configurable:true,writable:true});
}
const interval=globalThis.setInterval;
globalThis.setInterval=(...v)=>{const id=interval(...v);id.unref?.();return id;};
Object.defineProperty(win.navigator,'onLine',{get:()=>false,configurable:true});
globalThis.fetch=async url=>{
 if(String(url).includes('data/'))return new Response(await readFile('public/app/'+String(url).replace('./','')));
 throw new Error('Offline restart');
};

const savedAt=new Date(Date.now()-10*60000).toISOString();
await put('reports',[{id:'cached-r1',category:'flood',landmark:'Coastal Road',status:'reviewed',observedAt:savedAt,expiresAt:new Date(Date.now()+3600000).toISOString(),lat:12.62,lon:80.19}]);
await put('reportsFetchedAt',savedAt);
await put('reportsLocation','Kovalam');
await put('notices',[{id:'cached-n1',kind:'shelter',expires_at:new Date(Date.now()+3600000).toISOString(),body:{name:'Community Hall',lat:12.62,lon:80.19,availability:'unknown'}}]);
await put('noticesFetchedAt',savedAt);
// Include forbidden keys to verify sanitizer drops them on restore
await put('reportDraft',{category:'power',observedAt:'2026-12-22T11:30',landmark:'North Main Street',description:'Fallen line blocking the east entrance road.',photo:'BAD',lat:99,lon:99,locationSource:'gps',receipt:'secret',clientId:'cid'});

await import('../public/app/app.js');
const settle=()=>new Promise(r=>setTimeout(r,80));
after(()=>{win.happyDOM.abort();win.close();});

test('offline cold restart restores sanitized draft and freshness metadata without overwriting defaults',async()=>{
 await settle();
 const form=document.querySelector('#report-form');
 assert.ok(form,'report form should render after boot');
 assert.equal(form.elements.category.value,'power');
 assert.equal(form.elements.observedAt.value,'2026-12-22T11:30');
 assert.equal(form.elements.landmark.value,'North Main Street');
 assert.equal(form.elements.description.value,'Fallen line blocking the east entrance road.');
 assert.equal(form.querySelector('#lat').value,'','coordinates must NOT be restored from draft');
 assert.equal(form.querySelector('#lon').value,'','coordinates must NOT be restored from draft');
 assert.match(form.textContent,/Saved report draft restored/i);
 assert.ok(form.querySelector('#discard-draft')&&!form.querySelector('#discard-draft').hidden,'discard button should be visible for restored draft');
 assert.equal((await allReports()).length,0,'restored draft must remain separate from outbox');

 // Navigate to Home, Community and Nearby offline to verify freshness timestamps survived restart
 location.hash='home';await settle();
 const homeFresh=document.querySelector('[data-freshness="reports"]').textContent;
 assert.match(homeFresh,/Offline — showing saved data/);
 assert.match(homeFresh,/previously checked area/i);
 assert.match(homeFresh,/Kovalam/);

 location.hash='community';await settle();
 assert.match(document.querySelector('[data-freshness="reports"]').textContent,/Offline — showing saved data/);

 location.hash='nearby';await settle();
 const nearbyFresh=document.querySelector('[data-freshness="notices"]').textContent;
 assert.match(nearbyFresh,/Reviewer shelter notices/);
 assert.match(nearbyFresh,/Offline — showing saved data/);
 assert.match(nearbyFresh,/Verify availability before travelling/);

 // Ensure persisted draft still exists until submitted or discarded
 assert.equal((await get('reportDraft')).landmark,'North Main Street');
});
