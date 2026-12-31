import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import esbuild from 'esbuild';
import {Window} from 'happy-dom';
import React,{act} from 'react';
import {reviseCandidateArchive} from './content-candidate-revision.mjs';

const here=path.dirname(fileURLToPath(import.meta.url));
const win=new Window({url:'http://127.0.0.1:3000/host'});
for(const key of ['window','document','HTMLElement','HTMLInputElement','HTMLTextAreaElement','HTMLButtonElement','Node','Event','InputEvent','MouseEvent','KeyboardEvent'])
  globalThis[key]=key==='window'?win:win[key];
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const {createRoot}=await import('react-dom/client');
const dir=fs.mkdtempSync(path.join(here,'.revision-ui-'));
let Component;
try{
  const p=path.join(dir,'bundle.mjs');
  esbuild.buildSync({entryPoints:[path.join(here,'client/src/components/CandidateRevision.tsx')],bundle:true,platform:'node',format:'esm',jsx:'automatic',external:['react','react-dom','react/jsx-runtime'],outfile:p});
  Component=(await import(pathToFileURL(p).href)).CandidateRevision;
}catch(e){fs.rmSync(dir,{recursive:true,force:true});win.close();throw e;}
test.after(()=>{win.close();fs.rmSync(dir,{recursive:true,force:true});});
const bundle=JSON.parse(fs.readFileSync(path.join(here,'content-bundle.json'),'utf8'));
const archive=()=>({bundle:structuredClone(bundle),evidence:[],events:[],trust:[]});
const p=bundle.packs[0],r=p.rounds[0];
const form={packId:p.packId,expectedVersion:String(p.version),title:'새 가상 교육 제목',roundId:r.id,scenario:'가상의 교육 토론 사례입니다.',explanation:'전문가와 토론합니다.'};
function deferred(){let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};}
async function settle(){for(let i=0;i<6;i++)await act(async()=>{await new Promise(r=>setTimeout(r,10));});}
async function mount(t,props={}){
  const container=document.createElement('main');document.body.append(container);
  const root=createRoot(container);
  const calls=[],tokens=[];
  const transport={api:async(route,opts)=>{calls.push({route,opts});return reviseCandidateArchive(opts.data);}};
  let effective={transport,getToken:async()=>{tokens.push(true);return 'synthetic-local-bearer';},...props};
  const render=async(next={})=>{effective={...effective,...next};await act(async()=>root.render(React.createElement(Component,effective)));};
  let mounted=true;
  const unmount=async()=>{if(mounted){mounted=false;await act(async()=>root.unmount());container.remove();}};
  t.after(unmount);await render();
  const button=action=>container.querySelector('[data-revision-action="'+action+'"]');
  const click=async action=>{const el=typeof action==='string'?button(action):action;assert.ok(el);await act(async()=>el.click());};
  const status=()=>container.querySelector('[role=status]')?.textContent;
  const consent=()=>container.querySelector('input[type=checkbox]');
  const input=()=>container.querySelector('input[type=file]');
  const select=async(raw=JSON.stringify(archive()))=>{
    const f=typeof raw==='string'?new win.File([raw],'private-filename-sentinel.json',{type:'application/json'}):raw;
    Object.defineProperty(input(),'files',{value:[f],configurable:true});
    await act(async()=>input().dispatchEvent(new win.Event('change',{bubbles:true})));
    return f;
  };
  const field=key=>container.querySelector('[data-revision-field="'+key+'"]');
  const set=async(key,value)=>{
    const el=field(key);
    const proto=el.tagName==='TEXTAREA'?win.HTMLTextAreaElement.prototype:win.HTMLInputElement.prototype;
    await act(async()=>{
      Object.getOwnPropertyDescriptor(proto,'value').set.call(el,value);
      el.dispatchEvent(new win.Event('input',{bubbles:true}));
      el.dispatchEvent(new win.Event('change',{bubbles:true}));
    });
  };
  const fill=async()=>{for(const [k,v] of Object.entries(form))await set(k,v);};
  const ready=async(raw)=>{await select(raw);await click(consent());await fill();assert.equal(button('prepare').disabled,false);};
  return {container,calls,tokens,button,click,status,consent,input,select,field,set,fill,ready,render,unmount};
}
test('explicit prepare only; accessible controls, token and exact POST; download separately and revoke fixed filename',async t=>{
  const e=await mount(t);
  assert.equal(e.button('prepare').disabled,true);assert.equal(e.calls.length,0);
  assert.equal(e.container.querySelector('[role=status]').getAttribute('aria-live'),'polite');
  for(const k of Object.keys(form)){const el=e.field(k);assert.ok(e.container.querySelector('label[for="'+el.id+'"]'));}
  const f=new win.File([JSON.stringify(archive())],'private-filename-sentinel.json');
  let reads=0;const read=f.text.bind(f);f.text=async()=>{reads++;return read();};
  await e.select(f);await e.fill();assert.equal(e.button('prepare').disabled,true);
  await e.click(e.consent());assert.equal(reads,0);assert.equal(e.calls.length,0);
  const urls=[],clicks=[],revoked=[];
  const originalCreate=URL.createObjectURL,originalRevoke=URL.revokeObjectURL,originalClick=win.HTMLAnchorElement.prototype.click;
  URL.createObjectURL=b=>{urls.push(b);return 'blob:synthetic-revision-test';};
  URL.revokeObjectURL=u=>revoked.push(u);
  win.HTMLAnchorElement.prototype.click=function(){clicks.push({href:this.href,download:this.download});};
  t.after(()=>{URL.createObjectURL=originalCreate;URL.revokeObjectURL=originalRevoke;win.HTMLAnchorElement.prototype.click=originalClick;});
  e.button('prepare').focus();assert.equal(document.activeElement,e.button('prepare'));
  await e.click('prepare');await settle();
  assert.equal(reads,1);assert.equal(e.calls.length,1);assert.equal(e.tokens.length,1);
  assert.equal(e.calls[0].route,'/content-admin/revise');assert.equal(e.calls[0].opts.method,'POST');
  assert.equal(e.calls[0].opts.token,'synthetic-local-bearer');
  const {packId,expectedVersion,...edits}=form;
  assert.deepEqual(e.calls[0].opts.data,{archive:archive(),packId,expectedVersion:Number(expectedVersion),edits});
  assert.ok(e.button('download'));assert.equal(urls.length,0);assert.equal(clicks.length,0);
  assert.doesNotMatch(e.container.textContent,/private-filename-sentinel|synthetic-local-bearer/);
  assert.match(e.container.textContent,/전문가의 새 검토/);
  await e.click('download');assert.equal(urls.length,1);
  assert.deepEqual(clicks,[{href:'blob:synthetic-revision-test',download:'nsc-edu-006-candidate-draft.json'}]);
  assert.deepEqual(revoked,['blob:synthetic-revision-test']);
  const result=JSON.parse(await urls[0].text());assert.equal(result.bundle.packs.at(-1).version,p.version+1);
  assert.equal(result.bundle.packs.at(-1).status,'draft');assert.deepEqual(result.evidence,[]);
  await e.click('clear');assert.equal(e.button('download'),null);assert.equal(e.button('prepare').disabled,true);
});
test('bad file, signed archive, oversized file, private and non-fictional values never send',async t=>{
  const e=await mount(t);
  await e.select({size:524289,text(){throw new Error('must not read');}});
  assert.equal(e.button('prepare').disabled,true);
  for(const mutate of [
    x=>{x.bundle.packs[0].title='fake@example.invalid';},
    x=>{x.bundle.framework.source.note='010-1234-5678';},
    x=>{x.trust=[{privateKey:'DO-NOT-ECHO'}];},
    x=>{x.bundle.packs[0].rounds[0].scenarioType='real';},
    x=>{x.bundle.packs[0].sourceType='opis_derived';}
  ]){
    const a=archive();mutate(a);await e.ready(JSON.stringify(a));await e.click('prepare');await settle();
    assert.equal(e.calls.length,0);assert.equal(e.tokens.length,0);
    assert.equal(e.button('download'),null);assert.doesNotMatch(e.container.textContent,/DO-NOT-ECHO/);
  }
  await e.ready();await e.set('scenario','개인정보 fake@example.invalid');
  assert.equal(e.button('prepare').disabled,true);
});
test('wrong identifiers, hash, extra data or release flags cannot download',async t=>{
  for(const mutate of [
    x=>{x.version+=1;},x=>{x.hash='0'.repeat(64);},x=>{x.releaseExecuted=true;},x=>{x.approvedForProduction=true;},
    x=>{x.archive.bundle.packs.at(-1).title='Injected';},x=>{x.archive.bundle.framework.extra='DO-NOT-ECHO';},
    x=>{x.archive.events=[{}];}
  ]){
    const e=await mount(t,{transport:{api:async(_,opts)=>{const x=reviseCandidateArchive(opts.data);mutate(x);return x;}}});
    await e.ready();await e.click('prepare');await settle();
    assert.equal(e.button('download'),null);assert.match(e.status(),/실패/);
    assert.doesNotMatch(e.container.textContent,/DO-NOT-ECHO/);await e.unmount();
  }
});
test('cancel during token or request, change input while pending and disposal suppress late responses',async t=>{
  const wait=deferred(),e=await mount(t,{getToken:()=>wait.promise});
  await e.ready();await e.click('prepare');await e.click('cancel');wait.resolve('synthetic-token');await settle();
  assert.equal(e.calls.length,0);assert.equal(e.button('download'),null);
  const response=deferred();let sent;
  await e.render({getToken:async()=> 'synthetic-token',transport:{api:async(_,opts)=>{sent=opts;return response.promise;}}});
  await e.ready();await e.click('prepare');await settle();assert.ok(sent);
  await e.set('title','다른 제목');assert.equal(sent.signal.aborted,true);
  response.resolve(reviseCandidateArchive(sent.data));await settle();
  assert.equal(e.button('download'),null);
  await e.unmount();
});
