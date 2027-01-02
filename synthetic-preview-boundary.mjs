/** Local synthetic fixture boundary for the existing private preview. No runtime
 * deployment switch, Google keys, real IAP identity, persistence or network client. */
import {createSyntheticIapVerifier} from './synthetic-iap-verifier.mjs';
const branded=new WeakSet();
const deny=()=>{throw Error('SYNTHETIC_PREVIEW_DENIED');};
const require=condition=>{if(!condition)deny();};
function fields(input,keys){
 require(input&&typeof input==='object'&&[Object.prototype,null].includes(Object.getPrototypeOf(input))&&Reflect.ownKeys(input).length===keys.length);
 return Object.fromEntries(keys.map(k=>{const d=Object.getOwnPropertyDescriptor(input,k);require(d?.enumerable&&Object.hasOwn(d,'value'));return [k,d.value];}));
}
export function createSyntheticPreviewBoundary(input){
 const c=fields(input,['explicitSyntheticOnly','audience','keys','clock','approvedBindings']);
 require(c.explicitSyntheticOnly===true&&Array.isArray(c.approvedBindings)&&c.approvedBindings.length>=1&&c.approvedBindings.length<=20&&Reflect.ownKeys(c.approvedBindings).length===c.approvedBindings.length+1);
 const bindings=new Set();
 for(let i=0;i<c.approvedBindings.length;i++){const d=Object.getOwnPropertyDescriptor(c.approvedBindings,String(i));require(d?.enumerable&&Object.hasOwn(d,'value')&&typeof d.value==='string'&&/^[a-f0-9]{64}$/.test(d.value)&&!bindings.has(d.value));bindings.add(d.value);}
 const verifier=createSyntheticIapVerifier({fixture:'SYNTHETIC_IAP_ONLY',audience:c.audience,keys:c.keys,clock:c.clock});
 const boundary=Object.freeze({verifyRequest(req,address){
  require(address?.address==='127.0.0.1'&&req.socket.remoteAddress==='127.0.0.1'&&Number.isInteger(address.port));
  const expectedHost='127.0.0.1:'+address.port,expectedOrigin='http://'+expectedHost;
  const headers=req.rawHeaders;require(Array.isArray(headers)&&headers.length<=128&&headers.length%2===0);
  const forwarded=[];let host,origin,authorization;
  for(let i=0;i<headers.length;i+=2){
   const name=headers[i],value=headers[i+1],k=name.toLowerCase();
   require(!k.startsWith('x-forwarded-')&&!['forwarded','cookie','proxy-authorization','x-real-ip'].includes(k));
   if(k==='host'){require(host===undefined);host=value;}
   if(k==='origin'){require(origin===undefined);origin=value;}
   if(k==='authorization'){require(authorization===undefined&&/^Bearer [A-Za-z0-9_-]{43}$/.test(value));authorization=value;continue;}
   forwarded.push(name,value);
  }
  require(host===expectedHost&&(origin===undefined?req.method==='GET':origin===expectedOrigin));
  const verified=verifier.verifyRequest(forwarded);
  require(bindings.has(verified.subjectBinding));
  return verified.subjectBinding;
 }});
 branded.add(boundary);return boundary;
}
export function isSyntheticPreviewBoundary(value){return branded.has(value);}
