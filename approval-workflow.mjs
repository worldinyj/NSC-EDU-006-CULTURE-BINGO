/** Offline evidence gate for detached content-review v1 events.
 * Read-only: no signing, deployment, production credentials or content changes.
 * Cryptography authenticates supplied records, not outside evidence or reviewer qualifications.
 */
import { resolve } from 'node:path';
import { fileURLToPath,pathToFileURL } from 'node:url';
import { allowedHosts,canonicalHash,readJsonFile,reviewCatalog,publishedCatalog,reviewHash } from './content-review.mjs';

export const CRITERIA=Object.freeze(['evidenceAccuracy','behaviorMapping','answerFairness','comprehensibility','nontechnicalSafety','sourceAuthorization']);
const error=msg=>{throw new Error('Approval workflow: '+msg);};
const check=(ok,msg)=>{if(!ok)error(msg);};
const plain=o=>o!==null&&typeof o==='object'&&!Array.isArray(o)&&[Object.prototype,null].includes(Object.getPrototypeOf(o));
const fields=(o,names)=>{check(plain(o)&&Object.keys(o).length===names.length&&names.every(k=>Object.hasOwn(o,k)),'unexpected or missing fields');};
const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&!/^0{64}$/.test(x);
const iso=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x;
const key=(p,v)=>p+'@'+v;
const opaqueId=x=>typeof x==='string'&&/^[a-zA-Z0-9_-]{3,64}$/.test(x);

export function validateEvidence(bundle,e) {
  fields(e,['schemaVersion','packId','packVersion','contentHash','completedAt','reviewerKeyId','checks','sourceProofs']);
  const p=bundle.packs.find(p=>p.packId===e.packId&&p.version===e.packVersion);
  check(e.schemaVersion===1&&p&&digest(e.contentHash)&&e.contentHash===reviewHash(bundle,p)&&iso(e.completedAt)&&opaqueId(e.reviewerKeyId),'evidence version/hash or metadata mismatch');
  fields(e.checks,CRITERIA);
  for(const criterion of CRITERIA){
    const c=e.checks[criterion];
    fields(c,['status','recordHash']);
    check(c.status==='pass'&&digest(c.recordHash),'every human check must pass and bind a record');
  }
  fields(e.sourceProofs,['officialEditionHash','sourceComparisonHash','distributionAuthorizationHash','opisEvidenceHash']);
  const s=e.sourceProofs;
  check(digest(s.officialEditionHash)&&digest(s.sourceComparisonHash)&&digest(s.distributionAuthorizationHash),'official edition, source comparison and distribution authorization need records');
  check(p.sourceType==='user_guidelines_fictional_example'?s.opisEvidenceHash===null:digest(s.opisEvidenceHash),'OPIS evidence applicability mismatch');
  return canonicalHash(e);
}
export const reviewNote=e=>'evidence-sha256:'+canonicalHash(e);
export const publishNote=(e,signedReview)=>'evidence-sha256:'+canonicalHash(e)+';review-event-sha256:'+canonicalHash(signedReview);

/** Only supplied evidence + trust + signed events are evaluated. No key generation,
 * storage, signer identity verification, external source lookup or actual release.
 */
export function auditApprovalWorkflow(bundle,evidence=[],events=[],trust=[],opts={}) {
  const catalog=reviewCatalog(bundle,events,trust,opts);
  check(Array.isArray(evidence)&&evidence.length<=500,'invalid evidence list');
  const reviewedKeys=new Set(trust.filter(k=>k.role==='reviewer').map(k=>k.keyId));
  const documents=new Map();
  for(const e of evidence){
    const h=validateEvidence(bundle,e);
    const k=key(e.packId,e.packVersion);
    check(!documents.has(k),'duplicate evidence for one immutable pack version');
    check(reviewedKeys.has(e.reviewerKeyId),'evidence reviewer is not in supplied trust');
    documents.set(k,{e,h});
  }
  const eventReviews=new Map();
  for(const ev of events){
    const k=key(ev.packId,ev.packVersion),doc=documents.get(k);
    if(ev.action==='review'){
      check(doc&&doc.e.reviewerKeyId===ev.keyId&&doc.e.completedAt<=ev.occurredAt&&ev.note===reviewNote(doc.e),'review signature must bind completed evidence');
      eventReviews.set(k,ev);
    }else if(ev.action==='publish'){
      const review=eventReviews.get(k);
      check(doc&&review&&ev.occurredAt>review.occurredAt&&ev.note===publishNote(doc.e,review),'publish signature must bind exact evidence and prior signed review event');
    }else if(ev.action==='retire'){
      // Base verifier enforces published state and valid separate publisher signature.
      check(eventReviews.has(k),'retire must follow evidence-linked release');
    }
  }
  const current=publishedCatalog(bundle,events,trust,opts);
  const currentKeys=new Set(current.map(r=>key(r.packId,r.version)));
  const records=catalog.map(r=>{
    const k=key(r.packId,r.version),doc=documents.get(k);
    return {packId:r.packId,version:r.version,hash:r.hash,
      workflowState:r.status==='draft'?(doc?'evidence-awaiting-review':'awaiting-evidence'):
      r.status==='reviewed'?'review-evidence-signature-valid':
      r.status==='published'?(currentKeys.has(k)?'release-evidence-signatures-valid':'superseded-release-record'):
      'retirement-record-valid',
      evidenceHash:doc?.h??null};
  });
  return {
    schema:'nsc006-offline-approval-audit-v1',
    mode:'offline-read-only-development',
    sourceProofVerification:'not-performed',
    signerIdentityVerification:'not-performed',
    releaseExecuted:false,
    approvedForProduction:false,
    records,
    counts:{packs:records.length,awaitingEvidence:records.filter(r=>r.workflowState==='awaiting-evidence').length,
      awaitingReview:records.filter(r=>r.workflowState==='evidence-awaiting-review').length,
      reviewRecords:records.filter(r=>r.workflowState==='review-evidence-signature-valid').length,
      currentReleaseRecords:current.length}
  };
}

const defaultBundle=fileURLToPath(new URL('./content-bundle.json',import.meta.url));
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  try{
    const [cmd,...args]=process.argv.slice(2);
    const opts={sourceHosts:allowedHosts(process.env.CONTENT_PUBLIC_SOURCE_HOSTS||'')};
    let result;
    if(cmd==='audit'&&args.length<=1)result=auditApprovalWorkflow(readJsonFile(args[0]||defaultBundle),[],[],[],opts);
    else if(cmd==='verify'&&args.length===4)result=auditApprovalWorkflow(...args.map(x=>readJsonFile(x)),opts);
    else error('usage: audit [BUNDLE] | verify BUNDLE EVIDENCE EVENTS TRUST');
    process.stdout.write(JSON.stringify(result,null,2)+'\n');
  }catch{
    console.error('Offline approval audit rejected: invalid or incomplete evidence, trust, or event linkage.');
    process.exitCode=1;
  }
}
