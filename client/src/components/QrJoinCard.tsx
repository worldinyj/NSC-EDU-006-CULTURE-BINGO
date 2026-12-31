import type { PublicGameState } from '../types/api';

interface QrJoinCardProps {
  state: PublicGameState;
  qrUrl: string | null;
  qrError: boolean;
  qrLoading: boolean;
}

export function QrJoinCard({ state, qrUrl, qrError, qrLoading }: QrJoinCardProps) {
  if (state.previewOnly) {
    return (
      <div className="qr-block">
        <div className="qr qr-preview-placeholder" aria-label="미리보기 전용 참가 안내">
          <div className="qr-grid" aria-hidden="true">
            {Array.from({ length: 25 }, (_, i) => (
              <i key={i} />
            ))}
          </div>
          <p className="muted">
            <strong>미리보기 전용</strong>
            <br />
            <small>
              실제 참여자 수집 불가
              <br />
              가상 참여자 {state.participants}명 연결됨
            </small>
          </p>
        </div>
        <div className="code">DEMO00</div>
        <p className="muted centered">
          모의 데이터 미리보기 모드에서는 외부 참가 링크·QR을 발급하지 않습니다.
        </p>
      </div>
    );
  }

  return (
    <div className="qr-block">
      <div className="qr actual">
        {qrUrl ? (
          <img src={qrUrl} alt="참가용 QR 코드" />
        ) : qrError ? (
          <p className="muted">
            QR 생성 미지원
            <br />
            코드/링크로 입장해 주세요.
          </p>
        ) : (
          <p className="muted">{qrLoading ? 'QR 준비 중' : 'QR 대기 중'}</p>
        )}
      </div>
      <div className="code">{state.code}</div>
      {state.joinUrl && <p className="link centered">{state.joinUrl}</p>}
    </div>
  );
}
