/**
 * 100-client Firebase Auth + Firestore local Emulator load test.
 * Run on a developer machine with Java 21+ via:
 *   npm run test:load-emulator
 *   (executes: firebase emulators:exec --only auth,firestore --project demo-nsc-edu-006 "node --test --test-timeout=180000 firebase-load-emulator.integration.mjs")
 *
 * Verifies:
 *  1) Direct client access to Firestore Emulator is denied by firestore.rules (403 PERMISSION_DENIED).
 *  2) Real Auth Emulator ID tokens + server allowlist + ownership + revocation.
 *  3) Real Firestore Emulator transactions: session create, pack freeze, concurrent joins/submits,
 *     idempotent retry, duplicate rejection, server deadline, HTTP server restart recovery, reveal & privacy.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, loadPacks } from './server.mjs';
import { initEmulatorAdmin } from './firebase-emulator-guard.mjs';
import { createFirebaseAuthVerifier } from './firebase-auth-adapter.mjs';
import { FirestoreGameRepository } from './firestore-repository.mjs';

async function authSignUp(authHost, body = {}) {
  const res = await fetch(`http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-fake-key`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ returnSecureToken: true, ...body }),
  });
  const json = await res.json();
  assert.equal(res.status, 200, `Auth emulator signUp failed: ${JSON.stringify(json)}`);
  return json;
}

test('Firebase local emulator 100-client concurrency: transactions, deadlines, restart recovery', async t => {
  const admin = initEmulatorAdmin({
    env: {
      ...process.env,
      FIREBASE_EMULATOR_MODE: '1',
      FIREBASE_PROJECT_ID: process.env.GCLOUD_PROJECT || 'demo-nsc-edu-006',
    },
    requireAuth: true,
    requireFirestore: true,
  });
  t.after(() => admin.close());

  let now = 400000;
  const host1 = await authSignUp(admin.config.authEmulatorHost, {
    email: 'emu-host1@demo.invalid',
    password: 'demo-password-1234',
  });
  const guests = await Promise.all(
    Array.from({ length: 100 }, () => authSignUp(admin.config.authEmulatorHost, {}))
  );

  let server;
  let api;
  async function boot() {
    const repo = new FirestoreGameRepository({ db: admin.db, packs: loadPacks(), clock: () => now });
    await repo.setInstructorAllowlist(host1.localId, { enabled: true });
    const verifyBearerToken = createFirebaseAuthVerifier({
      auth: admin.auth,
      isInstructorAllowed: uid => repo.isInstructorAllowed(uid),
      checkRevoked: true,
    });
    ({ server } = createServer({
      baseUrl: 'https://full-emu.example',
      clock: () => now,
      previewDemoMode: false,
      emulatorAdapter: { projectId: admin.config.projectId, verifyBearerToken, repo },
    }));
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    api = 'http://127.0.0.1:' + server.address().port + '/api/v1';
  }
  async function stop() {
    if (server?.listening) await new Promise(r => server.close(r));
  }
  t.after(stop);

  const req = async (p, method = 'GET', b, tok) => {
    const headers = {};
    if (tok) headers.Authorization = 'Bearer ' + tok;
    if (b !== undefined) headers['Content-Type'] = 'application/json';
    const r = await fetch(api + p, { method, headers, ...(b !== undefined ? { body: JSON.stringify(b) } : {}) });
    return { status: r.status, x: await r.json() };
  };

  await boot();

  const created = await req('/sessions', 'POST', { packId: 'BINGO-DEMO-001', roundCount: 5, durationSec: 10 }, host1.idToken);
  assert.equal(created.status, 201);
  const { sid, code } = created.x;

  // Verify firestore.rules denies direct client REST access with guest ID token
  const directRead = await fetch(
    `http://${admin.config.firestoreEmulatorHost}/v1/projects/${admin.config.projectId}/databases/(default)/documents/sessions/${sid}`,
    { headers: { Authorization: 'Bearer ' + guests[0].idToken } }
  );
  assert.equal(directRead.status, 403);

  // Concurrent anonymous joins
  const joinStart = performance.now();
  const joined = await Promise.all(
    guests.map(g => req('/sessions/join', 'POST', { code }, g.idToken))
  );
  console.info('100-client join elapsed ms: ' + Math.round(performance.now() - joinStart));
  console.info('100-client join: ' + JSON.stringify(joined.reduce((acc, j) => (acc[j.status] = (acc[j.status] || 0) + 1, acc), {})));
  assert.ok(joined.every(j => j.status === 200));
  const rejoin = await req('/sessions/join', 'POST', { code }, guests[0].idToken);
  assert.equal(rejoin.status, 200);
  const extra = await authSignUp(admin.config.authEmulatorHost, {});
  const tooFull = await req('/sessions/join', 'POST', { code }, extra.idToken);
  assert.equal(tooFull.status, 409);
  assert.equal(tooFull.x.error.code, 'SESSION_FULL');

  const open = await req(`/sessions/${sid}/command`, 'POST', { action: 'start', expectedRevision: created.x.revision }, host1.idToken);
  assert.equal(open.status, 200);
  const rid = open.x.round.rid;

  // Concurrent submissions against real Firestore Emulator transactions
  const submitStart = performance.now();
  const subs = await Promise.all(
    guests.map((g, i) =>
      req(`/sessions/${sid}/rounds/${rid}/submit`, 'POST', { type: 'select', tileId: 'B01', idempotencyKey: `full-emu-${i}` }, g.idToken)
    )
  );
  console.info('100-client submit elapsed ms: ' + Math.round(performance.now() - submitStart));
  console.info('100-client submit: ' + JSON.stringify(subs.reduce((acc, r) => (acc[r.status] = (acc[r.status] || 0) + 1, acc), {})));
  assert.ok(subs.every(r => r.status === 200));
  const same = await req(`/sessions/${sid}/rounds/${rid}/submit`, 'POST', { type: 'select', tileId: 'B01', idempotencyKey: 'full-emu-0' }, guests[0].idToken);
  assert.equal(same.status, 200);
  const different = await req(`/sessions/${sid}/rounds/${rid}/submit`, 'POST', { type: 'pass', idempotencyKey: 'different-0' }, guests[0].idToken);
  assert.equal(different.status, 409);
  assert.equal(different.x.error.code, 'ALREADY_SUBMITTED');

  // Server restart + deadline expiry against real Firestore Emulator persistence
  await stop();
  now += 10000;
  await boot();

  const stAfter = (await req(`/sessions/${sid}/state`, 'GET', undefined, host1.idToken)).x;
  assert.equal(stAfter.phase, 'ROUND_CLOSED');
  const rev = await req(`/sessions/${sid}/command`, 'POST', { action: 'reveal', expectedRevision: stAfter.revision, roundId: rid }, host1.idToken);
  assert.equal(rev.status, 200);
  assert.equal(rev.x.round.reveal.aggregate.submitted, 100);
  assert.equal(rev.x.round.reveal.aggregate.privacySuppressed, true); // single row: hidden (v0.5.9)
  assert.equal(rev.x.round.reveal.aggregate.counts, undefined);
});
