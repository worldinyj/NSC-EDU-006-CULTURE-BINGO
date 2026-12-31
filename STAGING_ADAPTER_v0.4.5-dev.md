# Offline staging adapter contract · v0.4.5-dev

**Decision: NO-GO for actual staging and deployment.** This adapter validates synthetic fixtures only. It has no Firebase Admin SDK, Auth, Firestore, HTTP, configuration from environment variables, credentials or deploy/mutation methods. It is not imported by `server.mjs` and does not enable a new runtime mode. Local demo and loopback Firebase Emulator retain their existing behavior, including draft-only content. Staging preflight remains a separate planning and evidence check.

## Offline entry points

- `node staging-adapter.mjs` (no independent pin): prints `BLOCKED_NO_TRUSTED_RELEASE_PIN`, exits 2.
- `node staging-adapter.mjs RELEASE_PIN.json CANDIDATE.json`: accepts two explicit bounded local JSON files. A valid synthetic snapshot prints only `SYNTHETIC_CANDIDATE_VALIDATED` and aggregate counts/flags, and exits **2**, never an enable signal. Invalid input exits 1 and prints a redacted error code.
- `createOfflineStagingAdapter({releasePin}).loadCandidate(candidate)`: returns a scoped reader. `listPacks()` contains only exact selected pack IDs, versions and review hashes; `loadPack(id,version,hash)` requires all three and returns a detached copy. The embedded status stays `draft` by design: verified external publication is evidenced by the signed events and selector, not by mutating the payload. These are server-side review APIs, not a browser route.

The pin and candidate are **separate trust inputs**. Operators must never derive a trusted pin from candidate input or accept a pair supplied by an untrusted candidate producer.

| Input | Exact fields |
| --- | --- |
| External release pin | `schemaVersion` (1), `app` (NSC-EDU-006), `mode` (synthetic_test), `release`, `manifestSha256` |
| Candidate | `manifest`, `bundle`, `events`, `trust` |
| Candidate manifest | `schemaVersion`, `app`, `mode`, `release`, `bundleSha256`, `eventsSha256`, `trustSha256`, `sourceHosts`, `packs` |
| Release tuple | `version` (development version), `commit`, `tree` (full 40-hex Git IDs) |
| Explicit pack selector | `packId`, `version` (positive integer), `hash` (content-review hash of pack + shared references) |

Digests are lowercase SHA-256 of canonical JSON from `content-review.mjs`, not raw file bytes. The pin binds the entire manifest. The manifest separately pins the exact archive, review-event list, curated public-key trust and explicitly permitted source hosts. Matching all digest and version fields is necessary but is not sufficient: the existing content verifier must also validate the distinct trusted reviewer and publisher signatures. Selectors must match currently published versions in that pinned log. Draft-only, reviewed-only, retired and superseded selectors fail; no fallback or extra published pack is loaded. A valid pinned snapshot does not prove it is the latest authoritative snapshot.

## Before a real adapter could be approved

1. Obtain release-owner authorization and verify build provenance independently (release/artifact identity, trusted distribution of pins, trust rotation/revocation, latest authoritative event log and anti-rollback policy). The current code does not fetch or attest Git, confirm owner identity, verify an external release signature or prove log freshness. A caller-controlled pin is not proof of release trust.
2. Keep the approved-only reader separate from local draft loading. Build a separately reviewed runtime factory with a verified isolated staging project, managed credentials, canonical authenticated instructor allowlist, revocation and anonymous session binding. Do not route real staging through the current emulator guard or add a fallback.
3. Obtain the remaining signed evidence: source rights, privacy and consent, isolated resources, IAM, budget/stop controls, authenticated staging smoke, TTL/recursive cleanup, redaction/alerts, rollback, and physical pilot acceptance. Preflight or a complete synthetic fixture is not deployment approval.

Verification: `node --test staging-adapter.test.mjs staging-preflight.test.mjs content-review.test.mjs` ran **21/21** tests, including six adapter tests and entry-point/loopback HTTP guards. Only synthetic fixture signers are generated; no real staging, Firebase service, release keys or deployment was used.
