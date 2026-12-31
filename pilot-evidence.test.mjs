import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {CHECKS,APPROVALS,validatePilotEvidence} from './pilot-evidence.mjs';

const here=path.dirname(fileURLToPath(import.meta.url));
const template=()=>JSON.parse(fs.readFileSync(path.join(here,'pilot-evidence.template.json'),'utf8'));
// Every value in this fixture is synthetic. No tests create a field-evidence file.
function hypotheticalAllPassingFixture(){
  const r=template();
  r.evidenceKind='synthetic';
  r.buildCommit='0'.repeat(40);
  r.approvals=Object.fromEntries(APPROVALS.map(k=>[k,'approved']));
  r.stages.forEach((s,i)=>{
    const n=[8,30,100][i];
    Object.assign(s,{status:'completed',stageAuthorized:'approved',date:'2026-01-0'+(i+1),participants:n});
    s.devices={iosPhones:Math.floor(n/2),androidPhones:Math.ceil(n/2),hostComputer:1,projectorDisplay:1};
    s.network={classroomWifi:'pass',cellularFallback:'pass',controlledDisconnect:'pass'};
    s.metrics={roundsCompleted:5,successfulJoins:n,verifiedReconnects:2,verifiedReceipts:n*5,responseSamples:n*5,p95ResponseMs:1200};
    s.checks=Object.fromEntries(CHECKS.map(k=>[k,'pass']));
  });
  return r;
}
// Exercise the attestation branch of pure gate logic only. This mutation is deliberately
// never serialized as evidence and does not claim that such a pilot happened.
function counterfactualAttestation(){
  const r=hypotheticalAllPassingFixture();
  r.evidenceKind='physical_attested';
  return r;
}
const noGo=r=>{
  const result=validatePilotEvidence(r);
  assert.equal(result.goEligible,false);
  assert.equal(result.decision,'NO_GO');
  return result;
};

test('blank template is schema-valid, no-go, with all stages not run',()=>{
  const r=template(), result=noGo(r);
  assert.equal(result.valid,true);
  assert.equal(r.stages.every(s=>s.status==='not_run'),true);
  assert.match(result.blockers.join(' '),/Physical pilot evidence not attested/);
  assert.match(result.blockers.join(' '),/releaseAuthorization/);
});

test('synthetic perfect-shaped evidence remains no-go even when all measurements and approvals pass',()=>{
  const result=noGo(hypotheticalAllPassingFixture());
  assert.equal(result.valid,true);
  assert.equal(result.blockers.length,1);
  assert.match(result.blockers[0],/simulated\/unverified/);
});

test('counterfactual pure gate branch returns eligibility only, never an automatic Go or proof of authenticity',()=>{
  const r=validatePilotEvidence(counterfactualAttestation());
  assert.deepEqual(r,{valid:true,goEligible:true,decision:'ELIGIBLE_FOR_HUMAN_GO_REVIEW',errors:[],blockers:[]});
  assert.doesNotMatch(r.decision,/^GO$/);
});

test('missing, unknown, failed or unrecognized checks fail closed at every stage',()=>{
  for(let i=0;i<3;i++)for(const status of ['unknown','not_run','fail','invalid',null]){
    const r=counterfactualAttestation();
    r.stages[i].checks.voiceOver=status;
    noGo(r);
  }
  const r=counterfactualAttestation();
  delete r.stages[1].checks.androidCameraQr;
  assert.equal(noGo(r).valid,false);
});

test('pending or denied approvals and stage progression cannot be skipped',()=>{
  for(const code of APPROVALS){
    const r=counterfactualAttestation();
    r.approvals[code]='pending';
    noGo(r);
  }
  const r=counterfactualAttestation();
  r.stages[0].checks.voiceOver='fail';
  r.stages[1].stageAuthorized='denied';
  const result=noGo(r);
  assert.match(result.blockers.join(' '),/previous stage did not satisfy its gate/);
  assert.match(result.blockers.join(' '),/stage authorization not attested/);
  const other=counterfactualAttestation();
  other.stages[0]=template().stages[0];
  assert.match(noGo(other).blockers.join(' '),/previous stage did not satisfy its gate/);
});

test('reject private or arbitrary fields at every nesting layer without echoing private input',()=>{
  const changes=[
    r=>{r.studentName='SyntheticPrivateName'},
    r=>{r.stages[0].studentIds=['SyntheticPrivateName']},
    r=>{r.stages[0].devices.screenshot='SyntheticPrivateName'},
    r=>{r.stages[0].metrics.rawChoices=['SyntheticPrivateName']},
    r=>{r.stages[0].checks.SyntheticPrivateName='pass'},
    r=>{r.approvals.approverEmail='SyntheticPrivateName'},
    r=>{r.stages[0].network.wifiSsid='SyntheticPrivateName'},
    r=>{r.stages[0].date='2026-01-01 SyntheticPrivateName'},
    r=>{r.stages[0].checks.voiceOver='SyntheticPrivateName'},
  ];
  for(const change of changes){
    const r=counterfactualAttestation();
    change(r);
    const result=noGo(r);
    assert.equal(result.valid,false);
    assert.doesNotMatch(JSON.stringify(result),/SyntheticPrivateName/);
  }
});

test('reject actual/unknown data, missing revision, invalid counts/date and contradictory not-run evidence',()=>{
  for(const change of [
    r=>{r.dataClass='real_or_unknown'},
    r=>{r.buildCommit=null},
    r=>{r.stages[0].date='2026-02-30'},
    r=>{r.stages[1].date='2025-12-31'},
    r=>{r.stages[0].participants=4},
    r=>{r.stages[0].devices.androidPhones=0},
    r=>{r.stages[0].metrics.verifiedReceipts=41},
    r=>{r.stages[0].metrics.p95ResponseMs=2001},
    r=>{r.stages[1].metrics.verifiedReconnects=1},
    r=>{r.stages[1].network.controlledDisconnect='unknown'},
    r=>{r.stages[2].metrics.responseSamples=499},
    r=>{r.stages[2].status='aborted'},
    r=>{r.stages[0].status='not_run'},
    r=>{r.stages.reverse()},
    r=>{r.stages.pop()},
  ]){
    const r=counterfactualAttestation();change(r);noGo(r);
  }
  assert.equal(noGo(null).valid,false);
  assert.equal(noGo({}).valid,false);
});

test('offline CLI returns explicit non-Go exit for template, invalid input without echoing data',t=>{
  const templateResult=spawnSync(process.execPath,[path.join(here,'pilot-evidence.mjs'),path.join(here,'pilot-evidence.template.json')],{encoding:'utf8'});
  assert.equal(templateResult.status,1);
  assert.equal(JSON.parse(templateResult.stdout).decision,'NO_GO');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pilot-evidence-test-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'bad.json');
  fs.writeFileSync(file,'{"bad":"SyntheticPrivateName"');
  const malformed=spawnSync(process.execPath,[path.join(here,'pilot-evidence.mjs'),file],{encoding:'utf8'});
  assert.equal(malformed.status,2);
  assert.doesNotMatch(malformed.stderr+malformed.stdout,/SyntheticPrivateName/);
});
