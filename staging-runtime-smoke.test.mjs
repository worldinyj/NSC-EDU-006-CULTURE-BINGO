import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createServer} from './server.mjs';
import {runSyntheticSmoke} from './staging-runtime-smoke.mjs';
const entry=fileURLToPath(new URL('./staging-runtime-smoke.mjs',import.meta.url));
const run=args=>spawnSync(process.execPath,[entry,...args],{encoding:'utf8',timeout:10000});
test('explicit synthetic 8-user 5-round smoke; output contains only aggregate validation counts',()=>{
  const r=runSyntheticSmoke();assert.equal(r.status,'SYNTHETIC_SESSION_SMOKE_PASSED');
  assert.deepEqual([r.syntheticGuests,r.rounds,r.receipts,r.replays,r.preRevealChecks],[8,5,40,40,40]);
  assert.equal(r.practiceSuppressed,true);assert.equal(r.realParticipantsAllowed,false);
  assert.equal(r.deployAllowed,false);assert.equal(r.networkCalls,0);assert.equal(r.writes,0);
  assert.doesNotMatch(JSON.stringify(r),/idempotencyKey|privateKey|acceptedTileIds|sourceRef|token|sessionId/);
});
test('CLI defaults to blocked, exact opt-in succeeds, invalid inputs fail with no raw argument echoes',()=>{
  const blocked=run([]);assert.equal(blocked.status,2);assert.equal(JSON.parse(blocked.stdout).deployAllowed,false);
  const pass=run(['--synthetic-only']);assert.equal(pass.status,0);assert.equal(JSON.parse(pass.stdout).receipts,40);
  for(const args of [['--production'],['--synthetic-only','PRIVATE_ARG']]){const rejected=run(args);assert.equal(rejected.status,1);assert.equal(rejected.stdout,'');assert.equal(rejected.stderr.trim(),'STAGING_RUNTIME_SMOKE_FAILED');}
});
test('staging runtime modules and CLI have no public preview or HTTP route',async t=>{
  const {server,hostKey}=createServer({previewDemoMode:true});await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>new Promise(r=>server.close(r)));const base=`http://127.0.0.1:${server.address().port}`;
  for(const p of ['/staging-session-catalog.mjs','/staging-session-runtime.mjs','/staging-runtime-fixture.mjs','/staging-runtime-smoke.mjs','/STAGING_RUNTIME_v0.5.1-dev.md','/api/staging/runtime','/api/v1/staging-runtime','/api/v1/staging-runtime/activate']){
    const r=await fetch(base+p);assert.equal(r.status,p.startsWith('/api/v1/')?401:404,p);assert.doesNotMatch(await r.text(),/makeStagingRuntimeFixture|BEGIN PRIVATE KEY|SYNTHETIC_SESSION_SMOKE_PASSED/);
  }
  const auth=await fetch(base+'/api/v1/auth/host',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({key:hostKey})});assert.equal(auth.status,200);
  const {token}=await auth.json();
  for(const path of ['/api/v1/staging-runtime','/api/v1/staging-runtime/activate']){const r=await fetch(base+path,{headers:{authorization:'Bearer '+token}});assert.equal(r.status,404);}
});
