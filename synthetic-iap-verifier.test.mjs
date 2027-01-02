import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {createSyntheticIapVerifier} from './synthetic-iap-verifier.mjs';
const aud='/projects/123456789/locations/asia-northeast3/services/synthetic-bingo';
const header={alg:'ES256',kid:'synthetic-key',typ:'JWT'};
const now=1000000;
const claims={iss:'https://cloud.google.com/iap',aud,sub:'synthetic-sub-player1',iat:1000,exp:1100};
const key=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
const pub=key.publicKey.export({type:'spki',format:'pem'});
const opts={fixture:'SYNTHETIC_IAP_ONLY',audience:aud,keys:[{kid:'synthetic-key',publicKeyPem:pub}],clock:()=>now};
const enc=x=>Buffer.from(typeof x==='string'?x:JSON.stringify(x)).toString('base64url');
const jwt=(h=header,c=claims,k=key.privateKey)=>{const s=enc(h)+'.'+enc(c);return s+'.'+sign('sha256',Buffer.from(s),{key:k,dsaEncoding:'ieee-p1363'}).toString('base64url');};
const raw=t=>['X-Goog-IAP-JWT-Assertion',t];
const denied={code:'SYNTHETIC_IAP_REJECTED',message:'SYNTHETIC_IAP_REJECTED'};
test('valid signature yields only stable scoped pseudonym and milliseconds expiry',()=>{
 const v=createSyntheticIapVerifier(opts),a=v.verifyRequest(raw(jwt())),b=v.verifyRequest(raw(jwt(header,{...claims,iat:999,exp:1090})));
 assert.equal(a.subjectBinding,b.subjectBinding);assert.match(a.subjectBinding,/^[a-f0-9]{64}$/);assert.equal(a.expiresAt,1100000);
 assert.equal(a.approvedForProduction,false);assert.equal(a.releaseExecuted,false);
 assert.ok(Object.isFrozen(a));assert.doesNotMatch(JSON.stringify(a),/synthetic-sub|PUBLIC KEY|JWT/);
 assert.notEqual(a.subjectBinding,v.verifyRequest(raw(jwt(header,{...claims,sub:'synthetic-sub-player2'}))).subjectBinding);
 const other=aud+'-other';assert.notEqual(a.subjectBinding,createSyntheticIapVerifier({...opts,audience:other}).verifyRequest(raw(jwt(header,{...claims,aud:other}))).subjectBinding);
});
test('issuer/aud/sub/iat/exp exact, future/expired/overlong and ambiguous claims rejected',()=>{
 const v=createSyntheticIapVerifier(opts);
 for(const edit of [{iss:'wrong'},{aud:[aud]},{aud:aud+'x'},{sub:'real-person'},{iat:1001},{iat:999.5},{exp:1000},{exp:1601},{exp:'1100'},{extra:'x'},{email:'private@example.invalid'}]) assert.throws(()=>v.verifyRequest(raw(jwt(header,{...claims,...edit}))),denied);
 assert.throws(()=>v.verifyRequest(raw(jwt(header,JSON.stringify(claims).replace('"iat":1000','"iat":1000,"iat":1000')))),denied);
 assert.throws(()=>createSyntheticIapVerifier({...opts,clock:()=>NaN}).verifyRequest(raw(jwt())),denied);
});
test('strict ES256/P256, known kid, compact canonical header, invalid and substituted signatures rejected',()=>{
 const v=createSyntheticIapVerifier(opts),other=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
 for(const h of [{...header,alg:'none'},{...header,alg:'HS256'},{...header,kid:'synthetic-unknown'},{...header,jku:'https://example.invalid'},{...header,typ:'not-jwt'}])assert.throws(()=>v.verifyRequest(raw(jwt(h))),denied);
 assert.throws(()=>v.verifyRequest(raw(jwt('{"alg":"ES256","alg":"ES256","kid":"synthetic-key","typ":"JWT"}'))),denied);
 assert.throws(()=>v.verifyRequest(raw(jwt(header,claims,other.privateKey))),denied);
 for(const t of ['x.y.z',jwt()+'.x',jwt()+'=',jwt().replace(/\.[^.]+$/,'.'+enc('bad'))])assert.throws(()=>v.verifyRequest(raw(t)),denied);
});
test('raw header ambiguity, forged unsigned identity, alternate bearer and malformed input rejected',()=>{
 const v=createSyntheticIapVerifier(opts),token=jwt();
 for(const h of [[],null,{},['x-goog-authenticated-user-email','fake'],[...raw(token),...raw(token.toUpperCase())],[...raw(token),'x-goog-authenticated-user-id','fake'],[...raw(token),'Authorization','Bearer fake'],raw(token+','+token),raw(' '+token),raw(token+'\n'),['x-goog-iap-jwt-assertion'],['x goog bad','x',...raw(token)]])assert.throws(()=>v.verifyRequest(h),denied);
});
test('synthetic scope must be explicit, approved key type only and no private key or getters',()=>{
 const rsa=generateKeyPairSync('rsa',{modulusLength:2048}).publicKey.export({type:'spki',format:'pem'});
 const p384=generateKeyPairSync('ec',{namedCurve:'secp384r1'}).publicKey.export({type:'spki',format:'pem'});
 for(const o of [{...opts,fixture:'production'},{...opts,audience:aud.replace('synthetic-','')},{...opts,keys:[]},{...opts,keys:[opts.keys[0],opts.keys[0]]},{...opts,keys:[{kid:'synthetic-key',publicKeyPem:rsa}]},{...opts,keys:[{kid:'synthetic-key',publicKeyPem:p384}]},{...opts,keys:[{kid:'synthetic-key',publicKeyPem:key.privateKey.export({type:'pkcs8',format:'pem'})}]}])assert.throws(()=>createSyntheticIapVerifier(o),denied);
 let called=false;const evil={...opts};Object.defineProperty(evil,'clock',{enumerable:true,get(){called=true;return opts.clock;}});assert.throws(()=>createSyntheticIapVerifier(evil),denied);assert.equal(called,false);
});
