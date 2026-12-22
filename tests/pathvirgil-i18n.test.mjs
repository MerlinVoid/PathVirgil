import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {SAFETY_GUIDES,SAFETY_LABELS} from '../public/app/safety-locales.js';
import {GUIDES,LANGUAGES,SAFETY_KEYS,SAFETY_LOCALES,SAFETY_CATEGORIES,steps,t} from '../public/app/i18n.js';
const languages=Object.keys(LANGUAGES);
test('PathVirgil offers 15 offline-selectable languages',()=>{
 assert.equal(languages.length,15);assert.deepEqual(SAFETY_LOCALES,languages);
});
test('Every emergency guide has localized, nonempty steps in all 15 languages',()=>{
 for(const lang of languages){for(const category of SAFETY_CATEGORIES){
  const local=steps(category,lang);assert.equal(local.length,GUIDES[category].length,`${lang}/${category} count`);
  for(const [i,line] of local.entries()){
   assert.ok(typeof line==='string'&&line.trim().length>=15,`${lang}/${category}/${i} empty`);
   if(!['en','hi','ta','fr'].includes(lang))assert.notEqual(line,GUIDES[category][i][0],`${lang}/${category}/${i} English fallback`);
  }
 }}
});
test('All high-impact warning, status and safety labels are localized in the 11 new languages',()=>{
 const baseline=Object.keys(SAFETY_LABELS.te).sort();
 for(const [lang,values] of Object.entries(SAFETY_LABELS)){
  assert.deepEqual(Object.keys(values).sort(),baseline,`${lang} key set drift`);
  for(const key of baseline){assert.ok(values[key]?.trim().length>=2,`${lang}/${key}`);
   assert.equal(t(key,lang),values[key],`${lang}/${key} unexpectedly falls back`);
  }
 }
 assert.ok(SAFETY_KEYS.includes('noWarningsNote'));
});
test('Visible PathVirgil branding and PWA install metadata are configured correctly',async()=>{
 for(const name of ['public/app/index.html','public/index.html','public/app/manifest.webmanifest','public/app/views.js']){
  const body=await readFile(new URL('../'+name,import.meta.url),'utf8');
  assert.match(body,/PathVirgil/,name);
 }
 for(const name of ['public/index.html','public/app/index.html']){
  const html=await readFile(new URL('../'+name,import.meta.url),'utf8');
  assert.match(html,/<title>PathVirgil/,name);
  assert.doesNotMatch(html,/>Harbor</,name);
  assert.match(html,/rel="manifest"\s+href="\.\/manifest\.webmanifest"/,name);
  assert.match(html,/name="mobile-web-app-capable"\s+content="yes"/,name);
  assert.equal((html.match(/name="mobile-web-app-capable"/g)||[]).length,1,`${name} duplicate mobile-web-app-capable`);
  assert.match(html,/name="apple-mobile-web-app-capable"\s+content="yes"/,name);
  assert.equal((html.match(/name="apple-mobile-web-app-capable"/g)||[]).length,1,`${name} duplicate apple-mobile-web-app-capable`);
  assert.match(html,/name="apple-mobile-web-app-status-bar-style"\s+content="default"/,name);
  assert.equal((html.match(/name="apple-mobile-web-app-status-bar-style"/g)||[]).length,1,`${name} duplicate status bar style`);
  assert.match(html,/name="apple-mobile-web-app-title"\s+content="PathVirgil"/,name);
  assert.match(html,/rel="apple-touch-icon"\s+href="\.\/icon-192\.png"/,name);
 }
 const manifest=JSON.parse(await readFile(new URL('../public/app/manifest.webmanifest',import.meta.url),'utf8'));
 assert.match(manifest.name,/PathVirgil/);
 assert.equal(manifest.short_name,'PathVirgil');
 assert.doesNotMatch(manifest.name,/Harbor/i);
 assert.doesNotMatch(manifest.short_name,/Harbor/i);
 assert.equal(manifest.start_url,'/app/index.html');
 assert.equal(manifest.scope,'/app/');
 assert.equal(manifest.display,'standalone');
 assert.ok(Array.isArray(manifest.icons)&&manifest.icons.length>=4,'manifest should split any and maskable icons');
 for(const [size,dim] of [['192x192',192],['512x512',512]]){
  for(const purpose of ['any','maskable']){
   const icon=manifest.icons.find(entry=>entry.sizes===size&&entry.type==='image/png'&&entry.purpose===purpose);
   assert.ok(icon,`missing ${size} ${purpose} PNG icon in manifest`);
   const bytes=await readFile(new URL('../public/app/'+icon.src,import.meta.url));
   assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a',`${icon.src} invalid PNG signature`);
   assert.equal(bytes.readUInt32BE(16),dim,`${icon.src} width mismatch`);
   assert.equal(bytes.readUInt32BE(20),dim,`${icon.src} height mismatch`);
  }
 }
 assert.ok(manifest.icons.every(entry=>!String(entry.purpose||'').includes(' ')),'manifest icon purpose should not combine values');
 const views=await readFile(new URL('../public/app/views.js',import.meta.url),'utf8');
 assert.doesNotMatch(views,/>Harbor</);
});
