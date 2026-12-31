import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import {fileURLToPath,pathToFileURL} from 'node:url';
import esbuild from 'esbuild';
import {Window} from 'happy-dom';
import React,{act} from 'react';
const here=path.dirname(fileURLToPath(import.meta.url));
const win=new Window({url:'http://127.0.0.1:3000/join'});
for(const key of ['window','document','HTMLElement','HTMLButtonElement','HTMLInputElement','Node','Event','MouseEvent','KeyboardEvent'])
  globalThis[key]=key==='window'?win:win[key];
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const {createRoot}=await import('react-dom/client');
const dir=fs.mkdtempSync(path.join(here,'.learner-review-'));
let LearnerReview;
try {
  const out=path.join(dir,'bundle.mjs');
  const result=esbuild.buildSync({entryPoints:[path.join(here,'client/src/components/LearnerReview.tsx')],bundle:true,platform:'node',format:'esm',jsx:'automatic',external:['react','react-dom','react/jsx-runtime'],outfile:out,metafile:true});
  assert.deepEqual(Object.keys(result.metafile.inputs),['client/src/components/LearnerReview.tsx']);
  LearnerReview=(await import(pathToFileURL(out).href)).LearnerReview;
}catch(e){fs.rmSync(dir,{recursive:true,force:true});win.close();throw e;}
test.after(()=>{win.close();fs.rmSync(dir,{recursive:true,force:true});});
async function mount(t){
  const container=document.createElement('main');
  const before=document.createElement('button');before.textContent='학급 입장';
  document.body.append(before,container);before.focus();
  const root=createRoot(container);
  let live=true;
  const unmount=async()=>{if(live){live=false;await act(async()=>root.unmount());container.remove();before.remove();}};
  t.after(unmount);
  await act(async()=>root.render(React.createElement(LearnerReview)));
  const options=()=>Array.from(container.querySelectorAll('[data-review-option]'));
  const action=(name)=>container.querySelector('[data-review-action="'+name+'"]');
  const progress=()=>container.querySelector('[role=progressbar]');
  const status=()=>container.querySelector('[role=status]');
  const heading=()=>container.querySelector('.learner-review-card h3,.learner-review-complete h3');
  const click=async el=>{assert.ok(el);await act(async()=>el.click());};
  return {container,before,unmount,options,action,progress,status,heading,click};
}
const attrs=['QA2','CO3','WE2','PA2','CL1'];
const preferred=[1,0,2,1,0];

test('independent fictional practice is noncompetitive, initial join focus retained, three native named choices and explicit progress',async t=>{
  const e=await mount(t);
  assert.equal(document.activeElement,e.before);
  assert.match(e.container.textContent,/수업 입장과 별개의 가상 연습/);
  assert.match(e.container.textContent,/응답은 저장·전송하지 않습니다/);
  assert.equal(e.progress().getAttribute('aria-valuenow'),'0');
  assert.equal(e.progress().getAttribute('aria-valuemax'),'5');
  assert.equal(e.options().length,3);
  assert.equal(e.action('next').disabled,true);
  const group=e.container.querySelector('[role=group]');
  assert.equal(group.getAttribute('aria-labelledby'),e.heading().id);
  for(const option of e.options()){
    assert.ok(option instanceof win.HTMLButtonElement);
    assert.equal(option.tabIndex,0);assert.equal(option.disabled,false);
    assert.equal(option.getAttribute('aria-pressed'),'false');
    assert.ok(option.textContent.trim().length>10);
    option.focus();assert.equal(document.activeElement,option);
  }
  assert.equal(e.status().getAttribute('aria-live'),'polite');
  assert.doesNotMatch(e.status().textContent,/QA2|권장하는 행동:/);
});

