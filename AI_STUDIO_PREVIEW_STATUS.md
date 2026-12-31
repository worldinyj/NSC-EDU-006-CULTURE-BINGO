# NSC-EDU-006 CULTURE BINGO — AI Studio preview v0.2.2

Updated 2026-12-31 (KST).

## Source preservation
- Base: `dev/mvp-v0.1` commit `98a5c063d889abb0b4bdf19cdd52cb3668cc98d8`.
- AI Studio imported 44 files. The repository default branch was temporarily changed for import, then restored to `main`.
- The seven changed/new files were copied from the AI Studio version comparison and committed on `dev/ai-studio-preview-v0.2.2` without force-push; each editor contents was compared with its copied source before commit.
- Files: app.js, package.json, server.mjs, styles.css, .env.example, preview-dev.mjs, preview-compat.test.mjs. No real secrets included.

## Validation
- Gemini development environment reported `npm test` 12/12 passing (9 prior + 3 new), build and lint passing. This was a report from AI Studio, not an independent repeat of the GitHub checkout.
- Dot independently exercised the AI Studio private demo: instructor starts a session; zero-response round auto-closes; reveal suppresses low-count distribution; second round: five simulated responses and one player selection, 6/6 received; player submission locks; host closes/reveals; projector shows 6/6 and explanation; finish and personal practice selection saved in demo session.
- Demo is isolated from real participants and persistent records. No Firebase/GCP project provisioned or public deployment initiated.

## Next tasks
1. Replace Python/ReportLab QR dependency with a validated Node QR encoder; retain join-code/link fallback and disable real QR issuance in preview mode. Verify generated image decodes exact URL using synthetic data.
2. Incrementally adapt frontend to React/TypeScript only while preserving state and behavior; keep tests passing.
3. Implement Firebase Auth/Firestore emulator integration before isolated development project and actual QR/mobile/multi-device checks. Do not provision, enable billing, expose keys, deploy or merge main without authorization.
4. Continue safety-culture training content review; all scenarios remain fictional and educational.
