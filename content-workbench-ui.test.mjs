import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import esbuild from 'esbuild';
import {Window} from 'happy-dom';
import React,{act} from 'react';
import {createContentWorkbench} from './content-workbench.mjs';

const here=path.dirname(fileURLToPath(import.meta.url));
const win=new Window({url:'http://127.0.0.1:3000/host'});
for(const key of ['window','document','HTMLElement','HTMLInputElement','HTMLButtonElement','Node','Event','InputEvent','MouseEvent','KeyboardEvent'])
  globalThis[key]=key==='window'?win:win[key];
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const {createRoot}=await import('react-dom/client');
const dir=fs.mkdtempSync(path.join(here,'.workbench-ui-'));
let Component;
try {
  const p=path.join(dir,'bundle.mjs');
  esbuild.buildSync({entryPoints:[path.join(here,'client/src/components/ContentWorkbench.tsx')],bundle:true,platform:'node',format:'esm',jsx:'automatic',external:['react','react-dom','react/jsx-runtime'],outfile:p});
  Component=(await import(pathToFileURL(p).href)).ContentWorkbench;
}catch(e){fs.rmSync(dir,{recursive:true,force:true});win.close();throw e;}
test.after(()=>{win.close();fs.rmSync(dir,{recursive:true,force:true});});
const bundle=JSON.parse(fs.readFileSync(path.join(here,'content-bundle.json'),'utf8'));
const service=createContentWorkbench({bundle});
const candidate=()=>({bundle:structuredClone(bundle),evidence:[],events:[],trust:[]});
const h=React.createElement;
function deferred(){let resolve,reject;const promise=new Promise((r,j)=>{resolve=r;reject=j});return {promise,resolve,reject};}
async function mount(t,props={}){
  const container=document.createElement('main');document.body.append(container);
  let mounted=true;
  const root=createRoot(container);
  const calls=[];
  const tokens=[];
  const defaults={transport:{api:async(route,opts)=>{calls.push({route,opts});return route.endsWith('catalog')?service.catalog():service.validateCandidate(opts.data);}},getToken:async()=>{tokens.push(true);return 'synthetic-local-bearer';},demoOnly:false};
  let effective={...defaults,...props};
  const render=async(update={})=>{effective={...effective,...update};await act(async()=>root.render(h(Component,effective)));};
  const unmount=async()=>{if(mounted){mounted=false;await act(async()=>root.unmount());container.remove();}};
  t.after(unmount);
  await render();
  const button=action=>container.querySelector('[data-content-action="'+action+'"]');
  const click=async action=>{const el=typeof action==='string'?button(action):action;assert.ok(el);await act(async()=>el.click());};
  const status=()=>container.querySelector('[role="status"]')?.textContent;
  const file=()=>container.querySelector('input[type=file]');
  const consent=()=>container.querySelector('input[type=checkbox]');
  const select=async raw=>{
    const el=file();
    const selected=typeof raw==='string'?new win.File([raw],'synthetic-private-filename.json',{type:'application/json'}):raw;
    Object.defineProperty(el,'files',{value:[selected],configurable:true});
    await act(async()=>el.dispatchEvent(new win.Event('change',{bubbles:true})));
    return selected;
  };
  return {container,render,unmount,calls,tokens,button,click,status,file,consent,select};
}

test('demo-only is read-only fictional example, no file or API controls and no requests on mount',async t=>{
  const e=await mount(t,{demoOnly:true});
  assert.match(e.container.textContent,/가상 예시/);
  assert.match(e.container.textContent,/실제 검토 결과가 아닙니다/);
  assert.equal(e.file(),null);assert.equal(e.button('load'),null);assert.equal(e.button('validate'),null);
  assert.equal(e.calls.length,0);assert.equal(e.tokens.length,0);
});

