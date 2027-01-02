import { BingoMascot } from './components/BingoMascot';
import { AppHeader } from './components/AppHeader';
import { HostScreen } from './components/HostScreen';
import { ContentWorkbench } from './components/ContentWorkbench';
import { CandidateRevision } from './components/CandidateRevision';
import { LearnerReview } from './components/LearnerReview';
import { TeamBingo } from './components/TeamBingo';
import { AggregateExport } from './components/AggregateExport';
import { ReviewQueue } from './components/ReviewQueue';
import { PlayerScreen } from './components/PlayerScreen';
import { PreviewBanner } from './components/PreviewBanner';
import { ProjectorScreen } from './components/ProjectorScreen';
import { useCultureBingo, type UseCultureBingoOptions } from './hooks/useCultureBingo';
import { useQrObjectUrl } from './hooks/useQrObjectUrl';
import { useServerClock } from './hooks/useServerClock';
import { useState } from 'react';
import { ProjectorCapabilityView } from './components/ProjectorCapabilityView';
import { ProjectorLinkCard } from './components/ProjectorLinkCard';
import { saveProjectorCapability, takeProjectorCapability, type ProjectorCapability } from './projectorCapability';

export interface AppProps extends UseCultureBingoOptions {
  projectorToken?: string | null;
  projectorPreview?: boolean;
}

export function App(props: AppProps = {}) {
  // A separate projector device opens /projector#pt=… and uses only that read-only token.
  const [cap, setCap] = useState<ProjectorCapability | null>(() =>
    props.projectorToken !== undefined ? (props.projectorToken ? { token: props.projectorToken, preview: Boolean(props.projectorPreview) } : null) : takeProjectorCapability());
  if (cap) return <ProjectorCapabilityView token={cap.token} preview={cap.preview} transport={props.transport} pollIntervalMs={props.pollIntervalMs} />;
  return <MainApp {...props} onProjectorPaired={c => { saveProjectorCapability(c); setCap(c); }} />;
}

