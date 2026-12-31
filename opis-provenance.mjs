/** Metadata-only public-source intake, no fetching, report contents, rights
 * determination, source authentication, review or publishing. Host permission
 * is supplied explicitly by the server; no default host is permitted.
 */
import {GameError} from './game.mjs';

export const OPIS_MANIFEST_MAX_BYTES=128*1024;
const invalid=()=>new GameError('OPIS_MANIFEST_INVALID','공개 출처 메타데이터의 형식·연결 또는 허용 도메인을 확인해 주세요.',400);
const large=()=>new GameError('TOO_LARGE','공개 출처 메타데이터가 너무 큽니다.',413);
const check=(ok)=>{if(!ok)throw invalid();};
const plain=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&[Object.prototype,null].includes(Object.getPrototypeOf(x));
const exact=(x,names)=>plain(x)&&Object.keys(x).length===names.length&&names.every(k=>Object.hasOwn(x,k));
const types=['incident_report','rating_committee','other_public'];
const sensitive=/(?:-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|\b(?:Bearer|Basic)\s+[A-Za-z0-9._=-]{12,}|\b(?:password|secret|token|credential|api[_ -]?key)\s*[:=]\s*\S+|\b(?:010|011|016|017|018|019|02|0[3-6][1-5])[- .]?\d{3,4}[- .]?\d{4}\b)/i;

function copyBounded(input){
  const seen=new WeakSet();let nodes=0,bytes=0;
  function copy(x,depth){
    if(++nodes>10000||depth>10)throw large();
    if(x===null||typeof x==='boolean'||typeof x==='number'){
      if(typeof x==='number')check(Number.isFinite(x));
      bytes+=16;return x;
    }
    if(typeof x==='string'){
      if(x.length>800)throw large();
      bytes+=Buffer.byteLength(x,'utf8')+2;
      if(bytes>OPIS_MANIFEST_MAX_BYTES)throw large();
      check(!sensitive.test(x));
      return x;
    }
    const arr=Array.isArray(x);check((arr||plain(x))&&!seen.has(x));seen.add(x);
    if(arr&&x.length>200)throw large();
    const keys=Reflect.ownKeys(x);
    if(keys.length>201)throw large();
    if(arr)check(keys.length===x.length+1);
    const out=arr?[]:{};
    for(const k of keys){
      if(arr&&k==='length')continue;
      check(typeof k==='string'&&!['__proto__','constructor','prototype'].includes(k)&&k.length<=80);
      if(arr)check(/^\d+$/.test(k)&&String(Number(k))===k&&Number(k)<x.length);
      const d=Object.getOwnPropertyDescriptor(x,k);
      check(d?.enumerable&&Object.hasOwn(d,'value'));
      bytes+=Buffer.byteLength(k,'utf8')+3;if(bytes>OPIS_MANIFEST_MAX_BYTES)throw large();
      out[k]=copy(d.value,depth+1);
    }
    return out;
  }
  const result=copy(input,0);
  if(Buffer.byteLength(JSON.stringify(result),'utf8')>OPIS_MANIFEST_MAX_BYTES)throw large();
  return result;
}

const hostPattern=/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
function normalizeHosts(sourceHosts){
  check(sourceHosts instanceof Set&&sourceHosts.size<=50);
  const set=new Set();
  for(const host of sourceHosts){
    check(typeof host==='string'&&host.length<=253&&host===host.toLowerCase()&&hostPattern.test(host)&&
      !/^(?:localhost\.|.*\.(?:localhost|local|internal|lan|home|test|onion))$/i.test(host)&&!host.includes('xn--'));
    set.add(host);
  }
  return set;
}

