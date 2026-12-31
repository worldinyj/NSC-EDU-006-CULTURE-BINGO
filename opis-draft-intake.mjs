/** Offline development-only intake of fictional behavioral drafts with public
 * source metadata. Does not fetch, inspect, verify rights, sign, publish or store.
 */
import { constants, closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { allowedHosts, canonicalHash, reviewHash, stageDraft } from './content-review.mjs';
import { createContentWorkbench, CONTENT_WORKBENCH_MAX_BYTES } from './content-workbench.mjs';
import { validateOpisManifest, matchOpisRoundSources } from './opis-provenance.mjs';
import { GameError } from './game.mjs';

const LIMIT=CONTENT_WORKBENCH_MAX_BYTES;
const invalid=()=>new GameError('OPIS_DRAFT_INTAKE_INVALID','공개 출처 메타데이터와 가상 교육 초안의 형식·연결을 확인해 주세요.',400);
const large=()=>new GameError('TOO_LARGE','가상 교육 초안 요청 또는 결과가 너무 큽니다.',413);
const check=(ok)=>{if(!ok)throw invalid();};
const plain=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&[Object.prototype,null].includes(Object.getPrototypeOf(x));
const exact=(x,keys)=>plain(x)&&Reflect.ownKeys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const sensitive=/(?:-----BEGIN [A-Z0-9 ]*(?:PRIVATE|SECRET) KEY-----|\b(?:Bearer|Basic)\s+[A-Za-z0-9._=-]{12,}|\b(?:api[_ -]?key|access[_ -]?token|password|secret[_ -]?key)\s*[:=]\s*\S+|[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|\b(?:010|011|016|017|018|019|02|0[3-6][1-5])[- .]?\d{3,4}[- .]?\d{4}\b|\b\+82[- .]?\d{1,2}[- .]?\d{3,4}[- .]?\d{4}\b|\b\d{6}[- ]?[1-4]\d{6}\b)/i;
const privateField=/^(?:proto|prototype|constructor|privatekey|privatekeypem|password|passwd|secret|token|apikey|authorization|credentials?|sessiontoken|accesstoken|refreshtoken|studentnames?|studentids?|learner|learnername|learnerid|employeeid|participantid|participantname|revieweremail|studentemail|email|phone|screenshots?|rawchoices|rawresponse)$/;
const technical=/(?:https?:\/\/|\b(?:ssh|sudo|curl|powershell)\s+\S+|\b\d+(?:\.\d+)?\s*(?:MPa|kPa|psi|rpm|MWt|MWe|kV|bar|°C|℃|mSv|Gy)\b|(?:밸브|제어봉|차단기|펌프|안전주입|인터록|보호계통)[^.!?\n]{0,36}(?:수동으로\s*(?:열|닫|기동|정지|해제|차단)|우회|강제\s*해제|설정값\s*변경)|\b(?:bypass|disable|override|exploit|vulnerability)\b|(?:취약점|사각지대|우회\s*방법|설비\s*조작\s*절차)|(?:고리|한빛|한울|월성|신고리|새울|신한울)\s*(?:\d+\s*호기|원전)|\b(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2})\b|\b(?:19|20)\d{2}년\s*\d{1,2}월)/iu;

/** Clone strictly bounded JSON before accessing fields, never invoke accessors. */
function boundedCopy(root){
  let nodes=0,bytes=0;
  const active=new WeakSet();
  function visit(x,depth){
    if(++nodes>50000||depth>16)throw large();
    if(x===null||typeof x==='boolean'){bytes+=5;return x;}
    if(typeof x==='number'){check(Number.isFinite(x));bytes+=24;return x;}
    if(typeof x==='string'){
      if(x.length>8192)throw large();
      bytes+=Buffer.byteLength(x,'utf8')+2;if(bytes>LIMIT)throw large();
      check(!sensitive.test(x));return x;
    }
    const arr=Array.isArray(x);
    check((arr||plain(x))&&!active.has(x));
    active.add(x);
    const keys=Reflect.ownKeys(x);
    if(keys.length>5001||arr&&x.length>5000)throw large();
    check(!arr||keys.length===x.length+1);
    const out=arr?[]:{};
    for(const k of keys){
      if(arr&&k==='length')continue;
      check(typeof k==='string'&&k.length<=128&&!privateField.test(k.toLowerCase().replace(/[^a-z0-9]/g,'')));
      check(!arr||/^\d+$/.test(k)&&String(Number(k))===k&&Number(k)<x.length);
      const descriptor=Object.getOwnPropertyDescriptor(x,k);
      check(descriptor?.enumerable&&Object.hasOwn(descriptor,'value'));
      bytes+=Buffer.byteLength(k,'utf8')+3;if(bytes>LIMIT)throw large();
      out[k]=visit(descriptor.value,depth+1);
    }
    active.delete(x);
    return out;
  }
  const copy=visit(root,0);
  if(Buffer.byteLength(JSON.stringify(copy),'utf8')>LIMIT)throw large();
  return copy;
}
function fictionalText(value){
  check(typeof value==='string'&&!technical.test(value));
}

export function prepareOpisCandidate(input,{sourceHosts=new Set()}={}){
  try{
    check(sourceHosts instanceof Set&&sourceHosts.size<=100&&[...sourceHosts].every(h=>typeof h==='string'&&!h.includes(',')));
    const opts={sourceHosts:allowedHosts([...sourceHosts].join(','))};
    const copy=boundedCopy(input);
    check(exact(copy,['bundle','candidate','manifest']));
    const {bundle,candidate,manifest}=copy;
    check(plain(candidate)&&candidate.sourceType==='opis_derived'&&candidate.status==='draft'&&candidate.review===null);
    check(Array.isArray(bundle?.packs)&&Number.isSafeInteger(candidate.version));
    const latest=Math.max(0,...bundle.packs.filter(p=>p.packId===candidate.packId).map(p=>p.version));
    check(candidate.version===latest+1);
    // No idempotent replay of an existing version; every accepted intake is a
    // new immutable draft. Run the existing strict draft/catalog validators.
    const workbench=createContentWorkbench({bundle,...opts});
    const next=stageDraft(bundle,candidate,opts);
    check(next.packs.length===bundle.packs.length+1);

    fictionalText(candidate.title);
    if(Object.hasOwn(candidate,'coverageNote'))fictionalText(candidate.coverageNote);
    for(const tile of candidate.tiles)fictionalText(tile.label);
    const validated=validateOpisManifest(manifest,opts);
    const used=new Map();
    for(const round of candidate.rounds){
      check(round.scenarioType==='fictional'&&Array.isArray(round.opisSources)&&round.opisSources.length>0);
      fictionalText(round.scenario);fictionalText(round.explanation);
      const ids=matchOpisRoundSources(validated,round.opisSources,opts);
      check(ids.length===round.opisSources.length);
      const inRound=new Set();
      ids.forEach((id,index)=>{
        const page=round.opisSources[index].pageRef;
        const key=JSON.stringify([id,page]);
        check(!inRound.has(key));inRound.add(key);
        if(!used.has(id))used.set(id,new Set());
        used.get(id).add(page);
      });
    }
    // Every supplied receipt and page locator is used. Multiple distinct
    // fictional learning rounds may legitimately cite the same locator.
    check(used.size===validated.documents.length);
    for(const doc of validated.documents){
      const pages=used.get(doc.sourceId);
      check(pages&&pages.size===doc.pageRefs.length&&doc.pageRefs.every(page=>pages.has(page)));
    }
    const archive={bundle:next,evidence:[],events:[],trust:[]};
    workbench.validateCandidate(archive);
    const appended=next.packs.at(-1);
    const result={
      mode:'development-opis-draft-intake',
      classification:'unverified-public-source-metadata',
      approvedForProduction:false,releaseExecuted:false,
      rightsStatus:'pending',reviewStatus:'pending',
      sourceProofVerification:'not-performed',
      networkCalls:0,writes:0,
      candidate:{packId:appended.packId,version:appended.version,hash:reviewHash(next,appended)},
      manifestHash:canonicalHash(validated),sourceIds:validated.documents.map(d=>d.sourceId),
      archive,
    };
    if(Buffer.byteLength(JSON.stringify(result),'utf8')>LIMIT)throw large();
    return result;
  }catch(e){
    if(e instanceof GameError&&e.code==='TOO_LARGE')throw large();
    throw invalid();
  }
}

// Explicit only, regular bounded files. Nothing is written or printed except
// the decision, count and safety flags; paths and source IDs are not echoed.
function readLocalJson(path){
  const fd=openSync(path,constants.O_RDONLY|constants.O_NONBLOCK);
  try{
    const stat=fstatSync(fd);check(stat.isFile());if(stat.size>LIMIT)throw large();
    const buf=Buffer.alloc(stat.size+1);let offset=0;
    while(offset<buf.length){const n=readSync(fd,buf,offset,buf.length-offset,null);if(!n)break;offset+=n;}
    check(offset===stat.size);
    return JSON.parse(buf.subarray(0,offset).toString('utf8'));
  }finally{closeSync(fd);}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  try{
    const args=process.argv.slice(2);
    check(args.length===0||args.length===4);
    if(!args.length)console.log(JSON.stringify({status:'BLOCKED_NO_EXPLICIT_SOURCE_INPUT',approvedForProduction:false,releaseExecuted:false,networkCalls:0,writes:0}));
    else{
      const [bundlePath,candidatePath,manifestPath,hostList]=args;
      const out=prepareOpisCandidate({bundle:readLocalJson(bundlePath),candidate:readLocalJson(candidatePath),manifest:readLocalJson(manifestPath)},
        {sourceHosts:allowedHosts(hostList)});
      console.log(JSON.stringify({status:'UNVERIFIED_DEVELOPMENT_DRAFT_VALIDATED',sourceCount:out.sourceIds.length,
        rightsStatus:out.rightsStatus,reviewStatus:out.reviewStatus,sourceProofVerification:out.sourceProofVerification,
        approvedForProduction:false,releaseExecuted:false,networkCalls:0,writes:0}));
    }
    process.exitCode=2;
  }catch{
    console.error('OPIS_DRAFT_INTAKE_FAILED: INVALID_OR_UNVERIFIED_INPUT');
    process.exitCode=1;
  }
}
