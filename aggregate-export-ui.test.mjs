import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import esbuild from 'esbuild';
import {Window} from 'happy-dom';
import React,{act} from 'react';

const here=path.dirname(fileURLToPath(import.meta.url));
const win=new Window({url:'http://127.0.0.1:3000/host'});
for(const key of ['window','document','HTMLElement','HTMLInputElement','HTMLButtonElement','Node','Event','InputEvent','MouseEvent','KeyboardEvent'])
  globalThis[key]=key==='window'?win:win[key];
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const {createRoot}=await import('react-dom/client');
const dir=fs.mkdtempSync(path.join(here,'.aggregate-ui-'));
let Component;
try{
  const p=path.join(dir,'bundle.mjs');
  esbuild.buildSync({entryPoints:[path.join(here,'client/src/components/AggregateExport.tsx')],bundle:true,platform:'node',format:'esm',jsx:'automatic',external:['react','react-dom','react/jsx-runtime'],outfile:p});
  Component=(await import(pathToFileURL(p).href)).AggregateExport;
}catch(e){fs.rmSync(dir,{recursive:true,force:true});win.close();throw e;}
test.after(()=>{win.close();fs.rmSync(dir,{recursive:true,force:true});});
const rows=[{tileId:'B01',label:'다른 의견을 경청하기',count:3},{tileId:'B02',label:'불확실한 가정에 질문하기',count:5},{tileId:'B03',label:'업무 정보를 정확히 공유하기',count:4}];
function state(){
  return {sid:'SENTINEL-SESSION',role:'host',code:'654321',phase:'FINISHED',revision:9,serverNow:123456,
    pack:{id:'SENTINEL-PACK',title:'SENTINEL-TITLE',version:4,draft:true},
    settings:{roundCount:5,durationSec:30,manualClose:true},participants:12,round:null,
    practiceCollection:'closed',practiceSummary:{kind:'distribution',rows:structuredClone(rows)}};
}
async function mount(t,initial=state()){
  const target=document.createElement('main');document.body.append(target);
  const root=createRoot(target);
  const render=async s=>{await act(async()=>root.render(React.createElement(Component,{state:s})));};
  t.after(async()=>{await act(async()=>root.unmount());target.remove();});
  await render(initial);
  const button=()=>target.querySelector('[data-aggregate-action=download]');
  const checkbox=()=>target.querySelector('input[type=checkbox]');
  const click=async el=>{assert.ok(el);await act(async()=>el.click());};
  return {target,render,button,checkbox,click};
}
function capture(t){
  const calls=[],urls=[],clicks=[],revoked=[];
  const old={fetch:globalThis.fetch,create:URL.createObjectURL,revoke:URL.revokeObjectURL,click:win.HTMLAnchorElement.prototype.click};
  globalThis.fetch=(...args)=>{calls.push(args);throw new Error('Network forbidden in aggregate UI');};
  URL.createObjectURL=b=>{urls.push(b);return 'blob:test-aggregate';};
  URL.revokeObjectURL=u=>revoked.push(u);
  win.HTMLAnchorElement.prototype.click=function(){clicks.push({href:this.href,download:this.download});};
  t.after(()=>{globalThis.fetch=old.fetch;URL.createObjectURL=old.create;URL.revokeObjectURL=old.revoke;win.HTMLAnchorElement.prototype.click=old.click;});
  return {calls,urls,clicks,revoked};
}
test('eligible host export is accessible, explicit, aggregate-only JSON, fixed filename and URL revoked',async t=>{
  const c=capture(t),e=await mount(t);
  const section=e.target.querySelector('.aggregate-export');
  assert.ok(section);assert.ok(e.target.querySelector('[id="'+section.getAttribute('aria-labelledby')+'"]'));
  assert.ok(e.checkbox().closest('label'));assert.equal(e.button().disabled,true);
  assert.equal(c.urls.length,0);assert.equal(c.calls.length,0);
  e.checkbox().focus();assert.equal(document.activeElement,e.checkbox());
  await e.click(e.checkbox());assert.equal(e.button().disabled,false);
  assert.equal(c.urls.length,0);assert.equal(c.clicks.length,0);
  e.button().focus();assert.equal(document.activeElement,e.button());
  await e.click(e.button());assert.equal(c.urls.length,1);assert.equal(c.calls.length,0);
  assert.deepEqual(c.clicks,[{href:'blob:test-aggregate',download:'nsc-edu-006-practice-aggregate.json'}]);
  assert.deepEqual(c.revoked,['blob:test-aggregate']);
  const text=await c.urls[0].text(),parsed=JSON.parse(text);
  assert.deepEqual(parsed,{schema:'nsc006-practice-aggregate-v1',classification:'development-class-aggregate',
    rows:rows.map(({label,count})=>({label,count}))});
  assert.doesNotMatch(text,/tileId|SENTINEL-|654321|revision|serverNow|participants|pack|score|raw|sid/);
  assert.match(e.target.querySelector('[role=status]').textContent,/다운로드/);
});
test('privacy-protected, small, preview or explicitly synthetic result offers neither checkbox nor download',async t=>{
  const c=capture(t),e=await mount(t,{...state(),practiceSummary:{kind:'withheld'}});
  assert.match(e.target.textContent,/개인 선택 보호/);
  for(const s of [
    {...state(),participants:9,practiceSummary:{kind:'distribution',rows:[{tileId:'B01',label:'가상 하나',count:4},{tileId:'B02',label:'가상 둘',count:5}]}},
    {...state(),previewOnly:true},
    {...state(),realParticipantsAllowed:false},
    {...state(),participants:14},
    {...state(),practiceSummary:{kind:'distribution',rows:[{tileId:'B01',label:'알 수 없는 새 행동',count:3},...structuredClone(rows.slice(1))]}},
  ]){
    await e.render(s);
    assert.ok(e.target.querySelector('.aggregate-export'));assert.equal(e.checkbox(),null);assert.equal(e.button(),null);
    assert.ok(e.target.querySelector('[role=status]'));assert.doesNotMatch(e.target.textContent,/다른 의견을 경청하기/);
  }
  assert.equal(c.urls.length,0);assert.equal(c.calls.length,0);
});
test('not rendered for guests, live phase or open collection; resets confirmation on session and summary change',async t=>{
  const c=capture(t),e=await mount(t);
  const initial=state();
  await e.click(e.checkbox());assert.equal(e.button().disabled,false);
  await e.render({...initial,serverNow:9999});assert.equal(e.button().disabled,false);
  await e.render({...initial,sid:'different-session'});assert.equal(e.checkbox().checked,false);assert.equal(e.button().disabled,true);
  await e.click(e.checkbox());
  const changed=state();changed.practiceSummary.rows[0].count=4;changed.practiceSummary.rows[1].count=4;
  await e.render(changed);assert.equal(e.checkbox().checked,false);assert.equal(e.button().disabled,true);
  for(const next of [{...initial,role:'guest'},{...initial,phase:'ROUND_REVEALED'},{...initial,practiceCollection:'open'}]){
    await e.render(next);assert.equal(e.target.querySelector('.aggregate-export'),null);
  }
  await e.render(initial);assert.equal(e.checkbox().checked,false);assert.equal(e.button().disabled,true);
  assert.equal(c.urls.length,0);assert.equal(c.calls.length,0);
});
