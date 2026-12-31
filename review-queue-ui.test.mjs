import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import esbuild from 'esbuild';
import {Window} from 'happy-dom';
import React,{act} from 'react';
import {buildReviewQueue} from './content-review-queue.mjs';
import {stageDraft} from './content-review.mjs';

const here=path.dirname(fileURLToPath(import.meta.url));
const win=new Window({url:'http://127.0.0.1:3000/host'});
for(const key of ['window','document','HTMLElement','HTMLInputElement','HTMLButtonElement','Node','Event','InputEvent','MouseEvent','KeyboardEvent'])
  globalThis[key]=key==='window'?win:win[key];
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const {createRoot}=await import('react-dom/client');
const dir=fs.mkdtempSync(path.join(here,'.review-queue-ui-'));
let Component;
try{
  const p=path.join(dir,'bundle.mjs');
  esbuild.buildSync({entryPoints:[path.join(here,'client/src/components/ReviewQueue.tsx')],bundle:true,platform:'node',format:'esm',jsx:'automatic',external:['react','react-dom','react/jsx-runtime'],outfile:p});
  Component=(await import(pathToFileURL(p).href)).ReviewQueue;
}catch(e){fs.rmSync(dir,{recursive:true,force:true});win.close();throw e;}
test.after(()=>{win.close();fs.rmSync(dir,{recursive:true,force:true});});
const bundle=JSON.parse(fs.readFileSync(path.join(here,'content-bundle.json'),'utf8'));
const baseline=()=>({bundle:structuredClone(bundle),evidence:[],events:[],trust:[]});
function revision(){
  const input=baseline();
  const p=structuredClone(input.bundle.packs[0]);p.version++;
  p.title='가상 변경 제목';
  p.rounds[0].scenario='가상 팀의 의견을 함께 살펴보는 연습입니다.';
  p.rounds[0].explanation='가상 토론에서 확인한 근거를 함께 공유합니다.';
  input.bundle=stageDraft(input.bundle,p);
  return input;
}
const h=React.createElement;
function deferred(){let resolve,reject;const promise=new Promise((r,j)=>{resolve=r;reject=j;});return {promise,resolve,reject};}
async function mount(t,props={}){
  const container=document.createElement('main');document.body.append(container);
  let mounted=true;const root=createRoot(container),calls=[],tokens=[];
  const defaults={transport:{api:async(route,opts)=>{calls.push({route,opts});return buildReviewQueue(opts.method==='GET'?baseline():opts.data);}},
    getToken:async()=>{tokens.push(true);return 'synthetic-local-bearer';},demoOnly:false};
  let effective={...defaults,...props};
  const render=async(update={})=>{effective={...effective,...update};await act(async()=>root.render(h(Component,effective)));};
  const unmount=async()=>{if(mounted){mounted=false;await act(async()=>root.unmount());container.remove();}};
  t.after(unmount);await render();
  const button=action=>container.querySelector('[data-review-queue-action="'+action+'"]');
  const click=async action=>{const el=typeof action==='string'?button(action):action;assert.ok(el);await act(async()=>el.click());};
  const status=()=>container.querySelector('[role="status"]')?.textContent;
  const file=()=>container.querySelector('input[type=file]');
  const consent=()=>container.querySelector('input[type=checkbox]');
  const records=()=>Array.from(container.querySelectorAll('.review-queue-record'));
  const select=async raw=>{
    const el=file(),selected=typeof raw==='string'?new win.File([raw],'synthetic-private-name.json',{type:'application/json'}):raw;
    Object.defineProperty(el,'files',{value:[selected],configurable:true});
    await act(async()=>el.dispatchEvent(new win.Event('change',{bubbles:true})));return selected;
  };
  return {container,render,unmount,calls,tokens,button,click,status,file,consent,records,select};
}

test('demo synthetic example has no file or network controls and no auth on mount',async t=>{
  const e=await mount(t,{demoOnly:true});
  assert.match(e.container.textContent,/가상 예시/);
  assert.match(e.container.textContent,/운영 승인 아님/);
  assert.equal(e.file(),null);assert.equal(e.button('load'),null);assert.equal(e.button('validate'),null);
  assert.equal(e.calls.length,0);assert.equal(e.tokens.length,0);
});

