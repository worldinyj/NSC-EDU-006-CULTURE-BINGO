/** Happy DOM + actual React components, and real local HTTP private-preview
 * lifecycle. No physical browser/screenreader or production assertions. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import esbuild from 'esbuild';
import {Window} from 'happy-dom';
import React,{act} from 'react';
import {createServer} from './server.mjs';
const project=path.dirname(fileURLToPath(import.meta.url));
const win=new Window({url:'http://127.0.0.1:3000/join',width:375,height:667});
for(const key of ['window','document','HTMLElement','HTMLInputElement','HTMLSelectElement','HTMLButtonElement','HTMLFormElement','Node','Event','InputEvent','MouseEvent','KeyboardEvent'])
  globalThis[key]=key==='window'?win:win[key];
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const {createRoot}=await import('react-dom/client');
const dir=fs.mkdtempSync(path.join(project,'.learning-guide-ui-'));
let App,HostScreen,PlayerScreen,ProjectorScreen,createTransport;
try{
  const p=path.join(dir,'components.mjs');
  esbuild.buildSync({stdin:{contents:"export {App} from './client/src/App'; export {HostScreen} from './client/src/components/HostScreen'; export {PlayerScreen} from './client/src/components/PlayerScreen'; export {ProjectorScreen} from './client/src/components/ProjectorScreen'; export {createTransport} from './client/src/api/transport';",resolveDir:project,sourcefile:'entry.mjs'},bundle:true,platform:'node',format:'esm',jsx:'automatic',outfile:p,external:['react','react-dom','react/jsx-runtime','/client/firebase-auth.js']});
  ({App,HostScreen,PlayerScreen,ProjectorScreen,createTransport}=await import(pathToFileURL(p).href));
}catch(e){fs.rmSync(dir,{recursive:true,force:true});win.close();throw e;}
test.after(()=>{win.close();fs.rmSync(dir,{recursive:true,force:true});});
const h=React.createElement,noop=()=>{},asyncNoop=async()=>{};
async function mount(t,node){
 const container=document.createElement('main');document.body.append(container);
 const root=createRoot(container);
 const render=async n=>{await act(async()=>root.render(n));};
 t.after(async()=>{await act(async()=>root.unmount());container.remove();});
 await render(node);return {container,render};
}
const board=Array.from({length:9},(_,i)=>({id:'B0'+(i+1),label:'가상 행동 '+(i+1)}));
const uniqueExplanation='합성 공개 결과 전용 문구';
const reveal={accepted:[{id:'B01',label:'가상 행동 1',principleRefs:['PA'],attributeRefs:['PA2'],sourceRef:'가상 참고'}],
 explanation:uniqueExplanation,sourceRefs:['PA2'],aggregate:{submitted:1,privacySuppressed:true},bingoParticipants:null};
function state(role,phase,{preview=false,includeReveal=true}={}){
 const guest=role==='player';
 return {sid:'synthetic-guide-state',role:guest?'guest':'host',code:preview?'DEMO00':'123456',phase,revision:1,serverNow:Date.now(),
  pack:{id:'SYN-GUIDE',title:'가상 참여 안내 팩',version:1,draft:true},settings:{roundCount:5,durationSec:30,manualClose:false},participants:1,
  round:phase==='LOBBY'?null:{rid:'round-guide',index:1,deadlineAt:Date.now()+30000,scenario:'가상 회의 상황',submittedCount:1,...includeReveal?{reveal}:{}},
  ...(guest?{me:{name:'가상 참가자',board,marked:[],lines:[],practice:null,receipt:null}}:{}),
  ...(phase==='FINISHED'?{practiceCollection:'closed',...(guest?{}:{practiceSummary:{kind:'withheld'}})}:{}),
  ...(preview?{previewOnly:true,realParticipantsAllowed:false}:{}),
 };
}
const shared={previewAvailable:true,previewMode:false,busy:false,remainingSec:25,isLowTime:false,qrUrl:null,qrError:false,qrLoading:false,onStartPreview:asyncNoop,onSwitchRole:noop};
const picker={
 player:(s,preview=false)=>h(PlayerScreen,{...shared,previewMode:preview,state:s,initialJoinCode:'',chosenTileId:null,pendingSubmission:null,onJoinSession:asyncNoop,onResetPreview:noop,onLeaveSession:asyncNoop,onSelectTile:noop,onSubmitSelection:asyncNoop,onSubmitPass:asyncNoop,onChoosePractice:asyncNoop}),
 host:(s,preview=false)=>h(HostScreen,{...shared,previewMode:preview,state:s,authMode:'local',authSignedIn:!preview,packList:[],sessionList:[],previewPacks:[],confirmCancel:false,onResetPreview:noop,onCreatePreviewSession:asyncNoop,onSimulatePreviewBots:asyncNoop,onHostLoginLocal:asyncNoop,onHostLoginEmulator:asyncNoop,onHostLogout:asyncNoop,onCreateSession:asyncNoop,onResumeSession:asyncNoop,onLeaveSession:asyncNoop,onSendCommand:asyncNoop}),
 projector:(s,preview=false)=>h(ProjectorScreen,{...shared,previewMode:preview,state:s}),
};
const guide=c=>c.querySelector('[data-learning-guide]');
test('lobby of each role displays one fixed noncompetitive 9-tile guide, pass and real-procedure priority; no answer data or inputs',async t=>{
 const {container,render}=await mount(t,picker.player(state('player','LOBBY')));
 for(const role of Object.keys(picker)){
   await render(picker[role](state(role,'LOBBY')));
   const g=guide(container);assert.ok(g);assert.equal(g.dataset.learningGuide,'lobby');
   assert.equal(container.querySelectorAll('[data-learning-guide]').length,1);
   assert.match(g.textContent,/9칸은 일부 안전문화 원칙·속성을 연습/);
   assert.match(g.textContent,/개인 평가가 아닙니다/);assert.match(g.textContent,/패스/);
   assert.match(g.textContent,/승인된 절차와 기준이 항상 우선/);
   assert.match(g.textContent,/해설 공개 후/);assert.equal(g.querySelectorAll('input,textarea,button,form').length,0);
   assert.doesNotMatch(container.textContent,new RegExp(uniqueExplanation));
   assert.equal(g.getAttribute('aria-live'),null);
 }
});

test('open/closed phases suppress learning guide and answer even if malformed state includes reveal; sticky controls unchanged',async t=>{
 const {container,render}=await mount(t,picker.player(state('player','ROUND_OPEN')));
 for(const role of Object.keys(picker))for(const phase of ['ROUND_OPEN','ROUND_CLOSED']){
   await render(picker[role](state(role,phase)));
   assert.equal(guide(container),null);
   assert.doesNotMatch(container.textContent,new RegExp(uniqueExplanation));
   assert.doesNotMatch(container.textContent,/다른 합리적(인)? 행동은/);
   if(role==='player'){
     assert.equal(container.querySelectorAll('[data-tile]').length,9);
     assert.equal(container.querySelectorAll('[data-action="submit"]').length,1);
     assert.equal(container.querySelectorAll('[data-action="pass"]').length,1);
     assert.equal(Boolean(container.querySelector('[data-round-action-bar="sticky"]')),phase==='ROUND_OPEN');
     assert.equal(container.querySelector('[data-action="pass"]').disabled,phase==='ROUND_CLOSED');
   }
 }
});

test('revealed phase needs actual public reveal and prompts are role-appropriate, no extra live region/input or identity leak',async t=>{
 const {container,render}=await mount(t,picker.host(state('host','ROUND_REVEALED')));
 for(const role of Object.keys(picker)){
   await render(picker[role](state(role,'ROUND_REVEALED',{includeReveal:false})));
   assert.equal(guide(container),null);
   await render(picker[role](state(role,'ROUND_REVEALED')));
   const g=guide(container);
   assert.equal(g.dataset.learningGuide,'reveal');assert.match(container.textContent,new RegExp(uniqueExplanation));
   assert.match(g.textContent,/왜 관련 있는 행동일까요/);assert.match(g.textContent,/다른 합리적/);assert.match(g.textContent,/다음 업무에서 기억할 습관/);
   assert.doesNotMatch(g.textContent,new RegExp(uniqueExplanation+'|가상 참가자|PA2|가상 행동 1'));
   assert.equal(g.querySelectorAll('input,textarea,button,form').length,0);assert.equal(g.getAttribute('aria-live'),null);
   if(role==='host')assert.match(g.textContent,/원하는 분만/);
   if(role==='player')assert.match(g.textContent,/마음속으로 생각해도 충분/);
   if(role==='projector')assert.equal(g.children.length,2);
 }
});

test('null/cancelled/finished states have no duplicative guide and existing private debrief remains',async t=>{
 const {container,render}=await mount(t,picker.player(null));
 for(const role of Object.keys(picker)){
   await render(picker[role](null));assert.equal(guide(container),null);
   await render(picker[role](state(role,'CANCELLED')));assert.equal(guide(container),null);
   await render(picker[role](state(role,'FINISHED')));assert.equal(guide(container),null);
   if(role==='player')assert.equal(container.querySelectorAll('[data-practice]').length,9);
   else assert.match(container.textContent,/개인 선택 보호를 위해 분포를 공개하지 않습니다/);
 }
});

test('actual private-preview App lifecycle: guide switches correctly across all roles and reveal; no QR or new guide API',async t=>{
 const {server}=createServer({hostKey:'synthetic-learning-guide-key',previewDemoMode:true});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
 const base='http://127.0.0.1:'+server.address().port,requests=[];
 const transport=createTransport({fetchImpl:(route,init)=>{requests.push({route,method:init?.method??'GET'});return fetch(base+route,init);}});
 win.sessionStorage.clear();
 const {container}=await mount(t,h(App,{initialRole:'player',pollIntervalMs:0,transport,storage:win.sessionStorage}));
 const wait=async predicate=>{
   for(let i=0;i<100;i++){
     if(predicate())return;
     await act(async()=>{await new Promise(r=>setTimeout(r,10));});
   }
   assert.fail('Expected private preview state not reached');
 };
 const click=async selector=>{await wait(()=>container.querySelector(selector));await act(async()=>container.querySelector(selector).click());};
 await click('[data-action="preview-start"]');
 await wait(()=>guide(container)?.dataset.learningGuide==='lobby');
 assert.match(container.textContent,/DEMO00/);assert.match(guide(container).textContent,/안내하고/);
 await click('[data-role="player"]');await wait(()=>guide(container)?.dataset.learningGuide==='lobby'&&/패스하세요/.test(guide(container).textContent));
 await click('[data-role="projector"]');await wait(()=>container.querySelector('.projector [data-learning-guide="lobby"]'));
 assert.match(container.textContent,/실제 참여자 수집 불가/);
 await click('[data-role="host"]');await click('[data-command="start"]');
 await wait(()=>container.querySelector('[data-command="close"]'));assert.equal(guide(container),null);
 await click('[data-role="player"]');await wait(()=>container.querySelector('[data-round-action-bar="sticky"]'));
 assert.equal(guide(container),null);await click('[data-action="pass"]');await wait(()=>/응답 접수 완료/.test(container.textContent));
 await click('[data-role="host"]');await click('[data-command="close"]');
 await wait(()=>container.querySelector('[data-command="reveal"]'));assert.equal(guide(container),null);
 await click('[data-command="reveal"]');await wait(()=>guide(container)?.dataset.learningGuide==='reveal');
 await click('[data-role="player"]');await wait(()=>/마음속으로 생각해도 충분/.test(guide(container)?.textContent??''));
 await click('[data-role="projector"]');await wait(()=>container.querySelector('.projector [data-learning-guide="reveal"]'));
 assert.equal(guide(container).children.length,2);
 await click('[data-role="host"]');await click('[data-command="finish"]');
 await wait(()=>container.querySelector('[data-practice-collection="open"]'));assert.equal(guide(container),null);
 await click('[data-role="projector"]');await wait(()=>container.querySelector('.projector [data-practice-collection="open"]'));assert.equal(guide(container),null);
 assert.ok(requests.every(r=>!r.route.includes('/qr')&&!r.route.includes('learning-guide')));
 assert.ok(requests.every(r=>r.route==='/api/v1/runtime'||r.route.startsWith('/api/v1/preview/')));
});

test('guide styling stays in normal flow, wraps on narrow viewports, and uses existing contrasting text palette',async t=>{
 const css=fs.readFileSync(path.join(project,'styles.css'),'utf8');
 const style=win.document.createElement('style');style.textContent=css;win.document.head.append(style);t.after(()=>style.remove());
 const {container,render}=await mount(t,picker.player(state('player','LOBBY')));
 const g=guide(container),computed=win.getComputedStyle(g);
 assert.equal(parseFloat(computed.minWidth),0);assert.equal(computed.overflowWrap,'anywhere');
 assert.notEqual(computed.position,'fixed');assert.notEqual(computed.position,'sticky');
 await render(picker.projector(state('projector','ROUND_REVEALED')));
 assert.equal(guide(container).closest('.projector')!==null,true);
 assert.match(css,/\.projector\s+\.learning-guide\s+\.muted\s*\{\s*font-size:\s*clamp\(14px, 1\.7vw, 20px\);\s*line-height:\s*1\.4;/);
 function color(name){const match=css.match(new RegExp('--'+name+':\\s*(#[0-9a-f]{6})','i'));assert.ok(match);return match[1];}
 function luminance(hex){
   const channels=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255).map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4);
   return channels[0]*0.2126+channels[1]*0.7152+channels[2]*0.0722;
 }
 function contrast(a,b){const l=[luminance(a),luminance(b)].sort((x,y)=>y-x);return(l[0]+0.05)/(l[1]+0.05);}
 assert.ok(contrast(color('sub'),color('white'))>=4.5);
 assert.ok(contrast(color('projector-sub'),color('projector'))>=4.5);
});
