import {test} from 'node:test';
import assert from 'node:assert/strict';
import jsQR from 'jsqr';
import {PNG} from 'pngjs';
import {encodeJoinQr,QR_MARGIN} from './qr-encoder.mjs';
// Automated check of the QR quiet zone: at least 4 light modules on every side,
// for both the SVG and PNG the server issues. Synthetic join URLs only; this is
// not a physical print/projector/phone-camera scan (that stays not_run).
const urls=['http://127.0.0.1:3000/join?code=123456','https://example.invalid/join?code=987654','https://training.example.invalid/join?code=000001'];
function svgGeometry(svg){
 const n=Number(svg.match(/viewBox="0 0 (\d+) \1"/)?.[1]);assert.ok(n>8,'square integer viewBox');
 const d=svg.match(/stroke="#000000"\s+d="([^"]+)"/)?.[1];assert.ok(d,'dark module path');
 const tokens=d.match(/[A-Za-z]|-?\d+(?:\.\d+)?/g);let x=0,y=0,cmd='',minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;
 for(let i=0;i<tokens.length;){const t=tokens[i];if(/^[A-Za-z]$/.test(t)){cmd=t;i++;continue;}
  if(cmd==='M'){x=+tokens[i++];y=+tokens[i++];cmd='L';}else if(cmd==='m'){x+=+tokens[i++];y+=+tokens[i++];cmd='l';}
  else if(cmd==='h'){const dx=+tokens[i++];const row=Math.floor(y);minX=Math.min(minX,Math.min(x,x+dx));maxX=Math.max(maxX,Math.max(x,x+dx));minY=Math.min(minY,row);maxY=Math.max(maxY,row+1);x+=dx;}
  else throw Error('unexpected path command '+cmd);}
 return {n,minX,maxX,minY,maxY};
}
test('QR quiet zone: every issued SVG keeps >= 4 light modules on all four sides',async()=>{
 assert.equal(QR_MARGIN,4);
 for(const url of urls){
  const svg=(await encodeJoinQr(url,'svg')).body.toString('utf8');const g=svgGeometry(svg);
  assert.ok(g.minX>=4&&g.minY>=4,'left/top quiet zone');assert.ok(g.n-g.maxX>=4&&g.n-g.maxY>=4,'right/bottom quiet zone');
  assert.equal(g.minX,4);assert.equal(g.n-g.maxX,4);assert.equal(g.minY,4);assert.equal(g.n-g.maxY,4); // symbol spans exactly n-8 modules
  assert.ok((g.n-8-17)%4===0,'valid QR version size');
 }
});
test('QR quiet zone: issued PNG keeps >= 4 module widths of white on all sides and decodes to the exact URL',async()=>{
 for(const url of urls){
  const n=svgGeometry((await encodeJoinQr(url,'svg')).body.toString('utf8')).n,modules=n-8;
  const png=PNG.sync.read((await encodeJoinQr(url,'png')).body);
  let minX=png.width,minY=png.height,maxX=-1,maxY=-1;
  for(let y=0;y<png.height;y++)for(let x=0;x<png.width;x++){const i=(y*png.width+x)*4;if(png.data[i]<128){minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);}}
  const mod=(maxX-minX+1)/modules;assert.ok(Math.abs((maxY-minY+1)/modules-mod)<0.01,'square modules');
  for(const [side,px] of [['left',minX],['top',minY],['right',png.width-1-maxX],['bottom',png.height-1-maxY]])assert.ok(px/mod>=4-1e-9,side+' quiet zone '+(px/mod).toFixed(2)+' modules');
  const decoded=jsQR(new Uint8ClampedArray(png.data),png.width,png.height);assert.equal(decoded?.data,url);
 }
});