test('explicit GET with host bearer renders real service safe baseline, fixed blockers and exact counts, not approval',async t=>{
  const e=await mount(t);
  assert.equal(e.calls.length,0);assert.equal(e.tokens.length,0);
  const section=e.container.querySelector('.review-queue');
  assert.equal(e.container.querySelector('[id="'+section.getAttribute('aria-labelledby')+'"]').textContent,'판본별 콘텐츠 검토 대기열');
  assert.equal(e.container.querySelector('[role=status]').getAttribute('aria-live'),'polite');
  const load=e.button('load');load.focus();assert.equal(document.activeElement,load);
  await e.click('load');
  assert.equal(e.calls.length,1);assert.equal(e.calls[0].route,'/content-admin/review-queue');
  assert.equal(e.calls[0].opts.method,'GET');assert.equal(e.calls[0].opts.token,'synthetic-local-bearer');assert.equal(e.calls[0].opts.data,undefined);
  assert.equal(e.records().length,5);
  assert.match(e.container.textContent,/팩 5개 · 전체 판본 5개 · 최신 판본 5개/);
  assert.match(e.records()[0].textContent,/최신 판본 · 최초 판본/);
  assert.match(e.records()[0].textContent,/근거 기록 필요/);
  assert.match(e.records()[0].textContent,/출처 진위 미확인/);
  assert.match(e.records()[0].textContent,/서명자 신원·권한 미확인/);
  assert.match(e.records()[0].textContent,/실제 운영 게시 승인 없음/);
  assert.match(e.container.textContent,/운영 승인 아님 · 게시되지 않음/);
  assert.doesNotMatch(e.container.textContent,/synthetic-local-bearer/);
});

test('explicit file consent and POST renders candidate archive changes/prior hash/latest, not raw source titles or scenario',async t=>{
  const e=await mount(t),data=revision(),expected=buildReviewQueue(data);
  const input=e.file();assert.ok(e.container.querySelector('label[for="'+input.id+'"]'));
  assert.ok(e.container.querySelector('[id="'+input.getAttribute('aria-describedby')+'"]'));
  let reads=0;
  const file=new win.File([JSON.stringify(data)],'synthetic-private-name.json',{type:'application/json'});
  const original=file.text.bind(file);file.text=async()=>{reads++;return original();};
  await e.select(file);
  assert.equal(reads,0);assert.equal(e.calls.length,0);assert.equal(e.tokens.length,0);assert.equal(e.button('validate').disabled,true);
  assert.match(e.status(),/아직 파일을 읽거나 전송하지 않았습니다/);
  await e.click(e.consent());assert.equal(reads,0);assert.equal(e.calls.length,0);
  await e.click('validate');
  assert.equal(reads,1);assert.equal(e.calls.length,1);assert.equal(e.calls[0].route,'/content-admin/review-queue');
  assert.equal(e.calls[0].opts.method,'POST');assert.deepEqual(e.calls[0].opts.data,data);
  assert.equal(e.records().length,6);
  assert.match(e.container.textContent,/팩 5개 · 전체 판본 6개 · 최신 판본 5개/);
  const old=expected.records.find(r=>!r.latest),next=expected.records.find(r=>r.version===2);
  const oldRow=e.records().find(r=>r.textContent.includes(old.hash)&&r.textContent.includes('이전 판본 · 최초 판본'));
  const newRow=e.records().find(r=>r.textContent.includes(next.hash)&&r.textContent.includes('최신 판본 · 개정 판본'));
  assert.ok(oldRow);assert.ok(newRow);assert.match(newRow.textContent,/변경 항목: 제목 · 라운드/);
  assert.match(newRow.textContent,/라운드 추가 0 · 삭제 0 · 변경 1/);
  assert.match(newRow.textContent,new RegExp(next.priorHash));
  assert.doesNotMatch(e.container.textContent,/가상 변경 제목|가상 팀의 의견을 함께 살펴보는 연습입니다|synthetic-private-name/);
  assert.match(e.container.textContent,/운영 승인 아님 · 게시되지 않음/);
  await e.click('clear');assert.equal(e.button('validate').disabled,true);assert.equal(e.consent().checked,false);
  assert.equal(e.records().length,0);assert.equal(e.calls.length,1);
});

