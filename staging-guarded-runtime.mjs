/** Synthetic-only in-process runtime freshness wrapper. No network, HTTP,
 * cloud resources, external participants, real credential, or deployment.
 * Gate and pin-bound runtime are direct imports, never supplied by a caller.
 */
import {createSyntheticApprovalGate} from './staging-approval-freshness.mjs';
import {createSyntheticStagingRuntime} from './staging-session-runtime.mjs';
import {canonicalHash} from './content-review.mjs';

const base=Object.freeze({schemaVersion:1,app:'NSC-EDU-006',mode:'synthetic_test',syntheticOnly:true,
  approvedForProduction:false,runtimeAvailable:false,deployAllowed:false,releaseExecuted:false,realParticipantsAllowed:false,
  networkCalls:0,writes:0,sourceProofVerification:'not-performed',signerIdentityVerification:'not-performed',authorityIdentityVerification:'not-performed'});
const failure=code=>Object.assign(new Error(code),{code});
const require=(ok,code)=>{if(!ok)throw failure(code);};
const plain=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&[Object.prototype,null].includes(Object.getPrototypeOf(x));
function copyFields(x,required,optional=[]){
  try{
    if(!plain(x))return null;
    const keys=Reflect.ownKeys(x),out={};
    if(!required.every(k=>keys.includes(k)))return null;
    for(const k of keys){
      if(typeof k!=='string'||(!required.includes(k)&&!optional.includes(k)))return null;
      const d=Object.getOwnPropertyDescriptor(x,k);
      if(!d?.enumerable||!Object.hasOwn(d,'value'))return null;
      out[k]=d.value;
    }
    return out;
  }catch{return null;}
}
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const git=v=>typeof v==='string'&&/^[a-f0-9]{40}$/.test(v);
const selectionFields=['packId','version','hash','evidenceHash'];
function selectionCopy(value){
  const s=copyFields(value,selectionFields);
  require(s&&typeof s.packId==='string'&&/^[A-Z0-9-]{3,64}$/.test(s.packId)&&Number.isSafeInteger(s.version)&&s.version>=1&&digest(s.hash)&&digest(s.evidenceHash),
    'GUARDED_SELECTION_REQUIRED');
  return Object.freeze(s);
}
const same=(a,b)=>selectionFields.every(k=>a[k]===b[k]);
function pinCopies(releaseValue,evidenceValue){
  const r=copyFields(releaseValue,['schemaVersion','app','mode','release','manifestSha256']);
  const e=copyFields(evidenceValue,['schemaVersion','app','mode','manifestSha256','evidenceSha256']);
  const rel=r&&copyFields(r.release,['version','commit','tree']);
  require(r&&e&&rel&&r.schemaVersion===1&&e.schemaVersion===1&&r.app===base.app&&e.app===base.app&&r.mode===base.mode&&e.mode===base.mode&&
    typeof rel.version==='string'&&/^0\.\d+\.\d+-dev$/.test(rel.version)&&git(rel.commit)&&git(rel.tree)&&
    digest(r.manifestSha256)&&digest(e.manifestSha256)&&digest(e.evidenceSha256)&&r.manifestSha256===e.manifestSha256,'GUARDED_CONFIGURATION_INVALID');
  return {releasePin:Object.freeze({...r,release:Object.freeze(rel)}),evidencePin:Object.freeze(e)};
}
const snapshotFields=['schemaVersion','mode','generation','issuedAt','expiresAt','status','releasePinHash','evidencePinHash','selectionHash','signature'];

