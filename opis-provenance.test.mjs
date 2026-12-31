import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {validateOpisManifest,matchOpisRoundSources,OPIS_MANIFEST_MAX_BYTES} from './opis-provenance.mjs';

const host='reports.example.invalid',opts={sourceHosts:new Set([host])};
const sha=x=>createHash('sha256').update('SYNTHETIC-ONLY:'+x).digest('hex');
const doc=(n=1)=>({
  sourceId:'SYNTHETIC-DOC-00'+n,eventId:'SYNTHETIC-EVENT-001',documentTitle:'가상 문서 '+n,
  documentType:n===1?'incident_report':'rating_committee',url:'https://'+host+'/public/doc-00'+n,
  pageRefs:['PDF p. 1','2쪽'],sha256:sha(n),retrievedAt:'2026-12-31T00:00:00.000Z',
  rightsStatus:'pending',reviewStatus:'pending'
});
const manifest=()=>({schemaVersion:1,classification:'unverified-public-source-metadata',documents:[doc(),doc(2)]});
const ref=(d,pageRef=d.pageRefs[0])=>({eventId:d.eventId,documentTitle:d.documentTitle,documentType:d.documentType,url:d.url,pageRef});
const rejected=(fn,status=400)=>assert.throws(fn,e=>e.status===status&&e.code===(status===413?'TOO_LARGE':'OPIS_MANIFEST_INVALID')&&!/leak-me|secret-token|example\.invalid|public\/doc-001/.test(e.message));

test('strict detached metadata intake with explicit host, pending rights and review; no network',()=>{
  const original=manifest(),before=JSON.stringify(original);
  rejected(()=>validateOpisManifest(original));
  const result=validateOpisManifest(original,opts);
  assert.deepEqual(result,original);
  assert.notEqual(result,original);
  result.documents[0].documentTitle='변경';
  assert.equal(JSON.stringify(original),before);
  const m=manifest();m.documents[0].url+='?docId=SYNTHETIC-1&page=2';
  assert.equal(validateOpisManifest(m,opts).documents[0].url,m.documents[0].url);
  assert.ok(validateOpisManifest(m,opts).documents.every(d=>d.rightsStatus==='pending'&&d.reviewStatus==='pending'));
});

test('exact source match requires title, type, event, locator and page; returns only matched source IDs',()=>{
  const m=manifest(),[a,b]=m.documents;
  assert.deepEqual(matchOpisRoundSources(m,[ref(a),ref(b),ref(a,'2쪽')],opts),[a.sourceId,b.sourceId,a.sourceId]);
  for(const field of ['eventId','documentTitle','documentType','url','pageRef']){
    const r=ref(a);
    r[field] = ({eventId:'SYNTHETIC-OTHER',documentTitle:'다른 문서',documentType:'other_public',url:'https://'+host+'/public/other',pageRef:'p. 1'})[field];
    rejected(()=>matchOpisRoundSources(m,[r],opts));
  }
  rejected(()=>matchOpisRoundSources(m,[ref(a),ref(a)],opts));
  rejected(()=>matchOpisRoundSources(m,[{...ref(a),sourceId:a.sourceId}],opts));
  rejected(()=>matchOpisRoundSources(m,[],opts));
  rejected(()=>matchOpisRoundSources(m,[ref(a)]));
});

test('reject credentials, tracking, default port, local/disallowed hosts and unsafe URL normalization',()=>{
  for(const url of [
    'http://'+host+'/public/doc',
    'https://'+host+':443/public/doc',
    'https://user:password@'+host+'/public/doc',
    'https://'+host+'@other.example.invalid/public/doc',
    'https://sub.'+host+'/public/doc',
    'https://'+host+'.other.invalid/public/doc',
    'https://127.0.0.1/public/doc',
    'https://'+host+'/public/doc#page=1',
    'https://'+host+'/public/doc?token=secret-token',
    'https://'+host+'/public/doc?utm_source=leak-me',
    'https://'+host+'/public/doc?id=foo&id=bar',
    'https://'+host+'/public/doc?id=secret-token',
    'https://'+host+'/public/doc?id=foo&&page=2',
    'https://'+host+'/public/doc?page=0',
    'https://'+host+'/public/../doc',
    'https://'+host+'/public/%2e%2e/doc',
    'https://'+host+'/public//doc',
    'https://'+host+'/public/doc?'
  ]){const x=manifest();x.documents[0].url=url;rejected(()=>validateOpisManifest(x,opts));}
  for(const h of ['localhost','foo.local','foo.internal','127.0.0.1','foo.test','foo.lan','foo.onion','EXAMPLE.INVALID','https://example.invalid']){
    const x=manifest();x.documents[0].url='https://'+h+'/doc';rejected(()=>validateOpisManifest(x,{sourceHosts:new Set([h])}));
  }
});