test('explicit catalog GET with bearer; safe records and counts from real service, no initial request or approval claim',async t=>{
  const e=await mount(t);
  assert.equal(e.calls.length,0);assert.equal(e.tokens.length,0);
  const section=e.container.querySelector('.content-workbench');
  assert.equal(e.container.querySelector('[id="'+section.getAttribute('aria-labelledby')+'"]').textContent,'콘텐츠 검토 작업대');
  assert.equal(e.container.querySelector('[role="status"]').getAttribute('aria-live'),'polite');
  const load=e.button('load');load.focus();assert.equal(document.activeElement,load);
  await e.click('load');
  assert.equal(e.calls.length,1);assert.equal(e.calls[0].route,'/content-admin/catalog');
  assert.equal(e.calls[0].opts.method,'GET');assert.equal(e.calls[0].opts.token,'synthetic-local-bearer');
  assert.equal(e.calls[0].opts.data,undefined);
  assert.equal(e.container.querySelectorAll('.content-workbench-record').length,5);
  assert.match(e.container.textContent,/팩 5개/);
  assert.match(e.container.textContent,/운영 승인 아님 · 게시되지 않음/);
  assert.doesNotMatch(e.container.textContent,/synthetic-local-bearer/);
});

test('file selection does not read or send; explicit confirmation and validate POST safely transmits public candidate; clear resets',async t=>{
  const e=await mount(t);
  const input=e.file();
  assert.ok(e.container.querySelector('label[for="'+input.id+'"]'));
  assert.ok(e.container.querySelector('[id="'+input.getAttribute('aria-describedby')+'"]'));
  assert.equal(e.button('validate').disabled,true);
  const data=candidate();
  let reads=0;
  const file=new win.File([JSON.stringify(data)],'synthetic-private-name.json',{type:'application/json'});
  const original=file.text.bind(file);
  file.text=async()=>{reads++;return original()};
  await e.select(file);
  assert.equal(reads,0);assert.equal(e.calls.length,0);assert.equal(e.tokens.length,0);
  assert.equal(e.button('validate').disabled,true);
  assert.match(e.status(),/아직 파일을 읽거나 전송하지 않았습니다/);
  await e.click(e.consent());
  assert.equal(e.button('validate').disabled,false);
  assert.equal(reads,0);assert.equal(e.calls.length,0);
  await e.click('validate');
  assert.equal(reads,1);assert.equal(e.calls.length,1);assert.equal(e.calls[0].route,'/content-admin/validate');
  assert.equal(e.calls[0].opts.method,'POST');assert.deepEqual(e.calls[0].opts.data,data);
  assert.match(e.container.textContent,/제공자가 입력한 신뢰키만 사용/);
  assert.match(e.container.textContent,/실제 승인이나 게시가 아닙니다/);
  assert.doesNotMatch(e.container.textContent,/synthetic-private-name/);
  await e.click('clear');
  assert.equal(e.button('validate').disabled,true);assert.equal(e.consent().checked,false);
  assert.equal(e.container.querySelectorAll('.content-workbench-record').length,0);
  assert.equal(e.calls.length,1);
});

test('bounded file, invalid JSON, private material and suspicious metadata are refused locally before auth or network',async t=>{
  const e=await mount(t);
  const oversized={size:524289,text:()=>{throw new Error('must not read')}};
  await e.select(oversized);assert.equal(e.button('validate').disabled,true);
  assert.match(e.status(),/512 KiB/);
  const changes=[
    x=>{x.bundle.packs[0].title='-----BEGIN PRIVATE KEY----- SECRET_SENTINEL'},
    x=>{x.bundle.framework.source.studentName='SECRET_SENTINEL'},
    x=>{x.extra='SECRET_SENTINEL'},
    x=>{x.trust=[{keyId:'abc',role:'reviewer',publicKeyPem:'-----BEGIN PRIVATE KEY----- SECRET_SENTINEL'}]},
    x=>{x.bundle.framework.source.note='https://example.invalid/?token=SECRET_SENTINEL'},
  ];
  const invalids=['{ malformed SECRET_SENTINEL',...changes.map(change=>{const x=candidate();change(x);return JSON.stringify(x);})];
  for(const raw of invalids){
    await e.select(raw);await e.click(e.consent());await e.click('validate');
    assert.match(e.status(),/서버에 보내지 않았습니다/);
    assert.doesNotMatch(e.container.textContent,/SECRET_SENTINEL/);
    assert.equal(e.calls.length,0);assert.equal(e.tokens.length,0);
  }
});

