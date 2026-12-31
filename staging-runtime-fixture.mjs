/** Test-only synthetic fixture. Never import in a deployed runtime. No keys
 * persist or leave this function; only ephemeral detached signatures/public keys.
 * Pins are fabricated together with the fixture, NOT independent attestation.
 */
import { generateKeyPairSync } from 'node:crypto';
import { canonicalHash, reviewHash, reviewRequest, signReviewRequest } from './content-review.mjs';
import { CRITERIA,reviewNote,publishNote } from './approval-workflow.mjs';

const T=['2026-12-31T00:00:00.000Z','2026-12-31T00:00:01.000Z','2026-12-31T00:00:02.000Z'];
const hash=s=>canonicalHash('SYNTHETIC-RUNTIME-ONLY:'+s);
const ref={contentType:'educational_paraphrase',sourceRef:'Fabricated fixture reference',reviewStatus:'draft'};
function pack(packId,version){
  return {schemaVersion:'1.0',packId,version,status:'draft',title:'Synthetic runtime practice '+version,
    sourceType:'user_guidelines_fictional_example',audience:['all'],frameworkVersion:'user-provided-2026-12-31',review:null,
    tiles:Array.from({length:9},(_,i)=>({id:'B0'+(i+1),label:'Fixture behavior '+(i+1),
      principleRefs:['AA'],attributeRefs:['AA1'],behaviorRefs:[],...ref})),
    rounds:Array.from({length:5},(_,i)=>({id:'R0'+(i+1),scenario:'Synthetic discussion '+(i+1),
      scenarioType:'fictional',acceptedTileIds:(i?[2*i,2*i+1]:[1]).map(n=>'B0'+n),
      explanation:'Fabricated educational explanation',sourceRefs:['AA1'],reviewStatus:'draft'}))};
}
export function makeStagingRuntimeFixture({sourceType='user_guidelines_fictional_example'}={}){
  if(!['user_guidelines_fictional_example','mixed'].includes(sourceType))throw new Error('Synthetic fixture variant only');
  const source=()=>({title:'Fabricated fixture only',type:'user_supplied',receivedAt:'2026-12-31',
    officialEdition:null,note:'Not actual content, rights, evidence or approval'});
  const bundle={framework:{schemaVersion:'1.0',source:source(),
    principles:Array.from({length:10},(_,i)=>{
      const id='A'+String.fromCharCode(65+i);
      return {id,number:i+1,title:'Fixture principle '+i,english:'Fixture '+i,
        attributes:Array.from({length:4},(_,k)=>({id:id+(k+1),title:'Fixture attribute',definition:'Fabricated definition'}))};
    })},behaviors:{schemaVersion:'1.0',source:source(),behaviors:[{id:'SYN-RUNTIME-BEHAVIOR',
      role:'employee',principleId:'AA',label:'Synthetic behavior',attributeRefs:['AA1'],...ref}]},
    packs:[pack('SYN-RUNTIME-APPROVED',1),pack('SYN-RUNTIME-APPROVED',2),pack('SYN-RUNTIME-DRAFT',1)]};
  const [selected]=bundle.packs;
  const sourceHosts=[];
  if(sourceType==='mixed'){
    selected.sourceType='mixed';
    selected.rounds[0].opisSources=[{eventId:'SYNTHETIC-EVENT',documentTitle:'Fabricated public source',
      documentType:'other_public',pageRef:'p. 1',url:'https://fixture.example.invalid/public/doc'}];
    sourceHosts.push('fixture.example.invalid');
  }
  const opts={sourceHosts:new Set(sourceHosts)};
  const keys=['reviewer','publisher'].map(role=>({role,keyId:'runtime-fixture-'+role,...generateKeyPairSync('ed25519')}));
  const trust=keys.map(({role,keyId,publicKey})=>({role,keyId,publicKeyPem:publicKey.export({type:'spki',format:'pem'})}));
  const evidence=[{schemaVersion:1,packId:selected.packId,packVersion:selected.version,
    contentHash:reviewHash(bundle,selected),completedAt:T[0],reviewerKeyId:keys[0].keyId,
    checks:Object.fromEntries(CRITERIA.map(c=>[c,{status:'pass',recordHash:hash(c)}])),
    sourceProofs:{officialEditionHash:hash('edition'),sourceComparisonHash:hash('comparison'),
      distributionAuthorizationHash:hash('distribution'),opisEvidenceHash:sourceType==='mixed'?hash('fabricated-opis'):null}}];
  const event=(action,note,i)=>signReviewRequest(reviewRequest(bundle,selected.packId,selected.version,action,keys[i].keyId,note,T[i+1],opts),keys[i].privateKey);
  const review=event('review',reviewNote(evidence[0]),0);
  const events=[review,event('publish',publishNote(evidence[0],review),1)];
  const release={version:'0.5.1-dev',commit:'c'.repeat(40),tree:'d'.repeat(40)};
  const selection={packId:selected.packId,version:selected.version,hash:reviewHash(bundle,selected),evidenceHash:canonicalHash(evidence[0])};
  const candidate={manifest:{schemaVersion:1,app:'NSC-EDU-006',mode:'synthetic_test',release:{...release},
    bundleSha256:canonicalHash(bundle),eventsSha256:canonicalHash(events),trustSha256:canonicalHash(trust),
    sourceHosts,packs:[{packId:selection.packId,version:selection.version,hash:selection.hash}]},bundle,events,trust};
  const manifestSha256=canonicalHash(candidate.manifest);
  const releasePin={schemaVersion:1,app:'NSC-EDU-006',mode:'synthetic_test',release:{...release},manifestSha256};
  const evidencePin={schemaVersion:1,app:'NSC-EDU-006',mode:'synthetic_test',manifestSha256,evidenceSha256:canonicalHash(evidence)};
  return {releasePin,evidencePin,input:{candidate,evidence},selection};
}
