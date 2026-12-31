# CULTURE BINGO v0.2.1 — source-ready import package
This is the same tested local v0.2 runtime repackaged as ordinary source at repository root, not a ZIP-only project. New build inputs: package.json, server.mjs, game.mjs, snapshot-store.mjs, index.html, app.js, styles.css, content-bundle.json. The browser's allowlist serves only UI assets, not content-bundle.json or server source. All content packs are draft/fictional. Local source repackage is not production.

## Local run
Node 22.18+:
    LOCAL_DEMO=1 npm start
    npm test
Host key generated in terminal, local guest tokens only. Default binds loopback. ReportLab for optional QR; in an AI Studio conversion implement a server-side Node QR encoder, not an external QR site.
No automatic public deployment, no Google/Cloud project provisioned. Existing firebase.json and firestore.rules are emulator-only templates with direct client access denied, not deployed.

## AI Studio Build import
1. Select the newly source-ready repository branch. AI Studio's repository picker currently displays the *default branch* (observed main), so if the default is still main and contains only a README, do not import an empty project. Obtain owner authorization before changing default branch or adding the source to main.
2. AI Studio > Build > New app > Add attachment > Import code from GitHub > NSC-EDU-006-CULTURE-BINGO. Check imported tree and package.json. Import is a copy; the interface says automatic sync is not guaranteed. Use GitHub Settings inside the created app to explicitly connect/synchronize a development branch if the feature is available.
3. On import, do not publish the local demo. For private preview only, retain its explicit development flag and access boundary. When converting to React/TypeScript with Firebase, use the handoff instructions below and preserve the existing game/data semantics and visual design.
4. Do not run the local snapshot store as production distributed storage. Create separate development Firebase project only after confirmation of account, location, budget, and intended audience. Verify emulator tests first.
5. Do not accept any arbitrary Gemini proposed runtime changes without checking: server-owned keys, no public answer bundle before reveal, instructor allowlist, guest Auth UID binding, 1-per-round idempotency, server time, QR join and minimum 3 group privacy, no education rankings.
6. Run actual preview/end-to-end test; report browser, real devices and Firebase verification separately. Only deploy publicly with user approval.
## Import conversion prompt
Continue the existing CULTURE BINGO project, do not redesign from scratch. Preserve NSC-EDU-006 designs, domain, all five fictional draft packs and behavioral references from content-bundle.json. Transform UI to React + TypeScript, keep Node server, implement Firebase Auth and Firestore server repository using a distinct authorized development project and emulators; do not provision paid services, publish, push main or expose data/config/keys. Use Firebase anonymous auth for players and approved Google instructor account/allowlist for host. Implement transactions for join/submit/close, server authoritative deadlines, immutable first submission, pack version freeze, reveal after close, aggregate and reconnection. Never send whole content bundle/answer keys to client, use only public DTO. Test browser, QR, 100 HTTP participants, job restart, state leak and authorization. Preserve original files, report edits, commands, outputs, blockers and PROJECT_STATUS.md. Treat existing tested local runtime as baseline. No AI-generated facts or technical plant procedures.
