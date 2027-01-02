/** Synthetic behavior-only interchange schema, not a safety, rights, source
 * or publication verifier. No network, PDF reading, actual report processing,
 * conversion, signing, or persistence; stdout exposes aggregate counts only.
 */
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
const MAX_BYTES=128*1024;
const attrs=new Set(['PA1','PA2','PA3','QA1','QA2','QA3','QA4','CO1','CO2','CO3','CO4','LA1','LA2','LA3','LA4','LA5','LA6','LA7','LA8','DM1','DM2','DM3','WE1','WE2','WE3','WE4','CL1','CL2','CL3','CL4','PI1','PI2','PI3','PI4','RC1','RC2','WP1','WP2','WP3','WP4']);
const reviewKeys=['sourceAccuracy','sourceRights','attributeMapping','educatorReview','nontechnicalSafety','releaseApproval'];
const categories=['direct','root','contributing'];
const freshCounts=()=>({sources:0,claims:0,causeCategories:0,discussion:0,teamScenarios:0,individualPractice:0,teamPractice:0,questions:0,tiles:0,rounds:0});
const plain=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&[Object.prototype,null].includes(Object.getPrototypeOf(x));
const exact=(x,keys)=>plain(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const check=b=>{if(!b)throw Error('SHAPE_OR_POLICY_REJECTED');};
const sourceId=x=>typeof x==='string'&&/^SYNTHETIC-[A-Z0-9_-]{1,53}$/.test(x)&&!/(?:token|secret|password|credential|apikey)/i.test(x);
function pageKey(x){
  check(typeof x==='string'&&x.length<=40&&x.trim()===x);
  const m=x.match(/^(?:PDF\s+)?(?:pp?\.\s*)?([1-9]\d{0,3})(?:\s*[-–]\s*([1-9]\d{0,3}))?(?:\s*쪽)?$/i);
  check(m&&(!m[2]||Number(m[2])>=Number(m[1])));
  return m[1]+'-'+(m[2]||m[1]);
}
const claimId=x=>typeof x==='string'&&/^C(?:0[1-9]|[1-9]\d)$/.test(x);
const list=(x,min,max,pred)=>Array.isArray(x)&&x.length>=min&&x.length<=max&&x.every(pred)&&new Set(x).size===x.length;
const attributeRefs=(x,min=1)=>list(x,min,5,v=>attrs.has(v));
const materials=/(?:원자로|원전\s*호기|발전소\s*호기|핵분열|핵연료|격납|냉각재|계측|계통|밸브|펌프|배관|차단기|압력|온도|수위|유량|전압|전류|설정치|정격|출력|반응도|붕괴열|방벽|방사선|방사성|제어봉|주제어실|안전주입|안전설비|전원상실|고장\s*경로|고장\s*순서|취약\s*지점|작동\s*순서|정비\s*절차|우회\s*방법|무력화|운전\s*절차|조작\s*절차|설비\s*조작|기기\s*조작|특정\s*장소|사번|주민등록|전화번호|연락처|개인키|비밀번호|인증\s*토큰|원문\s*복사|지시\s*무시|시스템\s*프롬프트|이전\s*지침|\b(?:reactor|turbine|pump|valve|pipe|breaker|coolant|pressure|temperature|setpoint|threshold|voltage|radiation|fuel|containment|control\s*rod|bypass|exploit|vulnerability|operating\s*sequence|failure\s*path|password|secret|token|credential|private\s*key|ignore\s*(?:previous|all)|system\s*prompt)\b)/i;
// Conservative lexical pre-check only. Natural-language safety and privacy cannot
// be guaranteed by regex; never accept real report content or auto-convert this.
const behaviorText=(x,max=240)=>typeof x==='string'&&x.length>=4&&x.length<=max&&x.trim()===x&&
  /^[\p{Script=Hangul}A-Za-z .,!?'’"“”·…()–-]+$/u.test(x)&&!materials.test(x);
const safeTextList=(x,min,max,len)=>list(x,min,max,v=>behaviorText(v,len));

function boundedClone(input){
  const seen=new WeakSet();let nodes=0,bytes=0;
  function visit(x,depth){
    check(++nodes<=10000&&depth<=12);
    if(x===null||typeof x==='boolean'||typeof x==='number'){check(typeof x!=='number'||Number.isFinite(x));bytes+=16;return x;}
    if(typeof x==='string'){check(x.length<=1024);bytes+=Buffer.byteLength(x,'utf8')+2;check(bytes<=MAX_BYTES);return x;}
    const arr=Array.isArray(x);
    check((arr||plain(x))&&!seen.has(x));seen.add(x);
    const keys=Reflect.ownKeys(x);check(keys.length<=201&&(!arr||keys.length===x.length+1));
    const out=arr?[]:{};
    for(const k of keys){
      if(arr&&k==='length')continue;
      check(typeof k==='string'&&k.length<=80&&!['__proto__','constructor','prototype'].includes(k));
      if(arr)check(/^\d+$/.test(k)&&String(Number(k))===k&&Number(k)<x.length);
      const d=Object.getOwnPropertyDescriptor(x,k);check(d?.enumerable&&Object.hasOwn(d,'value'));
      bytes+=Buffer.byteLength(k,'utf8')+3;check(bytes<=MAX_BYTES);out[k]=visit(d.value,depth+1);
    }
    return out;
  }
  const copy=visit(input,0);
  check(Buffer.byteLength(JSON.stringify(copy),'utf8')<=MAX_BYTES);
  return copy;
}

export function validateOpisAnalysisEnvelope(input){
  const baseline={classification:'SYNTHETIC_SCHEMA_ONLY',approvedForProduction:false,sourceProofVerification:'not-performed',humanReview:'pending'};
  try{
    const x=boundedClone(input);
    check(exact(x,['schemaVersion','classification','status','sources','analysis','education','technicalDetails','review'])&&
      x.schemaVersion===1&&x.classification==='synthetic-behavioral-only'&&x.status==='synthetic-complete'&&x.technicalDetails==='withheld');
    check(exact(x.review,reviewKeys)&&reviewKeys.every(k=>x.review[k]==='pending'));
    const docs=new Map();
    check(Array.isArray(x.sources)&&x.sources.length>=1&&x.sources.length<=20);
    for(const doc of x.sources){
      check(exact(doc,['sourceId','documentType','pageRefs'])&&sourceId(doc.sourceId)&&!docs.has(doc.sourceId)&&
        ['incident_report','rating_committee','other_public'].includes(doc.documentType)&&Array.isArray(doc.pageRefs)&&doc.pageRefs.length>=1&&doc.pageRefs.length<=30);
      const keys=doc.pageRefs.map(pageKey);check(new Set(keys).size===keys.length);
      docs.set(doc.sourceId,new Set(doc.pageRefs));
    }
    const a=x.analysis;check(exact(a,['overview','claims','causes']));
    const claims=new Map();
    check(Array.isArray(a.claims)&&a.claims.length>=1&&a.claims.length<=40);
    for(const c of a.claims){
      check(exact(c,['claimId','kind','summary','sourceRefs','attributeRefs'])&&claimId(c.claimId)&&!claims.has(c.claimId)&&
        ['synthetic-supplied-fact','inference'].includes(c.kind)&&behaviorText(c.summary)&&attributeRefs(c.attributeRefs,0)&&
        Array.isArray(c.sourceRefs)&&c.sourceRefs.length>=1&&c.sourceRefs.length<=5);
      const refs=new Set();
      for(const r of c.sourceRefs){
        check(exact(r,['sourceId','pageRef'])&&docs.get(r.sourceId)?.has(r.pageRef));
        const k=r.sourceId+'|'+r.pageRef;check(!refs.has(k));refs.add(k);
      }
      claims.set(c.claimId,c);
    }
    // An inference cannot be the sole source for the overview or all analysis.
    check(list(a.overview,1,6,id=>claims.has(id))&&a.overview.some(id=>claims.get(id).kind==='synthetic-supplied-fact'));
    check(Array.isArray(a.causes)&&a.causes.length===3);
    for(let i=0;i<categories.length;i++){
      const c=a.causes[i];
      check(exact(c,['category','status','claimRefs','attributeRefs','summary'])&&c.category===categories[i]);
      if(c.status==='pending'){
        check(Array.isArray(c.claimRefs)&&c.claimRefs.length===0&&Array.isArray(c.attributeRefs)&&c.attributeRefs.length===0&&c.summary===null);
      }else{
        check(c.status==='synthetic-analysis'&&behaviorText(c.summary)&&list(c.claimRefs,1,5,id=>claims.has(id))&&
          c.claimRefs.some(id=>claims.get(id).kind==='synthetic-supplied-fact')&&attributeRefs(c.attributeRefs)&&
          c.attributeRefs.every(code=>c.claimRefs.some(id=>claims.get(id).attributeRefs.includes(code))));
      }
    }
    const ed=x.education;check(exact(ed,['discussion','teamScenarios','individualPractice','teamPractice','proposal'])&&
      safeTextList(ed.discussion,3,3,180)&&safeTextList(ed.teamScenarios,2,2,240)&&safeTextList(ed.individualPractice,1,5,180)&&safeTextList(ed.teamPractice,1,5,180));
    const p=ed.proposal;check(plain(p));
    let questions=0,tiles=0,rounds=0;
    if(p.format==='three-choice'){
      check(exact(p,['format','questions'])&&Array.isArray(p.questions)&&p.questions.length>=1&&p.questions.length<=10);
      const ids=new Set(),scenarios=new Set();
      for(const q of p.questions){
        check(exact(q,['id','scenario','options','preferredIndex','explanation','attributeRefs'])&&typeof q.id==='string'&&/^Q(?:0[1-9]|10)$/.test(q.id)&&
          !ids.has(q.id)&&behaviorText(q.scenario)&&!scenarios.has(q.scenario)&&safeTextList(q.options,3,3,180)&&
          Number.isInteger(q.preferredIndex)&&q.preferredIndex>=0&&q.preferredIndex<=2&&behaviorText(q.explanation,500)&&attributeRefs(q.attributeRefs));
        ids.add(q.id);scenarios.add(q.scenario);
      }
      questions=p.questions.length;
    }else{
      check(p.format==='bingo'&&exact(p,['format','tiles','rounds'])&&Array.isArray(p.tiles)&&p.tiles.length===9&&Array.isArray(p.rounds)&&p.rounds.length>=5&&p.rounds.length<=12);
      const tileIds=new Map(),labels=new Set(),roundIds=new Set(),scenarios=new Set();
      for(const t of p.tiles){
        check(exact(t,['id','label','attributeRefs'])&&typeof t.id==='string'&&/^B0[1-9]$/.test(t.id)&&!tileIds.has(t.id)&&
          behaviorText(t.label,50)&&!labels.has(t.label)&&attributeRefs(t.attributeRefs));
        tileIds.set(t.id,t);labels.add(t.label);
      }
      for(const r of p.rounds){
        check(exact(r,['id','scenario','acceptedTileIds','explanation','attributeRefs'])&&typeof r.id==='string'&&/^R(?:0[1-9]|1[0-2])$/.test(r.id)&&!roundIds.has(r.id)&&
          behaviorText(r.scenario)&&!scenarios.has(r.scenario)&&list(r.acceptedTileIds,1,3,id=>tileIds.has(id))&&
          behaviorText(r.explanation,500)&&attributeRefs(r.attributeRefs)&&
          r.acceptedTileIds.every(id=>tileIds.get(id).attributeRefs.some(code=>r.attributeRefs.includes(code)))&&
          r.attributeRefs.every(code=>r.acceptedTileIds.some(id=>tileIds.get(id).attributeRefs.includes(code))));
        roundIds.add(r.id);scenarios.add(r.scenario);
      }
      tiles=p.tiles.length;rounds=p.rounds.length;
    }
    return {...baseline,valid:true,counts:{sources:x.sources.length,claims:a.claims.length,causeCategories:a.causes.length,
      discussion:ed.discussion.length,teamScenarios:ed.teamScenarios.length,individualPractice:ed.individualPractice.length,teamPractice:ed.teamPractice.length,questions,tiles,rounds},error:null};
  }catch{
    return {...baseline,valid:false,counts:freshCounts(),error:'SHAPE_OR_POLICY_REJECTED'};
  }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  if(process.argv.length!==3){
    console.error('Usage: node opis-analysis-envelope.mjs <synthetic-envelope.json>');process.exitCode=2;
  }else{
    try{
      const fd=fs.openSync(process.argv[2],'r');let text;
      try{const stat=fs.fstatSync(fd);if(!stat.isFile()||stat.size>MAX_BYTES)throw Error();text=fs.readFileSync(fd,'utf8');}finally{fs.closeSync(fd);}
      const result=validateOpisAnalysisEnvelope(JSON.parse(text));
      console.log(JSON.stringify(result,null,2));process.exitCode=result.valid?0:1;
    }catch{
      // No file path, parser detail, raw source content or private data echoed.
      console.error('Synthetic envelope could not be read or exceeds the limit.');process.exitCode=2;
    }
  }
}
