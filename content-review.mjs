/** Offline draft intake and detached review/publish verification.
 * Never connects to production, never signs or approves content automatically.
 * The game runtime remains explicitly development-only and loads draft packs.
 */
import { createHash, createPublicKey, sign, verify } from 'node:crypto';
import { readFileSync, writeFileSync, openSync, fstatSync, closeSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { validatePack } from './game.mjs';

const fail = message => { throw new Error('Content review: '+message); };
const check = (ok,message) => { if (!ok) fail(message); };
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x) &&
  (Object.getPrototypeOf(x) === Object.prototype || Object.getPrototypeOf(x) === null);
const fields = (x,required,optional=[]) => {
  check(object(x),'expected plain object');
  check(required.every(k=>Object.hasOwn(x,k)) && Object.keys(x).every(k=>required.includes(k)||optional.includes(k)),'missing/unknown fields');
};
const text = (x,max=600) => typeof x==='string' && x.trim().length>0 && x.length<=max &&
  !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]|<\s*\/?\s*[a-z!]|-----BEGIN [A-Z ]*PRIVATE KEY-----/i.test(x);
const list = (x,min,max,pred) => Array.isArray(x)&&x.length>=min&&x.length<=max&&x.every(pred)&&new Set(x).size===x.length;
const safeId = x => typeof x==='string'&&/^[A-Z0-9-]{3,64}$/.test(x);
const certId = x => typeof x==='string'&&/^[a-zA-Z0-9_-]{3,64}$/.test(x);
const version = x => Number.isSafeInteger(x)&&x>=1;
const hash = x => typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const iso = x => typeof x==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x;
const roles = ['all','employee','junior','middle','senior'];
const actions = ['review','publish','retire'];

