# Evidence-bound staging candidate bridge · v0.4.6-dev

**NO-GO for actual staging and deployment.** The bridge composes two existing independent offline contracts, the release-pinned staging candidate adapter and the signed evidence approval audit. It is not a server runtime, has no cloud dependencies, connection, SDK, write or deployment actions, and uses no actual release key or actual content signature. Existing adapters, local draft loader, server startup and staging preflight are unchanged.

## Synthetic-only entry point

- `node staging-evidence-bridge.mjs`: reports `BLOCKED_NO_EXTERNAL_PINS`, exits 2.
- `node staging-evidence-bridge.mjs RELEASE_PIN.json EVIDENCE_PIN.json INPUT.json`: reads bounded local JSON regular files. Valid synthetic candidate reports only aggregate counters and `SYNTHETIC_EVIDENCE_BOUND_CANDIDATE_VALIDATED`, exits 2. Invalid input exits 1 with a generic redacted error.
- Module interface: `createStagingEvidenceBridge({releasePin,evidencePin}).loadCandidate({candidate,evidence})`.

The release pin is the existing adapter's schema. The additional independent evidence pin has exactly these fields:

| Field | Value |
|---|---|
| schemaVersion | 1 |
| app | NSC-EDU-006 |
| mode | synthetic_test |
| manifestSha256 | Lowercase SHA-256 matching the release pin's manifest digest |
| evidenceSha256 | Lowercase SHA-256 of the complete canonical JSON evidence list |

The candidate has the existing adapter manifest/archive/events/trust structure. The evidence list uses the existing approval workflow's exact schema. Both external pins must be provided by an independent trusted authority, not computed on demand from untrusted candidate data. The bridge never generates pins, keys, approvals or signatures.

Validation is conjunctive:
1. Exact external pin schemas, same manifest digest and exact pinned evidence digest.
2. Base adapter validates release/version/commit/tree, complete candidate manifest and artifact digests, separate reviewer/publisher signatures, allowed source hosts and active published selectors.
3. Evidence workflow verifies every supplied event's required evidence binding, all six checks and source-proof references, and publisher binding to the exact prior signed review event. Legacy arbitrary approval notes cannot pass this stronger gate even when the old staging adapter accepts them.
4. Each selected pack must be a current evidence-linked release record and have exact matching ID/version/content hash plus an evidence hash. Retired, superseded, draft-only, incomplete or ambiguous records fail closed. No fallback or extra packs are returned.

The scoped reader exposes `listPacks()` with selected ID, version, content hash and evidence hash; `loadPack(id,version,hash,evidenceHash)` returns a detached copy only if all four values match. All other runtime operations are absent. The entire archive/log is audited; unbound legacy events anywhere in the candidate block validation.

## Limits and next gate

Cryptographic verification of supplied inputs is not authoritative attestation, human reviewer identification, source-proof truth, log freshness or deployment authorization. A caller-controlled pin does not establish independent trust. Source-proof records are represented by their digests, not independently inspected here. A future approved staging release requires independently authenticated build provenance and human signoff, anti-rollback/trust rotation procedures, verified source evidence, privacy/security, infrastructure, TTL/cleanup and physical pilot checks. The bridge cannot be used to enable the existing emulator or local-demo server for staging.

Targeted verification: `node --test staging-evidence-bridge.test.mjs staging-adapter.test.mjs approval-workflow.test.mjs` — 19/19 tests passed, including six new bridge tests. Test-only ephemeral Ed25519 signers are used on fabricated pack IDs and content; no real signatures or network access to staging were performed.
