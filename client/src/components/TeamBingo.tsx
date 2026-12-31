import { useEffect, useId, useRef, useState } from 'react';

const TILES = [
  { id:'PA2', label:'업무 책임의식' },
  { id:'QA2', label:'불확실성 확인' },
  { id:'CO3', label:'투명한 정보 공유' },
  { id:'LA1', label:'자원 지원' },
  { id:'DM2', label:'보수적 성향' },
  { id:'WE2', label:'의견 존중' },
  { id:'CL1', label:'운전 경험' },
  { id:'PI3', label:'문제 해결' },
  { id:'RC1', label:'안전중시 업무환경 정책' },
] as const;
type TileId = typeof TILES[number]['id'];
type Clue = { question: string; answer: TileId; reason: string };

// Authored independently for this fictional, verbal team activity. No active
// game pack, incident data, answer key, learner identity or network participation.
const CLUES: readonly Clue[] = [
  {
    question:'한 가상 팀 과제에서 담당 범위가 모호합니다. 구성원이 자신의 역할과 맡은 확인 사항을 명확히 이해하고 끝까지 책임 있게 실천합니다. 어떤 속성일까요?',
    answer:'PA2',
    reason:'PA2는 본인의 업무에 대해 책임을 이해하고 실천하는 자세입니다. 다른 사람에게 책임을 미루지 않고 본인의 역할을 명확히 하는 것이 핵심입니다.',
  },
  {
    question:'가상 회의에서 한 사람이 다수 의견과 다른 안전 관련 의견을 제안합니다. 팀은 그 사람에게 말할 기회를 주고 다른 관점을 존중합니다. 어떤 속성일까요?',
    answer:'WE2',
    reason:'WE2는 안전에 대한 의문과 다른 의견이 자유롭게 제시되도록 격려하고 존중하는 행동입니다. 이 사례의 중심은 현재 회의에서 서로의 의견을 듣는 태도입니다.',
  },
  {
    question:'가상 자료의 중요한 조건이 명확하지 않습니다. 구성원은 불확실한 상태에서 진행하지 않고, 확인과 위험 검토를 거친 뒤 재개하기로 합니다. 어떤 속성일까요?',
    answer:'QA2',
    reason:'QA2는 불확실할 때 작업을 중단하고 재개 전 위험을 평가하고 관리하는 속성입니다. 이전 경험이나 일정만으로 불확실성을 넘기지 않습니다.',
  },
  {
    question:'가상 기관에서 안전 우려를 제기하는 것이 모든 구성원의 권리이자 의무이며, 보복 없이 가능하다고 정책에 명확히 규정합니다. 어떤 속성일까요?',
    answer:'RC1',
    reason:'RC1은 안전 우려 제기의 권리와 의무를 보장하는 정책입니다. 단순히 한 회의에서 경청하는 행동을 넘어 조직 차원의 안전중시 업무환경 제도에 초점을 둡니다.',
  },
  {
    question:'가상 교육 활동을 준비하는 리더가 안전문화 학습에 필요한 인력과 충분한 시간, 예산을 실제로 배정해 팀이 활용하도록 지원합니다. 어떤 속성일까요?',
    answer:'LA1',
    reason:'LA1은 리더가 인력·설비·예산 등 필요한 자원을 안전을 위해 활용할 수 있도록 지원하는 속성입니다. 여기서는 리더의 구체적인 자원 확보와 배정이 핵심입니다.',
  },
  {
    question:'가상 팀에서 새로운 안전 관련 정보를 확인했습니다. 사실과 아직 확인되지 않은 내용을 구분해 관련 동료와 다른 부서에 솔직하게 공유합니다. 어떤 속성일까요?',
    answer:'CO3',
    reason:'CO3는 수직·수평 관계의 직원 및 조직과 정보를 투명하고 솔직하게 공유하는 태도입니다. 불확실한 내용을 확정 사실처럼 전달하지 않는 것도 중요합니다.',
  },
  {
    question:'가상 팀이 이미 확인·평가한 안전 관련 문제의 개선 조치를 중요도에 맞춰 우선 실행하고 제때 해결되는지 확인합니다. 어떤 속성일까요?',
    answer:'PI3',
    reason:'PI3는 확인된 원자력안전 관련 문제를 중요도에 따라 적시에 효과적으로 해결하는 속성입니다. 이 사례는 새로운 문제의 식별이나 원인 분석보다는 결정된 개선 조치의 실행과 해결에 초점을 둡니다.',
  },
  {
    question:'가상 의사결정에서 두 대안의 조건이 확인되었습니다. 하나는 조금 편리하고, 다른 하나는 안전 측면에서 더 신중한 선택입니다. 구성원이 후자를 선택합니다. 어떤 속성일까요?',
    answer:'DM2',
    reason:'DM2는 원자력안전을 고려하여 의사결정에서 보수적이고 신중한 성향을 유지하는 속성입니다. 확인 자체를 멈추고 수행하는 QA2와 달리, 이 사례는 확인된 대안 사이의 판단 기준에 초점을 둡니다.',
  },
  {
    question:'가상 팀이 과거 활동에서 얻은 여러 경험과 교훈을 모아 체계적으로 분석하고 앞으로의 학습 및 필요한 조치에 반영합니다. 어떤 속성일까요?',
    answer:'CL1',
    reason:'CL1은 운전경험을 체계적이고 효과적으로 수집·분석하고 그 결과를 적기에 조치하는 속성입니다. 이 가상 상황에서는 여러 경험의 교훈을 학습하고 반영하는 태도를 연습합니다.',
  },
];

