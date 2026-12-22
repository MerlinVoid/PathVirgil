// Shared API logic for the existing Worker/Next route and Cloudflare Pages Functions.
// Bindings are request scoped; never keep Cloudflare env in a module global.
import exifr from 'exifr';
import { validateReport,sha256,equalHex,safeJsonParse,imageType,publicReport,cleanText,coordinate,VALID_STATUSES,distanceKm } from './domain';
import { weather,airQuality,officialAlerts,satellite,satelliteImage } from './sources';

export type HarborAPIEnv = { DB?: D1Database; BUCKET?: R2Bucket; MODERATOR_ACCESS_TOKEN?: string; JUDGE_ACCESS_TOKEN?: string; PUBLIC_APP_ORIGIN?: string };
export function createHarborHandlers(env: HarborAPIEnv) {
const json=(v:unknown,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const random=()=>crypto.randomUUID().replaceAll('-','')+crypto.randomUUID().replaceAll('-','');
type AccessRole = 'moderator' | 'judge';
// Independent server-only access keys; judges are deliberately read-only.
async function reviewer(req:Request):Promise<AccessRole|null>{
 const provided=req.headers.get('Authorization')?.match(/^Bearer ([A-Za-z0-9_-]{32,256})$/)?.[1];
 if(!provided)return null;
 const candidate=await sha256(provided);
 const admin=env.MODERATOR_ACCESS_TOKEN;
 const judge=env.JUDGE_ACCESS_TOKEN;
 // Never promote a judge accidentally if both server secrets were set identically.
 if(admin&&judge&&admin===judge)return null;
 if(admin&&admin.length>=32&&equalHex(candidate,await sha256(admin)))return 'moderator';
 if(judge&&judge.length>=32&&equalHex(candidate,await sha256(judge)))return 'judge';
 return null;
}
function db(){if(!env.DB)throw new Error('Database unavailable');return env.DB;}
async function receiptFor(req:Request,row:any){const token=req.headers.get('authorization')?.replace(/^Bearer /,'');return !!token&&equalHex(await sha256(token),row.receipt_hash);}
function cors(req:Request,res:Response){const origin=req.headers.get('origin');if(origin==='https://appassets.androidplatform.net'||origin==='capacitor://localhost'||origin===env.PUBLIC_APP_ORIGIN){res.headers.set('Access-Control-Allow-Origin',origin);res.headers.set('Vary','Origin');res.headers.set('Access-Control-Allow-Headers','Content-Type,Authorization');res.headers.set('Access-Control-Allow-Methods','GET,POST,OPTIONS');}return res;}
async function readJsonObject(req:Request):Promise<Record<string,unknown>|null>{try{const v=await req.json();return v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:null;}catch{return null;}}
async function readBoundedFormData(req:Request,maxBytes:number):Promise<FormData|'too_large'>{
 if(!req.body)return req.formData();
 const reader=req.body.getReader();const chunks:Uint8Array[]=[];let total=0;
 try{
  while(true){
   const {done,value}=await reader.read();if(done)break;
   if(!value)continue;
   total+=value.byteLength;
   if(total>maxBytes){await reader.cancel().catch(()=>{});return 'too_large';}
   chunks.push(value);
  }
 }finally{reader.releaseLock();}
 const merged=new Uint8Array(total);let offset=0;
 for(const c of chunks){merged.set(c,offset);offset+=c.byteLength;}
 const ct=req.headers.get('content-type')||'';
 return new Response(merged,{headers:ct?{'content-type':ct}:{}}).formData();
}
function isValidHttpsSourceUrl(raw:string):boolean{try{const u=new URL(raw);return u.protocol==='https:'&&Boolean(u.hostname)&&!u.username&&!u.password;}catch{return false;}}
async function OPTIONS(req:Request){return cors(req,new Response(null,{status:204}));}
async function GET(req:Request){let pathLabel='unknown';try{
 const u=new URL(req.url),path=u.pathname.replace(/^\/api\//,'');pathLabel=u.pathname;const d=db();
 if(path==='health')return cors(req,json({ok:true,version:'1.0.0',now:new Date().toISOString()}));
 if(path==='session'){const role=await reviewer(req);return cors(req,json({signedIn:!!role,reviewer:!!role,role,canModerate:role==='moderator'}));}
 if(path==='weather'){let lat:number,lon:number;try{lat=coordinate(u.searchParams.get('lat'),-90,90);lon=coordinate(u.searchParams.get('lon'),-180,180);}catch(e){return cors(req,json({error:(e as Error).message},400));}return cors(req,json(await weather(d,lat,lon)));}
 if(path==='air-quality'){let lat:number,lon:number;try{lat=coordinate(u.searchParams.get('lat'),-90,90);lon=coordinate(u.searchParams.get('lon'),-180,180);}catch(e){return cors(req,json({error:(e as Error).message},400));}return cors(req,json(await airQuality(d,lat,lon)));}
 if(path==='alerts'){let lat:number,lon:number;try{lat=coordinate(u.searchParams.get('lat'),-90,90);lon=coordinate(u.searchParams.get('lon'),-180,180);}catch(e){return cors(req,json({error:(e as Error).message},400));}return cors(req,json(await officialAlerts(d,lat,lon)));}
 if(path==='satellite')return cors(req,json(await satellite(d)));
 if(path==='satellite/image'){const r=await satelliteImage(u.searchParams.get('time')||'');return cors(req,new Response(r.body,{headers:{'Content-Type':'image/png','Cache-Control':'public,max-age=900','X-Content-Type-Options':'nosniff'}}));}
 if(path==='reports'){
  const demo=u.searchParams.get('demo')==='1'?1:0;
  let lat:number,lon:number;try{lat=coordinate(u.searchParams.get('lat')||'12.62',-90,90);lon=coordinate(u.searchParams.get('lon')||'80.19',-180,180);}catch(e){return cors(req,json({error:(e as Error).message},400));}
  const latDelta=0.3,minLat=Math.max(-90,lat-latDelta),maxLat=Math.min(90,lat+latDelta);
  const nowIso=new Date().toISOString();
  let r;
  if(Math.abs(lat)>=89){
   r=await d.prepare("SELECT * FROM reports WHERE demo=? AND status IN ('pending','reviewed','corroborated') AND expires_at>? AND lat BETWEEN ? AND ? ORDER BY updated_at DESC LIMIT 100").bind(demo,nowIso,minLat,maxLat).all();
  }else{
   const lonDelta=Math.min(180,latDelta/Math.max(0.01,Math.cos(lat*Math.PI/180)));
   const lo=lon-lonDelta,hi=lon+lonDelta;
   if(lo<-180){
    r=await d.prepare("SELECT * FROM reports WHERE demo=? AND status IN ('pending','reviewed','corroborated') AND expires_at>? AND lat BETWEEN ? AND ? AND (lon>=? OR lon<=?) ORDER BY updated_at DESC LIMIT 100").bind(demo,nowIso,minLat,maxLat,lo+360,hi).all();
   }else if(hi>180){
    r=await d.prepare("SELECT * FROM reports WHERE demo=? AND status IN ('pending','reviewed','corroborated') AND expires_at>? AND lat BETWEEN ? AND ? AND (lon>=? OR lon<=?) ORDER BY updated_at DESC LIMIT 100").bind(demo,nowIso,minLat,maxLat,lo,hi-360).all();
   }else{
    r=await d.prepare("SELECT * FROM reports WHERE demo=? AND status IN ('pending','reviewed','corroborated') AND expires_at>? AND lat BETWEEN ? AND ? AND lon BETWEEN ? AND ? ORDER BY updated_at DESC LIMIT 100").bind(demo,nowIso,minLat,maxLat,lo,hi).all();
   }
  }
  // Pending reports are shown only as unverified, approximate community observations.
  // No unreviewed descriptions, landmark details, or precise coordinates are published.
  return cors(req,json({reports:r.results.filter((v:any)=>distanceKm(lat,lon,v.lat,v.lon)<30).map((v:any)=>publicReport(v)),fetchedAt:nowIso}));
 }
 if(path==='notices'){const demo=u.searchParams.get('demo')==='1'?1:0;const rows=await d.prepare("SELECT * FROM notices WHERE status='active' AND expires_at>? AND json_valid(body)=1 AND COALESCE(json_extract(body,'$.demo'),0)=? ORDER BY created_at DESC LIMIT 30").bind(new Date().toISOString(),demo).all();const notices=[];for(const v of rows.results as any[]){const parsed=safeJsonParse(v.body);if(!parsed){console.warn('corrupt_notice_body',{id:v.id});continue;}notices.push({...v,body:parsed});}return cors(req,json({notices,fetchedAt:new Date().toISOString()}));}
 if(path==='review'){
  const role=await reviewer(req);if(!role)return cors(req,json({error:'Reviewer or judge access required'},403));
  const rows=await d.prepare('SELECT * FROM reports ORDER BY created_at DESC LIMIT 100').all();
  return cors(req,json({reports:rows.results.map((v:any)=>{const checks=safeJsonParse(v.checks);if(!checks)console.warn('corrupt_report_checks',{id:v.id});return {...publicReport(v),checks,hasPhoto:!!v.photo_key,description:v.description,landmark:v.landmark,lat:v.lat,lon:v.lon};}),reviewer:true,role,canModerate:role==='moderator'}));
 }
 const match=path.match(/^reports\/([a-f0-9-]+)(\/photo|\/audit)?$/);
 if(match){
  const row=await d.prepare('SELECT * FROM reports WHERE id=?').bind(match[1]).first<any>();if(!row)return cors(req,json({error:'Report not found'},404));
  if(!await reviewer(req)&&!await receiptFor(req,row))return cors(req,json({error:'Access required'},403));
  if(match[2]==='/photo'){
   if(!row.photo_key)return cors(req,json({error:'Photo unavailable'},404));
   let data:BodyInit;
   if(String(row.photo_key).startsWith('d1:')){
    const photo=await d.prepare('SELECT bytes FROM report_photos WHERE report_id=?').bind(row.id).first<{bytes:number[]|Uint8Array|ArrayBuffer}>();
    if(!photo)return cors(req,json({error:'Photo unavailable'},404));
    data=Uint8Array.from(photo.bytes instanceof ArrayBuffer?new Uint8Array(photo.bytes):photo.bytes);
   }else{
    if(!env.BUCKET)return cors(req,json({error:'Photo unavailable'},404));
    const object=await env.BUCKET.get(row.photo_key);if(!object)return cors(req,json({error:'Photo unavailable'},404));
    data=object.body;
   }
   return cors(req,new Response(data,{headers:{'Content-Type':row.photo_type||'image/jpeg','Cache-Control':'private,no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY'}}));
  }
  if(match[2]==='/audit'){const rows=await d.prepare('SELECT action,note,created_at FROM audit WHERE report_id=? ORDER BY created_at ASC, id ASC').bind(row.id).all();return cors(req,json({events:rows.results}));}
  const checks=safeJsonParse(row.checks);if(!checks)console.warn('corrupt_report_checks',{id:row.id});
  return cors(req,json({...publicReport(row),description:row.description,landmark:row.landmark,lat:row.lat,lon:row.lon,checks}));
 }
 return cors(req,json({error:'Not found'},404));
 }catch(e){console.error('api_get_error',{path:pathLabel,error:e instanceof Error?e.name:'unknown'});return cors(req,json({error:'Source unavailable'},503));}}
async function POST(req:Request){let pathLabel='unknown';try{
 const u=new URL(req.url),path=u.pathname.replace(/^\/api\//,'');pathLabel=u.pathname;const d=db();
 const origin=req.headers.get('origin');
 if(origin&&origin!==u.origin&&origin!==env.PUBLIC_APP_ORIGIN&&!['https://appassets.androidplatform.net','capacitor://localhost'].includes(origin))return json({error:'Origin not permitted'},403);
 if(path==='reports'){
  const maxBody=5*1024*1024;
  if(Number(req.headers.get('content-length')||0)>maxBody)return cors(req,json({error:'Photo is too large. Use an image under 4 MB.'},413));
  const bounded=await readBoundedFormData(req,maxBody);
  if(bounded==='too_large')return cors(req,json({error:'Photo is too large. Use an image under 4 MB.'},413));
  const form=bounded;let data:Record<string,unknown>;try{data=JSON.parse(String(form.get('report')));}catch{return cors(req,json({error:'Invalid report'},400));}
  let input;try{input=validateReport(data);}catch(e){return cors(req,json({error:(e as Error).message},400));}
  const providedReceipt=String(data.receipt||'');if(!/^[a-f0-9]{64}$/.test(providedReceipt))return cors(req,json({error:'Invalid receipt'},400));
  const demo=data.demo===true?1:0;
  const receiptHash=await sha256(providedReceipt);
  const existing=await d.prepare('SELECT id,status,demo FROM reports WHERE client_id=? AND receipt_hash=?').bind(input.clientId,receiptHash).first<any>();
  if(existing){if(Number(existing.demo)!==demo)return cors(req,json({error:'Submission identifier already used in another mode.'},409));return cors(req,json({id:existing.id,status:existing.status,duplicateSubmission:true},200));}
  const id=crypto.randomUUID(),now=new Date().toISOString();
  const checks:any={version:1,automatedAt:now,ai:{status:'not_run',note:'No detector result is accepted as proof of the incident.'},provenance:{status:'not_verified'},corroboration:{status:'needs_review'},flags:[]};
  let photoKey:null|string=null,photoHash:null|string=null,photoType:null|string=null,photoBytes:Uint8Array|null=null,rawPhoto:ArrayBuffer|null=null;
  const photo=form.get('photo');
  if(photo instanceof File&&photo.size){
   if(photo.size>4*1024*1024)return cors(req,json({error:'Photo must be under 4 MB'},413));
   const bytes=await photo.arrayBuffer();photoType=imageType(new Uint8Array(bytes));if(!photoType)return cors(req,json({error:'Use a JPEG, PNG, or WebP photograph'},400));
   if(!env.BUCKET&&photo.size>300000)return cors(req,json({error:'Please select a photo that can compress to 300 KB. Re-select it and retry.'},413));
   rawPhoto=bytes;
  }
  const hour=new Date().toISOString().slice(0,13),ip=req.headers.get('cf-connecting-ip')||'unknown';
  const rateId=await sha256(ip+':'+hour);const limit=await d.prepare('INSERT INTO rate_limits(id,count,expires_at) VALUES(?,1,?) ON CONFLICT(id) DO UPDATE SET count=count+1 RETURNING count').bind(rateId,new Date(Date.now()+3600000).toISOString()).first<any>();
  if(limit.count>12)return cors(req,json({error:'Please wait before sending more reports.'},429));
  if(rawPhoto&&photoType){
   const bytes=rawPhoto;
   photoHash=await sha256(bytes);
   const duplicate=await d.prepare('SELECT id FROM reports WHERE photo_hash=? AND demo=? LIMIT 1').bind(photoHash,demo).first();
   checks.duplicate={found:!!duplicate};if(duplicate)checks.flags.push('Image already appears in another report; it is not independent corroboration.');
   try{const meta=await exifr.parse(bytes,{gps:true,tiff:true,exif:true,iptc:false,xmp:false,icc:false,jfif:false,ihdr:false});
    checks.metadata={available:!!meta?.DateTimeOriginal||Number.isFinite(meta?.latitude),capturedAt:meta?.DateTimeOriginal?new Date(meta.DateTimeOriginal).toISOString():null};
    if(Number.isFinite(meta?.latitude)&&Number.isFinite(meta?.longitude)){const delta=distanceKm(input.lat,input.lon,meta.latitude,meta.longitude);checks.metadata.locationDistanceKm=Number(delta.toFixed(2));if(delta>5)checks.flags.push('Photo coordinates differ from the reported location by more than 5 km.');}
    if(meta?.DateTimeOriginal&&Math.abs(new Date(meta.DateTimeOriginal).getTime()-Date.parse(input.observedAt))>86400000)checks.flags.push('Photo date and observation date differ by more than one day; metadata can be edited.');
   }catch{checks.metadata={available:false};}
   const text=new TextDecoder('latin1').decode(bytes);checks.provenance={status:/c2pa|jumb/i.test(text)?'credentials_present_not_validated':'credentials_absent',note:'Presence or absence does not establish authenticity.'};
   if(/(Stable Diffusion|Midjourney|DALL-E|ComfyUI)/i.test(text))checks.flags.push('Generator-related metadata found; requires review and is not a reliable standalone verdict.');
   photoKey=env.BUCKET?'reports/'+id:'d1:'+id;
   if(env.BUCKET)await env.BUCKET.put(photoKey,bytes,{httpMetadata:{contentType:photoType}});
   else photoBytes=new Uint8Array(bytes);
  }else checks.flags.push('No photo supplied. Seek independent evidence.');
  if(Date.now()-Date.parse(input.observedAt)>6*3600000)checks.flags.push('Observation is more than 6 hours old.');
  const nearby=await d.prepare("SELECT lat,lon,photo_hash FROM reports WHERE category=? AND observed_at>? AND status IN ('pending','corroborated','reviewed') AND demo=? LIMIT 80").bind(input.category,new Date(Date.parse(input.observedAt)-3*3600000).toISOString(),demo).all<any>();
  checks.nearbyReports=nearby.results.filter((v:any)=>distanceKm(input.lat,input.lon,v.lat,v.lon)<1&&(!photoHash||v.photo_hash!==photoHash)).length;
  checks.note='These are evidence checks, not confirmation. Independent review is required.';
  const insertReport=d.prepare('INSERT INTO reports(id,client_id,receipt_hash,category,description,landmark,lat,lon,observed_at,created_at,updated_at,expires_at,status,photo_key,photo_hash,photo_type,checks,demo) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(id,input.clientId,receiptHash,input.category,input.description,input.landmark,input.lat,input.lon,input.observedAt,now,now,new Date(Date.parse(input.observedAt)+24*3600000).toISOString(),'pending',photoKey,photoHash,photoType,JSON.stringify(checks),demo);
  try{
   if(photoBytes){
    // A D1 batch is transactional: never acknowledge a report without its evidence image.
    await d.batch([insertReport,d.prepare('INSERT INTO report_photos(report_id,bytes,content_type,created_at) VALUES(?,?,?,?)').bind(id,photoBytes,photoType,now)]);
   } else await insertReport.run();
   // Reclaim expired evidence and rate-limit buckets as new reports arrive; photos remain private throughout their life.
   await d.prepare('DELETE FROM report_photos WHERE report_id IN (SELECT id FROM reports WHERE expires_at<?)').bind(now).run().catch(()=>{});
   await d.prepare('DELETE FROM rate_limits WHERE expires_at<?').bind(now).run().catch(()=>{});
  }catch(e){
   if(photoKey&&env.BUCKET){try{await env.BUCKET.delete(photoKey);}catch(delErr){console.warn('r2_cleanup_failed',{photoKey,error:delErr instanceof Error?delErr.name:'delete_error'});}}
   const retry=await d.prepare('SELECT id,status,demo FROM reports WHERE client_id=? AND receipt_hash=?').bind(input.clientId,receiptHash).first<any>();
   if(retry){if(Number(retry.demo)!==demo)return cors(req,json({error:'Submission identifier already used in another mode.'},409));return cors(req,json({id:retry.id,status:retry.status,duplicateSubmission:true}));}
   throw e;
  }
  return cors(req,json({id,status:'pending',checks},201));
 }
 const match=path.match(/^review\/([a-f0-9-]+)$/);
 if(match){
  const actor=await reviewer(req);if(actor!=='moderator')return cors(req,json({error:'Moderator write access required'},403));
  const body=await readJsonObject(req);if(!body)return cors(req,json({error:'Invalid JSON body'},400));
  const status=String(body.status);let note:string;try{note=cleanText(body.note,800);}catch(e){return cors(req,json({error:(e as Error).message},400));}
  if(!VALID_STATUSES.includes(status as any)||status==='pending'||note.length<10)return cors(req,json({error:'Choose a decision and give a reason (at least 10 characters).'},400));
  const version=Number(body.version);if(!Number.isInteger(version)||version<1)return cors(req,json({error:'Version is required'},400));
  const existing=await d.prepare('SELECT * FROM reports WHERE id=?').bind(match[1]).first<any>();if(!existing)return cors(req,json({error:'Not found'},404));
  if(status==='reviewed'&&body.independentEvidence!==true)return cors(req,json({error:'Record independent evidence before confirming.'},400));
  let hours=6;
  if(body.hours!==undefined){
   const raw=body.hours;
   if(typeof raw==='boolean'||raw===null||typeof raw==='object'||(typeof raw==='string'&&raw.trim()===''))return cors(req,json({error:'Validity hours must be a finite number between 1 and 48.'},400));
   const parsed=Number(raw);
   if(!Number.isFinite(parsed)||parsed<1||parsed>48)return cors(req,json({error:'Validity hours must be a finite number between 1 and 48.'},400));
   hours=parsed;
  }
  const now=new Date().toISOString(),expiry=new Date(Date.now()+hours*3600000).toISOString();
  const results=await d.batch([
   d.prepare('UPDATE reports SET status=?,review_note=?,reviewer=?,updated_at=?,expires_at=?,version=version+1 WHERE id=? AND version=?').bind(status,note,actor,now,expiry,match[1],version),
   d.prepare('INSERT INTO audit(id,report_id,actor,action,note,created_at) SELECT ?,id,?,?,?,? FROM reports WHERE id=? AND version=? AND changes()=1').bind(crypto.randomUUID(),actor,status,note,now,match[1],version+1)
  ]);
  if(!results[0].meta.changes)return cors(req,json({error:'This report changed. Refresh before reviewing.'},409));
  return cors(req,json({ok:true,status,version:version+1}));
 }
 if(path==='notices'){
  if((await reviewer(req))!=='moderator')return cors(req,json({error:'Moderator write access required'},403));
  const data=await readJsonObject(req);if(!data)return cors(req,json({error:'Invalid JSON body'},400));
  const kind=String(data.kind);if(!['open','closed','unknown'].includes(String(data.availability||'unknown')))return cors(req,json({error:'Invalid availability'},400));
  if(!['shelter','guidance'].includes(kind))return cors(req,json({error:'Invalid notice type'},400));
  let address:string|undefined;
  if(data.address!==undefined&&data.address!==null){
   let cleaned:string;try{cleaned=cleanText(data.address,300);}catch(e){return cors(req,json({error:(e as Error).message},400));}
   if(cleaned.length)address=cleaned;
  }
  let body:Record<string,unknown>;
  try{
   body={name:cleanText(data.name,120),detail:cleanText(data.detail,800),sourceUrl:cleanText(data.sourceUrl,500),lat:coordinate(data.lat,-90,90),lon:coordinate(data.lon,-180,180),availability:String(data.availability||'unknown'),sourceType:'app_reviewed',demo:!!data.demo,...(address?{address}:{})};
  }catch(e){return cors(req,json({error:(e as Error).message},400));}
  if(!isValidHttpsSourceUrl(String(body.sourceUrl))||String(body.name).length<3)return cors(req,json({error:'A valid HTTPS source URL and name are required'},400));
  if(String(body.detail).length<10)return cors(req,json({error:'Notice details must be at least 10 characters'},400));
  const id=crypto.randomUUID(),now=new Date().toISOString(),expiry=new Date(Date.now()+6*3600000).toISOString();
  await d.prepare('INSERT INTO notices(id,kind,body,created_at,expires_at,status) VALUES(?,?,?,?,?,?)').bind(id,kind,JSON.stringify(body),now,expiry,'active').run();return cors(req,json({id},201));
 }
 return cors(req,json({error:'Not found'},404));
 }catch(e){console.error('api_post_error',{path:pathLabel,error:e instanceof Error?e.name:'unknown'});return cors(req,json({error:'Request failed'},500));}}

return {GET, POST, OPTIONS};
}
