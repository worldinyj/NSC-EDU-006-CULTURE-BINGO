import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import http from 'node:http';
import {createServer} from './server.mjs';
import {createContentWorkbench,CONTENT_WORKBENCH_MAX_BYTES} from './content-workbench.mjs';
const bytes=readFileSync(new URL('./content-bundle.json',import.meta.url));
const bundle=JSON.parse(bytes);
const hash=b=>createHash('sha256').update(b).digest('hex');
const payload={bundle,evidence:[],events:[],trust:[]};
async function launch(t,opts={}){
 const wb=createContentWorkbench({bundle,sourceHosts:new Set()});
 const {server,game}=createServer({hostKey:'synthetic-local-workbench-only',contentWorkbench:wb,...opts});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
 const base='http://127.0.0.1:'+server.address().port;
 const request=(path,{method='GET',token,data,headers={}}={})=>fetch(base+path,{method,headers:{...headers,...(token?{authorization:'Bearer '+token}:{}),...(data!==undefined?{'content-type':'application/json'}:{})},...(data===undefined?{}:{body:typeof data==='string'?data:JSON.stringify(data)})});
 const login=async(role='host')=>{const res=await request('/api/v1/auth/'+role,{method:'POST',data:role==='host'?{key:'synthetic-local-workbench-only'}:{}});assert.equal(res.status,200);return (await res.json()).token;};
 return {request,login,game,base};
}
test('explicit localhost workbench host-only catalog and candidate audit; no activation, logs or mutation',async t=>{
 const {request,login,game}=await launch(t);
 const rt=await (await request('/api/v1/runtime')).json();assert.equal(rt.contentWorkbenchAvailable,true);
 assert.equal((await request('/api/v1/content-admin/catalog')).status,401);
 const guest=await login('guest'),host=await login();
 assert.equal((await request('/api/v1/content-admin/catalog',{token:guest})).status,403);
 assert.equal((await request('/api/v1/content-admin/validate',{token:guest,method:'POST',data:payload})).status,403);
 const before=await (await request('/api/v1/content-admin/catalog',{token:host})).json();
 assert.equal(before.counts.awaitingEvidence,5);assert.equal(before.approvedForProduction,false);assert.equal(before.releaseExecuted,false);
 let res=await request('/api/v1/content-admin/validate',{token:host,method:'POST',data:payload});assert.equal(res.status,200);let result=await res.json();
 assert.equal(result.counts.currentReleaseRecords,0);assert.equal(result.approvedForProduction,false);
 assert.deepEqual(await (await request('/api/v1/content-admin/catalog',{token:host})).json(),before);
 assert.equal(game.sessions.size,0);assert.equal(hash(readFileSync(new URL('./content-bundle.json',import.meta.url))),hash(bytes));
 assert.equal((await request('/api/v1/content-admin/publish',{token:host,method:'POST',data:{}})).status,404);
 assert.equal((await request('/api/v1/auth/logout',{method:'POST',data:{},token:host})).status,200);
 assert.equal((await request('/api/v1/content-admin/catalog',{token:host})).status,401);
});
test('limits and redaction: invalid input, oversize, cross-origin and non-loopback hostname rejected',async t=>{
 const {request,login,base}=await launch(t); const host=await login();
 let res=await request('/api/v1/content-admin/validate',{token:host,method:'POST',data:{...payload,privateKey:'SYNTHETIC_NO_ECHO'}});assert.equal(res.status,400);assert.doesNotMatch(await res.text(),/SYNTHETIC_NO_ECHO|privateKey/);
 res=await request('/api/v1/content-admin/validate',{token:host,method:'POST',data:'"'+('x'.repeat(CONTENT_WORKBENCH_MAX_BYTES))+'"'});assert.equal(res.status,413);
 res=await request('/api/v1/content-admin/validate',{token:host,method:'POST',data:payload,headers:{origin:'https://example.invalid'}});assert.equal(res.status,403);
 const rawStatus=await new Promise((resolve,reject)=>{const req=http.get(base+'/api/v1/content-admin/catalog',{headers:{Host:'example.invalid',Authorization:'Bearer '+host}},r=>{r.resume();r.on('end',()=>resolve(r.statusCode));});req.on('error',reject);});assert.equal(rawStatus,404);
 for(const path of ['/content-workbench.mjs','/content-workbench.test.mjs','/content-bundle.json','/CONTENT_APPROVAL_WORKFLOW_v0.4.5-dev.md'])assert.equal((await request(path)).status,404);
});
test('default, demo preview, non-loopback public base and emulator mode cannot access workbench',async t=>{
 for(const opts of [{contentWorkbench:null},{previewDemoMode:true},{baseUrl:'https://example.invalid'},{emulatorAdapter:{authEmulatorHost:'127.0.0.1:9099',projectId:'demo-nsc-edu-006'}}]){
  const {request}=await launch(t,opts);
  const rt=await (await request('/api/v1/runtime')).json();assert.notEqual(rt.contentWorkbenchAvailable,true);
  assert.equal((await request('/api/v1/content-admin/catalog')).status,404);
  assert.equal((await request('/api/v1/content-admin/validate',{method:'POST',data:payload})).status,404);
 }
});