export function canonicalJson(value) {
  if (value===null || typeof value==='string' || typeof value==='boolean') return JSON.stringify(value);
  if (typeof value==='number') { check(Number.isFinite(value),'nonfinite number');return JSON.stringify(value); }
  if (Array.isArray(value)) return '['+value.map(canonicalJson).join(',')+']';
  check(object(value),'non-JSON value');
  const keys=Object.keys(value).sort();
  check(!keys.some(k=>['__proto__','constructor','prototype'].includes(k)),'unsafe property');
  return '{'+keys.map(k=>JSON.stringify(k)+':'+canonicalJson(value[k])).join(',')+'}';
}
export const canonicalHash = value => createHash('sha256').update(canonicalJson(value),'utf8').digest('hex');
export const reviewHash = (bundle,pack) => canonicalHash({schema:'nsc006-review-v1',framework:bundle.framework,behaviors:bundle.behaviors,pack});
const keyFor = (id,v) => id+'@'+v;
const sourceAllowed = (url,hosts) => {
  try { const u=new URL(url);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!u.hash&&hosts.has(u.hostname.toLowerCase())&&![...u.searchParams.keys()].some(k=>/token|secret|password|signature|api[-_]?key|credential/i.test(k)); } catch {return false;}
};
export function allowedHosts(raw='') {
  const hosts=new Set(raw.split(',').map(v=>v.trim().toLowerCase()).filter(Boolean));
  for(const h of hosts)check(/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(h)&&h.includes('.')&&!/^\d+(?:\.\d+){3}$/.test(h)&&!h.endsWith('.local')&&!h.endsWith('.internal')&&!h.endsWith('.localhost'),'public source host must be explicitly authorized');
  return hosts;
}
function validateReferenceBundle(bundle) {
  fields(bundle,['framework','behaviors','packs']);
  const {framework:f,behaviors:b}=bundle;
  fields(f,['schemaVersion','source','principles']);fields(b,['schemaVersion','source','behaviors']);
  check(f.schemaVersion==='1.0'&&b.schemaVersion==='1.0','reference schema');
  check(object(f.source)&&object(b.source)&&f.source.type==='user_supplied'&&b.source.type==='user_supplied'&&typeof f.source.receivedAt==='string'&&f.source.receivedAt===b.source.receivedAt&&/^\d{4}-\d{2}-\d{2}$/.test(f.source.receivedAt),'reference provenance');
  check(Array.isArray(f.principles)&&f.principles.length===10,'10 principles');
  const pids=new Set(),attrs=new Set(),nums=new Set();
  for(const p of f.principles){
    fields(p,['id','number','title','english','attributes']);
    check(/^[A-Z]{2}$/.test(p.id)&&!pids.has(p.id)&&Number.isInteger(p.number)&&p.number>=1&&p.number<=10&&!nums.has(p.number)&&text(p.title,200)&&text(p.english,100),'invalid principle');
    pids.add(p.id);nums.add(p.number);
    check(Array.isArray(p.attributes)&&p.attributes.length>=1&&p.attributes.length<=9,'attribute group');
    for(const a of p.attributes){
      fields(a,['id','title','definition']);
      check(new RegExp('^'+p.id+'[1-9]$').test(a.id)&&!attrs.has(a.id)&&text(a.title,100)&&text(a.definition,1500),'invalid attribute');attrs.add(a.id);
    }
  }
  check(attrs.size===40,'40 distinct attributes');
  check(Array.isArray(b.behaviors)&&b.behaviors.length>=1&&b.behaviors.length<=2000,'behavior count');
  const bid=new Set();
  for(const x of b.behaviors){
    fields(x,['id','role','principleId','label','contentType','sourceRef','attributeRefs','reviewStatus']);
    check(text(x.id,80)&&!bid.has(x.id)&&roles.slice(1).includes(x.role)&&pids.has(x.principleId)&&text(x.label,200)&&text(x.sourceRef,320)&&x.contentType==='educational_paraphrase'&&x.reviewStatus==='draft'&&list(x.attributeRefs,0,5,a=>attrs.has(a)&&a.startsWith(x.principleId)),'invalid behavior');bid.add(x.id);
  }
  check(Array.isArray(bundle.packs)&&bundle.packs.length<=500,'pack archive size');
  return 'user-provided-'+f.source.receivedAt;
}
export function validateDraftPack(bundle,p,{sourceHosts=new Set()}={}) {
  const frameworkVersion=validateReferenceBundle(bundle);
  fields(p,['schemaVersion','packId','version','status','title','sourceType','audience','frameworkVersion','review','tiles','rounds'],['coverageNote']);
  check(p.schemaVersion==='1.0'&&safeId(p.packId)&&version(p.version)&&p.status==='draft'&&p.review===null&&p.frameworkVersion===frameworkVersion&&text(p.title,100)&&list(p.audience,1,5,x=>roles.includes(x))&&(!p.audience.includes('all')||p.audience.length===1),'draft header');
  check(['user_guidelines_fictional_example','opis_derived','mixed'].includes(p.sourceType),'source type');
  if(Object.hasOwn(p,'coverageNote'))check(text(p.coverageNote,600),'coverage note');
  check(Array.isArray(p.tiles)&&p.tiles.length===9,'9 tiles');
  for(const t of p.tiles){
    fields(t,['id','label','principleRefs','attributeRefs','behaviorRefs','contentType','sourceRef','reviewStatus']);
    check(/^B[0-9]{2}$/.test(t.id)&&text(t.label,50)&&list(t.principleRefs,1,3,v=>/^[A-Z]{2}$/.test(v))&&list(t.attributeRefs,0,5,v=>/^[A-Z]{2}[1-9]$/.test(v))&&list(t.behaviorRefs,0,5,v=>text(v,80))&&t.contentType==='educational_paraphrase'&&t.reviewStatus==='draft'&&text(t.sourceRef,320),'tile contract');
  }
  check(Array.isArray(p.rounds)&&p.rounds.length>=5&&p.rounds.length<=12,'round count');
  let sourced=0;
  for(const r of p.rounds){
    fields(r,['id','scenario','scenarioType','acceptedTileIds','explanation','sourceRefs','reviewStatus'],['opisSources']);
    // Even a public report-derived lesson is a fictional case about behavioral
    // choices. Do not publish actual plant operating instructions or raw reports.
    check(/^R[0-9]{2}$/.test(r.id)&&r.scenarioType==='fictional'&&text(r.scenario,240)&&text(r.explanation,600)&&list(r.acceptedTileIds,1,9,v=>/^B[0-9]{2}$/.test(v))&&list(r.sourceRefs,1,30,v=>text(v,160))&&r.reviewStatus==='draft','fictional round contract');
    if(Object.hasOwn(r,'opisSources')){
      check(Array.isArray(r.opisSources)&&r.opisSources.length>=1&&r.opisSources.length<=5,'source list');
      const seen=new Set();
      for(const q of r.opisSources){
        fields(q,['eventId','documentTitle','documentType','pageRef','url']);
        check(text(q.eventId,120)&&text(q.documentTitle,200)&&['incident_report','rating_committee','other_public'].includes(q.documentType)&&text(q.pageRef,80)&&text(q.url,600)&&sourceAllowed(q.url,sourceHosts),'public report provenance/host');
        const k=canonicalHash(q);check(!seen.has(k),'duplicate source');seen.add(k);
      }
      sourced++;
    }
  }
  check(p.sourceType==='user_guidelines_fictional_example'?sourced===0:p.sourceType==='opis_derived'?sourced===p.rounds.length:sourced>0,'source type/provenance mismatch');
  validatePack(p,bundle.framework,bundle.behaviors);
  return p;
}
export function validateCatalog(bundle,opts={}) {
  validateReferenceBundle(bundle);
  const seen=new Set(),histories=new Map();
  for(const p of bundle.packs){validateDraftPack(bundle,p,opts);const k=keyFor(p.packId,p.version);check(!seen.has(k),'duplicate immutable version '+k);seen.add(k);
    const h=histories.get(p.packId)||[];h.push(p.version);histories.set(p.packId,h);
  }
  for(const [id,h] of histories){h.sort((a,b)=>a-b);check(h.every((v,i)=>v===i+1),'version history must be contiguous: '+id);}
  return bundle;
}
export function newestDraftPacks(bundle,opts={}) {
  validateCatalog(bundle,opts);const newest=new Map();
  for(const p of bundle.packs)if(!newest.has(p.packId)||newest.get(p.packId).version<p.version)newest.set(p.packId,p);
  return [...newest.values()].map(p=>structuredClone(p));
}
export function stageDraft(bundle,candidate,opts={}) {
  validateCatalog(bundle,opts);validateDraftPack(bundle,candidate,opts);
  const versions=bundle.packs.filter(p=>p.packId===candidate.packId);
  const same=versions.find(p=>p.version===candidate.version);
  if(same){check(reviewHash(bundle,same)===reviewHash(bundle,candidate),'existing version is immutable; create next version');return structuredClone(bundle);}
  check(candidate.version===1+Math.max(0,...versions.map(p=>p.version)),'new version must be next integer');
  const next=structuredClone(bundle);next.packs.push(structuredClone(candidate));validateCatalog(next,opts);return next;
}

