import { isRevealVisible, type PublicGameState, type Role } from '../types/api';

interface LearningGuideProps {
  state: PublicGameState;
  role: Role;
}

/** Fixed, role-appropriate facilitation text. No reading of the scenario,
 * answers, personal receipt or class aggregate. No controls or input collection.
 */
export function LearningGuide({ state, role }: LearningGuideProps) {
  if (state.phase === 'LOBBY') {
    return (
      <section className={'sp learning-guide' + (role === 'projector' ? ' centered' : '')} aria-label="학습 참여 안내" data-learning-guide="lobby">
        <p className="muted">
          <strong>9칸은 일부 안전문화 원칙·속성을 연습합니다.</strong> 개인 평가가 아닙니다.
        </p>
        <p className="muted">
          {role === 'host'
            ? '한 가지 행동을 선택하거나 패스할 수 있다고 안내하고, 해설 공개 후에는 행동의 근거를 함께 이야기해 주세요.'
            : '행동 한 가지를 선택하거나 패스하세요. 해설 공개 후에 행동의 근거를 살펴봐요.'}
        </p>
        <p className="muted">실제 업무에서는 승인된 절차와 기준이 항상 우선합니다.</p>
      </section>
    );
  }
  // Require both the revealed phase and actual public reveal data; never show
  // discussion prompts on an open/closed/cancelled round or the final debrief.
  if (state.phase !== 'ROUND_REVEALED' || !isRevealVisible(state)) return null;
  return (
    <section className={'sp learning-guide' + (role === 'projector' ? ' centered' : '')} aria-label="해설 후 생각할 질문" data-learning-guide="reveal">
      <p className="muted"><strong>함께 생각해요</strong></p>
      {role === 'projector' ? (
        <p className="muted">왜 관련 있는 행동일까요? · 다른 합리적 행동은? · 다음 업무에서 기억할 습관은?</p>
      ) : (
        <>
          <p className="muted">왜 관련 있는 행동일까요? 다른 합리적인 행동은 무엇일까요? 다음 업무에서 기억할 습관을 하나 떠올려 보세요.</p>
          <p className="muted">{role === 'host' ? '개인의 선택 이유를 요구하지 말고 원하는 분만 의견을 나누도록 안내해 주세요.' : '마음속으로 생각해도 충분해요. 공유는 원하는 경우에만 해 주세요.'}</p>
        </>
      )}
    </section>
  );
}
