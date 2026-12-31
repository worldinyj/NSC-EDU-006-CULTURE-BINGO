/** Pure synthetic metadata rehearsal; no database adapter, writes, deletes,
 * environment access or retention policy approval. Review receipts are
 * deterministic fixture hashes, not signed human or production approval.
 */
import {previewRetentionInventory,simulateSyntheticRetention} from './retention-preview.mjs';
import {canonicalHash} from './content-review.mjs';

const MARKER='SYNTHETIC_RETENTION_FIXTURE_ONLY';
const fail=code=>{throw Object.assign(new Error(code),{code});};
const check=(ok,code='SYNTHETIC_PROOF_INVALID')=>{if(!ok)fail(code);};
const plain=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&[Object.prototype,null].includes(Object.getPrototypeOf(x));
const epoch=x=>Number.isSafeInteger(x)&&x>0;
const id=x=>typeof x==='string'&&/^fixture-[a-z0-9-]{1,64}$/.test(x);
const code=x=>typeof x==='string'&&/^\d{6}$/.test(x);
const statuses=new Set(['LOBBY','ROUND_OPEN','ROUND_CLOSED','ROUND_REVEALED','FINISHED','CANCELLED']);
const terminal=new Set(['FINISHED','CANCELLED']);
const empty=()=>({sessions:0,private:0,participants:0,rounds:0,submissions:0,results:0,practice:0,events:0,joinCodes:0,unknown:0});
const noWrites={writes:0,deletes:0,liveDeletionEnabled:false,approvedRetentionPolicy:false};
const sum=counts=>Object.values(counts).reduce((a,b)=>a+b,0);
const safeErrors=new Set(['SYNTHETIC_PROOF_INVALID','SYNTHETIC_FIXTURE_REQUIRED','STALE_RETENTION_PLAN','PROJECTION_MISMATCH','INVENTORY_LIMIT']);
function guarded(fn){try{return fn();}catch(e){fail(safeErrors.has(e?.code)?e.code:'SYNTHETIC_PROOF_INVALID');}}
function fields(x,keys){
  check(plain(x)&&Reflect.ownKeys(x).length===keys.length);
  const out={};
  for(const k of keys){
    const d=Object.getOwnPropertyDescriptor(x,k);
    check(d?.enumerable&&Object.hasOwn(d,'value'));
    out[k]=d.value;
  }
  return out;
}
function array(x,max){
  check(Array.isArray(x));check(x.length<=max,'INVENTORY_LIMIT');
  check(Reflect.ownKeys(x).length===x.length+1);
  return Array.from({length:x.length},(_,i)=>{
    const d=Object.getOwnPropertyDescriptor(x,String(i));check(d?.enumerable&&Object.hasOwn(d,'value'));return d.value;
  });
}
function kind(path,sid){
  const p=path.split('/');
  if(p.length===4&&p[2]==='private'&&p[3]==='content')return 'private';
  if(p.length===4&&['participants','rounds','practice','events'].includes(p[2])&&id(p[3]))return p[2];
  if(p.length===6&&p[2]==='rounds'&&id(p[3])){
    if(p[4]==='submissions'&&id(p[5]))return 'submissions';
    if(p[4]==='results'&&p[5]==='aggregate')return 'results';
  }
  return 'unknown';
}
function pathValid(path,sid){
  if(typeof path!=='string'||path.length>800)return false;
  const p=path.split('/');
  if(p.length<4||p.length>12||p.length%2||p[0]!=='sessions'||p[1]!==sid)return false;
  for(let i=2;i<p.length;i+=2){
    if(!/^(?:private|participants|rounds|practice|events|submissions|results|fixture-[a-z0-9-]{1,64})$/.test(p[i]))return false;
    if(!id(p[i+1])&&!((p[i]==='private'&&p[i+1]==='content')||(p[i]==='results'&&p[i+1]==='aggregate')))return false;
  }
  return true;
}
function snapshot(inventory){
  const x=fields(inventory,['sessions','joinCodes']);
  const seenSessions=new Set(),seenCodes=new Set();let refs=0;
  const sessions=array(x.sessions,250).map(item=>{
    const s=fields(item,['id','sid','status','expiresAt','code','syntheticFixture','descendants']);
    check(s.syntheticFixture===true&&id(s.id)&&s.sid===s.id&&statuses.has(s.status)&&epoch(s.expiresAt)&&code(s.code),'SYNTHETIC_FIXTURE_REQUIRED');
    check(!seenSessions.has(s.id));seenSessions.add(s.id);
    const ds=array(s.descendants,5000);
    refs+=ds.length;check(refs<=5000,'INVENTORY_LIMIT');
    const paths=new Set();
    for(const path of ds){check(pathValid(path,s.id)&&!paths.has(path));paths.add(path);}
    // For projected removals the fixture must include every ancestor reference.
    for(const path of ds){const p=path.split('/');if(p.length>4)check(paths.has(p.slice(0,-2).join('/')));}
    return {...s,descendants:ds};
  });
  const joinCodes=array(x.joinCodes,500).map(item=>{
    const j=fields(item,['id','sessionId','expiresAt','syntheticFixture']);
    check(j.syntheticFixture===true&&code(j.id)&&id(j.sessionId)&&epoch(j.expiresAt),'SYNTHETIC_FIXTURE_REQUIRED');
    check(!seenCodes.has(j.id));seenCodes.add(j.id);return j;
  });
  return {sessions,joinCodes};
}
function inventoryMap(v){
  const map=new Map();
  for(const s of v.sessions){
    map.set('sessions/'+s.id,'sessions');
    for(const p of s.descendants)map.set(p,kind(p,s.id));
  }
  for(const j of v.joinCodes)map.set('joinCodes/'+j.id,'joinCodes');
  return map;
}
function counts(map){const c=empty();for(const k of map.values())c[k]++;return c;}
function plan(v,now){
  const report=previewRetentionInventory(v,{now});
  const actions=[];
  for(const s of v.sessions){
    if(!terminal.has(s.status)||s.expiresAt>now||s.descendants.some(p=>kind(p,s.id)==='unknown'))continue;
    const linked=v.joinCodes.filter(j=>j.sessionId===s.id);
    if(linked.some(j=>j.id!==s.code||j.expiresAt!==s.expiresAt||j.expiresAt>now))continue;
    const paths=[...s.descendants,...linked.map(j=>'joinCodes/'+j.id)]
      .sort((a,b)=>b.split('/').length-a.split('/').length||a.localeCompare(b));
    paths.push('sessions/'+s.id);
    actions.push(...paths);
  }
  const map=inventoryMap(v),target=new Map();
  for(const p of actions){check(map.has(p)&&!target.has(p),'PROJECTION_MISMATCH');target.set(p,map.get(p));}
  const expected=counts(target);
  for(const k of Object.keys(report.candidateReferenceCounts))check(expected[k]===report.candidateReferenceCounts[k],'PROJECTION_MISMATCH');
  check(expected.unknown===0&&actions.length===report.totalCandidateReferences,'PROJECTION_MISMATCH');
  return {report,actions};
}
function receipt(v,plannedAt){
  const p=plan(v,plannedAt);
  return {mode:'SYNTHETIC_RETENTION_REVIEW_RECEIPT',plannedAt,
    snapshotHash:canonicalHash(v),actionOrderHash:canonicalHash(p.actions),
    counts:{before:sum(counts(inventoryMap(v))),projectedRemovals:p.actions.length},...noWrites};
}

