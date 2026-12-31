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
for(const key of ['window','document','HTMLElement','HTMLButtonElement','Node','Event','MouseEvent','KeyboardEvent'])
  globalThis[key]=key==='window'?win:win[key];
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const {createRoot}=await import('react-dom/client');
const dir=fs.mkdtempSync(path.join(here,'.team-bingo-'));
let TeamBingo;
try{
  const out=path.join(dir,'bundle.mjs');
  const result=esbuild.buildSync({entryPoints:[path.join(here,'client/src/components/TeamBingo.tsx')],bundle:true,platform:'node',format:'esm',jsx:'automatic',external:['react','react-dom','react/jsx-runtime'],outfile:out,metafile:true});
  assert.deepEqual(Object.keys(result.metafile.inputs).map(x=>path.resolve(x)),[path.join(here,'client/src/components/TeamBingo.tsx')]);
  TeamBingo=(await import(pathToFileURL(out).href)).TeamBingo;
}catch(e){fs.rmSync(dir,{recursive:true,force:true});win.close();throw e;}
test.after(()=>{win.close();fs.rmSync(dir,{recursive:true,force:true});});
async function mount(t){
  const container=document.createElement('main');
  const before=document.createElement('button');before.textContent='강사 세션 선택';
  document.body.append(before,container);before.focus();
  const root=createRoot(container);
  let live=true;
  const unmount=async()=>{if(live){live=false;await act(async()=>root.unmount());container.remove();before.remove();}};
  t.after(unmount);
  await act(async()=>root.render(React.createElement(TeamBingo)));
  const tiles=()=>Array.from(container.querySelectorAll('[data-team-tile]'));
  const tile=id=>container.querySelector('[data-team-tile="'+id+'"]');
  const action=name=>container.querySelector('[data-team-action="'+name+'"]');
  const progress=()=>container.querySelector('[role=progressbar]');
  const feedback=()=>container.querySelector('.team-bingo-feedback');
  const heading=()=>container.querySelector('.team-bingo-clue h3');
  const lines=()=>Array.from(container.querySelectorAll('[data-team-line]'),e=>e.textContent);
  const marked=()=>tiles().filter(e=>e.classList.contains('team-bingo-marked')).map(e=>e.dataset.teamTile);
  const click=async el=>{assert.ok(el);await act(async()=>el.click());};
  return {container,before,unmount,tiles,tile,action,progress,feedback,heading,lines,marked,click};
}
const answers=['PA2','WE2','QA2','RC1','LA1','CO3','PI3','DM2','CL1'];
const clues=[/담당 범위가 모호/,/다수 의견과 다른/,/조건이 명확하지/,/권리이자 의무/,/인력과 충분한 시간/,/확인되지 않은 내용을 구분/,/이미 확인·평가한/,/두 대안의 조건/,/여러 경험과 교훈/];

test('cooperative 3x3 independent fictional activity, 9 native focus candidates, no autofocus/timer/team data collection',async t=>{
  const e=await mount(t);
  assert.equal(document.activeElement,e.before);
  assert.match(e.container.textContent,/팀별로 이야기한 뒤 강사가/);
  assert.match(e.container.textContent,/제한시간·개인 점수·팀 순위 없이/);
  assert.match(e.container.textContent,/별도 기기 접속이나 팀별 네트워크 기능이 없으며/);
  assert.equal(e.container.querySelectorAll('input,textarea,form').length,0);
  assert.equal(e.tiles().length,9);
  assert.equal(new Set(e.tiles().map(x=>x.dataset.teamTile)).size,9);
  assert.equal(e.action('next').disabled,true);
  assert.equal(e.progress().getAttribute('aria-valuenow'),'0');
  assert.equal(e.progress().getAttribute('aria-valuemax'),'9');
  assert.equal(e.feedback().getAttribute('role'),'status');
  assert.equal(e.feedback().getAttribute('aria-live'),'polite');
  const group=e.container.querySelector('.team-bingo-board');
  assert.equal(group.getAttribute('role'),'group');
  assert.equal(group.getAttribute('aria-describedby'),e.heading().id);
  for(const tile of e.tiles()){
    assert.ok(tile instanceof win.HTMLButtonElement);
    assert.equal(tile.tabIndex,0);assert.equal(tile.getAttribute('aria-disabled'),'false');
    assert.equal(tile.getAttribute('aria-pressed'),'false');
    assert.match(tile.getAttribute('aria-label'),new RegExp(tile.dataset.teamTile));
    tile.focus();assert.equal(document.activeElement,tile);
  }
  assert.doesNotMatch(e.feedback().textContent,/가장 직접적인 속성:/);
});