const LINES: readonly {label:string; indices:readonly number[]}[] = [
  {label:'가로 1줄',indices:[0,1,2]},{label:'가로 2줄',indices:[3,4,5]},{label:'가로 3줄',indices:[6,7,8]},
  {label:'세로 1줄',indices:[0,3,6]},{label:'세로 2줄',indices:[1,4,7]},{label:'세로 3줄',indices:[2,5,8]},
  {label:'왼쪽 대각선',indices:[0,4,8]},{label:'오른쪽 대각선',indices:[2,4,6]},
];

export function TeamBingo() {
  const uid = useId();
  const [index,setIndex]=useState(0);
  const [choices,setChoices]=useState<Partial<Record<number,TileId>>>({});
  const [confirmReset,setConfirmReset]=useState(false);
  const [focusVersion,setFocusVersion]=useState(0);
  const heading=useRef<HTMLHeadingElement>(null);
  const resetButton=useRef<HTMLButtonElement>(null);
  const complete=index===CLUES.length;
  const clue=CLUES[index];
  const selected=choices[index]??null;
  const marked=new Set<TileId>(CLUES.filter((c,i)=>choices[i]===c.answer).map(c=>c.answer));
  const lines=LINES.filter(l=>l.indices.every(i=>marked.has(TILES[i].id)));

  useEffect(()=>{
    if(focusVersion>0)heading.current?.focus();
  },[focusVersion]);

  function choose(id:TileId) {
    if(complete)return;
    setChoices(old=>old[index]!==undefined?old:{...old,[index]:id});
    setConfirmReset(false);
  }
  function next() {
    if(complete||selected===null)return;
    setIndex(Math.min(index+1,CLUES.length));setConfirmReset(false);setFocusVersion(v=>v+1);
  }
  function reset() {
    if(!confirmReset){setConfirmReset(true);return;}
    setChoices({});setIndex(0);setConfirmReset(false);setFocusVersion(v=>v+1);
  }

  return (
    <section className="team-bingo" aria-labelledby={uid+'-heading'}>
      <header className="team-bingo-header">
        <p className="kicker">TEAM TALK · 가상 활동</p>
        <h2 id={uid+'-heading'}>함께 만드는 안전문화 빙고</h2>
        <p className="muted">팀별로 이야기한 뒤 강사가 이 화면의 공용 빙고판에서 함께 결정한 행동을 한 가지 선택하세요. 제한시간·개인 점수·팀 순위 없이 한 칸씩 토론합니다.</p>
        <p className="muted">수업 전 가상 연습입니다. 별도 기기 접속이나 팀별 네트워크 기능이 없으며, 이름·응답을 수집·저장·전송하지 않습니다. 실제 사건이나 설비 조작을 다루지 않습니다.</p>
      </header>

      <div className="team-bingo-progress" role="progressbar" aria-label="협동 연습 진행" aria-valuemin={0} aria-valuemax={CLUES.length} aria-valuenow={index} aria-valuetext={complete?'9문항 완료':index+'문항 완료 · '+(index+1)+'번 단서 / 9문항'}>
        <span aria-hidden="true">{complete?'9 / 9 완료':(index+1)+' / 9'}</span>
        <span className="team-bingo-progress-track" aria-hidden="true"><span style={{width:(index/CLUES.length*100)+'%'}}/></span>
      </div>
      <div className="team-bingo-clue">
        <h3 id={uid+'-clue'} ref={heading} tabIndex={-1}>{complete?'함께 9개의 단서를 살펴보았어요.':(index+1)+'. '+clue.question}</h3>
        {!complete&&<p className="muted">가상 상황의 가장 직접적인 속성을 토론한 뒤 아래에서 하나 고르세요.</p>}
        {complete&&<p>맞힌 줄보다 함께 나눈 근거가 더 중요합니다. 다음 업무에서 실천할 행동 하나를 팀에서 이야기해 보세요.</p>}
      </div>

      <div className="team-bingo-board" role="group" aria-label="공용 3×3 협동 빙고판" aria-describedby={uid+'-clue'}>
        {TILES.map((tile,i)=>{
          const isMarked=marked.has(tile.id),isSelected=selected===tile.id;
          const locked=complete||selected!==null;
          return (
            <button type="button" className={'team-bingo-tile'+(isMarked?' team-bingo-marked':'')+(isSelected?' team-bingo-selected':'')}
              key={tile.id} data-team-tile={tile.id} aria-pressed={isSelected} aria-disabled={locked}
              tabIndex={locked&&!isSelected?-1:0}
              aria-label={String(i+1).padStart(2,'0')+'번 '+tile.id+' '+tile.label+(isMarked?', 빙고 완료 칸':'')+(isSelected?', 현재 선택':'')}
              onClick={()=>choose(tile.id)}>
              <span className="team-bingo-tile-code">{tile.id}</span>
              <span className="team-bingo-tile-label">{tile.label}</span>
              {isMarked&&<span className="team-bingo-tile-state">완료 ✓</span>}
              {isSelected&&<span className="team-bingo-tile-state">이번 선택</span>}
            </button>
          );
        })}
      </div>

      <div className="team-bingo-lines" aria-label="함께 완성된 빙고 줄">
        <h4>완성된 빙고 줄</h4>
        {lines.length===0?<p className="muted">아직 완성된 줄이 없어요.</p>:<ul>{lines.map(l=><li key={l.label} data-team-line>{l.label} ✓</li>)}</ul>}
      </div>

      <div className="team-bingo-feedback" role="status" aria-live="polite" aria-atomic="true">
        {complete?<p>가상 연습을 마쳤습니다. 개인·팀 점수는 기록하지 않았습니다.</p>:selected===null?<p className="muted">팀의 토론이 끝나면 강사가 공용 빙고판에서 선택합니다.</p>:(
          <>
            <p><strong>{selected===clue.answer?'좋은 관점이에요. 함께 한 칸을 채웠습니다.':'다른 관점도 함께 살펴봐요. 이 칸은 채우지 않습니다.'}</strong></p>
            <p>이 상황에서 가장 직접적인 속성: <strong>{clue.answer} · {TILES.find(t=>t.id===clue.answer)?.label}</strong></p>
            <p>{clue.reason}</p>
            <p>{lines.length===0?'아직 완성된 줄이 없어요.':'완성된 줄: '+lines.map(l=>l.label).join(', ')}</p>
          </>
        )}
      </div>
      <div className="team-bingo-actions">
        {!complete&&<button type="button" className="primary" data-team-action="next" disabled={selected===null} onClick={next}>{index===CLUES.length-1?'협동 연습 마무리':'다음 단서'}</button>}
        <button type="button" data-team-action="reset" ref={resetButton} onClick={reset}>{confirmReset?'처음부터 다시 시작 확정':'처음부터 다시'}</button>
        {confirmReset&&<button type="button" data-team-action="cancel-reset" onClick={()=>{setConfirmReset(false);resetButton.current?.focus();}}>계속 연습하기</button>}
      </div>
      {confirmReset&&<p className="team-bingo-reset-notice" role="status">다시 시작하면 이 화면의 가상 빙고 완료 칸과 이번 연습 응답이 초기화됩니다.</p>}
    </section>
  );
}
