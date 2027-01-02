import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {buildSync} from 'esbuild';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {PNG} from 'pngjs';
import jsQR from 'jsqr';
import QRCode from 'qrcode';
import {encodeJoinQr,QR_MARGIN,QR_WIDTH} from './qr-encoder.mjs';
import {createServer} from './server.mjs';
const root=path.dirname(fileURLToPath(import.meta.url));
const css=fs.readFileSync(path.join(root,'styles.css'),'utf8');
const tmp=fs.mkdtempSync(path.join(root,'.layout-acceptance-'));
buildSync({stdin:{contents:"export {QrJoinCard} from './client/src/components/QrJoinCard'; export {ProjectorScreen} from './client/src/components/ProjectorScreen'; export {PlayerScreen} from './client/src/components/PlayerScreen';",resolveDir:root},bundle:true,platform:'node',format:'esm',jsx:'automatic',external:['react','react/jsx-runtime','react-dom'],outfile:path.join(tmp,'screens.mjs')});
const {QrJoinCard,ProjectorScreen,PlayerScreen}=await import(pathToFileURL(path.join(tmp,'screens.mjs')).href);
test.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
const h=(C,p)=>renderToStaticMarkup(React.createElement(C,p));
const previewProps={previewAvailable:false,previewMode:true,busy:false,remainingSec:null,isLowTime:false,qrUrl:null,qrError:false,qrLoading:false};
test('QR encoder white quiet zone remains ≥4 modules on four sides; PNG decodes; SVG full viewBox',async()=>{
 assert.equal(QR_MARGIN,4);
 const urls=['http://127.0.0.1:3000/join?code=123456','https://'+Array(4).fill('synthetic-test-fixture-'.repeat(2).slice(0,40)).join('.')+'.invalid/join?code=654321'];
 for(const url of urls){
  const count=QRCode.create(url,{errorCorrectionLevel:'M'}).modules.size;
  const png=PNG.sync.read((await encodeJoinQr(url,'png')).body);
  // v0.5.10: whole pixels per module (width >= QR_WIDTH) so the quiet zone is exactly 4 modules, not 3.99.
  const side=count+2*QR_MARGIN,scale=Math.ceil(QR_WIDTH/side);
  assert.equal(png.width,side*scale);assert.equal(png.height,side*scale);assert.ok(png.width>=QR_WIDTH);
  const zone=QR_MARGIN*scale;
  assert.ok(zone>=8);
  let black=0;
  for(let y=0;y<png.height;y++)for(let x=0;x<png.width;x++){
   const i=(y*png.width+x)*4;
   if(x<zone||y<zone||x>=png.width-zone||y>=png.height-zone)assert.deepEqual([...png.data.subarray(i,i+4)],[255,255,255,255]);
   else if(png.data[i]===0)black++;
  }
  assert.ok(black>100);
  assert.equal(jsQR(new Uint8ClampedArray(png.data),png.width,png.height)?.data,url);
  const svg=(await encodeJoinQr(url,'svg')).body.toString();
  assert.match(svg,new RegExp('viewBox="0 0 '+(count+8)+' '+(count+8)+'"'));
  assert.match(svg,/stroke="#000000"/i);
  assert.match(svg,/fill="#ffffff"/i);
 }
});
test('QR card full image and no decorative children; preview has text badge instead of pseudo-code or image',()=>{
 const actual=h(QrJoinCard,{state:{previewOnly:false,code:'123456',joinUrl:'http://127.0.0.1:3000/join?code=123456'},qrUrl:'blob:fixture',qrError:false,qrLoading:false});
 assert.match(actual,/data-qr-quiet-zone="4-modules"/);assert.match(actual,/class="qr actual"[^>]*><img[^>]+alt="참가용 QR 코드"[^>]+width="240"[^>]+height="240"/);
 assert.doesNotMatch(actual,/data-mascot-pose|qr-grid/);
 const preview=h(QrJoinCard,{state:{previewOnly:true,participants:6},qrUrl:'blob:ignored',qrError:false,qrLoading:false});
 assert.match(preview,/qr-demo-label[^>]*>DEMO/);assert.doesNotMatch(preview,/<img|blob:|qr-grid|data-qr-quiet-zone/);
});
test('actual loopback preview has no QR issuance; projector SSR uses visible demo badge, mascot separate; no private data',async(t)=>{
 let qrInvoked=0;
 const {server}=createServer({previewDemoMode:true,dataFile:null,qrEncoder:async()=>{qrInvoked++;throw Error('must not call');}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
 const origin='http://127.0.0.1:'+server.address().port;
 const r=await fetch(origin+'/api/v1/preview/start',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({roundCount:5,manualClose:true})});
 assert.equal(r.status,201);const s=await r.json();
 assert.equal(s.realParticipantsAllowed,false);assert.equal(s.hostState.code,'DEMO00');assert.equal(s.hostState.joinUrl,undefined);
 const projection=h(ProjectorScreen,{...previewProps,state:s.hostState});
 assert.match(projection,/qr-demo-label/);assert.match(projection,/data-mascot-pose="welcome"/);
 assert.doesNotMatch(projection,/alt="참가용 QR 코드"|data-qr-quiet-zone/);
 const denied=await fetch(origin+'/api/v1/preview/sessions/'+s.hostState.sid+'/qr',{headers:{Authorization:'Bearer '+s.token}});
 assert.notEqual(denied.status,200);assert.equal(qrInvoked,0);
 const logout=await fetch(origin+'/api/v1/preview/logout',{method:'POST',headers:{Authorization:'Bearer '+s.token,'Content-Type':'application/json'},body:'{}'});
 assert.equal(logout.status,200);
});
test('responsive style contracts: legible selection text, no clipping, sticky dock targets, projector type scales',()=>{
 assert.match(css,/\.player-action-dock \.dock-selection\{white-space:normal;overflow:visible;text-overflow:clip;/);
 assert.match(css,/\.player-action-dock \.actions button\{[^}]*min-height:46px/);
 assert.match(css,/\.qr\.actual img\{[\s\S]*?object-fit:contain;[\s\S]*?border-radius:0;/);
 assert.match(css,/\.projector \.qr\.actual\{width:min\(100%,320px\)/);
 assert.match(css,/\.projector \.code\{font-size:clamp\(30px,5vw,56px\)/);
 assert.match(css,/\.projector h1\{font-size:clamp\(40px,4.5vw,60px\)/);
 assert.match(css,/\.board \.tile\{font-size:13.5px;line-height:1.35;min-height:86px/);
 assert.match(css,/\.player-round-open \.mascot-scenario>\.bingo-mascot\{display:none\}/);
 // CSS contract only; viewport geometry, contrast at distance and camera scanning
 // still require the actual physical pilot.
});
