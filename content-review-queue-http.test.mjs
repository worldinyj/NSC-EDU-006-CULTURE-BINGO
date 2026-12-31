import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createServer} from './server.mjs';
import {createContentWorkbench,CONTENT_WORKBENCH_MAX_BYTES} from './content-workbench.mjs';
import {buildReviewQueue} from './content-review-queue.mjs';
import {stageDraft} from './content-review.mjs';
const path=new URL('./content-bundle.json',import.meta.url),bytes=readFileSync(path),bundle=JSON.parse(bytes);
const archive={bundle,evidence:[],events:[],trust:[]};
const queue={catalog:()=>buildReviewQueue(archive),validateCandidate:input=>buildReviewQueue(input)};
async function setup(t,opts={}){
 const {server,game}=createServer({hostKey:'synthetic-queue-test-only',contentWorkbench:createContentWorkbench({bundle}),contentReviewQueue:queue,...opts});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
 const base='http://127.0.0.1:'+server.address().port;
 const req=(path,{method='GET',token,data}={})=>fetch(base+path,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...(data!==undefined?{'content-type':'application/json'}:{})},...(data!==undefined?{body:JSON.stringify(data)}:{})});
 const login=async role=>{const r=await req('/api/v1/auth/'+role,{method:'POST',data:role==='host'?{key:'synthetic-queue-test-only'}:{}});assert.equal(r.status,200);return(await r.json()).token;};
 return {req,login,game};
}
test('local authenticated read-only queue distinguishes latest draft from prior version, immutable catalog',async t=>{
 const {req,login,game}=await setup(t),p='/api/v1/content-admin/review-queue';
 assert.equal((await(await req('/api/v1/runtime')).json()).contentReviewQueueAvailable,true);
 assert.equal((await req(p)).status,401);const guest=await login('guest'),host=await login('host');
 assert.equal((await req(p,{token:guest})).status,403);
 assert.equal((await req(p,{method:'POST',token:guest,data:archive})).status,403);
 const before=await(await req(p,{token:host})).json();assert.equal(before.counts.packs,5);assert.equal(before.counts.versions,5);assert.equal(before.counts.currentReleaseRecords,0);
 const edited=structuredClone(bundle.packs[0]);edited.version=2;edited.title='가상의 변경 판본';const staged=stageDraft(bundle,edited);
 const resp=await req(p,{method:'POST',token:host,data:{bundle:staged,evidence:[],events:[],trust:[]}});assert.equal(resp.status,200);const out=await resp.json();
 assert.equal(out.counts.versions,6);assert.equal(out.approvedForProduction,false);assert.equal(out.releaseExecuted,false);
 const latest=out.records.find(r=>r.packId===edited.packId&&r.version===2),prior=out.records.find(r=>r.packId===edited.packId&&r.version===1);
 assert.equal(latest.latest,true);assert.equal(prior.latest,false);assert.equal(latest.priorHash,prior.hash);assert.ok(latest.changedSections.includes('title'));assert.doesNotMatch(JSON.stringify(out),/가상의 변경 판본|acceptedTileIds|publicKeyPem|sourceRef\"\s*:/);
 assert.deepEqual(await(await req(p,{token:host})).json(),before);assert.equal(game.sessions.size,0);assert.deepEqual(readFileSync(path),bytes);
 assert.equal((await req('/api/v1/content-admin/approve',{method:'POST',token:host,data:{}})).status,404);
 assert.equal((await req('/api/v1/auth/logout',{method:'POST',token:host,data:{}})).status,200);
 assert.equal((await req(p,{token:host})).status,401);
});
test('queue routes unavailable by default, in preview, no capability or emulator mode; request bounds and redaction',async t=>{
 const enabled=await setup(t),host=await enabled.login('host'),p='/api/v1/content-admin/review-queue';
 let resp=await enabled.req(p,{method:'POST',token:host,data:{...archive,privateKey:'SYNTHETIC_DO_NOT_ECHO'}});assert.equal(resp.status,400);assert.doesNotMatch(await resp.text(),/SYNTHETIC_DO_NOT_ECHO|privateKey/);
 resp=await enabled.req(p,{method:'POST',token:host,data:'x'.repeat(CONTENT_WORKBENCH_MAX_BYTES)});assert.equal(resp.status,413);
 for(const opts of [{contentReviewQueue:null},{contentWorkbench:null},{previewDemoMode:true},{baseUrl:'https://example.invalid'},{emulatorAdapter:{authEmulatorHost:'127.0.0.1:9099',projectId:'demo-nsc-edu-006'}}]){
  const {req,login}=await setup(t,opts);assert.notEqual((await(await req('/api/v1/runtime')).json()).contentReviewQueueAvailable,true);
  const token=!opts.previewDemoMode&&!opts.emulatorAdapter?await login('host'):undefined;
  assert.equal((await req(p,{token})).status,404);assert.equal((await req(p,{method:'POST',token,data:archive})).status,404);
 }
 for(const f of ['/content-review-queue.mjs','/content-version-history.mjs','/client/src/components/ReviewQueue.tsx'])assert.equal((await enabled.req(f)).status,404);
});