test('all five contexts explain defensible mapped behaviors after choice only; next and completion focus; no score or ranks',async t=>{
  const e=await mount(t);
  for(let i=0;i<5;i++){
    assert.equal(e.options().length,3);
    assert.equal(e.options().every(x=>x.getAttribute('aria-pressed')==='false'),true);
    assert.equal(e.action('next').disabled,true);
    assert.doesNotMatch(e.status().textContent,/권장하는 행동:/);
    const chosen=e.options()[preferred[i]];
    const recommendation=chosen.textContent.trim().replace(/^\d\.\s*/,'');
    chosen.focus();await e.click(chosen);
    assert.equal(document.activeElement,chosen);
    assert.equal(chosen.getAttribute('aria-pressed'),'true');
    assert.match(chosen.textContent,/내 선택/);
    assert.equal(e.options().every(x=>x.getAttribute('aria-disabled')==='true'),true);
    assert.equal(chosen.tabIndex,0);
    assert.ok(e.options().filter(x=>x!==chosen).every(x=>x.tabIndex===-1));
    assert.match(e.status().textContent,/좋은 관점이에요/);
    assert.ok(e.status().textContent.includes(recommendation));
    assert.ok(e.status().textContent.includes(attrs[i]));
    assert.equal(e.action('next').disabled,false);
    await e.click(e.options()[(preferred[i]+1)%3]);
    assert.equal(chosen.getAttribute('aria-pressed'),'true','locked choice cannot be changed');
    await e.click(e.action('next'));
    assert.equal(document.activeElement,e.heading());
    assert.equal(e.progress().getAttribute('aria-valuenow'),String(i+1));
  }
  assert.match(e.heading().textContent,/5문항을 함께 살펴보았어요/);
  assert.equal(e.options().length,0);
  assert.equal(e.progress().getAttribute('aria-valuetext'),'5문항 완료');
  assert.doesNotMatch(e.container.textContent,/\d점|\d등|정답률/);
  await e.click(e.action('reset'));
  assert.equal(document.activeElement,e.heading());
  assert.equal(e.options().length,3);
  assert.equal(e.progress().getAttribute('aria-valuenow'),'0');
  assert.doesNotMatch(e.status().textContent,/권장하는 행동:/);
});

test('alternative choice gets supportive nonpunitive feedback and same mapping; reset mid-card clears choice and feedback',async t=>{
  const e=await mount(t);
  await e.click(e.options()[0]);
  assert.match(e.status().textContent,/함께 다른 관점도 살펴봐요/);
  assert.match(e.status().textContent,/QA2 · 불확실성 확인/);
  assert.doesNotMatch(e.status().textContent,/틀렸|실패|벌점/);
  await e.click(e.action('reset'));
  assert.equal(document.activeElement,e.heading());
  assert.equal(e.action('next').disabled,true);
  assert.equal(e.options().every(x=>x.getAttribute('aria-pressed')==='false'),true);
  assert.doesNotMatch(e.status().textContent,/QA2/);
});

test('mount, answer, advance and reset do not use network, storage, or participant data',async t=>{
  const originalFetch=globalThis.fetch;
  const originalWindowFetch=win.fetch;
  let requests=0,storageWrites=0;
  globalThis.fetch=win.fetch=async()=>{requests++;throw new Error('unexpected network');};
  const stores=[win.localStorage,win.sessionStorage];
  const originalMethods=stores.map(s=>s.setItem);
  stores.forEach(s=>{s.setItem=()=>{storageWrites++;throw new Error('unexpected storage');};});
  t.after(()=>{globalThis.fetch=originalFetch;win.fetch=originalWindowFetch;stores.forEach((s,i)=>s.setItem=originalMethods[i]);});
  const e=await mount(t);
  await e.click(e.options()[1]);await e.click(e.action('next'));await e.click(e.action('reset'));
  assert.equal(e.container.querySelectorAll('form,input,textarea').length,0);
  assert.equal(requests,0);assert.equal(storageWrites,0);
  assert.equal(win.localStorage.length,0);assert.equal(win.sessionStorage.length,0);
  await e.unmount();
  const again=await mount(t);
  assert.equal(again.progress().getAttribute('aria-valuenow'),'0');
  assert.equal(again.options().every(x=>x.getAttribute('aria-pressed')==='false'),true);
});
