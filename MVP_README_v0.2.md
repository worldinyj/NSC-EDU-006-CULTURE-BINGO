# CULTURE BINGO — local MVP v0.2
NSC-EDU-006, server-backed development prototype. v0.2 adds atomic local snapshots, session/board/reply restoration, hashed session tokens at rest, local instructor recovery, and token revocation. All five packs are fictional draft education examples. **Not approved or deployed for production.** Firebase, React/TypeScript build, and real classroom/browser compatibility still require verification.

## Start on your computer
Node.js 22.18+ or 24; no mandatory npm runtime dependencies. Optional QR generator requires Python + ReportLab. If permitted, install:
    python3 -m pip install reportlab
Run locally:
    LOCAL_DEMO=1 node src/server.mjs
Open http://127.0.0.1:3000/host. Enter the randomly generated instructor key from local terminal. Select content pack, rounds and timer, create session. Join from separate browser sessions using the six-digit code or QR URL. Use separate profiles/private windows for independent participants. The server owns all state and does not send answer keys before reveal. Start → select/pass → close → reveal → next → finish → practice.
For actual QR scan, phones must reach the same approved network. See controlled LAN below. The local key is a demo credential, not enterprise authentication.

## New: durable local development storage
- Default CLI state snapshot: data/local.state.json; DATA_FILE can select another private path. Snapshot includes sessions, boards, accepted submissions, round state, practice and hashed auth tokens (no raw tokens or host key); chmod 0600 on supported OS and private directory.
- Atomic temp file/write/fsync/rename; the server confirms successful mutation only after snapshot storage, refuses further mutations on storage failure. It prevents two processes writing the same file via process lock. A live server must be stopped before changing paths. State is local single-process, not distributed production storage.
- Stop with Ctrl+C; restart the same command. Session expires at original 4h TTL; active tab's guest bearer/sessionStorage can restore the same board and submission receipt. Timeouts elapsed during downtime are closed on next state check. Same idempotency key returns old receipt, not a second vote.
- Instructor can sign in again with the new terminal key and recover existing sessions via the host list. The local demo is one instructor identity; separate instructor accounts and user ownership are required in Firebase. Logout revokes the token server-side and persists revocation. Losing guest browser storage creates a new guest: there is no identity-recovery claim.
- On corrupted snapshot, startup fails closed rather than overwriting. Back up private state separately if needed; do not commit snapshots, lock files, backups, or runtime secrets. Review retention before operation.

## Controlled LAN (optional)
Never expose this HTTP local demo to the internet, use a tunnel, or use production credentials. To test on a permitted, trusted private training network only:
    LOCAL_DEMO=1 LOCAL_DEMO_ALLOW_LAN=1 HOST=0.0.0.0 PUBLIC_BASE_URL=http://YOUR_COMPUTER_LAN_IP:3000 node src/server.mjs
Replace YOUR_COMPUTER_LAN_IP with your actual device IP; verify network and firewall permissions. QR encodes that join URL. If QR generation is unavailable, use the URL/code. No camera scan or classroom network test has yet been verified.

## Source tree
src/game.mjs (domain/state) · src/server.mjs (HTTP API/auth/role) · src/snapshot-store.mjs (local durability) · public/ (UI) · content/ (10/40, 40 curated role behaviors, five draft packs) · tests/ (unit/HTTP/persistence/render contract) · e2e/browser.mjs (optional real-browser test) · firebase/ (Emulator config and deny-all client Rules draft, integration design).

## Test
    npm test
    python3 tools/validate-content.py
The 8 Node test groups include domain, actual 100 HTTP guests (memory), separate 100 HTTP guests using durable storage and restart, privacy controls, token revocation/re-login, corrupted snapshot fail-closed and frontend markup state contract with DOM stub. All passed in local development tests. Browser render test is not browser visual/compatibility test. In the current environment, Playwright package was present but Chromium executable was absent; actual browser E2E could not launch.
On an authorized developer computer:
    npm install --save-dev playwright
    npx playwright install chromium
    node e2e/browser.mjs
The script verifies 390px mobile guest viewport, instructor login/QR code entry, round start, submitted answer, reveal, page reload, projector. This test has been written but not executed in real Chromium. Real iOS Safari and phone camera tests are separate.

## Firebase and AI Studio
firebase/README.md documents the Firestore repository transaction, Auth/allowlist, Emulator checks and deployment gates. Firebase SDK/CLI/network access unavailable here; no Firebase project was created or connected, no live Rules deployment, no costs. Current local version uses Node native HTTP and vanilla JS only. Production repository transaction guarantees, authenticated instructor accounts and Firebase SDK migration remain pending. Use the AI Studio Build prompt in planning-docs and choose an isolated authorized development environment; do not deploy local demo publicly.
