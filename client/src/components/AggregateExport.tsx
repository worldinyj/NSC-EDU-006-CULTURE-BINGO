import { useEffect, useId, useState } from 'react';
import type { PublicGameState } from '../types/api';
import { buildAggregateExport } from '../api/aggregateExport';

const FILENAME='nsc-edu-006-practice-aggregate.json';

export function AggregateExport({state}:{state:PublicGameState}){
  const uid=useId();
  const visible=state.role==='host'&&state.phase==='FINISHED'&&state.practiceCollection==='closed';
  const result=buildAggregateExport(state);
  // Bind the acknowledgment to this session and specific frozen summary, not
  // the identity of a polled JS object. This key stays in component memory.
  const key=JSON.stringify([state.sid,state.revision,result]);
  const [ackKey,setAckKey]=useState<string|null>(null);
  const [notice,setNotice]=useState<{key:string;message:string}|null>(null);
  useEffect(()=>{setAckKey(null);setNotice(null);},[key]);
  if(!visible)return null;
  const confirmed=ackKey===key;
  function download(){
    if(!confirmed||result.kind!=='distribution')return;
    let url:string|undefined;
    try{
      // Export only the helper's fixed, allowlisted document, never the game
      // state or session/pack metadata. No network or persistent storage.
      const json=JSON.stringify(result.document,null,2)+'\n';
      url=URL.createObjectURL(new Blob([json],{type:'application/json;charset=utf-8'}));
      const anchor=document.createElement('a');
      anchor.href=url;anchor.download=FILENAME;
      document.body.appendChild(anchor);
      try{anchor.click();}finally{anchor.remove();}
      setNotice({key,message:'학급 전체 집계 JSON 다운로드를 요청했습니다.'});
    }catch{
      setNotice({key,message:'다운로드하지 못했습니다. 다시 시도해 주세요.'});
    }finally{if(url)URL.revokeObjectURL(url);}
  }
  return <section className="aggregate-export content-workbench" aria-labelledby={uid+'-heading'}>
    <p className="kicker">CLASS AGGREGATE · DEV</p>
    <h2 id={uid+'-heading'}>학급 전체 실천 행동 집계 내보내기</h2>
    <p className="muted">개발용 익명 집계입니다. 개인 선택, 원점수, 이름, 세션·팩 정보는 내보내지 않습니다. 개인 또는 집단의 안전문화 평가 자료가 아닙니다.</p>
    {result.kind==='withheld'?(
      <p className="debrief-notice" role="status">{result.reason==='privacy-protected'?
        '개인 선택 보호를 위해 집계 파일을 제공하지 않습니다.':'미리보기·모의 자료 또는 내보내기 조건에 맞지 않는 집계는 다운로드할 수 없습니다.'}</p>
    ):(
      <div className="content-workbench-input">
        <p id={uid+'-help'} className="muted">공개 가능한 행동 항목과 인원수만 포함한 JSON 파일입니다. 다운로드 후 보관 및 공유 시 교육 자료 보호 기준을 준수해 주세요.</p>
        <label className="content-workbench-consent">
          <input type="checkbox" aria-describedby={uid+'-help'} checked={confirmed} onChange={e=>{setAckKey(e.currentTarget.checked?key:null);setNotice(null);}}/>
          개인 평가에 사용하지 않고 학급 전체 익명 집계만 내려받겠습니다.
        </label>
        <div className="content-workbench-actions">
          <button type="button" data-aggregate-action="download" disabled={!confirmed} onClick={download}>익명 집계 JSON 다운로드</button>
        </div>
        <p className="content-workbench-status" role="status" aria-live="polite" aria-atomic="true">{notice?.key===key?notice.message:''}</p>
      </div>
    )}
  </section>;
}
