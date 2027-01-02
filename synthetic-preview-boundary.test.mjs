import {test} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {generateKeyPairSync,createHash,sign} from 'node:crypto';
import {createSyntheticPreviewBoundary} from './synthetic-preview-boundary.mjs';
import {createServer} from './server.mjs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {managedRuntimeSignals} from './tools/runtime-profile.mjs';
// Local positive and managed negative are separate, independently accepted results.
// The server guard is never loosened and no environment variable is removed here.
const managed=managedRuntimeSignals(process.env);
const localPositiveSkip=managed.length?'not_applicable: managed runtime signal '+managed.join('+')+' present; local positive is accepted only from a local loopback run':false;
const audience='/projects/123456789/locations/asia-northeast3/services/synthetic-bingo';
const issuer='https://cloud.google.com/iap';
const pair=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
const subjects=['synthetic-sub-a','synthetic-sub-b'];
let now=1000000;
const binding=sub=>createHash('sha256').update(JSON.stringify([issuer,audience,sub])).digest('hex');
const config={explicitSyntheticOnly:true,audience,keys:[{kid:'synthetic-test',publicKeyPem:pair.publicKey.export({type:'spki',format:'pem'})}],clock:()=>now,approvedBindings:subjects.map(binding)};
const assertion=(sub,extra={})=>{const input=enc({alg:'ES256',kid:'synthetic-test',typ:'JWT'})+'.'+enc({iss:issuer,aud:audience,sub,iat:1000,exp:1100,...extra});return input+'.'+sign('sha256',Buffer.from(input),{key:pair.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url');};
const opts={previewDemoMode:true,clock:()=>now};
test('synthetic-only branded configuration cannot coexist with default real routes, persistence or cloud origin',()=>{
 const boundary=createSyntheticPreviewBoundary(config);
 for(const edit of [{previewDemoMode:false},{dataFile:'not-opened.json'},{emulatorAdapter:{}},{contentWorkbench:{}},{contentRevision:()=>{}},{contentReviewQueue:{}},{baseUrl:'https://example.invalid'},{baseUrl:'http://localhost:3000'},{syntheticIapBoundary:{verifyRequest:()=>binding(subjects[0])}},{packs:[]}])assert.throws(()=>createServer({...opts,syntheticIapBoundary:boundary,...edit}),/SYNTHETIC_PREVIEW_/);
 assert.throws(()=>createSyntheticPreviewBoundary({...config,explicitSyntheticOnly:false}));
 assert.throws(()=>createSyntheticPreviewBoundary({...config,approvedBindings:[]}));
});
test('[local-positive] actual canonical app HTTP: signed preview only, separate binding, expiry and no normal game routes',{skip:localPositiveSkip},async t=>{
 const {server,game}=createServer({...opts,syntheticIapBoundary:createSyntheticPreviewBoundary(config)});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
 const base='http://127.0.0.1:'+server.address().port;
 const req=(path,{subject=subjects[0],method='GET',previewToken,headers={},jwt,data={}}={})=>fetch(base+path,{method,headers:{...(subject?{'x-goog-iap-jwt-assertion':jwt??assertion(subject)}:{}),...(method!=='GET'?{origin:base,'content-type':'application/json'}:{}),...(previewToken?{authorization:'Bearer '+previewToken}:{}),...headers},...(method!=='GET'?{body:JSON.stringify(data)}:{})});
 for(const path of ['/','/client/app.js','/api/v1/runtime']){assert.equal((await req(path,{subject:null})).status,401);assert.equal((await req(path)).status,200);}
 const runtime=await (await req('/api/v1/runtime')).json();assert.equal(runtime.syntheticIapPreviewOnly,true);assert.equal(runtime.approvedForProduction,false);assert.equal(runtime.realParticipantsAllowed,false);
 assert.equal((await req('/api/v1/runtime',{subject:'synthetic-sub-unapproved'})).status,401);
 assert.equal((await req('/api/v1/runtime',{headers:{'x-goog-authenticated-user-email':'fake'}})).status,401);
 assert.equal((await req('/api/v1/runtime',{headers:{'x-forwarded-for':'127.0.0.1'}})).status,401);
 const start='/api/v1/preview/start';
 assert.equal((await req(start,{method:'POST',headers:{origin:'https://example.invalid'}})).status,401);
 const rawStatus=(path,method,headers)=>new Promise((resolve,reject)=>{const r=http.request(base+path,{method,headers},res=>{res.resume();resolve(res.statusCode);});r.on('error',reject);r.end();});
 assert.equal(await rawStatus(start,'POST',{'x-goog-iap-jwt-assertion':assertion(subjects[0])}),401);
 assert.equal(await rawStatus('/api/v1/runtime','GET',{host:'fake.invalid','x-goog-iap-jwt-assertion':assertion(subjects[0])}),401);
 assert.equal(await rawStatus('/api/v1/runtime','GET',{'x-goog-iap-jwt-assertion':[assertion(subjects[0]),assertion(subjects[0])]}),401);
 assert.equal((await req('/api/v1/auth/guest',{method:'POST'})).status,404);
 assert.equal((await req('/api/v1/sessions',{method:'POST'})).status,404);
 const raw=await req(start,{method:'POST'});assert.equal(raw.status,201);const a=await raw.json();
 assert.equal(a.realParticipantsAllowed,false);assert.equal(a.previewOnly,true);assert.equal(a.hostState.code,'DEMO00');
 assert.doesNotMatch(JSON.stringify(a),/subjectBinding|synthetic-sub|PRIVATE KEY/);
 const path='/api/v1/preview/sessions/'+a.hostState.sid+'/state?view=player';
 assert.equal((await req(path,{previewToken:a.token})).status,200);
 assert.equal((await req(path,{subject:subjects[1],previewToken:a.token})).status,401);
 assert.equal((await req(path,{subject:null,previewToken:a.token})).status,401);
 assert.equal((await req(path,{previewToken:a.token,jwt:assertion(subjects[0],{exp:1000})})).status,401);
 const sessionPath='/api/v1/preview/sessions/'+a.hostState.sid;
 const command=async(action,state)=>{const r=await req(sessionPath+'/command',{method:'POST',previewToken:a.token,data:{action,expectedRevision:state.revision,roundId:state.round?.rid}});assert.equal(r.status,200);return (await r.json()).hostState;};
 const opened=await command('start',a.hostState);assert.equal(opened.phase,'ROUND_OPEN');
 const submit=await req(sessionPath+'/rounds/'+opened.round.rid+'/submit',{method:'POST',previewToken:a.token,data:{type:'pass',tileId:null,idempotencyKey:'synthetic-http-receipt-key'}});
 assert.equal(submit.status,200);const receipt=await (await req(path,{previewToken:a.token})).json();assert.equal(receipt.me.receipt.type,'pass');assert.equal(receipt.round.reveal,undefined);
 const host=await (await req(sessionPath+'/state?view=host',{previewToken:a.token})).json();assert.equal(host.round.submittedCount,1);assert.equal(host.round.reveal,undefined);
 const closed=await command('close',host);assert.equal(closed.phase,'ROUND_CLOSED');assert.equal(closed.round.reveal,undefined);
 const revealed=await command('reveal',closed);assert.equal(revealed.phase,'ROUND_REVEALED');
 now=1100000;assert.equal((await req(path,{previewToken:a.token})).status,401);now=1000000;
 assert.equal((await req('/api/v1/preview/logout',{method:'POST',subject:subjects[1],previewToken:a.token})).status,401);
 assert.equal((await req('/api/v1/preview/logout',{method:'POST',previewToken:a.token})).status,200);
 assert.equal((await req(path,{previewToken:a.token})).status,401);
 assert.equal(game.sessions.size,0);
});
test('ordinary preview remains independent without opt-in',async t=>{
 const {server}=createServer(opts);await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
 const base='http://127.0.0.1:'+server.address().port;
 assert.equal((await fetch(base+'/api/v1/runtime')).status,200);
 assert.equal((await fetch(base+'/api/v1/preview/start',{method:'POST',headers:{'content-type':'application/json'},body:'{}'})).status,201);
});
const probe=fileURLToPath(new URL('./tools/managed-negative-probe.mjs',import.meta.url));
const runProbe=extraEnv=>JSON.parse(execFileSync(process.execPath,[probe],{env:{...process.env,...extraEnv},encoding:'utf8',timeout:30000}));
test('[managed-negative] synthetic boundary is denied when a managed runtime signal is present',()=>{
 if(managed.length){
  // Already inside a managed runtime (for example AI Studio Cloud Run): assert in-process.
  assert.throws(()=>createServer({...opts,syntheticIapBoundary:createSyntheticPreviewBoundary(config)}),/SYNTHETIC_PREVIEW_CONFIGURATION_DENIED/);
  assert.equal(createServer(opts).server.listening,false);
 }
 // A child process only adds a synthetic marker; it never clears the parent's variables.
 for(const extra of [{K_SERVICE:'synthetic-managed-negative-probe'},{NODE_ENV:'production'}]){
  const out=runProbe(extra);
  assert.equal(out.syntheticBoundary,'SYNTHETIC_PREVIEW_CONFIGURATION_DENIED');
  assert.equal(out.ordinaryPreview,'created');
  assert.deepEqual(out.signals.length>0,true);
  assert.doesNotMatch(JSON.stringify(out),/PRIVATE KEY|subjectBinding|synthetic-sub/);
 }
});
