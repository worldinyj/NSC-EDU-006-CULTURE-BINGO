/** Synthetic-only in-memory status freshness and revocation gate.
 * Caller-supplied key is NOT real independent authority attestation.
 * No signing, network, storage, runtime activation or approval functionality.
 */
import {createPublicKey,verify} from 'node:crypto';
import {canonicalHash,canonicalJson} from './content-review.mjs';

export const SYNTHETIC_APPROVAL_MAX_AGE_MS=5*60*1000;
const PAYLOAD=['schemaVersion','mode','generation','issuedAt','expiresAt','status','releasePinHash','evidencePinHash','selectionHash'];
const fail=code=>{throw Object.assign(new Error(code),{code});};
const check=(ok,code)=>{if(!ok)fail(code);};
const normalized=(code,fn)=>{try{return fn();}catch{fail(code);}};
const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)&&x!=='0'.repeat(64);
const positive=x=>Number.isSafeInteger(x)&&x>0;
const time=x=>Number.isSafeInteger(x)&&x>=0;
const plain=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&[Object.prototype,null].includes(Object.getPrototypeOf(x));
const validTag=x=>typeof x==='string'&&/^[A-Z0-9-]{3,64}$/.test(x);
const sha1=x=>typeof x==='string'&&/^[a-f0-9]{40}$/.test(x)&&x!=='0'.repeat(40);

/** Read exact plain data properties; no getter or external callback evaluation. */
function copyFields(value,keys,code){
  return normalized(code,()=>{
    check(plain(value)&&Reflect.ownKeys(value).length===keys.length,code);
    const out={};
    for(const k of keys){
      const d=Object.getOwnPropertyDescriptor(value,k);
      check(d?.enumerable&&Object.hasOwn(d,'value'),code);
      out[k]=d.value;
    }
    return out;
  });
}
/** Canonical protocol bytes only; this helper never signs or uses a private key. */
export function approvalSnapshotSigningBytes(payload){
  const data=copyFields(payload,PAYLOAD,'INVALID_SYNTHETIC_APPROVAL_SNAPSHOT');
  return normalized('INVALID_SYNTHETIC_APPROVAL_SNAPSHOT',()=>Buffer.from(canonicalJson(data),'utf8'));
}
function pinHashes(input){
  const code='INVALID_SYNTHETIC_APPROVAL_BINDING';
  const {releasePin,evidencePin,selection}=copyFields(input,['releasePin','evidencePin','selection'],code);
  const r=copyFields(releasePin,['schemaVersion','app','mode','release','manifestSha256'],code);
  const e=copyFields(evidencePin,['schemaVersion','app','mode','manifestSha256','evidenceSha256'],code);
  const s=copyFields(selection,['packId','version','hash','evidenceHash'],code);
  const rel=copyFields(r.release,['version','commit','tree'],code);
  check(r.schemaVersion===1&&e.schemaVersion===1&&r.app==='NSC-EDU-006'&&e.app===r.app&&
    r.mode==='synthetic_test'&&e.mode===r.mode&&typeof rel.version==='string'&&/^0\.\d+\.\d+-dev$/.test(rel.version)&&
    sha1(rel.commit)&&sha1(rel.tree)&&digest(r.manifestSha256)&&e.manifestSha256===r.manifestSha256&&digest(e.evidenceSha256)&&
    validTag(s.packId)&&positive(s.version)&&digest(s.hash)&&digest(s.evidenceHash),code);
  return {releasePinHash:canonicalHash({...r,release:rel}),evidencePinHash:canonicalHash(e),selectionHash:canonicalHash(s)};
}
const bindingKeys=['releasePinHash','evidencePinHash','selectionHash'];
function sameBinding(a,b){return bindingKeys.every(k=>a[k]===b[k]);}

/**
 * Verify externally supplied synthetic status snapshots in a single lifetime.
 * One gate is scoped to the first authenticated release/evidence/selection.
 * Revocation is terminal within that gate; a process restart cannot preserve
 * anti-rollback, so do not use it for actual authorization.
 */