// Detached events are not part of the AI-authored draft. Review and release
// require explicitly trusted Ed25519 keys for distinct roles.
export function reviewRequest(bundle,packId,packVersion,action,keyId,note,occurredAt=new Date().toISOString(),opts={}) {
  validateCatalog(bundle,opts);const pack=bundle.packs.find(p=>p.packId===packId&&p.version===packVersion);
  check(pack&&actions.includes(action)&&certId(keyId)&&text(note,500)&&iso(occurredAt),'invalid review request');
  return {schemaVersion:1,packId,packVersion,contentHash:reviewHash(bundle,pack),action,keyId,occurredAt,note};
}
function validatePayload(p) {
  fields(p,['schemaVersion','packId','packVersion','contentHash','action','keyId','occurredAt','note']);
  check(p.schemaVersion===1&&safeId(p.packId)&&version(p.packVersion)&&hash(p.contentHash)&&actions.includes(p.action)&&certId(p.keyId)&&iso(p.occurredAt)&&text(p.note,500),'invalid event payload');
}
export function signReviewRequest(payload,privateKey) {
  validatePayload(payload);
  return {...payload,signature:sign(null,Buffer.from(canonicalJson(payload)),privateKey).toString('base64url')};
}
export function reviewCatalog(bundle,events,trust,opts={}) {
  validateCatalog(bundle,opts);check(Array.isArray(events)&&events.length<=5000&&Array.isArray(trust)&&trust.length<=100,'review log/trust size');
  const keys=new Map(),fingerprints=new Set();
  for(const k of trust){
    fields(k,['keyId','role','publicKeyPem']);
    check(certId(k.keyId)&&!keys.has(k.keyId)&&['reviewer','publisher'].includes(k.role)&&typeof k.publicKeyPem==='string'&&k.publicKeyPem.length<=4096,'trusted reviewer contract');
    const key=createPublicKey(k.publicKeyPem);check(key.asymmetricKeyType==='ed25519','Ed25519 public key required');const fingerprint=createHash('sha256').update(key.export({type:'spki',format:'der'})).digest('hex');check(!fingerprints.has(fingerprint),'duplicate key material across roles');fingerprints.add(fingerprint);keys.set(k.keyId,{role:k.role,key});
  }
  const catalog=new Map(bundle.packs.map(p=>[keyFor(p.packId,p.version),{packId:p.packId,version:p.version,title:p.title,hash:reviewHash(bundle,p),status:'draft',lastAt:null,reviewer:null}]));
  for(const event of events){
    check(object(event),'event object');const {signature,...payload}=event;validatePayload(payload);
    check(typeof signature==='string'&&/^[A-Za-z0-9_-]{86}$/.test(signature),'invalid signature encoding');
    const signer=keys.get(payload.keyId),record=catalog.get(keyFor(payload.packId,payload.packVersion));
    check(record&&record.hash===payload.contentHash,'event version/hash mismatch');
    check(signer&&verify(null,Buffer.from(canonicalJson(payload)),signer.key,Buffer.from(signature,'base64url')),'untrusted or tampered signature');
    check(!record.lastAt||payload.occurredAt>=record.lastAt,'event order');
    if(payload.action==='review'){check(signer.role==='reviewer'&&record.status==='draft','review role/state');record.status='reviewed';record.reviewer=payload.keyId;}
    else if(payload.action==='publish'){check(signer.role==='publisher'&&record.status==='reviewed'&&record.reviewer!==payload.keyId,'publication requires separate reviewed version and publisher');record.status='published';}
    else {check(signer.role==='publisher'&&record.status==='published','retire role/state');record.status='retired';}
    record.lastAt=payload.occurredAt;
  }
  return [...catalog.values()];
}
export function publishedCatalog(bundle,events,trust,opts={}) {
  const verified=reviewCatalog(bundle,events,trust,opts);
  const active=new Map();
  for(const r of verified)if(['published','retired'].includes(r.status)&&(!active.has(r.packId)||active.get(r.packId).version<r.version))active.set(r.packId,r);
  // Retiring the latest released version does not silently resurrect an older release.
  return [...active.values()].filter(r=>r.status==='published').map(({packId,version,title,hash,status})=>({packId,version,title,hash,status}));
}
export function readJsonFile(path,maxBytes=4*1024*1024) {
  // One open file descriptor for the size check and the read, so the file cannot be swapped in between.
  const fd=openSync(path,'r');
  try{const st=fstatSync(fd);check(st.isFile()&&st.size<=maxBytes,'file must be bounded JSON');return JSON.parse(readFileSync(fd,'utf8'));}
  finally{closeSync(fd);}
}
const writeNew=(path,data)=>writeFileSync(path,JSON.stringify(data,null,2)+'\n',{flag:'wx',mode:0o600});
const defaultBundle=fileURLToPath(new URL('./content-bundle.json',import.meta.url));
function main(args) {
  const [cmd,...rest]=args;const opts={sourceHosts:allowedHosts(process.env.CONTENT_PUBLIC_SOURCE_HOSTS||'')};
  if(cmd==='validate'&&rest.length<=1){
    const b=readJsonFile(rest[0]||defaultBundle);validateCatalog(b,opts);
    console.log(JSON.stringify({valid:true,versions:reviewCatalog(b,[],[],opts),runtime:'development-only'},null,2));return;
  }
  if(cmd==='stage'&&rest.length===3){const [catalog,candidate,out]=rest;writeNew(out,stageDraft(readJsonFile(catalog),readJsonFile(candidate),opts));console.log('Draft staged; source unchanged.');return;}
  if(cmd==='request'&&rest.length===7){const [catalog,id,v,action,keyId,note,out]=rest;writeNew(out,reviewRequest(readJsonFile(catalog),id,Number(v),action,keyId,note,new Date().toISOString(),opts));console.log('Unsigned review request created.');return;}
  if(cmd==='sign'&&rest.length===3){const [request,keyPath,out]=rest;const signed=signReviewRequest(readJsonFile(request),readFileSync(keyPath,'utf8'));writeNew(out,signed);console.log('Detached event signed; publication still requires trusted verification.');return;}
  if(cmd==='verify'&&rest.length===3){const [catalog,log,trust]=rest;const b=readJsonFile(catalog),l=readJsonFile(log),k=readJsonFile(trust);console.log(JSON.stringify({catalog:reviewCatalog(b,l,k,opts),published:publishedCatalog(b,l,k,opts),runtime:'development-only'},null,2));return;}
  fail('usage: validate [bundle] | stage BUNDLE CANDIDATE OUT | request BUNDLE ID VERSION ACTION KEY_ID NOTE OUT | sign REQUEST PRIVATE_KEY OUT | verify BUNDLE EVENTS TRUST');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  try{main(process.argv.slice(2));}catch(e){console.error(e.message);process.exitCode=1;}
}
