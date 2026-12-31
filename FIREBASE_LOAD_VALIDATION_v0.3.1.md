# NSC-EDU-006 CULTURE BINGO — v0.3.1-dev independent load validation

2026-12-31 KST. Base: `dev/ai-studio-firebase-v0.3.0-dev` commit `58543d413233e9526aedafff35e30127f0dfef68`. All tests run against an isolated local synthetic `demo-nsc-edu-006` Firebase project; no real enrollment, cloud resources, billing, credentials or deployment.

## Independent validation of v0.3.0

- Direct GitHub checkout, OpenJDK 21.0.13.1, Node v24.24.0, Firebase CLI 15.39.0, local Firestore emulator v1.22.0. `npm install --ignore-scripts --package-lock=false` resolved dependency ranges locally; this independent run does not certify the exact Bun dependency graph (AI Studio separately reported its Bun lock audit found 0 issues among 145 packages).
- `npm test`: **17/17** passed, including QR independent SVG/PNG reverse decoding and local simulated 100 HTTP guests.
- `firebase emulators:exec --only auth,firestore --project demo-nsc-edu-006 'node --test firebase-full-emulator.integration.mjs'`: both emulators started. Real Auth/Firestore test **1/1 passed** (10 guests, concurrent transactions, direct-client rule denial, server deadline, restart/reveal). The inner script returned 0. Firebase CLI reported an unexpected error after shutting down and returned 2; this is separate from the successful test assertion result and must be investigated for CI reliability.

## Revealed real 100-participant admission bottleneck

A simultaneous 100-token join stress case produced **1 HTTP 200, 99 HTTP 500** in 21.65 seconds. Firestore emulator logged `Transaction lock timeout`. The original admission transaction updates the single session `rosterCount` document, producing contention. This result was NOT a passing load test, despite the lower-load and in-memory checks passing.

## Fix and final retest

- `firestore-repository.mjs`: bounded per-join-code queue serializes only admission transactions within one Node server instance. Firestore transaction retains authoritative roster limits, session phase and member idempotency, and uses current time inside transaction. Rejected work does not block following requests. Queue saturation, ABORTED and DEADLINE_EXCEEDED return retryable 503 `JOIN_BUSY` rather than generic 500. The queue is not a cross-instance distributed lock; horizontally scaled deployment still needs a multi-instance load test.
- `firebase-join-queue.test.mjs`: two tests cover 100 queued tasks, one rejection, clean-up, bounded queue and different-code independence. `firebase-load-emulator.integration.mjs`: 100 synthetic token holders, concurrent joins and submissions, extra participant capacity rejection, rejoin idempotency, repeat/changed submission behavior, deadline and restart recovery, direct DB Rules denial and 100-person result aggregation.
- Added `npm run test:load-emulator` (requires Firebase CLI and Java). Package v0.3.1-dev. Actual retest: **100/100 joins HTTP 200 in 2.470 s**, **100/100 submissions HTTP 200 in 0.915 s**; other assertions and test case **1/1 passed** in 6.137 s. `npm test`: **19/19 passed**; build passed. Firebase CLI again reported exit 2 after successful inner test and emulator shutdown. Not a clean end-to-end CLI exit.

## Remaining gates

1. Investigate CLI shutdown warning; Firebase CLI v16 announces future Java 25+ requirement. Current CLI 15.39.0 ran the tests on Java 21.
2. Test actual phones/QR camera, client reconnect and touch layout; support 503 join retry UX without repeating requests after receipt.
3. Multi-instance contention/100 simultaneous participants under real network conditions, authentication integration in React/TS and approved isolated Firebase development environment. Do not extrapolate loopback measurements to production.
4. No publicly deployed game, real user data or cloud project created. The existing AI Studio app is still the v0.3.0 code version; this load fix was made locally from the preserved source and needs an explicit follow-on sync into AI Studio, without replacing the GitHub default branch.
