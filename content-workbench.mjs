/** Development-only content workstation: bounded, read-only preview.
 * No storage, signing, network access, identity verification or release gate.
 */
import {auditApprovalWorkflow} from './approval-workflow.mjs';
import {GameError} from './game.mjs';
import {allowedHosts} from './content-review.mjs';

export const CONTENT_WORKBENCH_MAX_BYTES=512*1024;
const MAX_NODES=50000,MAX_DEPTH=16,MAX_ARRAY=5000,MAX_STRING=8192;
const invalid=()=>new GameError('CONTENT_VALIDATION_FAILED','콘텐츠 또는 검토 증빙의 형식·연결을 확인해 주세요.',400);
const large=()=>new GameError('TOO_LARGE','콘텐츠 검토 요청이 너무 큽니다.',413);
const plain=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&[Object.prototype,null].includes(Object.getPrototypeOf(x));
const exact=(x,keys)=>plain(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const safeKey=k=>!['__proto__','prototype','constructor'].includes(k);
const privateMaterial=/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/i;

/** Bound direct service inputs too (not just the HTTP body); reject getters,
 * non-JSON properties, cycle/shared-object graphs and private key markers.
 * A descriptor-based private copy avoids invoking untrusted getters.
 */
function boundedCopy(value) {
  let nodes=0,approxBytes=0;
  const seen=new WeakSet();
  function visit(x,depth){
    if(++nodes>MAX_NODES||depth>MAX_DEPTH)throw large();
    if(x===null||typeof x==='boolean'){approxBytes+=5;return x;}
    if(typeof x==='number'){if(!Number.isFinite(x))throw invalid();approxBytes+=32;return x;}
    if(typeof x==='string'){
      if(x.length>MAX_STRING)throw large();
      if(privateMaterial.test(x))throw invalid();
      approxBytes+=Buffer.byteLength(x,'utf8')+2;
      if(approxBytes>CONTENT_WORKBENCH_MAX_BYTES)throw large();
      return x;
    }
    if(!plain(x)&&!Array.isArray(x))throw invalid();
    if(seen.has(x))throw invalid();seen.add(x);
    if(Array.isArray(x)&&x.length>MAX_ARRAY)throw large();
    const keys=Reflect.ownKeys(x);
    if(keys.length>MAX_ARRAY+1)throw large();
    const isArray=Array.isArray(x);
    const copy=isArray?[]:{};
    if(isArray&&keys.length!==x.length+1)throw invalid();
    for(const k of keys){
      if(isArray&&k==='length')continue;
      if(typeof k!=='string'||!safeKey(k)||k.length>128)throw invalid();
      if(isArray&&(!/^\d+$/.test(k)||String(Number(k))!==k||Number(k)>=x.length))throw invalid();
      const d=Object.getOwnPropertyDescriptor(x,k);
      if(!d?.enumerable||!Object.hasOwn(d,'value'))throw invalid();
      approxBytes+=Buffer.byteLength(k,'utf8')+3;
      if(approxBytes>CONTENT_WORKBENCH_MAX_BYTES)throw large();
      copy[k]=visit(d.value,depth+1);
    }
    approxBytes+=2;
    return copy;
  }
  const copy=visit(value,0);
  if(Buffer.byteLength(JSON.stringify(copy),'utf8')>CONTENT_WORKBENCH_MAX_BYTES)throw large();
  return copy;
}

function validateSourceMetadata(bundle) {
  for(const s of [bundle?.framework?.source,bundle?.behaviors?.source]){
    if(!exact(s,['title','type','receivedAt','officialEdition','note'])||
      typeof s.title!=='string'||s.title.length>200||
      typeof s.note!=='string'||s.note.length>1000||
      (s.officialEdition!==null&&(typeof s.officialEdition!=='string'||s.officialEdition.length>200)))throw invalid();
  }
}
function validatePublicTrust(trust) {
  if(!Array.isArray(trust)||trust.length>100)throw invalid();
  for(const k of trust){
    if(!exact(k,['keyId','role','publicKeyPem'])||typeof k.publicKeyPem!=='string'||
      !/^-----BEGIN PUBLIC KEY-----\r?\n[A-Za-z0-9+/=\r\n]+\r?\n-----END PUBLIC KEY-----(?:\r?\n)?$/.test(k.publicKeyPem))throw invalid();
  }
}
function out(audit,trustBasis){
  return {
    mode:'development-read-only',
    approvedForProduction:false,releaseExecuted:false,
    sourceProofVerification:'not-performed',
    signerIdentityVerification:'not-performed',
    trustBasis,
    records:audit.records.map(({packId,version,hash,workflowState,evidenceHash})=>({packId,version,hash,workflowState,evidenceHash})),
    counts:{packs:audit.counts.packs,awaitingEvidence:audit.counts.awaitingEvidence,awaitingReview:audit.counts.awaitingReview,reviewRecords:audit.counts.reviewRecords,currentReleaseRecords:audit.counts.currentReleaseRecords},
  };
}
const guarded=fn=>{
  try{return fn();}catch(e){
    // Never echo inherited validator detail, candidate data, trust material,
    // or filesystem information in a service/API response.
    if(e instanceof GameError&&e.code==='TOO_LARGE')throw large();
    throw invalid();
  }
};

export function createContentWorkbench({bundle,sourceHosts=new Set()}={}) {
  return guarded(()=>{
    if(!(sourceHosts instanceof Set)||sourceHosts.size>100||[...sourceHosts].some(h=>typeof h!=='string'||h.includes(',')))throw invalid();
    const opts={sourceHosts:allowedHosts([...sourceHosts].join(','))};
    const base=boundedCopy(bundle);
    validateSourceMetadata(base);
    const baseResult=out(auditApprovalWorkflow(base,[],[],[],opts),'none');
    return Object.freeze({
      catalog:()=>structuredClone(baseResult),
      validateCandidate:input=>guarded(()=>{
        const copy=boundedCopy(input);
        if(!exact(copy,['bundle','evidence','events','trust']))throw invalid();
        if(!Array.isArray(copy.evidence)||!Array.isArray(copy.events)||copy.evidence.length>500||copy.events.length>5000)throw invalid();
        validateSourceMetadata(copy.bundle);
        validatePublicTrust(copy.trust);
        const audit=auditApprovalWorkflow(copy.bundle,copy.evidence,copy.events,copy.trust,opts);
        return out(audit,'caller-supplied-preview');
      }),
    });
  });
}
