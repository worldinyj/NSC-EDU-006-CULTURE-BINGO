import type { RoundReveal } from '../types/api';

/** Shows which public incident report (KINS OPIS) a round was built from. Nothing for fictional rounds. */
export function PublicSourceNote({ reveal }: { reveal: RoundReveal }) {
  const sources = reveal.publicSources ?? [];
  if (!sources.length) return null;
  return (
    <p className="muted sp public-source" data-public-source>
      근거: 공개 사건보고서(KINS OPIS) · {sources.map(s => `${s.documentTitle} (${s.eventId.replace(/^OPIS\s*/, '')})`).join(' · ')}
    </p>
  );
}
