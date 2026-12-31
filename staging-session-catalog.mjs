/** Synthetic, evidence-bound catalog for isolated session rehearsals.
 * No filesystem/environment fallback, runtime authorization, network, signing
 * or writes. Both independent pins and the candidate are explicit inputs.
 */
import {createStagingEvidenceBridge} from './staging-evidence-bridge.mjs';
import {validatePack} from './game.mjs';

const invalid=()=>Object.assign(new Error('STAGING_SESSION_CATALOG_INVALID'),{code:'STAGING_SESSION_CATALOG_INVALID'});
const wrongPack=()=>Object.assign(new Error('EXACT_EVIDENCE_BOUND_PACK_REQUIRED'),{code:'EXACT_EVIDENCE_BOUND_PACK_REQUIRED'});
const plain=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&[Object.prototype,null].includes(Object.getPrototypeOf(x));
const exact=(x,keys)=>plain(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));

/** Bounded data-only copy ahead of external bridge's structuredClone.
 * Reject getters, cycles, special objects and private-key markers. Repeated
 * references in plain input are independently copied, as JSON would do.
 */
function copyJson(input){
  const active=new WeakSet();let nodes=0,bytes=0;
  const max=8*1024*1024;
  function visit(x,depth){
    if(++nodes>200000||depth>18||bytes>max)throw invalid();
    if(x===null||typeof x==='boolean'){bytes+=5;return x;}
    if(typeof x==='number'){if(!Number.isFinite(x))throw invalid();bytes+=32;return x;}
    if(typeof x==='string'){
      if(x.length>8192||/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/i.test(x))throw invalid();
      bytes+=Buffer.byteLength(x,'utf8')+2;if(bytes>max)throw invalid();return x;
    }
    const arr=Array.isArray(x);
    if((!arr&&!plain(x))||active.has(x))throw invalid();
    active.add(x);
    if(arr&&x.length>5000)throw invalid();
    const keys=Reflect.ownKeys(x);
    if(keys.length>5001||(arr&&keys.length!==x.length+1))throw invalid();
    const out=arr?[]:{};
    for(const k of keys){
      if(arr&&k==='length')continue;
      if(typeof k!=='string'||['__proto__','prototype','constructor'].includes(k)||k.length>128)throw invalid();
      if(arr&&(!/^\d+$/.test(k)||String(Number(k))!==k||Number(k)>=x.length))throw invalid();
      const d=Object.getOwnPropertyDescriptor(x,k);
      if(!d?.enumerable||!Object.hasOwn(d,'value'))throw invalid();
      bytes+=Buffer.byteLength(k,'utf8')+3;if(bytes>max)throw invalid();
      out[k]=visit(d.value,depth+1);
    }
    active.delete(x);return out;
  }
  const copied=visit(input,0);
  if(Buffer.byteLength(JSON.stringify(copied),'utf8')>max)throw invalid();
  return copied;
}

export function createStagingSessionCatalog(args={}){
  try{
    const copied=copyJson(args);
    if(!exact(copied,['releasePin','evidencePin','input'])||
        !plain(copied.releasePin)||!plain(copied.evidencePin)||!plain(copied.input))throw invalid();
    const {releasePin,evidencePin,input}=copied;
    const selected=createStagingEvidenceBridge({releasePin,evidencePin}).loadCandidate(input);
    const {framework,behaviors}=input.candidate.bundle;
    const selection=new Map();
    for(const p of selected.listPacks()){
      const pack=selected.loadPack(p.packId,p.version,p.hash,p.evidenceHash);
      // Rehearsals never take actual OPIS-derived/mixed content, even when
      // independent synthetic pins and signature records validate its shape.
      if(pack.sourceType!=='user_guidelines_fictional_example'||pack.status!=='draft'||pack.review!==null||
        !pack.rounds.every(r=>r.scenarioType==='fictional'&&!Object.hasOwn(r,'opisSources')))throw invalid();
      validatePack(pack,framework,behaviors);
      selection.set(p.packId,Object.freeze({packId:p.packId,version:p.version,hash:p.hash,evidenceHash:p.evidenceHash}));
    }
    if(!selection.size)throw invalid();
    const list=Object.freeze([...selection.values()]);
    return Object.freeze({
      summary:Object.freeze({...selected.summary}),
      listPacks:()=>list,
      loadPack(packId,version,hash,evidenceHash){
        const expected=selection.get(packId);
        if(!expected||expected.version!==version||expected.hash!==hash||expected.evidenceHash!==evidenceHash)throw wrongPack();
        try{return selected.loadPack(packId,version,hash,evidenceHash);}
        catch{throw wrongPack();}
      },
    });
  }catch{
    // Deliberately avoid inherited error details and any supplied pin/key/text.
    throw invalid();
  }
}
