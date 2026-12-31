import test from 'node:test';import assert from 'node:assert/strict';import {createServer} from './server.mjs';
test('rejects cross-origin command and untrusted authorization; no content static publication',async t=>{const {server}=createServer({hostKey:'security-test-key'});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));const base='http://127.0.0.1:'+server.address().port;
 const bad=await fetch(base+'/api/v1/auth/host',{method:'POST',headers:{Origin:'https://unrelated.example','Content-Type':'application/json'},body:JSON.stringify({key:'security-test-key'})});assert.equal(bad.status,403);
 const noAuth=await fetch(base+'/api/v1/sessions',{headers:{Authorization:'Bearer untrusted'}});assert.equal(noAuth.status,401);
 assert.equal((await fetch(base+'/content/bingo/packs/demo-v1.json')).status,404);assert.equal((await fetch(base+'/src/server.mjs')).status,404);
});