test('malformed/unsafe response and server error are rendered as generic fixed text, untrusted extra fields never rendered',async t=>{
  let mode='error';
  const summary=service.catalog();
  const e=await mount(t,{transport:{api:async()=>{
    if(mode==='error')throw new Error('SECRET_SENTINEL from service');
    if(mode==='approval')return {...summary,approvedForProduction:true};
    if(mode==='malformed')return {...summary,records:[{...summary.records[0],packId:'SECRET_SENTINEL <script>'}]};
    return {...summary,note:'SECRET_SENTINEL',records:summary.records.map(r=>({...r,note:'SECRET_SENTINEL'}))};
  }}});
  for(const m of ['error','approval','malformed']){
    mode=m;await e.click('load');
    assert.match(e.status(),/요청을 확인하지 못했습니다/);
    assert.equal(e.container.querySelectorAll('.content-workbench-record').length,0);
    assert.doesNotMatch(e.container.textContent,/SECRET_SENTINEL/);
  }
  mode='extra';await e.click('load');
  assert.equal(e.container.querySelectorAll('.content-workbench-record').length,5);
  assert.doesNotMatch(e.container.textContent,/SECRET_SENTINEL/);
});

test('cancel/role mode change/unmount abort requests, ignore stale response including transports ignoring abort',async t=>{
  const requests=[];
  const e=await mount(t,{transport:{api:(route,opts)=>{const d=deferred();requests.push({d,signal:opts.signal});return d.promise;}}});
  await e.click('load');assert.equal(requests.length,1);assert.equal(e.button('load').disabled,true);
  await e.click('cancel');assert.equal(requests[0].signal.aborted,true);assert.equal(e.button('load').disabled,false);
  await e.click('load');assert.equal(requests.length,2);
  await act(async()=>{requests[1].d.resolve(service.catalog());});assert.equal(e.container.querySelectorAll('.content-workbench-record').length,5);
  await act(async()=>{requests[0].d.resolve({...service.catalog(),records:[],counts:{packs:0,awaitingEvidence:0,awaitingReview:0,reviewRecords:0,currentReleaseRecords:0}});});
  assert.equal(e.container.querySelectorAll('.content-workbench-record').length,5);
  await e.click('load');assert.equal(requests.length,3);
  await e.render({demoOnly:true});assert.equal(requests[2].signal.aborted,true);
  await act(async()=>{requests[2].d.resolve(service.catalog());});assert.equal(e.container.querySelector('.content-workbench-record'),null);
  await e.render({demoOnly:false});await e.click('load');assert.equal(requests.length,4);
  await e.unmount();assert.equal(requests[3].signal.aborted,true);
  await act(async()=>{requests[3].d.resolve(service.catalog());});
});

test('cancel during file read, and missing host token, never sends and cannot update stale view',async t=>{
  const e=await mount(t);
  const d=deferred();
  await e.select({size:100,text:()=>d.promise});await e.click(e.consent());
  await e.click('validate');assert.ok(e.button('cancel'));
  await e.click('cancel');await act(async()=>d.resolve(JSON.stringify(candidate())));
  assert.equal(e.calls.length,0);assert.equal(e.tokens.length,0);
  assert.match(e.status(),/취소했습니다/);
  await e.render({getToken:async()=>null});
  await e.click('load');assert.equal(e.calls.length,0);assert.match(e.status(),/강사 인증을 다시 확인/);
});
