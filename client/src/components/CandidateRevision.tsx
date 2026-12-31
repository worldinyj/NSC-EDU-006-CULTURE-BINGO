import { useEffect,useId,useRef,useState,type ChangeEvent } from 'react';
import type { ClientTransport } from '../api/transport';

export interface CandidateRevisionProps {
  transport: ClientTransport;
  getToken: () => Promise<string | null>;
}
const LIMIT=512*1024;
const FILENAME='nsc-edu-006-candidate-draft.json';
const object=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&[Object.prototype,null].includes(Object.getPrototypeOf(v));
const exact=(v:unknown,keys:string[]):v is Record<string,unknown>=>object(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const packId=(v:unknown):v is string=>typeof v==='string'&&/^[A-Z0-9-]{3,64}$/.test(v);
const version=(v:unknown):v is number=>Number.isSafeInteger(v)&&Number(v)>0;
const roundId=(v:unknown):v is string=>typeof v==='string'&&/^R[0-9]{2}$/.test(v);
const special=/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|\bBearer\s+[A-Za-z0-9._-]+|[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|[?&](?:token|secret|password|signature|api[-_]?key|credential)=|\b(?:password|passwd|secret|api[-_]?key|access[-_]?token)\s*[:=]/i;
const sensitiveExtra=/(?:-----BEGIN [A-Z0-9 ]*SECRET KEY-----|\bBasic\s+[A-Za-z0-9._=-]{12,}|\b(?:010|011|016|017|018|019|02|0[3-6][1-5])[- .]?\d{3,4}[- .]?\d{4}\b|\b\+82[- .]?\d{1,2}[- .]?\d{3,4}[- .]?\d{4}\b|\b\d{6}[- ]?[1-4]\d{6}\b)/i;
const operational=/(?:https?:\/\/|\b(?:ssh|sudo|curl|powershell)\s+\S+|\b\d+(?:\.\d+)?\s*(?:MPa|kPa|psi|rpm|MWt|MWe|kV|bar|°C|℃|mSv|Gy)\b|(?:밸브|제어봉|차단기|펌프|안전주입|인터록|보호계통)[^.!?\n]{0,36}(?:수동으로\s*(?:열|닫|기동|정지|해제|차단)|우회|강제\s*해제|설정값\s*변경))/i;
const privateKey=/^(?:proto|prototype|constructor|privatekey|privatekeypem|password|passwd|secret|token|apikey|authorization|credentials?|sessiontoken|accesstoken|refreshtoken|studentnames?|studentids?|learner|learnername|learnerid|employeeid|participantid|participantname|revieweremail|studentemail|email|phone|screenshots?|rawchoices|rawresponse)$/;
const safeText=(v:unknown,max:number):v is string=>typeof v==='string'&&v.length>0&&v.length<=max&&v.trim()===v&&!special.test(v)&&!sensitiveExtra.test(v)&&!operational.test(v)&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]|<\s*\/?\s*[a-z!]/i.test(v);
const size=(v:string)=>new TextEncoder().encode(v).byteLength;
type DraftPack=Record<string,unknown>&{packId:string;version:number;status:'draft';review:null;rounds:Record<string,unknown>[]};
type Archive={bundle:{framework:unknown;behaviors:unknown;packs:DraftPack[]};evidence:[];events:[];trust:[]};
type Edits={title:string;roundId:string;scenario:string;explanation:string};
function safeTree(value:unknown):boolean{
  let nodes=0;
  const stack=[{v:value,d:0}];
  while(stack.length){
    const {v,d}=stack.pop()!;
    if(++nodes>50000||d>16)return false;
    if(typeof v==='number'&&!Number.isFinite(v))return false;
    if(typeof v==='string'&&(v.length>8192||special.test(v)||sensitiveExtra.test(v)))return false;
    if(Array.isArray(v)){
      if(v.length>5000)return false;
      for(const child of v)stack.push({v:child,d:d+1});
    }else if(object(v)){
      for(const [k,child] of Object.entries(v)){
        if(k.length>128||privateKey.test(k.toLowerCase().replace(/[^a-z0-9]/g,'')))return false;
        stack.push({v:child,d:d+1});
      }
    }else if(v!==null&&!['number','string','boolean'].includes(typeof v))return false;
  }
  return true;
}
function safeArchive(v:unknown):v is Archive{
  if(!exact(v,['bundle','evidence','events','trust'])||!exact(v.bundle,['framework','behaviors','packs'])||
    !object(v.bundle.framework)||!object(v.bundle.behaviors)||!Array.isArray(v.bundle.packs)||v.bundle.packs.length<1||v.bundle.packs.length>500||
    ![v.evidence,v.events,v.trust].every(a=>Array.isArray(a)&&a.length===0)||!safeTree(v))return false;
  const seen=new Set<string>();
  for(const p of v.bundle.packs){
    if(!object(p)||!packId(p.packId)||!version(p.version)||p.status!=='draft'||p.review!==null||p.sourceType!=='user_guidelines_fictional_example'||
        !Array.isArray(p.rounds)||!p.rounds.every(r=>object(r)&&roundId(r.id)&&r.scenarioType==='fictional'&&r.reviewStatus==='draft'&&!Object.hasOwn(r,'opisSources'))||
        !Array.isArray(p.tiles)||!p.tiles.every(t=>object(t)&&t.reviewStatus==='draft')||
        seen.has(p.packId+'@'+p.version))return false;
    seen.add(p.packId+'@'+p.version);
  }
  return size(JSON.stringify(v))<=LIMIT;
}
// Canonical JSON equivalent for already-safe parsed plain data; used to ensure
// server cannot add unrelated archive material to the downloaded candidate.
function canonical(v:unknown):string{
  if(Array.isArray(v))return '['+v.map(canonical).join(',')+']';
  if(object(v))return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';
  return JSON.stringify(v);
}
function nextArchive(archive:Archive,id:string,n:number,edits:Edits):{archive:Archive;pack:DraftPack}|null{
  const history=archive.bundle.packs.filter(p=>p.packId===id);
  const previous=history.find(p=>p.version===n);
  if(!previous||n!==Math.max(...history.map(p=>p.version))||!Number.isSafeInteger(n+1))return null;
  const pack=structuredClone(previous);
  const round=pack.rounds.find(r=>r.id===edits.roundId);
  if(!round||[previous.title,round.scenario,round.explanation].every((v,i)=>typeof v==='string'&&v.trim()===[edits.title,edits.scenario,edits.explanation][i]))return null;
  pack.title=edits.title;pack.version=n+1;round.scenario=edits.scenario;round.explanation=edits.explanation;
  const next=structuredClone(archive);next.bundle.packs.push(pack);
  return {archive:next,pack};
}
async function validResponse(v:unknown,expected:{archive:Archive;pack:DraftPack}){
  if(!exact(v,['mode','approvedForProduction','releaseExecuted','packId','version','hash','archive'])||
    v.mode!=='development-draft-export'||v.approvedForProduction!==false||v.releaseExecuted!==false||
    v.packId!==expected.pack.packId||v.version!==expected.pack.version||typeof v.hash!=='string'||!/^[a-f0-9]{64}$/.test(v.hash)||
    !safeArchive(v.archive)||size(JSON.stringify(v))>LIMIT||canonical(v.archive)!==canonical(expected.archive))return null;
  const bytes=new TextEncoder().encode(canonical({schema:'nsc006-review-v1',framework:v.archive.bundle.framework,
    behaviors:v.archive.bundle.behaviors,pack:expected.pack}));
  const digest=Array.from(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
  if(digest!==v.hash)return null;
  return {packId:expected.pack.packId,version:expected.pack.version,hash:digest,json:JSON.stringify(v.archive)};
}
const EMPTY={packId:'',expectedVersion:'',title:'',roundId:'',scenario:'',explanation:''};
const FAILURE='준비에 실패했습니다. 공개·가상 자료 형식, 최신 판본 및 개발용 서버 상태를 확인해 주세요.';
export function CandidateRevision({transport,getToken}:CandidateRevisionProps){
  const uid=useId(),fileRef=useRef<HTMLInputElement>(null),selected=useRef<File|null>(null);
  const pending=useRef<AbortController|null>(null),sequence=useRef(0);
  const [ready,setReady]=useState(false),[ack,setAck]=useState(false),[busy,setBusy]=useState(false);
  const [form,setForm]=useState(EMPTY),[result,setResult]=useState<Awaited<ReturnType<typeof validResponse>>>(null);
  const [status,setStatus]=useState('미서명 가상 후보 자료를 선택해 새 초안을 준비할 수 있습니다.');
  const [error,setError]=useState(false);
  function stop(){sequence.current++;pending.current?.abort();pending.current=null;}
  function clear(){
    stop();selected.current=null;if(fileRef.current)fileRef.current.value='';
    setReady(false);setAck(false);setBusy(false);setForm(EMPTY);setResult(null);setError(false);
    setStatus('파일과 결과를 화면에서 지웠습니다.');
  }
  useEffect(()=>{clear();return stop;},[transport,getToken]);
  function choose(e:ChangeEvent<HTMLInputElement>){
    stop();setBusy(false);setAck(false);setResult(null);setError(false);
    selected.current=null;setReady(false);
    const f=e.currentTarget.files?.[0];
    if(!f){setStatus('파일이 선택되지 않았습니다.');return;}
    if(f.size<=0||f.size>LIMIT){e.currentTarget.value='';setError(true);setStatus('JSON 파일은 1바이트 이상 512 KiB 이하여야 합니다.');return;}
    selected.current=f;setReady(true);setStatus('파일이 선택되었습니다. 아직 파일을 읽거나 전송하지 않았습니다.');
  }
  const edits={title:form.title.trim(),roundId:form.roundId.trim(),scenario:form.scenario.trim(),explanation:form.explanation.trim()};
  const expectedVersion=Number(form.expectedVersion);
  const validFields=packId(form.packId)&&/^[1-9][0-9]*$/.test(form.expectedVersion)&&version(expectedVersion)&&Number.isSafeInteger(expectedVersion+1)&&
    safeText(edits.title,100)&&roundId(edits.roundId)&&safeText(edits.scenario,240)&&safeText(edits.explanation,600);
  function update(key:keyof typeof EMPTY,v:string){
    stop();setBusy(false);setResult(null);setError(false);setForm(previous=>({...previous,[key]:v}));
  }
  async function prepare(){
    if(!selected.current||!ready||!ack||!validFields||pending.current)return;
    const controller=new AbortController(),id=++sequence.current,f=selected.current;
    pending.current=controller;setBusy(true);setError(false);setResult(null);setStatus('새 미서명 초안을 준비합니다. 게시 또는 승인하지 않습니다.');
    const current=()=>sequence.current===id&&!controller.signal.aborted;
    try{
      if(f.size<=0||f.size>LIMIT)throw new Error();
      const raw=await f.text();if(!current())return;
      if(size(raw)>LIMIT)throw new Error();
      const archive:unknown=JSON.parse(raw);
      if(!safeArchive(archive))throw new Error();
      const next=nextArchive(archive,form.packId,expectedVersion,edits);
      const data={archive,packId:form.packId,expectedVersion,edits};
      if(!next||!safeArchive(next.archive)||size(JSON.stringify(data))>LIMIT)throw new Error();
      const token=await getToken();if(!current())return;
      if(!token){setError(true);setStatus('강사 인증을 다시 확인해 주세요.');return;}
      const response=await transport.api<unknown>('/content-admin/revise',{method:'POST',token,data,signal:controller.signal});
      if(!current())return;
      const checked=await validResponse(response,next);if(!current())return;
      if(!checked)throw new Error();
      setResult(checked);setStatus('미서명 새 초안을 준비했습니다. 다운로드는 별도로 선택하세요.');
    }catch{if(current()){setError(true);setStatus(FAILURE);}}
    finally{if(current()){pending.current=null;setBusy(false);}}
  }
  function download(){
    if(!result||busy)return;
    let url:string|undefined;
    try{
      url=URL.createObjectURL(new Blob([result.json],{type:'application/json'}));
      const a=document.createElement('a');a.href=url;a.download=FILENAME;
      document.body.appendChild(a);
      try{a.click();}finally{a.remove();}
      setStatus('미서명 초안 다운로드를 요청했습니다. 운영에 반영되지 않았습니다.');
    }catch{setError(true);setStatus('다운로드하지 못했습니다. 다시 시도해 주세요.');}
    finally{if(url)URL.revokeObjectURL(url);}
  }
  return <section className="candidate-revision content-workbench" aria-labelledby={uid+'-heading'}>
    <p className="kicker">CANDIDATE REVISION · LOCAL DEV</p><h2 id={uid+'-heading'}>가상 후보 초안 수정</h2>
    <p className="muted">로컬 개발 전용입니다. 미서명 가상 팩의 다음 판본을 준비하고 파일로 내보냅니다. 실제 게임, 승인, 서명, 게시 및 서버 저장에는 반영하지 않습니다. 정답·타일 매핑과 출처 참조는 자동으로 변경되지 않습니다. 수정한 상황·해설은 전문가의 새 검토가 필요하며 공식 또는 활성 팩으로 사용하지 마세요.</p>
    <div className="content-workbench-input">
      <label htmlFor={uid+'-file'}>미서명 후보 JSON (최대 512 KiB)</label>
      <p id={uid+'-help'} className="muted">bundle과 빈 evidence, events, trust 배열을 포함한 공개·가상 자료만 사용하세요. 실제 개인정보, 내부 자료, 비밀번호 및 키는 포함하지 마세요. 준비 버튼을 눌러야 파일을 읽고 개발 서버로 전송합니다.</p>
      <input id={uid+'-file'} ref={fileRef} type="file" accept=".json,application/json" aria-describedby={uid+'-help'} onChange={choose}/>
      <label className="content-workbench-consent"><input type="checkbox" checked={ack} disabled={!ready||busy} onChange={e=>{setAck(e.currentTarget.checked);setResult(null);}}/>공개·가상 자료만 포함했고 제한 사항을 확인했습니다.</label>
      <div className="candidate-revision-fields">
        {([{key:'packId',label:'팩 ID',max:64},{key:'expectedVersion',label:'현재 최신 판본 번호',max:16},{key:'title',label:'새 제목',max:100},{key:'roundId',label:'라운드 ID',max:3}] as const).map(({key,label,max})=><label key={key} htmlFor={uid+'-'+key}>{label}<input id={uid+'-'+key} data-revision-field={key} value={form[key]} maxLength={max} inputMode={key==='expectedVersion'?'numeric':'text'} onChange={e=>update(key,e.currentTarget.value)}/></label>)}
        {([{key:'scenario',label:'가상 상황',max:240},{key:'explanation',label:'해설',max:600}] as const).map(({key,label,max})=><label key={key} htmlFor={uid+'-'+key}>{label}<textarea id={uid+'-'+key} data-revision-field={key} maxLength={max} value={form[key]} onChange={e=>update(key,e.currentTarget.value)}/></label>)}
      </div>
      <div className="content-workbench-actions">
        <button type="button" className="primary" data-revision-action="prepare" disabled={!ready||!ack||!validFields||busy} onClick={()=>void prepare()}>미서명 초안 준비</button>
        {busy&&<button type="button" data-revision-action="cancel" onClick={()=>{stop();setBusy(false);setResult(null);setStatus('요청을 취소했습니다. 응답은 표시하지 않습니다.');}}>요청 취소</button>}
        <button type="button" data-revision-action="clear" onClick={clear}>파일·입력·결과 지우기</button>
      </div>
    </div>
    <p className={'content-workbench-status'+(error?' content-workbench-error':'')} role="status" aria-live="polite" aria-atomic="true">{status}</p>
    {result&&<div className="content-workbench-results">
      <h3>개발용 미서명 후보</h3><p>{result.packId} · v{result.version}</p><p className="content-workbench-hash">콘텐츠 해시 <code>{result.hash}</code></p>
      <button type="button" data-revision-action="download" onClick={download}>초안 JSON 다운로드</button>
    </div>}
  </section>;
}
