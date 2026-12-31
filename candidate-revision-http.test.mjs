import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createServer} from './server.mjs';
import {createContentWorkbench} from './content-workbench.mjs';
import {reviseCandidateArchive} from './content-candidate-revision.mjs';
const contentUrl=new URL('./content-bundle.json',import.meta.url),bytes=readFileSync(contentUrl);
const bundle=JSON.parse(bytes),p=bundle.packs[0],r=p.rounds[0];
const input={archive:{bundle,evidence:[],events:[],trust:[]},packId:p.packId,expectedVersion:p.version,edits:{title:'가상 복습 후보 새 판본',roundId:r.id,scenario:'팀 회의에서 한 직원이 안전에 관한 질문을 제기했다.',explanation:'질문을 존중하며 충분히 듣고 확인하는 행동을 생각해 봅니다.'}};
async function setup(t,opts={}){
 const workbench=createContentWorkbench({bundle,sourceHosts:new Set()});
 const {server,game}=createServer({hostKey:'test-only-local-revision',contentWorkbench:workbench,contentRevision:reviseCandidateArchive,...opts});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
 const base='http://127.0.0.1:'+server.address().port;
 const req=(url,{token,method='GET',data,headers={}}={})=>fetch(base+url,{method,headers:{...headers,...(token?{authorization:'Bearer '+token}:{}),...(data!==undefined?{'content-type':'application/json'}:{})},...(data!==undefined?{body:JSON.stringify(data)}:{})});
 const login=async role=>{const res=await req('/api/v1/auth/'+role,{method:'POST',data:role==='host'?{key:'test-only-local-revision'}:{}});assert.equal(res.status,200);return (await res.json()).token;};
 return {req,login,game};
}
test('explicit loopback host-only revision produces detached unsigned next version without changing catalog, disk or game',async t=>{
 const {req,login,game}=await setup(t);
 assert.equal((await(await req('/api/v1/runtime')).json()).contentRevisionAvailable,true);
 const call=(token,data=input)=>req('/api/v1/content-admin/revise',{method:'POST',data,token});
 assert.equal((await call()).status,401);const guest=await login('guest'),host=await login('host');assert.equal((await call(guest)).status,403);
 const before=await(await req('/api/v1/content-admin/catalog',{token:host})).json();const result=await call(host);assert.equal(result.status,200);
 const out=await result.json();assert.equal(out.approvedForProduction,false);assert.equal(out.releaseExecuted,false);assert.equal(out.version,p.version+1);assert.deepEqual(out.archive.events,[]);assert.deepEqual(out.archive.evidence,[]);assert.deepEqual(out.archive.trust,[]);
 assert.equal(out.archive.bundle.packs.length,bundle.packs.length+1);
 assert.deepEqual(out.archive.bundle.packs.slice(0,bundle.packs.length),bundle.packs);
 const valid=await req('/api/v1/content-admin/validate',{method:'POST',token:host,data:out.archive});assert.equal(valid.status,200);assert.equal((await valid.json()).counts.currentReleaseRecords,0);
 assert.deepEqual(await(await req('/api/v1/content-admin/catalog',{token:host})).json(),before);assert.equal(game.sessions.size,0);assert.deepEqual(readFileSync(contentUrl),bytes);
 let invalid=await call(host,{...input,expectedVersion:999});assert.equal(invalid.status,409);assert.doesNotMatch(await invalid.text(),/999|test-only-local-revision/);
 invalid=await call(host,{...input,archive:{...input.archive,trust:[{privateKey:'SYNTHETIC_SECRET_DO_NOT_ECHO'}]}});assert.equal(invalid.status,400);assert.doesNotMatch(await invalid.text(),/SYNTHETIC_SECRET_DO_NOT_ECHO/);
 assert.equal((await req('/api/v1/auth/logout',{token:host,method:'POST',data:{}})).status,200);
 assert.equal((await call(host)).status,401);
});
test('preview, default and workbench-without-revision do not expose revision endpoint or capability',async t=>{
 for(const opts of [{previewDemoMode:true},{contentWorkbench:null},{contentRevision:null}]){
  const {req,login}=await setup(t,opts);const rt=await(await req('/api/v1/runtime')).json();assert.notEqual(rt.contentRevisionAvailable,true);
  const token=opts.previewDemoMode?undefined:await login('host');
  assert.equal((await req('/api/v1/content-admin/revise',{method:'POST',data:input,token})).status,404);
 }
});
