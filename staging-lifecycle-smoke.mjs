/** Fixed, explicit synthetic lifecycle smoke; no independent real authority, live data,
 * filesystem mutation, network, actual retention or deployment. */
import { generateKeyPairSync,sign } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { canonicalHash } from './content-review.mjs';
import { approvalSnapshotSigningBytes } from './staging-approval-freshness.mjs';
import { createGuardedSyntheticStagingRuntime } from './staging-guarded-runtime.mjs';
import { makeStagingRuntimeFixture } from './staging-runtime-fixture.mjs';
import {prepareSyntheticRetentionProof,verifySyntheticRetentionProof} from './retention-synthetic-proof.mjs';

const base=Object.freeze({schemaVersion:1,app:'NSC-EDU-006',mode:'synthetic_test',
  runtimeAvailable:false,deployAllowed:false,releaseExecuted:false,realParticipantsAllowed:false,
  approvedRetentionPolicy:false,sourceProofVerification:'not-performed',signerIdentityVerification:'not-performed',networkCalls:0,writes:0,deletes:0});
const check=ok=>{if(!ok)throw Error('LIFECYCLE_SMOKE_ASSERTION_FAILED');};
function denied(f,code){try{f();}catch(e){return code===undefined||e?.code===code;}return false;}
export function runSyntheticLifecycleSmoke(){
  const fixture=makeStagingRuntimeFixture(),{releasePin,evidencePin,input,selection}=fixture;
  const now=1800000000000,keys=generateKeyPairSync('ed25519');
  const authorityPublicKeyPem=keys.publicKey.export({type:'spki',format:'pem'});
  const issue=(generation,status)=>{
    const payload={schemaVersion:1,mode:'synthetic_test',generation,issuedAt:now,expiresAt:now+60000,status,
      releasePinHash:canonicalHash(releasePin),evidencePinHash:canonicalHash(evidencePin),selectionHash:canonicalHash(selection)};
    return {...payload,signature:sign(null,approvalSnapshotSigningBytes(payload),keys.privateKey).toString('base64url')};
  };
  const guarded=createGuardedSyntheticStagingRuntime({releasePin,evidencePin,input,selection,authorityPublicKeyPem,clock:()=>now});
  check(denied(()=>guarded.listPacks(),'GUARDED_STATUS_REQUIRED'));
  guarded.acceptSnapshot(issue(1,'valid'));
  check(guarded.listPacks().length===1);
  const host=guarded.createSession(selection),guest=guarded.createGuest();guest.join(host.state().code);
  host.command({action:'start',expectedRevision:host.state().revision});
  const round=guest.state().round;check(round&&!Object.hasOwn(round,'reveal'));
  guest.submit(round.rid,{type:'pass',tileId:null,idempotencyKey:'synthetic-lifecycle-pass'});
  check(guest.state().me.receipt?.type==='pass');
  // Revocation must be authenticated and fresh; later valid generations cannot reopen the sealed runtime.
  check(guarded.acceptSnapshot(issue(2,'revoked')).status==='GUARDED_SESSION_SEALED');
  const blocked=[()=>host.state(),()=>guest.state(),()=>host.command({action:'close',expectedRevision:1}),
    ()=>guest.submit(round.rid,{type:'pass',tileId:null,idempotencyKey:'synthetic-lifecycle-pass'}),()=>guest.practice('B01'),
    ()=>guarded.listPacks(),()=>guarded.createSession(selection),()=>guarded.createGuest()];
  check(blocked.every(fn=>denied(fn,'GUARDED_SESSION_SEALED')));check(denied(()=>guarded.acceptSnapshot(issue(3,'valid')),'GUARDED_SESSION_SEALED'));
  const inventory={sessions:[{id:'fixture-session-01',sid:'fixture-session-01',status:'FINISHED',expiresAt:1000,code:'111111',syntheticFixture:true,
    descendants:['sessions/fixture-session-01/rounds/fixture-round-01','sessions/fixture-session-01/rounds/fixture-round-01/results/aggregate']}],
    joinCodes:[{id:'111111',sessionId:'fixture-session-01',expiresAt:1000,syntheticFixture:true}]};
  const marker='SYNTHETIC_RETENTION_FIXTURE_ONLY',reviewed=prepareSyntheticRetentionProof({inventory,plannedAt:1000,fixture:marker});
  const current=structuredClone(inventory),before=JSON.stringify(current);
  const proof=verifySyntheticRetentionProof({reviewed,planned:inventory,current,now:1000,fixture:marker});
  check(proof.status==='VERIFIED_SYNTHETIC_PROJECTION'&&proof.writes===0&&proof.deletes===0&&proof.childBeforeParentVerified===true&&JSON.stringify(current)===before);
  const projectedRemovals=Object.values(proof.projectedRemovedCounts).reduce((a,b)=>a+b,0);
  check(projectedRemovals===4&&Object.values(proof.projectedRemainingCounts).every(n=>n===0));
  const changed=structuredClone(current);changed.sessions[0].descendants.push('sessions/fixture-session-01/events/fixture-new-event');
  check(denied(()=>verifySyntheticRetentionProof({reviewed,planned:inventory,current:changed,now:1000,fixture:marker})));
  return Object.freeze({...base,status:'SYNTHETIC_LIFECYCLE_SMOKE_PASSED',freshnessBeforeStartBlocked:true,
    syntheticReceiptVerified:1,revokedOperationsBlocked:blocked.length,oldRuntimeReactivationBlocked:true,
    retentionProjectionVerified:true,retentionProjectedRemovals:projectedRemovals,retentionProjectedRemainingCounts:proof.projectedRemainingCounts,newDescendantPlanRejected:true});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  try{
    const args=process.argv.slice(2);
    if(args.length===0){console.log(JSON.stringify({...base,status:'BLOCKED_EXPLICIT_SYNTHETIC_OPT_IN_REQUIRED'}));process.exitCode=2;}
    else if(args.length===1&&args[0]==='--synthetic-only'){console.log(JSON.stringify(runSyntheticLifecycleSmoke()));}
    else throw Error('INVALID_ARG');
  }catch{console.error('STAGING_LIFECYCLE_SMOKE_FAILED');process.exitCode=1;}
}
