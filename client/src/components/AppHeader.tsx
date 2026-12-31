import type { KeyboardEvent } from 'react';
import type { AuthMode, Role } from '../types/api';
import { APP_UI_VERSION } from '../types/api';

interface AppHeaderProps {
  role: Role;
  authMode: AuthMode;
  previewMode: boolean;
  compact?: boolean;
  onSelectRole: (role: Role) => void;
}

const ROLE_TABS: readonly { id: Role; label: string }[] = [
  { id: 'player', label: '교육생 입장' },
  { id: 'host', label: '강사 화면' },
  { id: 'projector', label: '프로젝터' },
];

export function AppHeader({
  role,
  authMode,
  previewMode,
  compact = false,
  onSelectRole,
}: AppHeaderProps) {
  const modeDescriptor = previewMode
    ? '비공개 모의 데이터 미리보기 전용 · 실제 참여자 수집 및 영구 저장 차단'
    : authMode === 'firebase_emulator'
      ? '로컬 Firebase 에뮬레이터 개발 세션 · 가상 교육 데이터 · 운영 배포 전'
      : '개발용 로컬 세션 · 가상 교육 데이터 · 실제 인증/영구 저장 및 운영 배포 전';

  function moveTab(event: KeyboardEvent<HTMLButtonElement>, current: Role) {
    const i = ROLE_TABS.findIndex(tab => tab.id === current);
    let next: number;
    switch (event.key) {
      case 'ArrowRight': next = (i + 1) % ROLE_TABS.length; break;
      case 'ArrowLeft': next = (i + ROLE_TABS.length - 1) % ROLE_TABS.length; break;
      case 'Home': next = 0; break;
      case 'End': next = ROLE_TABS.length - 1; break;
      default: return;
    }
    event.preventDefault();
    const target = ROLE_TABS[next].id;
    event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`[data-role="${target}"]`)?.focus();
    if (target !== role) onSelectRole(target);
  }

  return (
    <header className={compact ? 'app-header app-header-compact' : 'app-header'}>
      <div className="top">
        <div className="brand">
          <div className="symbol" aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
            <i />
            <i />
            <i />
            <i />
            <i />
          </div>
          <div className="brand-text">
            <p className="eyebrow">NSC PLAY / 006</p>
            <div className="title">CULTURE BINGO</div>
          </div>
        </div>
        <div className="version-meta" aria-label="개발 버전 안내">
          <span>{APP_UI_VERSION}</span>
          <span aria-hidden="true">·</span>
          <span>{previewMode ? '모의 미리보기' : '비운영 개발용'}</span>
        </div>
      </div>

      <nav className="tabs" role="tablist" aria-label="입장 화면 선택">
        {ROLE_TABS.map(tab => {
          const active = role === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              id={`role-tab-${tab.id}`}
              aria-controls={`role-panel-${tab.id}`}
              tabIndex={active ? 0 : -1}
              onKeyDown={event => moveTab(event, tab.id)}
              data-role={tab.id}
              className={active ? 'tab-btn active' : 'tab-btn'}
              onClick={() => { if (!active) onSelectRole(tab.id); }}
            >
              {tab.label}
            </button>
          );
        })}
      </nav>

      <p className="notice">{modeDescriptor}</p>
    </header>
  );
}