test('9 distinct contexts map to exact attributes, immutable choices mark shared board, all eight lines complete and final focus',async t=>{
  const e=await mount(t);
  for(let i=0;i<answers.length;i++){
    assert.match(e.heading().textContent,clues[i]);
    assert.doesNotMatch(e.feedback().textContent,/가장 직접적인 속성:/);
    const chosen=e.tile(answers[i]);
    chosen.focus();await e.click(chosen);
    assert.equal(document.activeElement,chosen);
    assert.equal(chosen.getAttribute('aria-pressed'),'true');
    assert.match(chosen.getAttribute('aria-label'),/빙고 완료 칸, 현재 선택/);
    assert.match(chosen.textContent,/완료 ✓/);
    assert.equal(e.tiles().every(x=>x.getAttribute('aria-disabled')==='true'),true);
    assert.ok(e.tiles().filter(x=>x!==chosen).every(x=>x.tabIndex===-1));
    assert.match(e.feedback().textContent,new RegExp('가장 직접적인 속성: '+answers[i]));
    assert.match(e.feedback().textContent,/함께 한 칸을 채웠습니다/);
    assert.equal(e.marked().length,i+1);
    const other=e.tiles().find(x=>x!==chosen);
    await e.click(other);assert.equal(chosen.getAttribute('aria-pressed'),'true');
    assert.equal(e.marked().length,i+1);
    if(i===5)assert.deepEqual(e.lines(),['가로 1줄 ✓','세로 3줄 ✓']);
    assert.equal(e.action('next').disabled,false);
    await e.click(e.action('next'));
    assert.equal(document.activeElement,e.heading());
    assert.equal(e.progress().getAttribute('aria-valuenow'),String(i+1));
  }
  assert.equal(e.action('next'),null);
  assert.match(e.heading().textContent,/9개의 단서를 살펴보았어요/);
  assert.deepEqual(e.lines(),['가로 1줄 ✓','가로 2줄 ✓','가로 3줄 ✓','세로 1줄 ✓','세로 2줄 ✓','세로 3줄 ✓','왼쪽 대각선 ✓','오른쪽 대각선 ✓']);
  assert.equal(e.marked().length,9);
  assert.ok(e.tiles().every(x=>x.getAttribute('aria-disabled')==='true'&&x.tabIndex===-1));
  assert.doesNotMatch(e.container.textContent,/\d점|\d등|정답률/);
});

test('wrong choice stays immutable without mark, later correct clue can mark same tile; missing PA2 leaves five lines',async t=>{
  const e=await mount(t);
  await e.click(e.tile('QA2'));
  assert.match(e.feedback().textContent,/다른 관점도 함께 살펴봐요/);
  assert.match(e.feedback().textContent,/가장 직접적인 속성: PA2/);
  assert.doesNotMatch(e.feedback().textContent,/틀렸|실패|벌점/);
  assert.deepEqual(e.marked(),[]);
  await e.click(e.tile('PA2'));assert.deepEqual(e.marked(),[]);
  assert.equal(e.tile('QA2').getAttribute('aria-pressed'),'true');
  await e.click(e.action('next'));
  for(const answer of answers.slice(1)){
    await e.click(e.tile(answer));await e.click(e.action('next'));
  }
  assert.equal(e.marked().length,8);
  assert.equal(e.tile('PA2').classList.contains('team-bingo-marked'),false);
  assert.equal(e.tile('QA2').classList.contains('team-bingo-marked'),true);
  assert.deepEqual(e.lines(),['가로 2줄 ✓','가로 3줄 ✓','세로 2줄 ✓','세로 3줄 ✓','오른쪽 대각선 ✓']);
});

test('two-step explicit reset, cancel preserves board; confirmation clears marks, lines and feedback with focus',async t=>{
  const e=await mount(t);
  await e.click(e.tile('PA2'));await e.click(e.action('next'));
  await e.click(e.tile('WE2'));
  assert.deepEqual(e.marked(),['PA2','WE2']);
  await e.click(e.action('reset'));assert.match(e.container.querySelector('.team-bingo-reset-notice').textContent,/초기화/);
  assert.deepEqual(e.marked(),['PA2','WE2']);
  await e.click(e.action('cancel-reset'));assert.deepEqual(e.marked(),['PA2','WE2']);
  assert.equal(document.activeElement,e.action('reset'));
  await e.click(e.action('reset'));await e.click(e.action('reset'));
  assert.deepEqual(e.marked(),[]);assert.deepEqual(e.lines(),[]);
  assert.match(e.heading().textContent,clues[0]);
  assert.equal(document.activeElement,e.heading());
  assert.equal(e.action('next').disabled,true);
  assert.ok(e.tiles().every(x=>x.getAttribute('aria-pressed')==='false'));
  assert.doesNotMatch(e.feedback().textContent,/가장 직접적인 속성:/);
});

test('network/storage absent during choices and reset, remount does not restore local state',async t=>{
  const prior=globalThis.fetch,priorWin=win.fetch;
  let requests=0,writes=0;
  globalThis.fetch=win.fetch=async()=>{requests++;throw new Error('unexpected network');};
  const stores=[win.localStorage,win.sessionStorage],methods=stores.map(s=>s.setItem);
  stores.forEach(s=>s.setItem=()=>{writes++;throw new Error('unexpected storage');});
  t.after(()=>{globalThis.fetch=prior;win.fetch=priorWin;stores.forEach((s,i)=>s.setItem=methods[i]);});
  const e=await mount(t);
  await e.click(e.tile('PA2'));await e.click(e.action('next'));await e.click(e.action('reset'));await e.click(e.action('reset'));
  await e.click(e.tile('QA2'));
  assert.equal(requests,0);assert.equal(writes,0);
  assert.equal(win.localStorage.length,0);assert.equal(win.sessionStorage.length,0);
  await e.unmount();
  const again=await mount(t);assert.deepEqual(again.marked(),[]);
  assert.equal(again.progress().getAttribute('aria-valuenow'),'0');
  assert.equal(again.action('next').disabled,true);
});