export function createSyntheticApprovalGate(options={}){
  const opts=normalized('SYNTHETIC_APPROVAL_AUTHORITY_REQUIRED',()=>{
    check(plain(options),'SYNTHETIC_APPROVAL_AUTHORITY_REQUIRED');
    const keys=Reflect.ownKeys(options);
    check(keys.length===1||keys.length===2,'SYNTHETIC_APPROVAL_AUTHORITY_REQUIRED');
    return copyFields(options,keys.length===1?['authorityPublicKeyPem']:['authorityPublicKeyPem','clock'],'SYNTHETIC_APPROVAL_AUTHORITY_REQUIRED');
  });
  const pem=opts.authorityPublicKeyPem,clock=opts.clock===undefined?Date.now:opts.clock;
  check(typeof pem==='string'&&pem.length<=4096&&/^-----BEGIN PUBLIC KEY-----\r?\n[A-Za-z0-9+/=\r\n]+-----END PUBLIC KEY-----\s*$/.test(pem)&&
    typeof clock==='function','SYNTHETIC_APPROVAL_AUTHORITY_REQUIRED');
  const authority=normalized('INVALID_SYNTHETIC_APPROVAL_AUTHORITY',()=>createPublicKey(pem));
  check(authority.asymmetricKeyType==='ed25519','INVALID_SYNTHETIC_APPROVAL_AUTHORITY');
  let current=null,currentHash=null,highClock=-1,revoked=false,invalidated=false;
  function now(){
    const t=normalized('SYNTHETIC_APPROVAL_CLOCK_INVALID',()=>clock());
    check(time(t)&&t>=highClock,'SYNTHETIC_APPROVAL_CLOCK_INVALID');
    highClock=t;return t;
  }
  function fresh(snapshot,t){
    check(snapshot.issuedAt<=t,'SYNTHETIC_APPROVAL_FUTURE');
    check(t<snapshot.expiresAt,'SYNTHETIC_APPROVAL_EXPIRED');
  }
  function summary(snapshot){
    return Object.freeze({schemaVersion:1,mode:'synthetic_test',generation:snapshot.generation,status:snapshot.status,
      expiresAt:snapshot.expiresAt,runtimeAvailable:false,deployAllowed:false,approvedForProduction:false,releaseExecuted:false,
      authorityIdentityVerification:'not-performed'});
  }
  return Object.freeze({
    accept(signedSnapshot){
      const copy=copyFields(signedSnapshot,[...PAYLOAD,'signature'],'INVALID_SYNTHETIC_APPROVAL_SNAPSHOT');
      const {signature,...payload}=copy;
      check(payload.schemaVersion===1&&payload.mode==='synthetic_test'&&positive(payload.generation)&&time(payload.issuedAt)&&time(payload.expiresAt)&&
        payload.expiresAt>payload.issuedAt&&payload.expiresAt-payload.issuedAt<=SYNTHETIC_APPROVAL_MAX_AGE_MS&&
        ['valid','revoked'].includes(payload.status)&&bindingKeys.every(k=>digest(payload[k]))&&
        typeof signature==='string'&&/^[A-Za-z0-9_-]{86}$/.test(signature),'INVALID_SYNTHETIC_APPROVAL_SNAPSHOT');
      const signatureBytes=Buffer.from(signature,'base64url');
      check(signatureBytes.length===64&&signatureBytes.toString('base64url')===signature,'INVALID_SYNTHETIC_APPROVAL_SNAPSHOT');
      check(normalized('INVALID_SYNTHETIC_APPROVAL_SIGNATURE',()=>verify(null,approvalSnapshotSigningBytes(payload),authority,signatureBytes)),
        'INVALID_SYNTHETIC_APPROVAL_SIGNATURE');
      const stamp=now();
      fresh(payload,stamp);
      const h=canonicalHash(payload);
      check(!invalidated,'SYNTHETIC_APPROVAL_BINDING_MISMATCH');
      if(current){
        check(payload.generation>=current.generation,'SYNTHETIC_APPROVAL_ROLLBACK');
        if(payload.generation===current.generation){
          check(h===currentHash,'SYNTHETIC_APPROVAL_GENERATION_CONFLICT');
          return summary(current);
        }
        check(payload.issuedAt>=current.issuedAt,'SYNTHETIC_APPROVAL_ROLLBACK');
        if(!sameBinding(payload,current)){invalidated=true;fail('SYNTHETIC_APPROVAL_BINDING_MISMATCH');}
        check(!revoked||payload.status==='revoked','SYNTHETIC_APPROVAL_REVOKED');
      }
      current=Object.freeze(payload);currentHash=h;revoked=revoked||payload.status==='revoked';
      return summary(current);
    },
    assertCurrent(binding){
      const expected=pinHashes(binding);
      check(current!==null,'SYNTHETIC_APPROVAL_SNAPSHOT_REQUIRED');
      const stamp=now();
      check(!invalidated,'SYNTHETIC_APPROVAL_BINDING_MISMATCH');
      check(!revoked,'SYNTHETIC_APPROVAL_REVOKED');
      fresh(current,stamp);
      check(sameBinding(current,expected),'SYNTHETIC_APPROVAL_BINDING_MISMATCH');
      return summary(current);
    },
  });
}
