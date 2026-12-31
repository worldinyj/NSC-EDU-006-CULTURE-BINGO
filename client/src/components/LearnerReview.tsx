import { useEffect, useId, useRef, useState } from 'react';

type PracticeCard = {
  situation: string;
  options: readonly [string, string, string];
  preferred: number;
  mapping: string;
  explanation: string;
};

// Independent fictional practice cards derived from the supplied generic principles.
// Deliberately not imported from the active game, incident catalog or answer key.
const CARDS: readonly PracticeCard[] = [
  {
    situation: '팀 과제를 준비하는데 한 자료의 출처와 확인 기준이 명확하지 않습니다. 어떻게 행동하면 좋을까요?',
    options: [
      '이전에 비슷한 자료를 사용했으니 이번에도 그대로 진행한다.',
      '불확실한 내용을 확인할 때까지 진행을 멈추고, 필요한 확인과 위험을 함께 검토한다.',
      '일정을 지키기 위해 먼저 진행하고 자료는 나중에 확인한다.',
    ],
    preferred: 1,
    mapping: 'QA2 · 불확실성 확인',
    explanation: '불확실한 상태에서는 작업을 중단하고 재개하기 전 위험을 평가하고 관리하는 자세가 핵심입니다. 이전 경험이나 일정이 현재 조건의 확인을 대신하지는 않습니다.',
  },
  {
    situation: '함께 준비하던 팀에 새로 확인한 정보와 아직 확인되지 않은 내용이 모두 있습니다. 어떻게 소통하면 좋을까요?',
    options: [
      '확인된 사실과 불확실한 내용을 구분해 관련 구성원에게 솔직하게 공유한다.',
      '완전히 확인될 때까지 아무에게도 알리지 않는다.',
      '이미 알고 있을 것이라 생각하고 따로 공유하지 않는다.',
    ],
    preferred: 0,
    mapping: 'CO3 · 투명한 정보 공유',
    explanation: '확인된 사실과 불확실성을 구분하여 필요한 사람에게 솔직히 공유하면 서로의 판단을 도울 수 있습니다. 미확인 내용을 사실처럼 단정하지 않고, 정보 공유를 불필요하게 미루지 않는 것이 중요합니다.',
  },
  {
    situation: '회의에서 한 동료가 기존 의견과 다른 안전 우려를 이야기하려 합니다. 시간이 부족해 다른 사람들은 다음 안건으로 넘어가려 합니다.',
    options: [
      '다수 의견이 정해졌으니 다른 의견은 회의가 끝난 후 혼자 검토하도록 한다.',
      '직급이 높은 사람이 필요하다고 판단하면 그때 의견을 듣는다.',
      '의견을 말할 기회를 보장하고, 근거와 우려를 존중하며 함께 확인한다.',
    ],
    preferred: 2,
    mapping: 'WE2 · 의견 존중 / RC1 · 우려 제기 권리와 의무',
    explanation: '다른 안전 의견을 제시할 수 있도록 격려하고 존중하는 행동은 WE2에 해당합니다. 우려 제기의 권리와 의무를 보장하는 RC1의 취지에도 연결됩니다. 직급이나 다수결로 우려 자체를 배제하지 않습니다.',
  },
  {
    situation: '공동 과제의 담당 범위가 일부 겹칩니다. 내가 맡은 부분인지 명확하지 않은 확인 항목이 하나 있습니다.',
    options: [
      '공동 과제이니 누군가 확인했을 것이라고 생각한다.',
      '내 역할과 책임을 확인하고 필요한 확인이 누락되지 않도록 동료와 조율한다.',
      '내가 직접 맡은 항목만 보고, 다른 항목은 질문하지 않는다.',
    ],
    preferred: 1,
    mapping: 'PA2 · 업무 책임의식 / PA3 · 팀워크',
    explanation: '본인의 업무 책임을 이해하고 실천하는 것이 PA2입니다. 역할이 겹치거나 불명확하다면 동료와 소통하고 협력하는 PA3도 중요합니다. 책임감을 갖는다는 것은 다른 사람의 책임을 대신 정하는 것과는 다릅니다.',
  },
  {
    situation: '팀에서 이전의 가상 학습 사례를 돌아보면서 비슷한 실수가 다시 생길 수 있다는 의견이 나왔습니다.',
    options: [
      '사례의 교훈을 함께 검토하고 개선점을 정리해 필요한 후속 조치를 확인한다.',
      '이미 지난 사례이므로 다음 교육 자료에서 제외한다.',
      '개인의 기억과 주의만 강조하고 팀 차원의 학습은 하지 않는다.',
    ],
    preferred: 0,
    mapping: 'CL1 · 운전 경험',
    explanation: '경험을 체계적으로 수집하고 분석하며 적시에 필요한 조치를 하는 것이 CL1의 취지입니다. 이 가상 연습에서는 개인을 탓하기보다 팀이 함께 교훈을 검토하고 재발방지 학습으로 연결하는 행동을 살펴봅니다.',
  },
];