export function prepareSyntheticRetentionProof(input){
  return guarded(()=>{
    const x=fields(input,['inventory','plannedAt','fixture']);
    check(x.fixture===MARKER&&epoch(x.plannedAt),'SYNTHETIC_FIXTURE_REQUIRED');
    return receipt(snapshot(x.inventory),x.plannedAt);
  });
}

export function verifySyntheticRetentionProof(input){
  return guarded(()=>{
    const x=fields(input,['reviewed','planned','current','now','fixture']);
    check(x.fixture===MARKER&&epoch(x.now),'SYNTHETIC_FIXTURE_REQUIRED');
    const r=fields(x.reviewed,['mode','plannedAt','snapshotHash','actionOrderHash','counts','writes','deletes','liveDeletionEnabled','approvedRetentionPolicy']);
    const c=fields(r.counts,['before','projectedRemovals']);
    check(epoch(r.plannedAt)&&x.now>=r.plannedAt&&Number.isSafeInteger(c.before)&&Number.isSafeInteger(c.projectedRemovals));
    const old=snapshot(x.planned),fresh=snapshot(x.current);
    const expected=receipt(old,r.plannedAt);
    check(canonicalHash({...r,counts:c})===canonicalHash(expected),'STALE_RETENTION_PLAN');
    // Unlike the base action-set simulation, bind the entire ordered snapshot,
    // even unrelated active/noneligible metadata, to the reviewed receipt.
    check(canonicalHash(fresh)===r.snapshotHash,'STALE_RETENTION_PLAN');
    const p=plan(fresh,x.now);
    check(canonicalHash(p.actions)===r.actionOrderHash,'STALE_RETENTION_PLAN');
    const verified=simulateSyntheticRetention({planned:old,current:fresh,plannedAt:r.plannedAt,now:x.now,fixture:x.fixture});
    check(verified.simulatedRemovals===p.actions.length,'PROJECTION_MISMATCH');

    // Rehearse removal only from a private in-memory set, verify child-before-
    // parent order against every known descendant (including unknown kinds).
    const remaining=inventoryMap(fresh),beforeCounts=counts(remaining),projectedRemovedCounts=empty();
    for(const path of p.actions){
      check(remaining.has(path)&&![...remaining.keys()].some(k=>k.startsWith(path+'/')),'PROJECTION_MISMATCH');
      projectedRemovedCounts[remaining.get(path)]++;remaining.delete(path);
    }
    const projectedRemainingCounts=counts(remaining);
    for(const k of Object.keys(beforeCounts))check(beforeCounts[k]===projectedRemovedCounts[k]+projectedRemainingCounts[k],'PROJECTION_MISMATCH');
    check(sum(projectedRemovedCounts)===p.actions.length,'PROJECTION_MISMATCH');
    // Ensure each reused slot still exists in the projected inventory.
    let reusedJoinCodesPreserved=0;
    const removedRoots=new Set(p.actions.filter(path=>path.split('/').length===2&&path.startsWith('sessions/')).map(path=>path.slice(9)));
    for(const s of fresh.sessions){
      if(!removedRoots.has(s.id))continue;
      const slot=fresh.joinCodes.find(j=>j.id===s.code);
      if(slot&&slot.sessionId!==s.id){check(remaining.has('joinCodes/'+slot.id),'PROJECTION_MISMATCH');reusedJoinCodesPreserved++;}
    }
    check(reusedJoinCodesPreserved===p.report.reusedJoinCodesPreserved,'PROJECTION_MISMATCH');
    return {
      mode:'SYNTHETIC_RETENTION_PROOF',status:p.actions.length?'VERIFIED_SYNTHETIC_PROJECTION':'WITHHELD_NO_ELIGIBLE_CANDIDATES',
      snapshotHash:r.snapshotHash,actionOrderHash:r.actionOrderHash,
      beforeCounts,projectedRemovedCounts,projectedRemainingCounts,
      childBeforeParentVerified:true,reusedJoinCodesPreserved,
      sessionClassification:{...p.report.sessionClassification},
      orphanOrUnmatchedJoinCodes:p.report.orphanOrUnmatchedJoinCodes,...noWrites
    };
  });
}
