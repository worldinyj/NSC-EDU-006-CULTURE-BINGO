/** Explicit in-process synthetic smoke runner; never starts a server or enables deployment. */
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { createSyntheticStagingRuntime } from './staging-session-runtime.mjs';
import { makeStagingRuntimeFixture } from './staging-runtime-fixture.mjs';

const meta=Object.freeze({schemaVersion:1,app:'NSC-EDU-006',mode:'synthetic_test',
  runtimeAvailable:false,deployAllowed:false,releaseExecuted:false,networkCalls:0,writes:0,
  realParticipantsAllowed:false,sourceProofVerification:'not-performed',signerIdentityVerification:'not-performed'});
const require=(condition)=>{if(!condition)throw Error('SMOKE_ASSERTION_FAILED');};
export function runSyntheticSmoke(){
  const {releasePin,evidencePin,input,selection}=makeStagingRuntimeFixture();
  const runtime=createSyntheticStagingRuntime({releasePin,evidencePin,input});
  require(runtime.summary.deployAllowed===false&&runtime.summary.runtimeAvailable===false);
  const host=runtime.createSession(selection),guests=Array.from({length:8},()=>runtime.createGuest());
  require(host.state().phase==='LOBBY');
  for(const guest of guests)guest.join(host.state().code);
  require(host.state().participants===8);
  const command=action=>{const s=host.state();host.command({action,expectedRevision:s.revision,...(s.round?{roundId:s.round.rid}:{})});};
  command('start');let receipts=0,replays=0,preRevealChecks=0;
  for(let i=0;i<5;i++){
    const state=host.state();require(state.phase==='ROUND_OPEN'&&state.round.index===i+1&&!Object.hasOwn(state.round,'reveal'));
    for(const [j,g] of guests.entries()){
      require(!Object.hasOwn(g.state().round,'reveal'));preRevealChecks++;
      const payload={type:'pass',tileId:null,idempotencyKey:`synthetic-${i}-${j}`};
      g.submit(state.round.rid,payload);require(g.state().me.receipt?.type==='pass');receipts++;
      g.submit(state.round.rid,payload);require(g.state().me.receipt?.type==='pass');replays++;
    }
    command('close');require(!Object.hasOwn(host.state().round,'reveal'));
    command('reveal');require(Boolean(host.state().round.reveal));
    command(i===4?'finish':'next');
  }
  require(host.state().phase==='FINISHED');
  for(const g of guests)g.practice(g.state().me.board[0].id);
  command('closePractice');require(host.state().practiceSummary?.kind==='withheld');
  return Object.freeze({...meta,status:'SYNTHETIC_SESSION_SMOKE_PASSED',syntheticGuests:8,
    rounds:5,receipts,replays,preRevealChecks,practiceSuppressed:true});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  try{
    const args=process.argv.slice(2);
    if(args.length===0){console.log(JSON.stringify({...meta,status:'BLOCKED_EXPLICIT_SYNTHETIC_OPT_IN_REQUIRED'}));process.exitCode=2;}
    else if(args.length===1&&args[0]==='--synthetic-only'){console.log(JSON.stringify(runSyntheticSmoke()));}
    else{throw Error('INVALID_ARGUMENTS');}
  }catch{console.error('STAGING_RUNTIME_SMOKE_FAILED');process.exitCode=1;}
}
