/** Offline development-only history + workflow summary. Never signs,
 * modifies content, executes release or verifies real-world source/signers.
 */
import { constants, closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createContentWorkbench, CONTENT_WORKBENCH_MAX_BYTES } from './content-workbench.mjs';
import { buildVersionHistory } from './content-version-history.mjs';
import { allowedHosts } from './content-review.mjs';
import { GameError } from './game.mjs';

const LIMIT=CONTENT_WORKBENCH_MAX_BYTES;
const invalid=()=>new GameError('CONTENT_REVIEW_QUEUE_INVALID','콘텐츠 이력과 검토 기록의 형식·연결을 확인해 주세요.',400);
const large=()=>new GameError('TOO_LARGE','콘텐츠 검토 목록 요청 또는 결과가 너무 큽니다.',413);
const check=ok=>{if(!ok)throw invalid();};
const plain=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&[Object.prototype,null].includes(Object.getPrototypeOf(x));
const exact=(x,keys)=>plain(x)&&Reflect.ownKeys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const STATES=new Set(['awaiting-evidence','evidence-awaiting-review','review-evidence-signature-valid',
  'release-evidence-signatures-valid','superseded-release-record','retirement-record-valid']);
const SECTIONS=new Set(['title','audience','sourceType','frameworkVersion','tiles','rounds','coverageNote','sourceRefs','opisRefs']);
const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const safeId=x=>typeof x==='string'&&/^[A-Z0-9-]{3,64}$/.test(x);
const version=x=>Number.isSafeInteger(x)&&x>=1;
const identity=r=>r.packId+'@'+r.version;
const countShape=v=>exact(v,['added','removed','changed'])&&Object.values(v).every(n=>Number.isSafeInteger(n)&&n>=0&&n<=100);
const cmp=(a,b)=>a.packId===b.packId?a.version-b.version:a.packId<b.packId?-1:1;

/** Snapshot each JSON value exactly once before both independent validators.
 * Workbench validates the full schema and cryptographic event/evidence linkage.
 */
function snapshot(value){
  let nodes=0,bytes=0;
  const seen=new WeakSet();
  function copy(x,depth){
    if(++nodes>50000||depth>16)throw large();
    if(x===null||typeof x==='boolean'){bytes+=5;return x;}
    if(typeof x==='number'){check(Number.isFinite(x));bytes+=32;return x;}
    if(typeof x==='string'){
      if(x.length>8192)throw large();
      check(!/-----BEGIN [A-Z0-9 ]*(?:PRIVATE|SECRET) KEY-----/i.test(x));
      bytes+=Buffer.byteLength(x,'utf8')+2;if(bytes>LIMIT)throw large();return x;
    }
    const arr=Array.isArray(x);
    check((arr||plain(x))&&!seen.has(x));seen.add(x);
    const keys=Reflect.ownKeys(x);
    if(keys.length>5001||arr&&x.length>5000)throw large();
    check(!arr||keys.length===x.length+1);
    const out=arr?[]:{};
    for(const k of keys){
      if(arr&&k==='length')continue;
      check(typeof k==='string'&&k.length<=128&&!['__proto__','prototype','constructor'].includes(k));
      check(!arr||/^\d+$/.test(k)&&String(Number(k))===k&&Number(k)<x.length);
      const d=Object.getOwnPropertyDescriptor(x,k);
      check(d?.enumerable&&Object.hasOwn(d,'value'));
      bytes+=Buffer.byteLength(k,'utf8')+3;if(bytes>LIMIT)throw large();
      out[k]=copy(d.value,depth+1);
    }
    return out;
  }
  const result=copy(value,0);
  if(Buffer.byteLength(JSON.stringify(result),'utf8')>LIMIT)throw large();
  return result;
}
function blockers(state,latest){
  const out=[];
  if(state==='awaiting-evidence')out.push('EVIDENCE_PENDING');
  if(['awaiting-evidence','evidence-awaiting-review'].includes(state))out.push('REVIEW_SIGNATURE_PENDING');
  if(['awaiting-evidence','evidence-awaiting-review','review-evidence-signature-valid'].includes(state))out.push('PUBLISH_SIGNATURE_PENDING');
  if(!latest||state==='superseded-release-record')out.push('SUPERSEDED_VERSION');
  if(state==='retirement-record-valid')out.push('RETIRED_VERSION');
  // No caller-supplied evidence/signature/hash has power to authorize release.
  out.push('SOURCE_IDENTITY_UNVERIFIED','SIGNER_IDENTITY_UNVERIFIED','ACTUAL_RELEASE_NOT_AUTHORIZED');
  return out;
}

