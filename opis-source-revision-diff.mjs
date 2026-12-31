/** Read-only diff of two unverified OPIS metadata receipts and PDF page
 * bindings. No document retrieval, parsing, source/rights approval or release.
 */
import {validateOpisManifest,OPIS_MANIFEST_MAX_BYTES} from './opis-provenance.mjs';
import {canonicalHash} from './content-review.mjs';
import {GameError} from './game.mjs';

const invalid=()=>new GameError('OPIS_SOURCE_DIFF_INVALID','출처 변경 기록 또는 문서 페이지 연결을 확인해 주세요.',400);
const large=()=>new GameError('TOO_LARGE','출처 변경 기록이 너무 큽니다.',413);
const check=ok=>{if(!ok)throw invalid();};
const plain=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&[Object.prototype,null].includes(Object.getPrototypeOf(x));
function readFields(x,keys){
  check(plain(x)&&Reflect.ownKeys(x).length===keys.length);
  const out={};
  for(const k of keys){
    const d=Object.getOwnPropertyDescriptor(x,k);
    check(d?.enumerable&&Object.hasOwn(d,'value'));
    out[k]=d.value;
  }
  return out;
}

function snapshot(input,sourceHosts){
  const x=readFields(input,['manifest','pageBindings']);
  const manifest=validateOpisManifest(x.manifest,{sourceHosts});
  const rows=x.pageBindings;
  check(Array.isArray(rows)&&rows.length>=1);
  if(rows.length>5000)throw large();
  check(Reflect.ownKeys(rows).length===rows.length+1);
  const documents=new Map(manifest.documents.map(d=>[d.sourceId,d]));
  const bindings=new Map();
  for(let i=0;i<rows.length;i++){
    const descriptor=Object.getOwnPropertyDescriptor(rows,String(i));
    check(descriptor?.enumerable&&Object.hasOwn(descriptor,'value'));
    const row=readFields(descriptor.value,['sourceId','printedLabel','pdfPage']);
    check(typeof row.sourceId==='string'&&documents.has(row.sourceId)&&
      typeof row.printedLabel==='string'&&documents.get(row.sourceId).pageRefs.includes(row.printedLabel)&&
      Number.isSafeInteger(row.pdfPage)&&row.pdfPage>=1&&row.pdfPage<=100000);
    if(!bindings.has(row.sourceId))bindings.set(row.sourceId,new Map());
    const sourceBindings=bindings.get(row.sourceId);
    check(!sourceBindings.has(row.printedLabel));
    check(![...sourceBindings.values()].includes(row.pdfPage));
    sourceBindings.set(row.printedLabel,row.pdfPage);
  }
  const canonicalBindings=[];
  for(const d of manifest.documents){
    const found=bindings.get(d.sourceId);
    check(found&&found.size===d.pageRefs.length&&d.pageRefs.every(p=>found.has(p)));
    for(const p of d.pageRefs)canonicalBindings.push({sourceId:d.sourceId,printedLabel:p,pdfPage:found.get(p)});
  }
  // Bound the whole detached receipt, not only the manifest.
  if(Buffer.byteLength(JSON.stringify({manifest,pageBindings:canonicalBindings}),'utf8')>OPIS_MANIFEST_MAX_BYTES)throw large();
  return new Map(manifest.documents.map(d=>[d.sourceId,{metadata:d,sha256:d.sha256,
    pageBindings:canonicalBindings.filter(p=>p.sourceId===d.sourceId).map(({printedLabel,pdfPage})=>({printedLabel,pdfPage})).sort((a,b)=>a.printedLabel<b.printedLabel?-1:a.printedLabel>b.printedLabel?1:0)}]));
}
const safeRecord=r=>r?{sha256:r.sha256,pageBindings:r.pageBindings.map(x=>({...x}))}:null;
const changed='SOURCE_CHANGED_RECHECK_REQUIRED',unchanged='SOURCE_UNCHANGED_REVIEW_PENDING';

function reasons(previous,current){
  if(!previous)return ['DOCUMENT_ADDED'];
  if(!current)return ['DOCUMENT_REMOVED'];
  const out=[];
  for(const [field,reason] of [['eventId','EVENT_ID_CHANGED'],['documentTitle','TITLE_CHANGED'],['documentType','TYPE_CHANGED'],['url','URL_CHANGED'],['retrievedAt','RETRIEVED_AT_CHANGED'],['sha256','DIGEST_CHANGED']]){
    if(previous.metadata[field]!==current.metadata[field])out.push(reason);
  }
  if(canonicalHash(previous.pageBindings)!==canonicalHash(current.pageBindings))out.push('PAGE_BINDINGS_CHANGED');
  return out;
}

export function compareSourceReceipts(previous,current,{sourceHosts=new Set()}={}){
  try{
    const before=snapshot(previous,sourceHosts),after=snapshot(current,sourceHosts);
    const ids=[...new Set([...before.keys(),...after.keys()])].sort();
    const records=ids.map(sourceId=>{
      const prior=before.get(sourceId),next=after.get(sourceId),changes=reasons(prior,next);
      return {sourceId,status:changes.length?changed:unchanged,reasons:changes,prior:safeRecord(prior),current:safeRecord(next)};
    });
    return {
      mode:'development-source-review',
      status:records.some(r=>r.status===changed)?changed:unchanged,
      sourceReviewPending:true,approvedForProduction:false,releaseExecuted:false,
      counts:{sources:records.length,changed:records.filter(r=>r.status===changed).length,added:records.filter(r=>r.prior===null).length,removed:records.filter(r=>r.current===null).length},
      records,
    };
  }catch(e){
    if(e instanceof GameError&&e.code==='TOO_LARGE')throw large();
    throw invalid();
  }
}
