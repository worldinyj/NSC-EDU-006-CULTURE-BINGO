import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createServer} from './server.mjs';
import {runSyntheticLifecycleSmoke} from './staging-lifecycle-smoke.mjs';
const entry=fileURLToPath(new URL('./staging-lifecycle-smoke.mjs',import.meta.url));
const run=args=>spawnSync(process.execPath,[entry,...args],{encoding:'utf8',timeout:10000});
test('integrated synthetic approval, runtime revocation, retention projection and changed inventory rejection',()=>{
  const r=runSyntheticLifecycleSmoke();assert.equal(r.status,'SYNTHETIC_LIFECYCLE_SMOKE_PASSED');
  assert.equal(r.syntheticReceiptVerified,1);assert.equal(r.revokedOperationsBlocked,8);assert.equal(r.retentionProjectedRemovals,4);assert.ok(Object.values(r.retentionProjectedRemainingCounts).every(n=>n===0));
  for(const k of ['freshnessBeforeStartBlocked','oldRuntimeReactivationBlocked','retentionProjectionVerified','newDescendantPlanRejected'])assert.equal(r[k],true);
  for(const k of ['runtimeAvailable','deployAllowed','releaseExecuted','approvedRetentionPolicy','realParticipantsAllowed'])assert.equal(r[k],false);
  for(const k of ['networkCalls','writes','deletes'])assert.equal(r[k],0);
  assert.doesNotMatch(JSON.stringify(r),/fixture-session|BEGIN PRIVATE KEY|idempotencyKey|signature|publicKeyPem/);
});
test('explicit test-only CLI, no actual mode or raw error data',()=>{
  const b=run([]);assert.equal(b.status,2);assert.equal(JSON.parse(b.stdout).deployAllowed,false);
  const r=run(['--synthetic-only']);assert.equal(r.status,0);assert.equal(JSON.parse(r.stdout).revokedOperationsBlocked,8);
  const bad=run(['--production','SECRET_VALUE']);assert.equal(bad.status,1);assert.equal(bad.stderr.trim(),'STAGING_LIFECYCLE_SMOKE_FAILED');assert.equal(bad.stdout,'');
});
test('new modules and evidence tools not reachable through normal or preview server',async t=>{
  const {server,hostKey}=createServer({previewDemoMode:true});await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>new Promise(r=>server.close(r)));const url=`http://127.0.0.1:${server.address().port}`;
  for(const p of ['/staging-approval-freshness.mjs','/staging-guarded-runtime.mjs','/retention-synthetic-proof.mjs','/staging-lifecycle-smoke.mjs','/STAGING_LIFECYCLE_v0.5.2-dev.md','/api/staging/lifecycle'])assert.equal((await fetch(url+p)).status,404,p);
  const auth=await fetch(url+'/api/v1/auth/host',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({key:hostKey})});assert.equal(auth.status,200);const {token}=await auth.json();
  for(const p of ['/api/v1/staging/lifecycle','/api/v1/staging/revoke','/api/v1/retention/execute']){
    assert.equal((await fetch(url+p)).status,401,p);assert.equal((await fetch(url+p,{headers:{authorization:'Bearer '+token}})).status,404,p);
  }
});
