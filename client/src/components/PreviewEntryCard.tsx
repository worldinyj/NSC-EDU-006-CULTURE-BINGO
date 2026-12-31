interface PreviewEntryCardProps {
  busy: boolean;
  onStartPreview: () => void;
}

export function PreviewEntryCard({ busy, onStartPreview }: PreviewEntryCardProps) {
  return (
    <section className="card demo-box" aria-label="모의 데이터 미리보기 시작">
      <p className="kicker">PRIVATE PREVIEW ONLY · 데모 전용</p>
      <h2 className="sp">모의 데이터 미리보기 모드</h2>
      <p className="muted sp">
        HOST_KEY나 Firebase 설정 없이 가상 참여자 6명(체험자 1 + 모의 5)으로 교육생·강사·프로젝터
        화면을 확인합니다. 외부 참가 링크·QR 발급, 실제 참여자 수집 및 영구 저장은 차단됩니다.
      </p>
      <button
        type="button"
        className="dark full-width sp"
        data-action="preview-start"
        disabled={busy}
        onClick={onStartPreview}
      >
        {busy ? '모의 세션 준비 중...' : '모의 데이터 미리보기 시작 (데모 전용)'}
      </button>
    </section>
  );
}