function MainApp(props: AppProps & { onProjectorPaired: (cap: ProjectorCapability) => void }) {
  const controller = useCultureBingo(props);
  const { onProjectorPaired } = props;
  // A separate projector device exchanges a 6-digit code for a read-only token.
  const pairProjector = async (code: string): Promise<boolean> => {
    const tries: Array<'preview' | 'local'> = controller.previewAvailable ? ['preview', 'local'] : ['local'];
    for (const kind of tries) {
      try {
        const out = kind === 'preview'
          ? await controller.transport.previewApi<{ projectorToken: string }>('/projector/pair', { method: 'POST', data: { code } })
          : await controller.transport.api<{ projectorToken: string }>('/projector/pair', { method: 'POST', data: { code } });
        onProjectorPaired({ token: out.projectorToken, preview: kind === 'preview' });
        return true;
      } catch { /* try the next route */ }
    }
    return false;
  };

  const { remainingSec, isLowTime } = useServerClock(
    controller.state?.phase,
    controller.state?.round?.deadlineAt,
    controller.serverOffsetMs,
  );

  // Strict security boundary: NEVER fetch QR in player view or previewOnly mock mode
  const shouldLoadQr = Boolean(
    controller.role !== 'player' &&
      controller.state?.sid &&
      controller.state.joinUrl &&
      controller.state.phase !== 'FINISHED' &&
      controller.state.phase !== 'CANCELLED' &&
      !controller.state.previewOnly,
  );

  const { qrUrl, qrError, qrLoading } = useQrObjectUrl({
    enabled: shouldLoadQr,
    sid: controller.state?.sid ?? null,
    getToken: controller.getHostBearerToken,
    transport: controller.transport,
  });

  const isPlayerRoundOpen = Boolean(
    controller.role === 'player' &&
      controller.state?.phase === 'ROUND_OPEN' &&
      controller.state.me,
  );

  return (
    <main
      className={isPlayerRoundOpen ? 'shell shell-player-open' : 'shell'}
      data-player-round-open={isPlayerRoundOpen ? 'true' : 'false'}
    >
      <AppHeader
        role={controller.role}
        authMode={controller.authMode}
        previewMode={controller.previewMode}
        compact={isPlayerRoundOpen}
        onSelectRole={controller.switchRole}
      />

      {controller.errorMessage && (
        <div id="connection" className="connection" role="alert" aria-live="assertive">
          <BingoMascot pose="encouraging" compact /><span>{controller.errorMessage}</span>
          <button
            type="button"
            className="retry-btn"
            onClick={() => void controller.refreshNow()}
          >
            상태 다시 확인
          </button>
        </div>
      )}

      {controller.previewMode && (
        <PreviewBanner
          busy={controller.busy}
          compact={isPlayerRoundOpen}
          onReset={controller.resetPreview}
          onExit={() => void controller.exitPreview()}
        />
      )}

      <div id="view">
        {(['player', 'host', 'projector'] as const).filter(role => role !== controller.role).map(role => (
          <div key={role} id={`role-panel-${role}`} role="tabpanel" aria-labelledby={`role-tab-${role}`} hidden />
        ))}
        <div id={`role-panel-${controller.role}`} role="tabpanel" aria-labelledby={`role-tab-${controller.role}`} tabIndex={0}>
        {controller.role === 'player' && (
          <PlayerScreen
            state={controller.state}
            previewAvailable={controller.previewAvailable}
            previewMode={controller.previewMode}
            initialJoinCode={controller.initialJoinCode}
            chosenTileId={controller.chosenTileId}
            pendingSubmission={controller.pendingSubmission}
            priorReceiptUnknown={controller.priorReceiptUnknown}
            busy={controller.busy}
            remainingSec={remainingSec}
            isLowTime={isLowTime}
            onJoinSession={controller.joinSession}
            onStartPreview={controller.startPreview}
            onResetPreview={controller.resetPreview}
            onLeaveSession={controller.leaveSession}
            onSwitchRole={controller.switchRole}
            onSelectTile={controller.selectTile}
            onSubmitSelection={controller.submitSelection}
            onSubmitPass={controller.submitPass}
            onChoosePractice={controller.choosePractice}
          />
        )}

        {controller.role === 'player' && !controller.state && <LearnerReview />}

        {controller.role === 'host' && (
          <HostScreen
            authMode={controller.authMode}
            authSignedIn={controller.authSignedIn}
            previewAvailable={controller.previewAvailable}
            previewMode={controller.previewMode}
            state={controller.state}
            packList={controller.packList}
            sessionList={controller.sessionList}
            previewPacks={controller.previewPacks}
            confirmCancel={controller.confirmCancel}
            busy={controller.busy}
            remainingSec={remainingSec}
            isLowTime={isLowTime}
            qrUrl={qrUrl}
            qrError={qrError}
            qrLoading={qrLoading}
            onStartPreview={controller.startPreview}
            onResetPreview={controller.resetPreview}
            onCreatePreviewSession={controller.createPreviewSession}
            onSimulatePreviewBots={controller.simulatePreviewBots}
            onHostLoginLocal={controller.hostLoginLocal}
            onHostLoginEmulator={controller.hostLoginEmulator}
            onHostLogout={controller.hostLogout}
            onCreateSession={controller.createSession}
            onResumeSession={controller.resumeSession}
            onLeaveSession={controller.leaveSession}
            onSendCommand={controller.sendHostCommand}
            onSwitchRole={controller.switchRole}
          />
        )}

        {controller.role === 'host' && !controller.state && (controller.previewAvailable || controller.authSignedIn) && <TeamBingo />}
        {controller.role === 'host' && controller.state?.role==='host' && (controller.previewMode || controller.authMode === 'local' || controller.authMode === 'firebase_emulator') && controller.state.phase !== 'CANCELLED' && (
          <ProjectorLinkCard key={controller.state.sid} sid={controller.state.sid} transport={controller.transport}
            getToken={controller.previewMode ? controller.getPreviewToken : controller.getHostBearerToken} preview={controller.previewMode} />
        )}
        {controller.role === 'host' && controller.state?.role==='host' && controller.state.phase==='FINISHED' && controller.state.practiceCollection==='closed' && <AggregateExport state={controller.state} />}

        {controller.role === 'host' && !controller.state && (
          (controller.contentWorkbenchAvailable && controller.authMode === 'local' && controller.authSignedIn && !controller.previewMode)
            ? <ContentWorkbench key="local-workbench" transport={controller.transport} getToken={controller.getHostBearerToken} demoOnly={false} />
            : controller.previewAvailable
              ? <ContentWorkbench key="demo-workbench" transport={controller.transport} getToken={controller.getHostBearerToken} demoOnly={true} />
              : null
        )}

        {controller.role === 'host' && !controller.state && controller.contentWorkbenchAvailable && controller.contentRevisionAvailable && controller.authMode === 'local' && controller.authSignedIn && !controller.previewMode && (
          <CandidateRevision transport={controller.transport} getToken={controller.getHostBearerToken} />
        )}

        {controller.role === 'host' && !controller.state && (
          controller.contentWorkbenchAvailable && controller.contentReviewQueueAvailable && controller.authMode==='local' && controller.authSignedIn && !controller.previewMode
            ? <ReviewQueue key="local-queue" transport={controller.transport} getToken={controller.getHostBearerToken} demoOnly={false} />
            : controller.previewAvailable ? <ReviewQueue key="demo-queue" transport={controller.transport} getToken={controller.getHostBearerToken} demoOnly={true} /> : null
        )}

        {controller.role === 'projector' && (
          <ProjectorScreen
            state={controller.state}
            previewAvailable={controller.previewAvailable}
            previewMode={controller.previewMode}
            busy={controller.busy}
            remainingSec={remainingSec}
            isLowTime={isLowTime}
            qrUrl={qrUrl}
            qrError={qrError}
            qrLoading={qrLoading}
            onStartPreview={controller.startPreview}
            onSwitchRole={controller.switchRole}
            onPairCode={pairProjector}
          />
        )}
        </div>
      </div>

      <footer className="footer">
        실제 업무는 승인된 안전 절차를 따릅니다. 게임 성취는 개인 안전문화 평가가 아닙니다.
      </footer>
    </main>
  );
}

export default App;