test('strict field set, pending states, valid dates and digest/page formats, no raw report material',()=>{
  for(const mutate of [
    x=>x.schemaVersion=2,x=>x.classification='approved',
    x=>x.documents[0].rightsStatus='approved',x=>x.documents[0].reviewStatus='reviewed',
    x=>x.documents[0].rawReport='leak-me',x=>x.documents[0].body='leak-me',
    x=>x.documents[0].sha256='0'.repeat(64),x=>x.documents[0].sha256='ABC',
    x=>x.documents[0].retrievedAt='2026-02-30T00:00:00.000Z',
    x=>x.documents[0].retrievedAt='2026-12-31',
    x=>x.documents[0].sourceId='invalid id',
    x=>x.documents[0].eventId='event@host.invalid',
    x=>x.documents[0].documentType='private_internal',
    x=>x.documents[0].documentTitle='hi@example.invalid',
    x=>x.documents[0].documentTitle='<html>',
    x=>x.documents[0].pageRefs=['0'],
    x=>x.documents[0].pageRefs=['p. 8-3'],
    x=>x.documents[0].pageRefs=['p. 1','1쪽'],
    x=>x.documents[0].pageRefs=[],
    x=>x.documents=[],
  ]){const m=manifest();mutate(m);rejected(()=>validateOpisManifest(m,opts));}
});

test('reject duplicate source IDs, source documents, locators across query order and digests',()=>{
  for(const mutate of [
    m=>m.documents[1].sourceId=m.documents[0].sourceId,
    m=>{m.documents[1].documentTitle=m.documents[0].documentTitle;m.documents[1].documentType=m.documents[0].documentType;},
    m=>m.documents[1].url=m.documents[0].url,
    m=>m.documents[1].sha256=m.documents[0].sha256,
    m=>{m.documents[0].url='https://'+host+'/public/doc?docId=one&page=2';m.documents[1].url='https://'+host+'/public/doc?page=2&docId=one';},
    m=>{m.documents[1].url=m.documents[0].url+'/';},
    m=>{m.documents[1].url=m.documents[0].url;m.documents[1].retrievedAt='2026-12-31T01:00:00.000Z';}
  ]){const m=manifest();mutate(m);rejected(()=>validateOpisManifest(m,opts));}
});

test('bounded request and non-JSON inputs fail without echoing values/getter invocation',()=>{
  rejected(()=>validateOpisManifest(null,opts));
  const large=manifest();large.extra='x'.repeat(OPIS_MANIFEST_MAX_BYTES);rejected(()=>validateOpisManifest(large,opts),413);
  const tooMany=manifest();tooMany.documents=Array.from({length:201},(_,i)=>doc(i));rejected(()=>validateOpisManifest(tooMany,opts),413);
  const sparse=manifest();delete sparse.documents[0];rejected(()=>validateOpisManifest(sparse,opts));
  const cycle=manifest();cycle.extra=cycle;rejected(()=>validateOpisManifest(cycle,opts));
  const getter=manifest();let invoked=false;Object.defineProperty(getter.documents[0],'documentTitle',{enumerable:true,get(){invoked=true;return 'leak-me';}});
  rejected(()=>validateOpisManifest(getter,opts));assert.equal(invoked,false);
  const unsafe=JSON.parse('{"schemaVersion":1,"classification":"unverified-public-source-metadata","documents":[],"__proto__":{}}');
  rejected(()=>validateOpisManifest(unsafe,opts));
});
