import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {createServer} from './server.mjs';
import {canonicalHash} from './content-review.mjs';
import {auditSyntheticOpisPipeline} from './opis-pipeline-audit.mjs';
const url=new URL('./content-bundle.json',import.meta.url),base=JSON.parse(readFileSync(url,'utf8'));
const opts={sourceHosts:new Set(['reports.example.invalid'])};
function fixture(){
 const bundle=structuredClone(base),candidate=structuredClone(bundle.packs[0]);
 candidate.packId='SYNTHETIC-OPIS-PIPELINE';candidate.version=1;candidate.title='가상 행동 토론';candidate.sourceType='opis_derived';delete candidate.coverageNote;
 const documents=[['p. 1','p. 2'],['p. 3']].map((pageRefs,i)=>({sourceId:'SYNTHETIC-DOC-00'+(i+1),eventId:'SYNTHETIC-EVENT-00'+(i+1),documentTitle:'가상 문서 '+(i+1),documentType:'incident_report',url:'https://reports.example.invalid/public/doc-00'+(i+1),pageRefs,sha256:canonicalHash('hypothetical fixture '+i),retrievedAt:'2026-12-31T00:00:00.000Z',rightsStatus:'pending',reviewStatus:'pending'}));
 const manifest={schemaVersion:1,classification:'unverified-public-source-metadata',documents};
 const pages=documents.flatMap(d=>d.pageRefs.map(pageRef=>({d,pageRef})));
 const scenarios=['가상 팀원이 서로의 의견을 요청합니다.','가상 동료가 질문할 기회를 마련합니다.','약속한 행동을 함께 확인합니다.','새로운 관점을 함께 논의합니다.','학습한 내용을 서로 설명합니다.'];
 candidate.rounds=scenarios.map((scenario,i)=>{const tiles=candidate.tiles.slice(i*2,i*2+2);const {d,pageRef}=pages[i%pages.length];return{id:'R0'+(i+1),scenario,scenarioType:'fictional',acceptedTileIds:tiles.map(t=>t.id),explanation:'참여자의 행동 선택과 판단 근거를 전문가와 토론합니다.',sourceRefs:[...new Set(tiles.flatMap(t=>[...t.attributeRefs,...t.behaviorRefs]))],reviewStatus:'draft',opisSources:[{eventId:d.eventId,documentTitle:d.documentTitle,documentType:d.documentType,pageRef,url:d.url}]};});
 const sources=documents.map(({sourceId,documentType,pageRefs})=>({sourceId,documentType,pageRefs}));
 const claims=pages.map(({d,pageRef},i)=>({claimId:'C0'+(i+1),kind:'synthetic-supplied-fact',summary:'가상의 팀 토론에서 행동의 근거를 살펴보았습니다.',sourceRefs:[{sourceId:d.sourceId,pageRef}],attributeRefs:['WE2']}));
 const causes=['direct','root','contributing'].map(category=>({category,status:'pending',claimRefs:[],attributeRefs:[],summary:null}));
 const proposal={format:'bingo',tiles:candidate.tiles.map(({id,label,attributeRefs})=>({id,label,attributeRefs})),rounds:candidate.rounds.map(({id,scenario,acceptedTileIds,explanation})=>({id,scenario,acceptedTileIds,explanation,attributeRefs:[...new Set(acceptedTileIds.flatMap(id=>candidate.tiles.find(t=>t.id===id).attributeRefs))]}))};
 const analysis={schemaVersion:1,classification:'synthetic-behavioral-only',status:'synthetic-complete',sources,analysis:{overview:['C01'],claims,causes},education:{discussion:['가상의 상황에서 질문하는 태도를 설명합니다.','서로의 의견을 듣는 이유를 설명합니다.','팀의 학습 목표를 함께 정합니다.'],teamScenarios:['동료의 우려 사항을 함께 논의합니다.','팀의 문서 확인 방법을 이야기합니다.'],individualPractice:['확인하지 못한 내용은 질문합니다.'],teamPractice:['회의 중 다른 의견을 듣습니다.'],proposal},technicalDetails:'withheld',review:Object.fromEntries(['sourceAccuracy','sourceRights','attributeMapping','educatorReview','nontechnicalSafety','releaseApproval'].map(k=>[k,'pending']))};
 return JSON.parse(JSON.stringify({bundle,candidate,manifest,analysis}));
}
test('synthetic source receipt → AI behavior envelope → exact bingo draft linkage, no activation or identifying output',()=>{
 const f=fixture(),before=JSON.stringify(f),r=auditSyntheticOpisPipeline(f,opts);
 assert.equal(r.status,'SYNTHETIC_LINKAGE_VALIDATED');assert.deepEqual(r.counts,{sources:2,rounds:5,tiles:9,claims:3});assert.equal(r.approvedForProduction,false);assert.equal(r.releaseExecuted,false);
 assert.doesNotMatch(JSON.stringify(r),/SYNTHETIC-DOC|example.invalid|가상 행동 토론|bundle|sourceId|pageRef/);assert.equal(JSON.stringify(f),before);
});
test('mismatched evidence, approved metadata, unverified host and modified prompt/answer data fail closed and never return candidate',()=>{
 for(const change of [
  f=>{f.analysis.sources[0].pageRefs[0]='p. 4';},
  f=>{f.analysis.analysis.claims.pop();},
  f=>{f.candidate.rounds[0].scenario='정확히 다른 가상 문장입니다.';},
  f=>{f.analysis.education.proposal.rounds[0].acceptedTileIds.reverse();},
  f=>{f.manifest.documents[0].rightsStatus='approved';},
  f=>{f.manifest.documents[0].eventId='ACTUAL-EVENT-001';},
  f=>{f.analysis.review.releaseApproval='approved';},
 ]){const f=fixture();change(f);const out=auditSyntheticOpisPipeline(f,opts);assert.equal(out.status,'BLOCKED_INVALID_OR_UNLINKED_INPUT');assert.equal(out.approvedForProduction,false);assert.ok(!('archive' in out));}
 assert.equal(auditSyntheticOpisPipeline(fixture()).status,'BLOCKED_INVALID_OR_UNLINKED_INPUT');
});
test('default CLI blocked and all new source/templates/docs stay off public runtime routes',async t=>{
 const cli=spawnSync(process.execPath,['opis-pipeline-audit.mjs'],{encoding:'utf8'});assert.equal(cli.status,2);assert.equal(JSON.parse(cli.stdout).status,'BLOCKED_NO_EXPLICIT_INPUT');
 const {server}=createServer({previewDemoMode:true});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
 const origin='http://127.0.0.1:'+server.address().port;
 for(const file of ['opis-provenance.mjs','opis-draft-intake.mjs','opis-analysis-envelope.mjs','opis-pipeline-audit.mjs','opis-provenance.template.json','opis-analysis-envelope.template.json','OPIS_AI_INTAKE_PROMPT_v0.4.9-dev.md','OPIS_CONTENT_PIPELINE_v0.4.9-dev.md'])assert.equal((await fetch(origin+'/'+file)).status,404);
});
