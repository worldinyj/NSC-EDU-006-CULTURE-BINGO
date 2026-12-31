/** Development-only immutable catalog history; no source/answer text in output.
 * Compares consecutive archived versions under the same validated shared
 * framework/behavior bundle. A different historical shared bundle is not
 * reconstructed. No writes, signing, source retrieval or approval.
 */
import {canonicalHash,reviewHash} from './content-review.mjs';
import {createContentWorkbench,CONTENT_WORKBENCH_MAX_BYTES} from './content-workbench.mjs';
import {GameError} from './game.mjs';

const invalid=()=>new GameError('CONTENT_HISTORY_INVALID','콘텐츠 버전 기록의 형식·연결을 확인해 주세요.',400);
const large=()=>new GameError('TOO_LARGE','콘텐츠 버전 기록이 너무 큽니다.',413);
const plain=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&[Object.prototype,null].includes(Object.getPrototypeOf(x));

/** No reading untrusted getters/cycles before strict workbench validation. */
function detachedCopy(input){
  let nodes=0,bytes=0;
  const seen=new WeakSet();
  function copy(x,depth){
    if(++nodes>50000||depth>16)throw large();
    if(x===null||typeof x==='boolean'){bytes+=5;return x;}
    if(typeof x==='number'){
      if(!Number.isFinite(x))throw invalid();bytes+=32;return x;
    }
    if(typeof x==='string'){
      if(x.length>8192)throw large();bytes+=Buffer.byteLength(x,'utf8')+2;
      if(bytes>CONTENT_WORKBENCH_MAX_BYTES)throw large();return x;
    }
    const arr=Array.isArray(x);
    if((!arr&&!plain(x))||seen.has(x))throw invalid();seen.add(x);
    if(arr&&x.length>5000)throw large();
    const keys=Reflect.ownKeys(x);
    if(keys.length>5001)throw large();
    if(arr&&keys.length!==x.length+1)throw invalid();
    const out=arr?[]:{};
    for(const k of keys){
      if(arr&&k==='length')continue;
      if(typeof k!=='string'||['__proto__','constructor','prototype'].includes(k)||k.length>128)throw invalid();
      if(arr&&(!/^\d+$/.test(k)||String(Number(k))!==k||Number(k)>=x.length))throw invalid();
      const d=Object.getOwnPropertyDescriptor(x,k);
      if(!d?.enumerable||!Object.hasOwn(d,'value'))throw invalid();
      bytes+=Buffer.byteLength(k,'utf8')+3;
      if(bytes>CONTENT_WORKBENCH_MAX_BYTES)throw large();
      out[k]=copy(d.value,depth+1);
    }
    return out;
  }
  const safe=copy(input,0);
  if(Buffer.byteLength(JSON.stringify(safe),'utf8')>CONTENT_WORKBENCH_MAX_BYTES)throw large();
  return safe;
}
const compare=(a,b)=>canonicalHash(a)!==canonicalHash(b);
const zero=()=>({added:0,removed:0,changed:0});
const byId=xs=>[...xs].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);

function rowDelta(previous,current){
  const before=new Map(previous.map(x=>[x.id,x])),after=new Map(current.map(x=>[x.id,x]));
  const counts=zero();
  for(const [id,row] of after){
    if(!before.has(id))counts.added++;
    else if(compare(before.get(id),row))counts.changed++;
  }
  for(const id of before.keys())if(!after.has(id))counts.removed++;
  return counts;
}
function tileContent(p){
  return p.tiles.map(({id,label,principleRefs,attributeRefs,behaviorRefs,contentType})=>({id,label,principleRefs,attributeRefs,behaviorRefs,contentType}));
}
function roundContent(p){
  return p.rounds.map(({id,scenario,scenarioType,acceptedTileIds,explanation})=>({id,scenario,scenarioType,acceptedTileIds,explanation}));
}
function guidelineRefs(p){
  return {
    tiles:byId(p.tiles.map(({id,sourceRef})=>({id,sourceRef}))),
    rounds:byId(p.rounds.map(({id,sourceRefs})=>({id,sourceRefs}))),
  };
}
function opisRefs(p){
  return byId(p.rounds.filter(r=>Array.isArray(r.opisSources)&&r.opisSources.length).map(({id,opisSources})=>({id,opisSources})));
}
function sections(previous,current){
  // Fixed enumeration order; reorder content rows changes the respective
  // section but not per-ID counts. Source-only edits change the row counts
  // without falsely labelling scenario/behavior text as changed.
  const changed=[];
  for(const k of ['title','audience','sourceType','frameworkVersion'])if(compare(previous[k],current[k]))changed.push(k);
  if(compare(tileContent(previous),tileContent(current)))changed.push('tiles');
  if(compare(roundContent(previous),roundContent(current)))changed.push('rounds');
  if(compare(previous.coverageNote??null,current.coverageNote??null))changed.push('coverageNote');
  if(compare(guidelineRefs(previous),guidelineRefs(current)))changed.push('sourceRefs');
  if(compare(opisRefs(previous),opisRefs(current)))changed.push('opisRefs');
  return changed;
}

export function buildVersionHistory(bundle,{sourceHosts=new Set()}={}){
  try{
    const b=detachedCopy(bundle);
    // Reuse strict closed-field, bounded public draft catalog validation,
    // including authorized source hosts and contiguous immutable versions.
    createContentWorkbench({bundle:b,sourceHosts}).catalog();
    const grouped=new Map();
    for(const pack of b.packs){
      if(!grouped.has(pack.packId))grouped.set(pack.packId,[]);
      grouped.get(pack.packId).push(pack);
    }
    const out=[];
    for(const packId of [...grouped.keys()].sort()){
      const versions=grouped.get(packId).sort((a,b)=>a.version-b.version);
      for(let i=versions.length-1;i>=0;i--){
        const p=versions[i],prior=versions[i-1];
        out.push({
          packId,version:p.version,hash:reviewHash(b,p),priorHash:prior?reviewHash(b,prior):null,
          kind:prior?'revision':'initial',
          changedSections:prior?sections(prior,p):[],
          tileChanges:prior?rowDelta(prior.tiles,p.tiles):zero(),
          roundChanges:prior?rowDelta(prior.rounds,p.rounds):zero(),
        });
      }
    }
    return out;
  }catch(e){
    if(e instanceof GameError&&e.code==='TOO_LARGE')throw large();
    throw invalid();
  }
}
