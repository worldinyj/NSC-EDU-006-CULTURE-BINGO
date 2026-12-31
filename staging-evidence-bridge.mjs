/** Synthetic-only integration between staging candidate validation and evidence audit. */
import { constants, closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { allowedHosts, canonicalHash } from './content-review.mjs';
import { auditApprovalWorkflow } from './approval-workflow.mjs';
import { createOfflineStagingAdapter } from './staging-adapter.mjs';

const check=(ok,code)=>{if(!ok)throw Object.assign(new Error(code),{code});};
const normalized=(code,fn)=>{try{return fn();}catch{check(false,code);}};
const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64);
const fields=(x,keys,code)=>check(x!==null&&typeof x==='object'&&
  [Object.prototype,null].includes(Object.getPrototypeOf(x))&&Object.keys(x).length===keys.length&&
  keys.every(k=>Object.hasOwn(x,k)),code);
const base=Object.freeze({schemaVersion:1,app:'NSC-EDU-006',mode:'synthetic_test',
  runtimeAvailable:false,deployAllowed:false,releaseExecuted:false,networkCalls:0,writes:0,
  sourceProofVerification:'not-performed',signerIdentityVerification:'not-performed'});

/** The two pins must come from a trusted independent release authority. Neither
 * is generated or accepted from the candidate. Cryptographic equality does not
 * establish that a caller is such an authority or that a snapshot is fresh.
 */
export function createStagingEvidenceBridge({releasePin,evidencePin}={}){
  const supplied=releasePin!==undefined&&evidencePin!==undefined;
  check(supplied||(releasePin===undefined&&evidencePin===undefined),'BOTH_EXTERNAL_PINS_REQUIRED');
  let adapter,pin;
  if(supplied){
    const release=normalized('INVALID_RELEASE_PIN',()=>structuredClone(releasePin));
    pin=normalized('INVALID_EVIDENCE_PIN',()=>structuredClone(evidencePin));
    adapter=createOfflineStagingAdapter({releasePin:release});
    fields(pin,['schemaVersion','app','mode','manifestSha256','evidenceSha256'],'INVALID_EVIDENCE_PIN');
    check(pin.schemaVersion===1&&pin.app===base.app&&pin.mode===base.mode&&
      digest(pin.manifestSha256)&&digest(pin.evidenceSha256),'INVALID_EVIDENCE_PIN');
    check(pin.manifestSha256===release.manifestSha256,'EVIDENCE_PIN_RELEASE_MISMATCH');
  }
  return Object.freeze({
    status:Object.freeze({...base,status:supplied?'PINS_PRESENT_CANDIDATE_NOT_VALIDATED':'BLOCKED_NO_EXTERNAL_PINS'}),
    loadCandidate(input){
      check(supplied,'BOTH_EXTERNAL_PINS_REQUIRED');
      const snapshot=normalized('INVALID_BRIDGE_INPUT',()=>structuredClone(input));
      fields(snapshot,['candidate','evidence'],'INVALID_BRIDGE_INPUT');
      const {candidate,evidence}=snapshot;
      check(Array.isArray(evidence)&&evidence.length>0&&evidence.length<=500,'EVIDENCE_LIST_REQUIRED');
      check(normalized('INVALID_EVIDENCE_DATA',()=>canonicalHash(evidence))===pin.evidenceSha256,'EVIDENCE_DIGEST_MISMATCH');
      // First verify the existing release pin and base signed review/publication log.
      // Do not expose its reader unless the independent evidence audit also passes.
      const selected=adapter.loadCandidate(candidate);
      const opts={sourceHosts:allowedHosts(candidate.manifest.sourceHosts.join(','))};
      const audit=normalized('EVIDENCE_WORKFLOW_REJECTED',()=>auditApprovalWorkflow(
        candidate.bundle,evidence,candidate.events,candidate.trust,opts));
      const approved=new Map();
      for(const pack of selected.listPacks()){
        const record=audit.records.find(r=>r.packId===pack.packId&&r.version===pack.version&&r.hash===pack.hash);
        check(record?.workflowState==='release-evidence-signatures-valid'&&digest(record.evidenceHash),
          'SELECTED_PACK_EVIDENCE_NOT_CURRENT');
        approved.set(pack.packId,Object.freeze({...pack,evidenceHash:record.evidenceHash}));
      }
      return Object.freeze({
        summary:Object.freeze({...base,status:'SYNTHETIC_EVIDENCE_BOUND_CANDIDATE_VALIDATED',approvedPackCount:approved.size}),
        listPacks:()=>Object.freeze([...approved.values()]),
        loadPack(id,version,hash,evidenceHash){
          const pack=approved.get(id);
          check(pack&&pack.version===version&&pack.hash===hash&&pack.evidenceHash===evidenceHash,
            'EXACT_EVIDENCE_BOUND_PACK_REQUIRED');
          return selected.loadPack(id,version,hash);
        },
      });
    }
  });
}

// Explicit bounded reads, rejecting special files; no file writes or path logging.
function readLocalJson(path,limit){
  const fd=openSync(path,constants.O_RDONLY|constants.O_NONBLOCK);
  try{
    const stat=fstatSync(fd);
    check(stat.isFile()&&stat.size<=limit,'INVALID_LOCAL_JSON');
    const buffer=Buffer.alloc(stat.size+1);
    let total=0;
    while(total<buffer.length){
      const count=readSync(fd,buffer,total,buffer.length-total,null);
      if(!count)break;
      total+=count;
    }
    check(total===stat.size,'INVALID_LOCAL_JSON');
    return JSON.parse(buffer.subarray(0,total).toString('utf8'));
  }finally{closeSync(fd);}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  try {
    const args=process.argv.slice(2);
    check(args.length===0||args.length===3,'USAGE_EXTERNAL_PINS_AND_INPUT');
    const bridge=createStagingEvidenceBridge(args.length?{
      releasePin:readLocalJson(args[0],4096),evidencePin:readLocalJson(args[1],4096)
    }:{});
    const summary=args.length?bridge.loadCandidate(readLocalJson(args[2],8*1024*1024)).summary:bridge.status;
    console.log(JSON.stringify(summary));
    process.exitCode=2; // Even validated synthetic evidence is NOT deployment approval.
  } catch {
    console.error('STAGING_EVIDENCE_BRIDGE_FAILED: INVALID_OR_UNVERIFIED_INPUT');
    process.exitCode=1;
  }
}