export function LearnerReview() {
  const id = useId();
  const [index, setIndex] = useState(0);
  const [choice, setChoice] = useState<number | null>(null);
  const [focusVersion,setFocusVersion] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const complete = index === CARDS.length;
  const card = CARDS[index];

  // No initial autofocus: the classroom join form remains the primary action.
  // When the person intentionally advances/resets, move focus to the new heading.
  useEffect(() => {
    if (focusVersion > 0) heading.current?.focus();
  }, [focusVersion]);

  function select(option: number) {
    if (!complete) setChoice(old => old === null ? option : old);
  }
  function next() {
    if (choice === null || complete) return;
    setIndex(Math.min(index+1,CARDS.length));
    setChoice(null);
    setFocusVersion(v => v+1);
  }
  function reset() {
    setIndex(0);setChoice(null);setFocusVersion(v => v+1);
  }

  return (
    <section className="learner-review" aria-labelledby={id+'-heading'}>
      <header className="learner-review-header">
        <p className="kicker">PRACTICE · 나만의 5문항</p>
        <h2 id={id+'-heading'}>안전문화 한 걸음</h2>
        <p className="muted">수업 입장과 별개의 가상 연습입니다. 정답 수나 순위를 기록하지 않으며, 응답은 저장·전송하지 않습니다. 실제 사건이나 설비 조작을 다루지 않습니다.</p>
      </header>

      <div className="learner-review-progress" role="progressbar" aria-label="가상 연습 진행" aria-valuemin={0} aria-valuemax={CARDS.length} aria-valuenow={complete?CARDS.length:index} aria-valuetext={complete?'5문항 완료':index+'문항 완료 · '+(index+1)+'번 문항 / 5문항'}>
        <span aria-hidden="true">{complete?'5 / 5 완료':(index+1)+' / 5'}</span>
        <span className="learner-review-progress-track" aria-hidden="true"><span style={{width:((complete?CARDS.length:index)/CARDS.length*100)+'%'}}/></span>
      </div>

      {complete ? (
        <div className="learner-review-complete">
          <h3 ref={heading} tabIndex={-1}>5문항을 함께 살펴보았어요.</h3>
          <p>불확실성 확인, 투명한 소통, 의견 존중, 업무 책임, 경험 학습을 돌아봤습니다. 점수나 평가 대신 다음 업무에서 기억할 행동 하나를 떠올려 보세요.</p>
          <button type="button" className="primary" data-review-action="reset" onClick={reset}>처음부터 다시 살펴보기</button>
        </div>
      ) : (
        <div className="learner-review-card">
          <h3 ref={heading} tabIndex={-1} id={id+'-question'}>{index+1}. {card.situation}</h3>
          <div className="learner-review-options" role="group" aria-labelledby={id+'-question'}>
            {card.options.map((option,i) => (
              <button type="button" className={'learner-review-option'+(choice===i?' learner-review-selected':'')} key={i}
                data-review-option={i} aria-pressed={choice===i} aria-disabled={choice!==null}
                tabIndex={choice!==null&&choice!==i?-1:0} onClick={()=>select(i)}>
                <span className="learner-review-option-label">{i+1}. {option}</span>
                {choice===i&&<span className="learner-review-option-status">내 선택 ✓</span>}
              </button>
            ))}
          </div>
          <div className="learner-review-feedback" role="status" aria-live="polite" aria-atomic="true">
            {choice===null ? <p className="muted">어떤 행동이 안전문화에 가장 도움이 될지 한 가지를 선택해 보세요.</p> : (
              <>
                <p><strong>{choice===card.preferred?'좋은 관점이에요.':'함께 다른 관점도 살펴봐요.'}</strong></p>
                <p>이 상황에서 권장하는 행동: {card.options[card.preferred]}</p>
                <p><strong>{card.mapping}</strong></p>
                <p>{card.explanation}</p>
              </>
            )}
          </div>
          <div className="learner-review-actions">
            <button type="button" className="primary" data-review-action="next" disabled={choice===null} onClick={next}>{index===CARDS.length-1?'연습 마무리':'다음 문항'}</button>
            {(index>0||choice!==null)&&<button type="button" data-review-action="reset" onClick={reset}>처음부터 다시</button>}
          </div>
        </div>
      )}
    </section>
  );
}