export function buildReviewQueue(input,{sourceHosts=new Set()}={}){
  try{
    check(sourceHosts instanceof Set&&sourceHosts.size<=100&&[...sourceHosts].every(h=>typeof h==='string'&&!h.includes(',')));
    const opts={sourceHosts:allowedHosts([...sourceHosts].join(','))};
    const data=snapshot(input);
    check(exact(data,['bundle','evidence','events','trust']));
    const summary=createContentWorkbench({bundle:data.bundle,...opts}).validateCandidate(data);
    const history=buildVersionHistory(data.bundle,opts);
    check(Array.isArray(history)&&Array.isArray(summary.records)&&history.length===summary.records.length&&history.length<=500);
    const audited=new Map(),latestVersions=new Map();
    for(const r of summary.records){
      check(safeId(r.packId)&&version(r.version)&&digest(r.hash)&&STATES.has(r.workflowState)&&!audited.has(identity(r)));
      audited.set(identity(r),r);
      latestVersions.set(r.packId,Math.max(latestVersions.get(r.packId)??0,r.version));
    }
    const seen=new Set();
    const records=history.map(h=>{
      const id=identity(h),a=audited.get(id);
      check(a&&a.hash===h.hash&&!seen.has(id));seen.add(id);
      check(['initial','revision'].includes(h.kind)&&
        (h.kind==='initial'?h.version===1&&h.priorHash===null:h.version>1&&digest(h.priorHash)&&audited.get(h.packId+'@'+(h.version-1))?.hash===h.priorHash));
      check(Array.isArray(h.changedSections)&&h.changedSections.every(s=>SECTIONS.has(s))&&new Set(h.changedSections).size===h.changedSections.length&&
        countShape(h.tileChanges)&&countShape(h.roundChanges));
      const latest=latestVersions.get(h.packId)===h.version;
      // Explicit projection (never include evidence hash, source refs, titles,
      // raw answers, key IDs, signatures, notes or unexpected history fields).
      return {packId:a.packId,version:a.version,hash:a.hash,priorHash:h.priorHash,kind:h.kind,
        changedSections:[...h.changedSections],
        tileChanges:{added:h.tileChanges.added,removed:h.tileChanges.removed,changed:h.tileChanges.changed},
        roundChanges:{added:h.roundChanges.added,removed:h.roundChanges.removed,changed:h.roundChanges.changed},
        workflowState:a.workflowState,latest,blockers:blockers(a.workflowState,latest)};
    }).sort(cmp);
    check(seen.size===audited.size);
    const counts={packs:latestVersions.size,versions:records.length,latest:records.filter(r=>r.latest).length,
      awaitingEvidence:records.filter(r=>r.workflowState==='awaiting-evidence').length,
      awaitingReview:records.filter(r=>r.workflowState==='evidence-awaiting-review').length,
      reviewRecords:records.filter(r=>r.workflowState==='review-evidence-signature-valid').length,
      currentReleaseRecords:records.filter(r=>r.workflowState==='release-evidence-signatures-valid').length};
    const result={mode:'development-review-queue',approvedForProduction:false,releaseExecuted:false,
      sourceProofVerification:'not-performed',signerIdentityVerification:'not-performed',records,counts};
    if(Buffer.byteLength(JSON.stringify(result),'utf8')>LIMIT)throw large();
    return result;
  }catch(e){
    if(e instanceof GameError&&e.code==='TOO_LARGE')throw large();
    throw invalid();
  }
}

function readLocalJson(path){
  const fd=openSync(path,constants.O_RDONLY|constants.O_NONBLOCK);
  try{
    const stat=fstatSync(fd);check(stat.isFile());if(stat.size>LIMIT)throw large();
    const buf=Buffer.alloc(stat.size+1);let offset=0;
    while(offset<buf.length){const n=readSync(fd,buf,offset,buf.length-offset,null);if(!n)break;offset+=n;}
    check(offset===stat.size);return JSON.parse(buf.subarray(0,offset).toString('utf8'));
  }finally{closeSync(fd);}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  try{
    const args=process.argv.slice(2);check(args.length<=2);
    const opts={sourceHosts:allowedHosts(args[1]||'')};
    const input=args.length?readLocalJson(args[0]):{bundle:readLocalJson(fileURLToPath(new URL('./content-bundle.json',import.meta.url))),evidence:[],events:[],trust:[]};
    const {records,...summary}=buildReviewQueue(input,opts);
    console.log(JSON.stringify(summary));
  }catch{
    console.error('CONTENT_REVIEW_QUEUE_FAILED: INVALID_OR_UNVERIFIED_INPUT');
    process.exitCode=1;
  }
}
