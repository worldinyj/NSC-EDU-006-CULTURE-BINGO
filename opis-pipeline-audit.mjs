/** Synthetic end-to-end contract audit only. No conversion, external source
 * verification, document fetching, storage, activation, signing or deployment.
 * Real OPIS records may use separate provenance/draft validators after review;
 * this test bridge will not accept real-source IDs.
 */
import {constants,openSync,closeSync,fstatSync,readSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {canonicalHash,allowedHosts} from './content-review.mjs';
import {validateOpisManifest} from './opis-provenance.mjs';
import {validateOpisAnalysisEnvelope} from './opis-analysis-envelope.mjs';
import {prepareOpisCandidate} from './opis-draft-intake.mjs';
const blocked=()=>({status:'BLOCKED_INVALID_OR_UNLINKED_INPUT',classification:'synthetic-only',approvedForProduction:false,releaseExecuted:false,networkCalls:0,writes:0});
const noInput=()=>({...blocked(),status:'BLOCKED_NO_EXPLICIT_INPUT'});
const LIMIT=512*1024;
const same=(a,b)=>canonicalHash(a)===canonicalHash(b);
const sorted=a=>[...a].sort();
function plain(x){return x!==null&&typeof x==='object'&&!Array.isArray(x)&&[Object.prototype,null].includes(Object.getPrototypeOf(x));}
function boundedJson(x){
 let nodes=0,bytes=0;const seen=new WeakSet();
 function visit(v,d){
  if(++nodes>75000||d>20)throw Error('invalid');
  if(v===null||typeof v==='boolean'||typeof v==='number'){if(typeof v==='number'&&!Number.isFinite(v))throw Error('invalid');bytes+=24;return v;}
  if(typeof v==='string'){if(v.length>8192)throw Error('invalid');bytes+=Buffer.byteLength(v,'utf8')+2;if(bytes>LIMIT)throw Error('invalid');return v;}
  const arr=Array.isArray(v);if((!arr&&!plain(v))||seen.has(v))throw Error('invalid');seen.add(v);
  const keys=Reflect.ownKeys(v);if(keys.length>5001||(arr&&keys.length!==v.length+1))throw Error('invalid');
  const out=arr?[]:{};
  for(const k of keys){if(arr&&k==='length')continue;if(typeof k!=='string'||['__proto__','constructor','prototype'].includes(k)||k.length>128)throw Error('invalid');if(arr&&(!/^\d+$/.test(k)||String(Number(k))!==k||Number(k)>=v.length))throw Error('invalid');const p=Object.getOwnPropertyDescriptor(v,k);if(!p?.enumerable||!Object.hasOwn(p,'value'))throw Error('invalid');bytes+=Buffer.byteLength(k,'utf8')+3;if(bytes>LIMIT)throw Error('invalid');out[k]=visit(p.value,d+1);}
  return out;
 }
 const copy=visit(x,0);if(Buffer.byteLength(JSON.stringify(copy),'utf8')>LIMIT)throw Error('invalid');return copy;
}
export function auditSyntheticOpisPipeline(input,{sourceHosts=new Set()}={}){
 try{
  const x=boundedJson(input);
  if(!plain(x)||Object.keys(x).length!==4||!['bundle','candidate','manifest','analysis'].every(k=>Object.hasOwn(x,k)))return blocked();
  const m=validateOpisManifest(x.manifest,{sourceHosts});
  if(!m.documents.every(d=>d.sourceId.startsWith('SYNTHETIC-')&&d.eventId.startsWith('SYNTHETIC-')&&new URL(d.url).hostname.endsWith('.invalid')))return blocked();
  const result=validateOpisAnalysisEnvelope(x.analysis);if(result.valid!==true)return blocked();
  const sourceList=x.analysis.sources;
  if(sourceList.length!==m.documents.length)return blocked();
  for(const d of m.documents){const s=sourceList.find(s=>s.sourceId===d.sourceId);if(!s||s.documentType!==d.documentType||!same(sorted(s.pageRefs),sorted(d.pageRefs)))return blocked();}
  // At least one explicitly referenced analysis claim for each source page.
  const refs=new Set(x.analysis.analysis.claims.flatMap(c=>c.sourceRefs.map(r=>JSON.stringify([r.sourceId,r.pageRef]))));
  if(!m.documents.every(d=>d.pageRefs.every(p=>refs.has(JSON.stringify([d.sourceId,p])))))return blocked();
  const proposal=x.analysis.education.proposal;if(proposal.format!=='bingo')return blocked();
  const candidate=prepareOpisCandidate({bundle:x.bundle,candidate:x.candidate,manifest:m},{sourceHosts});
  const pack=candidate.archive.bundle.packs.at(-1);
  const tiles=pack.tiles.map(t=>({id:t.id,label:t.label,attributeRefs:t.attributeRefs}));
  const projected=pack.rounds.map(r=>({id:r.id,scenario:r.scenario,acceptedTileIds:r.acceptedTileIds,explanation:r.explanation,attributeRefs:sorted(new Set(r.acceptedTileIds.flatMap(id=>pack.tiles.find(t=>t.id===id).attributeRefs)))}));
  const expected=proposal.rounds.map(r=>({...r,attributeRefs:sorted(r.attributeRefs)}));
  if(!same(tiles,proposal.tiles)||!same(projected,expected))return blocked();
  return {status:'SYNTHETIC_LINKAGE_VALIDATED',classification:'synthetic-only',approvedForProduction:false,releaseExecuted:false,sourceProofVerification:'not-performed',rightsStatus:'pending',humanReview:'pending',networkCalls:0,writes:0,counts:{sources:m.documents.length,rounds:pack.rounds.length,tiles:pack.tiles.length,claims:x.analysis.analysis.claims.length}};
 }catch{return blocked();}
}
function readLocal(path){
 const fd=openSync(path,constants.O_RDONLY|constants.O_NONBLOCK);
 try{const stat=fstatSync(fd);if(!stat.isFile()||stat.size>LIMIT)throw Error('invalid');const buf=Buffer.alloc(stat.size+1);let n=0;while(n<buf.length){const v=readSync(fd,buf,n,buf.length-n,null);if(!v)break;n+=v;}if(n!==stat.size)throw Error('invalid');return JSON.parse(buf.subarray(0,n).toString('utf8'));}finally{closeSync(fd);}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 let result;try{const args=process.argv.slice(2);if(!args.length)result=noInput();else if(args.length===2)result=auditSyntheticOpisPipeline(readLocal(args[0]),{sourceHosts:allowedHosts(args[1])});else result=blocked();}catch{result=blocked();}
 console.log(JSON.stringify(result));
 process.exitCode=2; // no output authorizes release, even successful synthetic linkage
}
