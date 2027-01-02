import {createPublicKey,verify,createHash} from 'node:crypto';

const FAIL='SYNTHETIC_IAP_REJECTED';
const bad=()=>{throw Object.assign(new Error(FAIL),{code:FAIL});};
const check=x=>{if(!x)bad();};
const fields=(o,keys)=>{
  check(o&&typeof o==='object'&&!Array.isArray(o)&&[Object.prototype,null].includes(Object.getPrototypeOf(o))&&Reflect.ownKeys(o).length===keys.length);
  return Object.fromEntries(keys.map(k=>{const d=Object.getOwnPropertyDescriptor(o,k);check(d?.enumerable&&Object.hasOwn(d,'value'));return [k,d.value];}));
};
const array=(a,max)=>{check(Array.isArray(a)&&a.length<=max&&Reflect.ownKeys(a).length===a.length+1);return Array.from({length:a.length},(_,i)=>{const d=Object.getOwnPropertyDescriptor(a,String(i));check(d?.enumerable&&Object.hasOwn(d,'value'));return d.value;});};
const seconds=n=>Number.isSafeInteger(n)&&n>=0;
const kidOK=x=>typeof x==='string'&&/^synthetic-[A-Za-z0-9_-]{1,40}$/.test(x);
const ISSUER='https://cloud.google.com/iap';
const MAX_AGE=600;

function segment(s,max){
  check(typeof s==='string'&&s.length>0&&s.length<=max&&/^[A-Za-z0-9_-]+$/.test(s));
  const b=Buffer.from(s,'base64url');check(b.toString('base64url')===s);return b;
}
function json(s,max){
  const b=segment(s,max),raw=new TextDecoder('utf-8',{fatal:true}).decode(b),x=JSON.parse(raw);
  // Synthetic-only, compact JSON round trip: intentionally reject duplicate
  // keys, whitespace, escape aliases and ambiguous numeric spellings.
  check(JSON.stringify(x)===raw);
  return x;
}
function extract(rawHeaders){
  const a=array(rawHeaders,128);
  check(a.length%2===0);
  let token;
  for(let i=0;i<a.length;i+=2){
    const [name,value]=[a[i],a[i+1]];
    check(typeof name==='string'&&/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name)&&typeof value==='string'&&value.length<=8192&&!/[\u0000-\u001f\u007f]/.test(value));
    const k=name.toLowerCase();
    // Prototype input must not carry unsigned identity, alternate auth or
    // duplicate assertion. Real IAP boundary needs explicit safe handling.
    check(!k.startsWith('x-goog-authenticated-user-')&&!['authorization','x-serverless-authorization','x-forwarded-user','x-forwarded-email','x-user-id','x-user-email'].includes(k));
    if(k==='x-goog-iap-jwt-assertion'){check(token===undefined&&value===value.trim()&&!value.includes(','));token=value;}
  }
  check(typeof token==='string');return token;
}
export function createSyntheticIapVerifier(options){
  try{
    const o=fields(options,['fixture','audience','keys','clock']);
    check(o.fixture==='SYNTHETIC_IAP_ONLY'&&typeof o.clock==='function'&&typeof o.audience==='string'&&/^\/projects\/[1-9]\d{5,15}\/locations\/asia-northeast3\/services\/synthetic-[a-z0-9-]{1,48}$/.test(o.audience));
    const keys=new Map();
    for(const raw of array(o.keys,10)){
      const k=fields(raw,['kid','publicKeyPem']);
      check(kidOK(k.kid)&&!keys.has(k.kid)&&typeof k.publicKeyPem==='string'&&k.publicKeyPem.length<=2048&&/^-----BEGIN PUBLIC KEY-----\r?\n[A-Za-z0-9+/=\r\n]+-----END PUBLIC KEY-----\s*$/.test(k.publicKeyPem));
      const key=createPublicKey(k.publicKeyPem);
      check(key.asymmetricKeyType==='ec'&&key.asymmetricKeyDetails.namedCurve==='prime256v1');
      keys.set(k.kid,key);
    }
    check(keys.size>0);
    return Object.freeze({verifyRequest(rawHeaders){
      try{
        const token=extract(rawHeaders);
        const p=token.split('.');check(p.length===3);
        const h=fields(json(p[0],1024),['alg','kid','typ']);
        check(h.alg==='ES256'&&h.typ==='JWT'&&kidOK(h.kid)&&keys.has(h.kid));
        const c=fields(json(p[1],4096),['iss','aud','sub','iat','exp']);
        check(c.iss===ISSUER&&c.aud===o.audience&&typeof c.sub==='string'&&/^synthetic-sub-[A-Za-z0-9_-]{1,64}$/.test(c.sub));
        const nowMs=o.clock();check(seconds(nowMs)&&seconds(c.iat)&&seconds(c.exp)&&Number.isSafeInteger(c.exp*1000)&&c.iat*1000<=nowMs&&nowMs<c.exp*1000&&c.exp>c.iat&&c.exp-c.iat<=MAX_AGE);
        const sig=segment(p[2],128);check(sig.length===64);
        check(verify('sha256',Buffer.from(p[0]+'.'+p[1],'ascii'),{key:keys.get(h.kid),dsaEncoding:'ieee-p1363'},sig));
        return Object.freeze({mode:'synthetic-iap-verified',subjectBinding:createHash('sha256').update(JSON.stringify([ISSUER,o.audience,c.sub])).digest('hex'),expiresAt:c.exp*1000,approvedForProduction:false,releaseExecuted:false});
      }catch{bad();}
    }});
  }catch{bad();}
}