// The locator query allowlist is narrow: identifiers of public documents or
// numeric page selection, no credentials, tracking, redirects or arbitrary
// free text. Exact locator spelling must match the round reference.
const locatorKeys=new Set(['id','docId','documentId','eventId','fileId','reportId','page','pageNo']);
function locator(raw,hosts){
  check(typeof raw==='string'&&raw.length<=600&&raw===raw.trim()&&/^https:\/\/[a-z0-9.-]+\//.test(raw)&&
    !/[\\%#\s]/.test(raw));
  let u;try{u=new URL(raw);}catch{throw invalid();}
  const authority=raw.slice('https://'.length).split('/')[0];
  check(u.protocol==='https:'&&authority===u.hostname&&!u.username&&!u.password&&!u.port&&!u.hash&&hosts.has(u.hostname));
  const path=raw.slice('https://'.length+authority.length).split('?')[0];
  check(/^\/(?:[A-Za-z0-9._~-]+\/)*[A-Za-z0-9._~-]+\/?$/.test(path)&&!path.split('/').some(s=>s==='.'||s==='..')&&u.pathname===path);
  const params=[...u.searchParams.entries()];const seen=new Set();
  check(params.length<=4&&(!raw.includes('?')||params.length>0));
  for(const [k,v] of params){
    check(locatorKeys.has(k)&&!seen.has(k)&&/^[A-Za-z0-9_-]{1,48}$/.test(v)&&
      !/secret|token|password|credential|apikey/i.test(v));
    if(k==='page'||k==='pageNo')check(/^[1-9]\d{0,3}$/.test(v));
    seen.add(k);
  }
  // Ensure no parser normalization/ambiguous extra query separators.
  check(!raw.includes('?')||raw.split('?').length===2&&raw.split('?')[1]===params.map(([k,v])=>k+'='+v).join('&'));
  return u.origin+u.pathname.replace(/\/$/,'')+(params.length?'?'+params.sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>k+'='+v).join('&'):'');
}
const sourceId=x=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/.test(x)&&!/(?:token|secret|password|credential|apikey)/i.test(x);
const eventId=x=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(x)&&!/(?:token|secret|password|credential|apikey)/i.test(x);
const title=x=>typeof x==='string'&&x.length>=1&&x.length<=200&&x.trim()===x&&
  /^[\p{L}\p{N} .·,()[\]\-–&:]+$/u.test(x)&&!sensitive.test(x)&&
  !/(?:https?:|\b(?:secret|password|token|credential)\b)/i.test(x);
const iso=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x;
function pageKey(x){
  check(typeof x==='string'&&x.length<=40&&x.trim()===x);
  const m=x.match(/^(?:PDF\s+)?(?:pp?\.\s*)?([1-9]\d{0,3})(?:\s*[-–]\s*([1-9]\d{0,3}))?(?:\s*쪽)?$/i);
  check(m&&(!m[2]||Number(m[2])>=Number(m[1])));
  // Alias formats for the same page span are duplicate locators.
  return m[1]+'-'+(m[2]||m[1]);
}
function docKey(x){return JSON.stringify([x.eventId,x.documentTitle,x.documentType]);}
function guarded(fn){try{return fn();}catch(e){if(e instanceof GameError&&e.code==='TOO_LARGE')throw large();throw invalid();}}

export function validateOpisManifest(manifest,{sourceHosts=new Set()}={}){
  return guarded(()=>{
    const m=copyBounded(manifest),hosts=normalizeHosts(sourceHosts);
    check(exact(m,['schemaVersion','classification','documents'])&&m.schemaVersion===1&&
      m.classification==='unverified-public-source-metadata'&&Array.isArray(m.documents)&&m.documents.length>=1&&m.documents.length<=100);
    const ids=new Set(),docs=new Set(),urls=new Set(),digests=new Set();
    for(const d of m.documents){
      check(exact(d,['sourceId','eventId','documentTitle','documentType','url','pageRefs','sha256','retrievedAt','rightsStatus','reviewStatus'])&&
        sourceId(d.sourceId)&&eventId(d.eventId)&&title(d.documentTitle)&&types.includes(d.documentType)&&
        typeof d.sha256==='string'&&/^[a-f0-9]{64}$/.test(d.sha256)&&!/^0{64}$/.test(d.sha256)&&iso(d.retrievedAt)&&
        d.rightsStatus==='pending'&&d.reviewStatus==='pending'&&Array.isArray(d.pageRefs)&&d.pageRefs.length>=1&&d.pageRefs.length<=50);
      const canonicalURL=locator(d.url,hosts),key=docKey(d);
      check(!ids.has(d.sourceId)&&!docs.has(key)&&!urls.has(canonicalURL)&&!digests.has(d.sha256));
      ids.add(d.sourceId);docs.add(key);urls.add(canonicalURL);digests.add(d.sha256);
      const pages=d.pageRefs.map(pageKey);check(new Set(pages).size===pages.length);
    }
    return m;
  });
}

/** Return matched source IDs only. Repeated references to separate pages of
 * one document may return the same source ID more than once. No assertion
 * that the supplied manifest represents a genuine source or licensed content.
 */
export function matchOpisRoundSources(manifest,refs,{sourceHosts=new Set()}={}){
  return guarded(()=>{
    const m=validateOpisManifest(manifest,{sourceHosts}),hosts=normalizeHosts(sourceHosts),r=copyBounded(refs);
    check(Array.isArray(r)&&r.length>=1&&r.length<=5);
    const seen=new Set();
    return r.map(q=>{
      check(exact(q,['eventId','documentTitle','documentType','url','pageRef'])&&eventId(q.eventId)&&
        title(q.documentTitle)&&types.includes(q.documentType));
      locator(q.url,hosts);pageKey(q.pageRef);
      const key=JSON.stringify([q.eventId,q.documentTitle,q.documentType,q.url,q.pageRef]);check(!seen.has(key));seen.add(key);
      const d=m.documents.find(d=>docKey(d)===docKey(q)&&d.url===q.url&&d.pageRefs.includes(q.pageRef));
      check(d);return d.sourceId;
    });
  });
}