test('file limit and suspicious/private input rejected before auth/network, no raw input echo',async t=>{
  const e=await mount(t);
  await e.select({size:524289,text:()=>{throw Error('cannot read');}});
  assert.equal(e.button('validate').disabled,true);assert.match(e.status(),/512 KiB/);
  const invalids=['{SECRET_SENTINEL',...[
    x=>{x.bundle.packs[0].title='-----BEGIN PRIVATE KEY----- SECRET_SENTINEL'},
    x=>{x.bundle.framework.source.studentName='SECRET_SENTINEL'},
    x=>{x.extra='SECRET_SENTINEL'},
    x=>{x.trust=[{keyId:'abc',role:'reviewer',publicKeyPem:'SECRET_SENTINEL'}]},
    x=>{x.bundle.framework.source.note='https://example.invalid/?token=SECRET_SENTINEL'},
  ].map(change=>{const x=baseline();change(x);return JSON.stringify(x);})];
  for(const raw of invalids){
    await e.select(raw);await e.click(e.consent());await e.click('validate');
    assert.match(e.status(),/서버에 보내지 않았습니다/);
    assert.doesNotMatch(e.container.textContent,/SECRET_SENTINEL/);assert.equal(e.calls.length,0);assert.equal(e.tokens.length,0);
  }
});

test('unsafe/malformed server response fails closed including invalid enums/deltas/chain/missing blockers/approval, no raw error display',async t=>{
  let scenario=0;
  const invalids=[
    x=>{x.approvedForProduction=true;},x=>{x.records[0].title='SECRET_SENTINEL';},
    x=>{x.records[0].blockers.push('SECRET_SENTINEL');},x=>{x.records[0].changedSections.push('SECRET_SENTINEL');},
    x=>{x.records[0].tileChanges.changed=10;},x=>{x.records[0].priorHash='a'.repeat(64);},
    x=>{x.records[0].blockers=x.records[0].blockers.filter(b=>b!=='ACTUAL_RELEASE_NOT_AUTHORIZED');},
    x=>{x.counts.versions=100;},x=>{x.records[0].latest=false;},
  ];
  const e=await mount(t,{transport:{api:async()=>{
    if(scenario===0)throw Error('SECRET_SENTINEL');
    const x=buildReviewQueue(baseline());invalids[scenario-1](x);return x;
  }}});
  for(scenario=0;scenario<invalids.length+1;scenario++){
    await e.click('load');assert.match(e.status(),/대기열을 확인하지 못했습니다/);
    assert.equal(e.records().length,0);assert.doesNotMatch(e.container.textContent,/SECRET_SENTINEL/);
  }
});

test('cancel and demo/unmount abort and ignore late replies, newer verified result unaffected',async t=>{
  const requests=[];
  const e=await mount(t,{transport:{api:(_route,opts)=>{const d=deferred();requests.push({d,signal:opts.signal});return d.promise;}}});
  await e.click('load');assert.equal(requests.length,1);assert.equal(e.button('load').disabled,true);
  await e.click('cancel');assert.equal(requests[0].signal.aborted,true);assert.equal(e.button('load').disabled,false);
  await e.click('load');assert.equal(requests.length,2);
  await act(async()=>requests[1].d.resolve(buildReviewQueue(baseline())));assert.equal(e.records().length,5);
  await act(async()=>requests[0].d.resolve(buildReviewQueue(revision())));assert.equal(e.records().length,5);
  await e.click('load');await e.render({demoOnly:true});
  assert.equal(requests[2].signal.aborted,true);
  await act(async()=>requests[2].d.resolve(buildReviewQueue(baseline())));assert.equal(e.records().length,0);
  await e.render({demoOnly:false});await e.click('load');assert.equal(requests.length,4);
  await e.unmount();assert.equal(requests[3].signal.aborted,true);
  await act(async()=>requests[3].d.resolve(buildReviewQueue(baseline())));
});
test('cancel during file read and token absence prevent network requests and stale results',async t=>{
  const e=await mount(t),d=deferred();
  await e.select({size:100,text:()=>d.promise});await e.click(e.consent());
  await e.click('validate');assert.ok(e.button('cancel'));
  await e.click('cancel');await act(async()=>d.resolve(JSON.stringify(revision())));
  assert.equal(e.calls.length,0);assert.equal(e.tokens.length,0);assert.match(e.status(),/취소했습니다/);
  await e.render({getToken:async()=>null});await e.click('load');assert.equal(e.calls.length,0);
  assert.match(e.status(),/강사 인증을 다시 확인/);
});