export function createGuardedSyntheticStagingRuntime(options={}){
  const cfg=copyFields(options,['releasePin','evidencePin','input','selection','authorityPublicKeyPem'],['clock']);
  require(cfg&&typeof cfg.authorityPublicKeyPem==='string'&&(cfg.clock===undefined||typeof cfg.clock==='function'),'GUARDED_CONFIGURATION_INVALID');
  const {releasePin,evidencePin}=pinCopies(cfg.releasePin,cfg.evidencePin);
  const selection=selectionCopy(cfg.selection);
  // Independent gate authority and release/evidence pins cannot be inferred from candidate.
  let gate,runtime;
  try{
    gate=createSyntheticApprovalGate({authorityPublicKeyPem:cfg.authorityPublicKeyPem,...cfg.clock!==undefined?{clock:cfg.clock}:{}});
    runtime=createSyntheticStagingRuntime({releasePin,evidencePin,input:cfg.input});
  }catch{throw failure('GUARDED_CONFIGURATION_INVALID');}
  require(runtime.listPacks().some(p=>same(p,selection)),'GUARDED_SELECTION_REQUIRED');
  const bindings=Object.freeze({releasePin,evidencePin,selection});
  const expected=Object.freeze({releasePinHash:canonicalHash(releasePin),evidencePinHash:canonicalHash(evidencePin),selectionHash:canonicalHash(selection)});

  let generation=0; // Only authenticated snapshots may advance this value.
  let suspended=false, sealed=false, accepted=false, updating=false;
  const status=()=>Object.freeze({...base,status:sealed?'GUARDED_SESSION_SEALED':suspended?'GUARDED_STATUS_SUSPENDED':
    accepted?'GUARDED_STATUS_ACCEPTED_CHECK_CURRENT_ON_EACH_OPERATION':'GUARDED_STATUS_REQUIRED',generation});
  function assertCurrent(){
    require(!sealed,'GUARDED_SESSION_SEALED');
    require(!updating,'GUARDED_STATUS_UPDATE_IN_PROGRESS');
    require(accepted&&!suspended,suspended?'GUARDED_STATUS_SUSPENDED':'GUARDED_STATUS_REQUIRED');
    // Even read-only state access is blocked if no fresh exact current approval.
    // Expiry or other gate failure denies this operation; a fresh newer matching
    // signature may resume if no authenticated revocation/change sealed it.
    try{gate.assertCurrent(bindings);}
    catch{throw failure('GUARDED_CURRENT_STATUS_REQUIRED');}
  }
  function acceptSnapshot(raw){
    require(!sealed,'GUARDED_SESSION_SEALED');
    require(!updating,'GUARDED_STATUS_UPDATE_IN_PROGRESS');
    updating=true;
    try{
      const s=copyFields(raw,snapshotFields);
      // Invalid/unverified updates are not revocations. Quarantine all operations
      // until a strictly newer authenticated matching generation is accepted.
      if(!s){suspended=true;throw failure('GUARDED_STATUS_INVALID');}
      try{gate.accept(s);}catch(e){
        // Gate only emits this accept-time mismatch after authentication, freshness,
        // and a strictly higher generation with a changed binding. Its gate is terminal.
        if(e?.code==='SYNTHETIC_APPROVAL_BINDING_MISMATCH'){
          sealed=true;suspended=false;generation=s.generation;return status();
        }
        suspended=true;throw failure('GUARDED_STATUS_INVALID');
      }
      const previous=generation;
      generation=s.generation;
      accepted=true;
      // The gate just authenticated the copied payload. Terminal revocation or
      // pin/selection change seals the old session and all old capabilities.
      if(s.status==='revoked'||s.releasePinHash!==expected.releasePinHash||s.evidencePinHash!==expected.evidencePinHash||s.selectionHash!==expected.selectionHash){
        sealed=true;suspended=false;return status();
      }
      if(suspended&&generation<=previous){
        // A replay is insufficient to clear an invalid-update suspension.
        throw failure('GUARDED_NEWER_STATUS_REQUIRED');
      }
      try{gate.assertCurrent(bindings);}
      catch{suspended=true;throw failure('GUARDED_CURRENT_STATUS_REQUIRED');}
      suspended=false;
      return status();
    }finally{updating=false;}
  }
  function listPacks(){
    assertCurrent();
    return Object.freeze([Object.freeze({...selection})]); // no alternate selection/fallback
  }
  function createSession(raw){
    assertCurrent();
    const requested=selectionCopy(raw);
    require(same(requested,selection),'GUARDED_SELECTION_REQUIRED');
    assertCurrent();
    const host=runtime.createSession(requested);
    return Object.freeze({
      state(){assertCurrent();return host.state();},
      command(input){
        assertCurrent();
        const data=copyFields(input,['action','expectedRevision'],['roundId']);
        require(data,'GUARDED_OPERATION_INVALID');assertCurrent();return host.command(data);
      },
    });
  }
  function createGuest(){
    assertCurrent();
    const guest=runtime.createGuest();
    return Object.freeze({
      join(code){assertCurrent();return guest.join(code);},
      state(){assertCurrent();return guest.state();},
      submit(roundId,input){
        assertCurrent();
        const data=copyFields(input,['type','tileId','idempotencyKey']);
        require(data,'GUARDED_OPERATION_INVALID');assertCurrent();return guest.submit(roundId,data);
      },
      practice(tileId){assertCurrent();return guest.practice(tileId);},
    });
  }
  // summary is static metadata, not evidence of current approval. Status reads
  // do not expose session state, credentials or signed snapshots.
  return Object.freeze({summary:Object.freeze({...base,status:'FRESH_SIGNED_STATUS_REQUIRED',inProcessOnly:true}),status,listPacks,acceptSnapshot,createSession,createGuest});
}
