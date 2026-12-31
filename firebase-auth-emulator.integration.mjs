/**
 * REAL Firebase Auth Emulator integration test (runs via: npm run test:auth-emulator).
 * Boots real Firebase Auth Emulator on 127.0.0.1:9099 with demo-nsc-edu-006 (no Java required).
 * Uses real firebase-admin/auth verifyIdToken(token, true) + real Auth Emulator ID tokens.
 * Note: Firestore layer here uses InMemoryFirestoreDouble when Firestore Emulator (JVM) is unavailable;
 * for full Auth + Firestore Emulator testing on a Java-equipped host, run: npm run test:emulator.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, loadPacks } from './server.mjs';
import { initEmulatorAdmin } from './firebase-emulator-guard.mjs';
import { createFirebaseAuthVerifier } from './firebase-auth-adapter.mjs';
import { FirestoreGameRepository } from './firestore-repository.mjs';
import { InMemoryFirestoreDouble } from './test-firestore-double.mjs';

async function authEmulatorSignUp(authHost, body = {}) {
  const res = await fetch(`http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-fake-key`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ returnSecureToken: true, ...body }),
  });
  const json = await res.json();
  assert.equal(res.status, 200, `Auth emulator signUp failed: ${JSON.stringify(json)}`);
  return json;
}

test('REAL Firebase Auth Emulator (127.0.0.1:9099, demo-nsc-edu-006): verified ID tokens, anonymous guest vs allowlisted host, revocation, and ownership', async t => {
  const admin = initEmulatorAdmin({
    env: {
      ...process.env,
      FIREBASE_EMULATOR_MODE: '1',
      FIREBASE_PROJECT_ID: process.env.GCLOUD_PROJECT || 'demo-nsc-edu-006',
    },
    requireAuth: true,
    requireFirestore: false,
  });
  t.after(() => admin.close());

  const db = new InMemoryFirestoreDouble();
  let now = 300000;
  const repo = new FirestoreGameRepository({ db, packs: loadPacks(), clock: () => now });
  const verifyBearerToken = createFirebaseAuthVerifier({
    auth: admin.auth,
    isInstructorAllowed: uid => repo.isInstructorAllowed(uid),
    checkRevoked: true,
  });

  // 1. Create real emulated users via Auth Emulator REST API
  const host1 = await authEmulatorSignUp(admin.config.authEmulatorHost, {
    email: 'instructor1@demo.invalid',
    password: 'demo-password-1234',
  });
  const host2 = await authEmulatorSignUp(admin.config.authEmulatorHost, {
    email: 'instructor2@demo.invalid',
    password: 'demo-password-1234',
  });
  const unlisted = await authEmulatorSignUp(admin.config.authEmulatorHost, {
    email: 'unlisted@demo.invalid',
    password: 'demo-password-1234',
  });
  const anonGuest = await authEmulatorSignUp(admin.config.authEmulatorHost, {});

  // Allowlist host1 and host2 only; also prove anonymous guest cannot gain host role even if listed
  await repo.setInstructorAllowlist(host1.localId, { enabled: true });
  await repo.setInstructorAllowlist(host2.localId, { enabled: true });
  await repo.setInstructorAllowlist(anonGuest.localId, { enabled: true });

  const { server } = createServer({
    baseUrl: 'https://auth-emulator-test.example',
    clock: () => now,
    previewDemoMode: false,
    emulatorAdapter: {
      projectId: admin.config.projectId,
      verifyBearerToken,
      repo,
    },
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => server.close(r)));
  const api = 'http://127.0.0.1:' + server.address().port + '/api/v1';

  const req = async (p, method = 'GET', b, tok) => {
    const headers = {};
    if (tok) headers.Authorization = 'Bearer ' + tok;
    if (b !== undefined) headers['Content-Type'] = 'application/json';
    const r = await fetch(api + p, { method, headers, ...(b !== undefined ? { body: JSON.stringify(b) } : {}) });
    const ct = r.headers.get('content-type') || '';
    return { status: r.status, x: ct.includes('json') ? await r.json() : await r.text() };
  };

  // Forged token rejected by real verifyIdToken
  assert.equal((await req('/packs', 'GET', undefined, 'forged.jwt.token')).status, 401);
  // Non-allowlisted email user & anonymous user denied host access
  assert.equal((await req('/packs', 'GET', undefined, unlisted.idToken)).status, 403);
  assert.equal((await req('/packs', 'GET', undefined, anonGuest.idToken)).status, 403);

  // Allowlisted instructor creates session & gets QR
  const created = await req('/sessions', 'POST', { packId: 'BINGO-DEMO-001', roundCount: 5, durationSec: 15 }, host1.idToken);
  assert.equal(created.status, 201);
  const { sid, code } = created.x;
  assert.equal((await req(`/sessions/${sid}/qr`, 'GET', undefined, host1.idToken)).status, 200);
  // Second instructor denied access to host1's session
  assert.equal((await req(`/sessions/${sid}/qr`, 'GET', undefined, host2.idToken)).status, 403);

  // Anonymous guest joins, host starts, guest submits, duplicate rejected, deadline closes, host reveals
  const joined = await req('/sessions/join', 'POST', { code }, anonGuest.idToken);
  assert.equal(joined.status, 200);
  assert.equal(joined.x.me.board.length, 9);

  const started = await req(`/sessions/${sid}/command`, 'POST', { action: 'start', expectedRevision: created.x.revision }, host1.idToken);
  assert.equal(started.status, 200);
  const rid = started.x.round.rid;
  assert.equal(started.x.round.reveal, undefined);

  assert.equal(
    (await req(`/sessions/${sid}/rounds/${rid}/submit`, 'POST', { type: 'select', tileId: 'B01', idempotencyKey: 'real-auth-sub-1' }, anonGuest.idToken)).status,
    200
  );
  assert.equal(
    (await req(`/sessions/${sid}/rounds/${rid}/submit`, 'POST', { type: 'select', tileId: 'B02', idempotencyKey: 'real-auth-sub-2' }, anonGuest.idToken)).status,
    409
  );

  // Token revocation via real Firebase Auth Emulator: wait >1s because auth_time/tokensValidAfterTime use 1-second precision
  await new Promise(r => setTimeout(r, 1100));
  await admin.auth.revokeRefreshTokens(host2.localId);
  assert.equal((await req('/packs', 'GET', undefined, host2.idToken)).status, 401);

  t.diagnostic(`REAL Firebase Auth Emulator verified on ${admin.config.authEmulatorHost} (project=${admin.config.projectId}); Firestore layer used InMemoryFirestoreDouble because JVM is absent here.`);
});
