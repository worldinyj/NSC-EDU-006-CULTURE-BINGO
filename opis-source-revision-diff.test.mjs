import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {compareSourceReceipts} from './opis-source-revision-diff.mjs';
const host='reports.example.invalid',opts={sourceHosts:new Set([host])};
const hash=x=>createHash('sha256').update('SYNTHETIC-ONLY:'+x).digest('hex');
const receipt=()=>({manifest:{schemaVersion:1,classification:'unverified-public-source-metadata',documents:[{
  sourceId:'SYNTHETIC-DOC-001',eventId:'SYNTHETIC-EVENT-001',documentTitle:'가상 문서',documentType:'incident_report',
  url:'https://'+host+'/public/doc',pageRefs:['2쪽'],sha256:hash('initial PDF'),retrievedAt:'2026-12-31T00:00:00.000Z',rightsStatus:'pending',reviewStatus:'pending'}]},
  pageBindings:[{sourceId:'SYNTHETIC-DOC-001',printedLabel:'2쪽',pdfPage:5}]});
const deny=(a,b,options=opts)=>assert.throws(()=>compareSourceReceipts(a,b,options),e=>e.status===400&&e.code==='OPIS_SOURCE_DIFF_INVALID'&&!/example\.invalid|leak-me/.test(e.message));

test('synthetic reissued cover page: unchanged printed page and metadata, new PDF digest and shifted file page',()=>{
  const a=receipt(),b=structuredClone(a);b.manifest.documents[0].sha256=hash('reissued PDF');b.pageBindings[0].pdfPage=6;
  const before=JSON.stringify(a),after=JSON.stringify(b);
  const result=compareSourceReceipts(a,b,opts);
  assert.equal(result.status,'SOURCE_CHANGED_RECHECK_REQUIRED');
  assert.equal(result.sourceReviewPending,true);
  assert.equal(result.approvedForProduction,false);assert.equal(result.releaseExecuted,false);
  assert.deepEqual(result.counts,{sources:1,changed:1,added:0,removed:0});
  assert.deepEqual(result.records,[{sourceId:'SYNTHETIC-DOC-001',status:'SOURCE_CHANGED_RECHECK_REQUIRED',reasons:['DIGEST_CHANGED','PAGE_BINDINGS_CHANGED'],
    prior:{sha256:hash('initial PDF'),pageBindings:[{printedLabel:'2쪽',pdfPage:5}]},
    current:{sha256:hash('reissued PDF'),pageBindings:[{printedLabel:'2쪽',pdfPage:6}]}}]);
  assert.equal(JSON.stringify(a),before);assert.equal(JSON.stringify(b),after);
  assert.doesNotMatch(JSON.stringify(result),/가상 문서|example\.invalid|SYNTHETIC-EVENT|retrievedAt/);
  result.records[0].current.pageBindings[0].pdfPage=99;
  assert.equal(b.pageBindings[0].pdfPage,6);
});
test('unchanged source keeps review pending; receipt ordering does not itself create a revision',()=>{
  const a=receipt();a.manifest.documents[0].pageRefs.push('3쪽');
  a.pageBindings.push({sourceId:'SYNTHETIC-DOC-001',printedLabel:'3쪽',pdfPage:6});
  const b=structuredClone(a);b.pageBindings.reverse();b.manifest.documents[0].pageRefs.reverse();
  const result=compareSourceReceipts(a,b,opts);
  assert.equal(result.status,'SOURCE_UNCHANGED_REVIEW_PENDING');
  assert.equal(result.sourceReviewPending,true);
  assert.deepEqual(result.records[0].reasons,[]);
  assert.equal(result.counts.changed,0);
  b.manifest.documents[0].retrievedAt='2026-12-31T01:00:00.000Z';
  assert.deepEqual(compareSourceReceipts(a,b,opts).records[0].reasons,['RETRIEVED_AT_CHANGED']);
});
test('new, removed and modified source metadata are distinguished without echoing source details',()=>{
  const a=receipt(),b=structuredClone(a);
  Object.assign(b.manifest.documents[0],{eventId:'SYNTHETIC-EVENT-002',documentTitle:'또 다른 가상 제목',documentType:'rating_committee',url:'https://'+host+'/public/doc2'});
  assert.deepEqual(compareSourceReceipts(a,b,opts).records[0].reasons,['EVENT_ID_CHANGED','TITLE_CHANGED','TYPE_CHANGED','URL_CHANGED']);
  b.manifest.documents[0].sourceId='SYNTHETIC-DOC-002';b.pageBindings[0].sourceId='SYNTHETIC-DOC-002';
  const changed=compareSourceReceipts(a,b,opts);
  assert.deepEqual(changed.counts,{sources:2,changed:2,added:1,removed:1});
  assert.deepEqual(changed.records.map(r=>r.reasons),[['DOCUMENT_REMOVED'],['DOCUMENT_ADDED']]);
  assert.equal(changed.records[0].current,null);assert.equal(changed.records[1].prior,null);
});
test('missing/duplicate/rogue page bindings, malformed receipt or source states fail closed and redacted',()=>{
  for(const mutate of [
    x=>x.pageBindings=[],x=>x.pageBindings[0].printedLabel='p. 2',
    x=>x.pageBindings[0].sourceId='leak-me',x=>x.pageBindings[0].pdfPage=0,x=>x.pageBindings[0].pdfPage=5.5,
    x=>x.pageBindings[0].rawPDFText='leak-me',x=>x.pageBindings.push({...x.pageBindings[0]}),
    x=>x.manifest.documents[0].pageRefs.push('3쪽'),x=>x.manifest.documents[0].rightsStatus='approved',
    x=>x.manifest.documents[0].url='https://'+host+'/private?token=leak-me',
    x=>x.extra='leak-me',
  ]){const b=receipt();mutate(b);deny(receipt(),b);}
  deny(receipt(),receipt(),{sourceHosts:new Set()});
  const hostile=receipt();let invoked=false;Object.defineProperty(hostile,'pageBindings',{enumerable:true,get(){invoked=true;return [];}});
  deny(receipt(),hostile);assert.equal(invoked,false);
});
