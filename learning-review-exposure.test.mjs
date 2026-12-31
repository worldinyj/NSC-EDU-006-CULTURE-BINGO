import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from './server.mjs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

test('offline expert worksheet, draft archives and guides never become preview static paths or public APIs',async t=>{
  const {server,hostKey}=createServer({previewDemoMode:true});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));const base=`http://127.0.0.1:${server.address().port}`;
  for(const path of ['/expert-review-worksheet.mjs','/expert-review-worksheet.test.mjs','/BINGO_V3_CANDIDATE_ARCHIVE.json','/BINGO_V2_CANDIDATE_ARCHIVE.json','/V3_REVIEW_GUIDE.md','/V3_EXPERT_WORKSHEET.md','/LEARNING_GUIDE_v0.5.3-dev.md']){
    const r=await fetch(base+path);assert.equal(r.status,404,path);assert.doesNotMatch(await r.text(),/acceptedTileIds|reviewHash|BINGO-V3/);
  }
  const r=await fetch(base+'/api/v1/auth/host',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({key:hostKey})});assert.equal(r.status,200);const {token}=await r.json();
  for(const p of ['/api/v1/expert-worksheet','/api/v1/content-admin/expert-worksheet']){
    const response=await fetch(base+p,{headers:{authorization:'Bearer '+token}});assert.equal(response.status,404,p);
  }
});
test('production or no-mode runtime cannot be opened by new worksheet or learning guide',()=>{
  const entry=fileURLToPath(new URL('./server.mjs',import.meta.url));
  const run=spawnSync(process.execPath,[entry],{env:{...process.env,LOCAL_DEMO:'0',FIREBASE_EMULATOR_MODE:'0'},encoding:'utf8',timeout:5000});
  assert.equal(run.status,1);assert.match(run.stderr,/운영 환경에 사용하지 마세요/);
});
