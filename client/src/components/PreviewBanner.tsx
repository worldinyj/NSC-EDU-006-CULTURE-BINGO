interface PreviewBannerProps {
  busy: boolean;
  compact?: boolean;
  onReset: () => void;
  onExit: () => void;
}

export function PreviewBanner({ busy, compact = false, onReset, onExit }: PreviewBannerProps) {
  return (
    <div
      className={compact ? 'demo-banner demo-banner-compact' : 'demo-banner'}
      role="region"
      aria-label="모의 데이터 미리보기 안내"
    >
      <div className="demo-banner-copy">
        <strong>모의 데이터 미리보기 전용 모드</strong>
        <span>
          실제 참여자 수집 불가 · 서버 영구 저장 차단 · 가상 참여자 6명(체험자 1 + 모의 5)
        </span>
      </div>
      <div className="demo-actions">
        <button
          type="button"
          data-action="preview-reset"
          disabled={busy}
          onClick={onReset}
        >
          새 모의 세션
        </button>
        <button
          type="button"
          data-action="preview-exit"
          disabled={busy}
          onClick={onExit}
        >
          미리보기 종료
        </button>
      </div>
    </div>
  );
}
