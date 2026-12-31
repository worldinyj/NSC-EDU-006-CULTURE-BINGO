# CULTURE BINGO — local MVP v0.1 (NSC-EDU-006)
Actual HTTP client/server, 5 fictional draft packs, server-owned rounds and bingo state. This is a development prototype, **not a deployed service**. Local memory repository loses state when the Node process restarts. Firebase Auth/Firestore and AI Studio deployment are future stages; do not publish this demo to the internet.

## Run
Node.js 22.18+ or 24. No required npm runtime dependencies. Optional QR generation runs a local Python script using ReportLab; install it if permitted.
    python3 -m pip install reportlab
    LOCAL_DEMO=1 node src/server.mjs

Open http://127.0.0.1:3000/host in one browser and use the random instructor key printed once in the local terminal. Choose a content pack, 8 rounds, time, create class. In separate browser sessions open http://127.0.0.1:3000/join (or instructor join link) and enter the six-digit code; choose tile or pass, submit, wait for instructor close + reveal. The projector view is read-only UI backed by instructor login. Host can then reveal and move to next round. At finish choose a practice action.
Use a second browser profile/private window for separate participant sessions; each browser tab has sessionStorage state. Page reload in the same tab retrieves server state and fixed card.
Time-based close is enforced by server; no local UI override. Individual scores are not ranked.

### Controlled private LAN (optional; do not expose publicly)
Only if you have permission on a trusted local training network and understand this is unauthenticated network transport (HTTP, local demo), bind to LAN:
    LOCAL_DEMO=1 LOCAL_DEMO_ALLOW_LAN=1 HOST=0.0.0.0 PUBLIC_BASE_URL=http://YOUR_COMPUTER_LAN_IP:3000 node src/server.mjs
Replace YOUR_COMPUTER_LAN_IP with the actual host IP; ensure devices share permitted network and firewall allows connection. QR uses that base URL, not localhost. Never expose this port publicly or tunnel the demo on a public service. QR may be unavailable if ReportLab is absent: use the join URL/code. Instructor authentication is a temporary local key and bearer token, not production identity.

## Structure
- src/game.mjs — in-memory state, permissions, round engine, board shuffle, duplicate/deadline checks, result publication.
- src/server.mjs — Node HTTP, token auth, public view allowlist, API, static assets, QR route.
- public — browser UI, server poll 1.5s, role-specific screens, no answer keys in client files.
- content/ — 10 principles/40 attributes, 40 role summaries, 5 draft JSON packs and schema.
- tests/ — Node test runner, domain and real HTTP integration, including 100 guests.
- tools/validate-content.py — separate development content integrity checks. Python jsonschema dependency.
- tools/qr.py — optional local QR rendering with ReportLab.

## Verify
    npm test
    python3 tools/validate-content.py
The HTTP test uses 100 independent guest tokens over a loopback HTTP server using simulated time, asserts exact submissions, duplicate/late rejection, hidden answer fields, reveal, eight rounds and practice. QR SVG generation tested if ReportLab present; physical camera scan and browser layout, actual devices/classroom Wi-Fi not verified yet. No production auth/storage, no deployment, no claim of real education results.

## Architectural note
React, TypeScript runtime packages and Firebase SDKs were not installed in the current development environment, and external package installation was not available. To avoid blocking, this first executable local build uses Node native HTTP and framework-free browser JS. The domain/service boundaries and API contract can be ported to the intended React/TypeScript/Firebase adapters in the next milestone. Only local demo mode starts; it fails closed otherwise. Move persistent state, strong authentication, transaction guarantees, cleanup, production rate limits and deployment configuration to a separate approved environment. Firestore rules and actual AI Studio Build are not yet checked.
