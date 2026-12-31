import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {runRehearsal,REHEARSAL_SIZES} from './pilot-rehearsal.mjs';
import {validatePilotEvidence} from './pilot-evidence.mjs';

const script=fileURLToPath(new URL('./pilot-rehearsal.mjs',import.meta.url));
const run=(...args)=>spawnSync(process.execPath,[script,...args],{encoding:'utf8',timeout:60_000});
const keys=['kind','physicalPilot','physicalPilotDecision','simulatedCount','rounds','uniqueReceipts','intentionallyLateRejected','simulatedReconnects','practiceResponses','practiceDisclosure','softwareQrDecode','numericFallbackAfterInjectedQrFailure','cancelledFaultDrill'].sort();

test('instructor CLI: full three-stage synthetic loopback tabletop rehearsal, deterministic aggregate contracts only',()=>{
  const result=run('all');
  assert.equal(result.status,0,result.stderr);
  assert.equal(result.stderr,'');
  const output=JSON.parse(result.stdout);
  assert.equal(output.classification,'SYNTHETIC_ONLY_NOT_FIELD_EVIDENCE');
  assert.deepEqual(output.runs.map(x=>x.simulatedCount),[...REHEARSAL_SIZES]);
  for(const r of output.runs){
    assert.deepEqual(Object.keys(r).sort(),keys);
    assert.equal(r.kind,'SYNTHETIC_LOOPBACK_REHEARSAL_ONLY');
    assert.equal(r.physicalPilot,'NOT_RUN');
    assert.equal(r.physicalPilotDecision,'NO_GO');
    assert.equal(r.rounds,5);
    assert.equal(r.uniqueReceipts,r.simulatedCount*5-1);
    assert.equal(r.intentionallyLateRejected,1);
    assert.equal(r.simulatedReconnects,2);
    assert.equal(r.practiceResponses,r.simulatedCount);
    assert.equal(r.practiceDisclosure,r.simulatedCount===8?'withheld':'distribution');
    assert.equal(r.softwareQrDecode,true);
    assert.equal(r.numericFallbackAfterInjectedQrFailure,true);
    assert.equal(r.cancelledFaultDrill,true);
    assert.equal(validatePilotEvidence(r).goEligible,false);
  }
  assert.equal(validatePilotEvidence(output).goEligible,false);
  assert.doesNotMatch(result.stdout,/https?:\/\/|Bearer |token|idempotencyKey|tileId|studentName|participants":/);
});

test('instructor CLI: reject arbitrary URL/size/additional options, do not echo them',()=>{
  for(const args of [['https://example.invalid/private'],['9'],['100','--remote'],['--help']]){
    const result=run(...args);
    assert.equal(result.status,2);
    assert.equal(result.stdout,'');
    assert.match(result.stderr,/Usage: node pilot-rehearsal.mjs/);
    assert.doesNotMatch(result.stderr,/example\.invalid|--remote/);
  }
});
test('direct runner rejects unsupported inputs before creating a server',async()=>{
  for(const size of [undefined,'8',0,9,1000,{'host':'https://example.invalid'}]){
    await assert.rejects(runRehearsal(size),/Allowed synthetic stages/);
  }
});
