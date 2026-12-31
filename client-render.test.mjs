import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';import {MemoryGame} from './game.mjs';import {loadPacks} from './server.mjs';
test('client render contract for player/host/projector; escaped data; reveal only after close (DOM stub, not browser)',()=>{
 const code=fs.readFileSync(new URL('./app.js',import.meta.url),'utf8');const els=new Map();const el=id=>{if(!els.has(id))els.set(id,{innerHTML:'',textContent:'',hidden:false});return els.get(id);};
 const store=new Map();const context=vm.createContext({document:{getElementById:el,querySelectorAll:()=>[],addEventListener:()=>{}},sessionStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)},location:{href:'http://localhost/join',pathname:'/join'},URL,Date,console,setInterval:()=>{},fetch:async()=>{throw Error('Not used');}});
 vm.runInContext(code,context);vm.runInContext("authMode='local'",context);assert.match(el('view').innerHTML,/참가코드/);
 let now=Date.now();const g=new MemoryGame(loadPacks(),{clock:()=>now});let s=g.create('instructor',{packId:'BINGO-DEMO-001',durationSec:60});g.join(s.code,'guest');g.command(s,'instructor',{action:'start',expectedRevision:s.revision});const rid=s.rounds[0].rid;
 const render=(role,state)=>{context.testRole=role;context.testState=state;vm.runInContext('role=testRole;state=testState;render()',context);return el('view').innerHTML;};
 let html=render('player',g.publicState(s,'guest'));assert.match(html,/나의 실천 빙고/);assert.equal((html.match(/data-tile=/g)||[]).length,9);assert.doesNotMatch(html,/관련 행동을 찾았어요/);assert.doesNotMatch(html,/출처: 사용자 제공/);
 g.submit(s,rid,'guest',{type:'select',tileId:'B01',idempotencyKey:'client-render-test'});html=render('player',g.publicState(s,'guest'));assert.match(html,/응답 접수 완료/);
 g.command(s,'instructor',{action:'close',expectedRevision:s.revision});g.command(s,'instructor',{action:'reveal',expectedRevision:s.revision});html=render('player',g.publicState(s,'guest'));assert.match(html,/관련 행동을 찾았어요/);assert.match(html,/완료 ✓/);
 store.set('nsc006:host:token','test-only');const host=g.publicState(s,'instructor');host.joinUrl=undefined;assert.match(render('host',host),/다음 상황/);assert.match(render('projector',host),/다른 의견을 경청하기/);
 context.malicious='<img src=x onerror=alert(1)>';assert.equal(vm.runInContext('esc(malicious)',context),'&lt;img src=x onerror=alert(1)&gt;');
});
