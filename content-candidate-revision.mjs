/** Offline unsigned candidate revision/export. Never stores, signs, publishes,
 * fetches sources, or replaces the runtime catalog. Structural checks and
 * obvious sensitive/technical markers are not a substitute for expert review.
 */
import { createContentWorkbench,CONTENT_WORKBENCH_MAX_BYTES } from './content-workbench.mjs';
import { stageDraft,reviewHash,allowedHosts } from './content-review.mjs';
import {GameError} from './game.mjs';

const invalid=()=>new GameError('CONTENT_REVISION_FAILED','가상 초안과 편집 항목을 확인해 주세요. 서명·개인정보·기술 조작 정보는 사용할 수 없습니다.',400);
const stale=()=>new GameError('CONTENT_VERSION_CONFLICT','최신 초안 버전이 변경되었습니다. 다시 확인해 주세요.',409);
const large=()=>new GameError('TOO_LARGE','콘텐츠 초안 요청 또는 결과가 너무 큽니다.',413);
const plain=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&[Object.prototype,null].includes(Object.getPrototypeOf(x));
const exact=(x,keys)=>plain(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const sensitive=/(?:-----BEGIN [A-Z0-9 ]*(?:PRIVATE|SECRET) KEY-----|\b(?:Bearer|Basic)\s+[A-Za-z0-9._=-]{12,}|\b(?:api[_ -]?key|access[_ -]?token|password|secret[_ -]?key)\s*[:=]\s*\S+|[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|\b(?:010|011|016|017|018|019|02|0[3-6][1-5])[- .]?\d{3,4}[- .]?\d{4}\b|\b\+82[- .]?\d{1,2}[- .]?\d{3,4}[- .]?\d{4}\b|\b\d{6}[- ]?[1-4]\d{6}\b)/i;
const operational=/(?:https?:\/\/|\b(?:ssh|sudo|curl|powershell)\s+\S+|\b\d+(?:\.\d+)?\s*(?:MPa|kPa|psi|rpm|MWt|MWe|kV|bar|°C|℃|mSv|Gy)\b|(?:밸브|제어봉|차단기|펌프|안전주입|인터록|보호계통)[^.!?\n]{0,36}(?:수동으로\s*(?:열|닫|기동|정지|해제|차단)|우회|강제\s*해제|설정값\s*변경))/i;

/** Bounded copy before reading user-controlled fields. Reflect own
 * descriptors, reject accessors and non-JSON graphs (HTTP JSON is plain).
 */
function boundedCopy(input){
  let nodes=0,bytes=0;
  const seen=new WeakSet();
  function copy(x,d){
    if(++nodes>50000||d>18)throw large();
    if(x===null||typeof x==='boolean'){bytes+=5;return x;}
    if(typeof x==='number'){if(!Number.isFinite(x))throw invalid();bytes+=24;return x;}
    if(typeof x==='string'){
      if(x.length>8192)throw large();
      bytes+=Buffer.byteLength(x,'utf8')+2;
      if(bytes>CONTENT_WORKBENCH_MAX_BYTES)throw large();
      if(sensitive.test(x))throw invalid();
      return x;
    }
    const arr=Array.isArray(x);
    if(!arr&&!plain(x)||seen.has(x))throw invalid();
    seen.add(x);
    if(arr&&x.length>5000)throw large();
    const keys=Reflect.ownKeys(x);
    if(keys.length>5001)throw large();
    if(arr&&keys.length!==x.length+1)throw invalid();
    const out=arr?[]:{};
    for(const k of keys){
      if(arr&&k==='length')continue;
      if(typeof k!=='string'||['__proto__','prototype','constructor'].includes(k)||k.length>128)throw invalid();
      if(arr&&(!/^\d+$/.test(k)||String(Number(k))!==k||Number(k)>=x.length))throw invalid();
      const descriptor=Object.getOwnPropertyDescriptor(x,k);
      if(!descriptor?.enumerable||!Object.hasOwn(descriptor,'value'))throw invalid();
      bytes+=Buffer.byteLength(k,'utf8')+3;
      if(bytes>CONTENT_WORKBENCH_MAX_BYTES)throw large();
      out[k]=copy(descriptor.value,d+1);
    }
    return out;
  }
  const out=copy(input,0);
  if(Buffer.byteLength(JSON.stringify(out),'utf8')>CONTENT_WORKBENCH_MAX_BYTES)throw large();
  return out;
}
function fictionalText(x,max){
  if(typeof x!=='string'||x.trim().length===0||x.length>max||sensitive.test(x)||operational.test(x))throw invalid();
  return x.trim();
}
function checkFictionalArchive(bundle){
  if(!Array.isArray(bundle?.packs)||!bundle.packs.length)throw invalid();
  for(const p of bundle.packs){
    if(p.sourceType!=='user_guidelines_fictional_example'||p.rounds.some(r=>r.scenarioType!=='fictional'||Object.hasOwn(r,'opisSources')))throw invalid();
    fictionalText(p.title,100);
    for(const t of p.tiles)fictionalText(t.label,50);
    for(const r of p.rounds){fictionalText(r.scenario,240);fictionalText(r.explanation,600);}
  }
}

export function reviseCandidateArchive(input,{sourceHosts=new Set()}={}){
  try{
    const x=boundedCopy(input);
    if(!exact(x,['archive','packId','expectedVersion','edits'])||
      !exact(x.archive,['bundle','evidence','events','trust'])||
      !exact(x.edits,['title','roundId','scenario','explanation'])||
      typeof x.packId!=='string'||!Number.isSafeInteger(x.expectedVersion)||x.expectedVersion<1||
      typeof x.edits.roundId!=='string')throw invalid();
    for(const k of ['evidence','events','trust'])if(!Array.isArray(x.archive[k])||x.archive[k].length!==0)throw invalid();
    const {bundle}=x.archive;
    const workbench=createContentWorkbench({bundle,sourceHosts});
    workbench.validateCandidate(x.archive);
    checkFictionalArchive(bundle);
    const latest=bundle.packs.filter(p=>p.packId===x.packId).reduce((best,p)=>!best||p.version>best.version?p:best,null);
    if(!latest||latest.version!==x.expectedVersion)throw stale();
    const edited=structuredClone(latest);
    edited.version=latest.version+1;
    const round=edited.rounds.find(r=>r.id===x.edits.roundId);
    if(!round)throw invalid();
    const title=fictionalText(x.edits.title,100);
    const scenario=fictionalText(x.edits.scenario,240);
    const explanation=fictionalText(x.edits.explanation,600);
    if(title===latest.title.trim()&&scenario===round.scenario.trim()&&explanation===round.explanation.trim())throw invalid();
    edited.title=title;round.scenario=scenario;round.explanation=explanation;
    const opts={sourceHosts:allowedHosts([...sourceHosts].join(','))};
    const next=stageDraft(bundle,edited,opts);
    const archive={bundle:next,evidence:[],events:[],trust:[]};
    const result={mode:'development-draft-export',approvedForProduction:false,releaseExecuted:false,packId:edited.packId,version:edited.version,hash:reviewHash(next,edited),archive};
    // Bound the full response, including wrapper overhead, and validate the
    // complete candidate archive before returning anything.
    if(Buffer.byteLength(JSON.stringify(result),'utf8')>CONTENT_WORKBENCH_MAX_BYTES)throw large();
    workbench.validateCandidate(archive);
    return result;
  }catch(e){
    if(e instanceof GameError&&e.code==='TOO_LARGE')throw large();
    if(e instanceof GameError&&e.code==='CONTENT_VERSION_CONFLICT')throw stale();
    throw invalid();
  }
}
