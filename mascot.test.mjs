import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {buildSync} from 'esbuild';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createServer} from './server.mjs';
const root=path.dirname(fileURLToPath(import.meta.url));
const tmp=fs.mkdtempSync(path.join(root,'.mascot-tests-'));
buildSync({stdin:{contents:"export {BingoMascot} from './client/src/components/BingoMascot'; export {PlayerScreen} from './client/src/components/PlayerScreen'; export {ProjectorScreen} from './client/src/components/ProjectorScreen'; export {HostScreen} from './client/src/components/HostScreen';",resolveDir:root},bundle:true,platform:'node',format:'esm',jsx:'automatic',external:['react','react/jsx-runtime','react-dom'],outfile:path.join(tmp,'components.mjs')});
const {BingoMascot,PlayerScreen,ProjectorScreen,HostScreen}=await import(pathToFileURL(path.join(tmp,'components.mjs')).href);
test.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
const poses=['welcome','explain','thinking','celebrate','reflection','encouraging'];
test('six decorative poses: fixed origins, no alt/role misuse or interactive content',()=>{
 for(const pose of poses){
  const html=renderToStaticMarkup(React.createElement(BingoMascot,{pose}));
  assert.match(html,/aria-hidden="true"/);
  assert.match(html,/alt=""/);
  assert.ok(html.includes('/mascot/'+pose+'.webp'));
  assert.doesNotMatch(html,/<button|<a |tabindex|role="status"|autoplay/i);
 }
});
const state=(phase)=>({sid:'synthetic-mascot',role:'guest',code:'123456',phase,revision:1,serverNow:0,pack:{id:'SAMPLE',title:'가상 팩',version:1,draft:true},settings:{roundCount:5,durationSec:30,manualClose:true},participants:3,round:phase==='LOBBY'?null:{rid:'r',index:1,deadlineAt:null,scenario:'가상 상황',submittedCount:0},me:{name:'가상 교육생',board:Array.from({length:9},(_,i)=>({id:'B0'+(i+1),label:'행동 '+i})),marked:[],lines:[],practice:null,receipt:null}});
const common={previewAvailable:false,previewMode:false,busy:false,remainingSec:null,isLowTime:false};
const html=(C,p)=>renderToStaticMarkup(React.createElement(C,p));
test('existing role screens use phase-only poses; no individual score feedback',()=>{
 const welcome=html(PlayerScreen,{...common,state:null,initialJoinCode:''});
 assert.match(welcome,/data-mascot-pose="welcome"/);
 assert.match(welcome,/id="join"/);assert.doesNotMatch(welcome,/world-props/);
 const open=html(PlayerScreen,{...common,state:state('ROUND_OPEN')});
 assert.match(open,/data-mascot-pose="thinking"/);assert.match(open,/data-round-action-bar="sticky"/);assert.match(open,/data-action="submit"/);
 const submitted=state('ROUND_OPEN');submitted.me.receipt={type:'select',tileId:'B01',receivedAt:0};submitted.me.recognized=true;
 const submittedHtml=html(PlayerScreen,{...common,state:submitted});assert.match(submittedHtml,/data-mascot-pose="thinking"/);assert.doesNotMatch(submittedHtml,/data-mascot-pose="celebrate"/);
 const error=html(PlayerScreen,{...common,state:state('CANCELLED')});assert.match(error,/data-mascot-pose="encouraging"/);
 const finished=state('FINISHED');assert.match(html(PlayerScreen,{...common,state:finished}),/data-mascot-pose="reflection"/);
 assert.match(html(ProjectorScreen,{...common,state:finished}),/data-mascot-pose="celebrate"/);
 assert.match(html(HostScreen,{...common,authMode:'local',authSignedIn:true,state:state('LOBBY'),packList:[],sessionList:[],previewPacks:[]}),/data-mascot-pose="welcome"/);
});
test('same-origin fixed WebP routes, CSP and no traversal',async(t)=>{
 const {server}=createServer({previewDemoMode:true});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
 const origin='http://127.0.0.1:'+server.address().port;
 for(const pose of poses){
  const r=await fetch(origin+'/mascot/'+pose+'.webp');
  assert.equal(r.status,200);assert.equal(r.headers.get('content-type'),'image/webp');assert.equal(r.headers.get('x-content-type-options'),'nosniff');assert.match(r.headers.get('content-security-policy'),/img-src 'self'/);
  const b=Buffer.from(await r.arrayBuffer());assert.equal(b.subarray(0,4).toString(),'RIFF');assert.equal(b.subarray(8,12).toString(),'WEBP');assert.ok(b.length>1000&&b.length<300000);
 }
 const prop=await fetch(origin+'/mascot/world-props.webp');
 assert.equal(prop.status,200);assert.equal(prop.headers.get('content-type'),'image/webp');
 assert.deepEqual(Buffer.from(await prop.arrayBuffer()),fs.readFileSync(path.join(root,'assets/mascot/world-props.webp')));
 assert.equal((await fetch(origin+'/mascot/manifest.json')).status,404);
 assert.equal((await fetch(origin+'/mascot/not-real.webp')).status,404);
 const css=fs.readFileSync(path.join(root,'styles.css'),'utf8');
 assert.match(css,/\.player-round-open \.mascot-scenario>\.bingo-mascot\{display:none\}/);assert.match(css,/pointer-events:none/);
});
