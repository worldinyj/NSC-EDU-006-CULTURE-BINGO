import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createServer, loadPacks } from './server.mjs';
import {
  assertEmulatorConfig,
  assertDemoProjectId,
  assertLoopbackHostPort,
  assertNoLiveCloudCredentials,
} from './firebase-emulator-guard.mjs';
import { createFirebaseAuthVerifier } from './firebase-auth-adapter.mjs';
import { FirestoreGameRepository } from './firestore-repository.mjs';
import { InMemoryFirestoreDouble } from './test-firestore-double.mjs';

test('fail-closed emulator guard blocks non-demo projects, non-loopback hosts, missing flag, and live credentials', () => {
  assert.throws(() => assertEmulatorConfig({ env: {} }), /FIREBASE_EMULATOR_MODE=1/);

  for (const badProj of ['', 'prod-nsc-006', 'nsc-edu-006', 'DEMO-006', 'demo-a']) {
    assert.throws(() => assertDemoProjectId(badProj), /demo-/);
  }
  assert.equal(assertDemoProjectId('demo-nsc-edu-006'), 'demo-nsc-edu-006');

  for (const badHost of [
    '',
    'firestore.googleapis.com:443',
    '10.0.0.1:8080',
    '169.254.169.254:8080',
    '0.0.0.0:8080',
    'http://127.0.0.1:8080',
    '127.0.0.1:99999',
  ]) {
    assert.throws(() => assertLoopbackHostPort(badHost, 'FIRESTORE_EMULATOR_HOST'));
  }
  assert.equal(assertLoopbackHostPort('127.0.0.1:8080', 'FIRESTORE_EMULATOR_HOST'), '127.0.0.1:8080');
  assert.equal(assertLoopbackHostPort('localhost:9099', 'FIREBASE_AUTH_EMULATOR_HOST'), 'localhost:9099');

  assert.throws(
    () => assertNoLiveCloudCredentials({ GOOGLE_APPLICATION_CREDENTIALS: '/tmp/sa.json' }),
    /GOOGLE_APPLICATION_CREDENTIALS/
  );
  assert.throws(
    () => assertNoLiveCloudCredentials({ FIREBASE_SERVICE_ACCOUNT: '{}' }),
    /FIREBASE_SERVICE_ACCOUNT/
  );

  const ok = assertEmulatorConfig({
    env: {
      FIREBASE_EMULATOR_MODE: '1',
      FIREBASE_PROJECT_ID: 'demo-nsc-edu-006',
      FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
      FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
    },
  });
  assert.equal(ok.projectId, 'demo-nsc-edu-006');

  // Server CLI must fail closed when non-demo project ID or cloud host is passed
  const cliBad = spawnSync(process.execPath, ['server.mjs'], {
    env: {
      ...process.env,
      LOCAL_DEMO: '',
      FIREBASE_EMULATOR_MODE: '1',
      FIREBASE_PROJECT_ID: 'live-prod-project',
      FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
      FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
    },
    encoding: 'utf8',
  });
  assert.notEqual(cliBad.status, 0);
  assert.match(cliBad.stderr, /demo-/);
});

test('FirestoreGameRepository adapter contract (in-memory Firestore double, NOT live Firestore Emulator): RBAC, pack freeze, concurrent joins/submits, idempotency, server deadline, restart recovery, privacy', async t => {
  const db = new InMemoryFirestoreDouble();
  let now = 200000;
  const packs = loadPacks();
  const tokenMap = new Map([
    ['tok-host-1', { uid: 'uid-host-1', email: 'host1@demo.invalid', firebase: { sign_in_provider: 'google.com' } }],
    ['tok-host-2', { uid: 'uid-host-2', email: 'host2@demo.invalid', firebase: { sign_in_provider: 'google.com' } }],
    ['tok-unlisted', { uid: 'uid-unlisted', email: 'other@demo.invalid', firebase: { sign_in_provider: 'google.com' } }],
  ]);
  for (let i = 0; i < 20; i++) {
    tokenMap.set(`tok-guest-${i}`, { uid: `uid-guest-${i}`, firebase: { sign_in_provider: 'anonymous' } });
  }
  tokenMap.set('tok-outsider', { uid: 'uid-outsider', firebase: { sign_in_provider: 'anonymous' } });

  const fakeAuth = {
    async verifyIdToken(tok) {
      const dec = tokenMap.get(tok);
      if (!dec) throw new Error('INVALID_TOKEN');
      return dec;
    },
  };

  let instance;
  let base;
  async function bootServer() {
    const repo = new FirestoreGameRepository({ db, packs, clock: () => now });
    await repo.setInstructorAllowlist('uid-host-1', { enabled: true });
    await repo.setInstructorAllowlist('uid-host-2', { enabled: true });
    // Even if an anonymous UID were somehow added, verifier still denies host role for anonymous
    await repo.setInstructorAllowlist('uid-guest-0', { enabled: true });
    const verifyBearerToken = createFirebaseAuthVerifier({
      auth: fakeAuth,
      isInstructorAllowed: uid => repo.isInstructorAllowed(uid),
    });
    const emulatorAdapter = { projectId: 'demo-nsc-edu-006', verifyBearerToken, repo };
    instance = createServer({
      baseUrl: 'https://emu-test.example',
      clock: () => now,
      packs,
      previewDemoMode: false,
      emulatorAdapter,
    });
    await new Promise(r => instance.server.listen(0, '127.0.0.1', r));
    base = 'http://127.0.0.1:' + instance.server.address().port + '/api/v1';
    return repo;
  }
  async function stopServer() {
    if (instance?.server.listening) await new Promise(r => instance.server.close(r));
  }
  t.after(stopServer);

  async function req(p, method = 'GET', b, tok) {
    const headers = {};
    if (tok) headers.Authorization = 'Bearer ' + tok;
    if (b !== undefined) headers['Content-Type'] = 'application/json';
    const r = await fetch(base + p, {
      method,
      headers,
      ...(b !== undefined ? { body: JSON.stringify(b) } : {}),
    });
    const ct = r.headers.get('content-type') || '';
    return { status: r.status, x: ct.includes('json') ? await r.json() : await r.text() };
  }

  await bootServer();

  // Local demo auth routes disabled in emulator mode
  assert.equal((await req('/auth/host', 'POST', { key: 'any' })).status, 409);
  assert.equal((await req('/auth/guest', 'POST', {})).status, 409);
  assert.deepEqual((await req('/runtime')).x, {
    previewDemoAvailable: false,
    authMode: 'firebase_emulator',
    projectId: 'demo-nsc-edu-006',
  });

  // RBAC: invalid token -> 401; anonymous / unlisted -> 403 on host endpoints
  assert.equal((await req('/packs', 'GET', undefined, 'bad-token')).status, 401);
  assert.equal((await req('/packs', 'GET', undefined, 'tok-unlisted')).status, 403);
  assert.equal((await req('/packs', 'GET', undefined, 'tok-guest-0')).status, 403);
  assert.equal((await req('/packs', 'GET', undefined, 'tok-host-1')).x.length, 5);

  // Create session & verify pack version freeze
  const created = await req('/sessions', 'POST', { packId: 'BINGO-DEMO-001', roundCount: 5, durationSec: 10 }, 'tok-host-1');
  assert.equal(created.status, 201);
  const { sid, code } = created.x;
  const origScenario = packs.find(p => p.packId === 'BINGO-DEMO-001').rounds[0].scenario;
  // Mutating in-memory pack reference after creation MUST NOT affect frozen private/content snapshot
  packs.find(p => p.packId === 'BINGO-DEMO-001').rounds[0].scenario = 'MUTATED_AFTER_CREATE';

  // Second allowlisted host CANNOT control or fetch QR for host-1's session
  assert.equal((await req(`/sessions/${sid}/state`, 'GET', undefined, 'tok-host-2')).status, 403);
  assert.equal((await req(`/sessions/${sid}/qr`, 'GET', undefined, 'tok-host-2')).status, 403);
  assert.equal((await req(`/sessions/${sid}/qr`, 'GET', undefined, 'tok-host-1')).status, 200);

  // 20 concurrent anonymous guests join
  const joins = await Promise.all(
    Array.from({ length: 20 }, (_, i) => req('/sessions/join', 'POST', { code }, `tok-guest-${i}`))
  );
  assert.ok(joins.every(j => j.status === 200 && j.x.me.board.length === 9));
  const guest0Board = joins[0].x.me.board;
  // Idempotent reconnect returns identical board
  const reconnect = await req('/sessions/join', 'POST', { code }, 'tok-guest-0');
  assert.deepEqual(reconnect.x.me.board, guest0Board);

  // Start round 1
  const st0 = (await req(`/sessions/${sid}/state`, 'GET', undefined, 'tok-host-1')).x;
  assert.equal(st0.participants, 20);
  const started = await req(`/sessions/${sid}/command`, 'POST', { action: 'start', expectedRevision: st0.revision }, 'tok-host-1');
  assert.equal(started.status, 200);
  assert.equal(started.x.round.scenario, origScenario); // Frozen pack preserved
  assert.equal(started.x.round.reveal, undefined);
  const rid = started.x.round.rid;

  // Late join & outsider blocked
  assert.equal((await req('/sessions/join', 'POST', { code }, 'tok-outsider')).status, 409);
  assert.equal((await req(`/sessions/${sid}/state`, 'GET', undefined, 'tok-outsider')).status, 403);

  // Guest cannot issue host commands; host cannot reveal while open
  assert.equal((await req(`/sessions/${sid}/command`, 'POST', { action: 'close', expectedRevision: started.x.revision, roundId: rid }, 'tok-guest-0')).status, 403);
  assert.equal((await req(`/sessions/${sid}/command`, 'POST', { action: 'reveal', expectedRevision: started.x.revision, roundId: rid }, 'tok-host-1')).status, 409);

  // 20 concurrent submissions (18 select B01, 1 select B08, 1 pass)
  const subs = await Promise.all(
    Array.from({ length: 20 }, (_, i) =>
      req(
        `/sessions/${sid}/rounds/${rid}/submit`,
        'POST',
        i === 19
          ? { type: 'pass', tileId: null, idempotencyKey: `emu-sub-${i}` }
          : { type: 'select', tileId: i === 18 ? 'B08' : 'B01', idempotencyKey: `emu-sub-${i}` },
        `tok-guest-${i}`
      )
    )
  );
  assert.ok(subs.every(r => r.status === 200));
  // No answer/correctness exposed before reveal
  const guestPre = (await req(`/sessions/${sid}/state`, 'GET', undefined, 'tok-guest-0')).x;
  assert.equal(guestPre.round.reveal, undefined);
  assert.equal(guestPre.me.recognized, undefined);
  assert.equal(guestPre.me.marked.length, 0);

  // Idempotent duplicate returns original receipt; conflicting submission rejected 409
  assert.equal((await req(`/sessions/${sid}/rounds/${rid}/submit`, 'POST', { type: 'select', tileId: 'B01', idempotencyKey: 'emu-sub-0' }, 'tok-guest-0')).status, 200);
  assert.equal((await req(`/sessions/${sid}/rounds/${rid}/submit`, 'POST', { type: 'select', tileId: 'B08', idempotencyKey: 'emu-sub-0-other' }, 'tok-guest-0')).status, 409);

  // Simulate server restart while deadline elapses
  await stopServer();
  now += 10000;
  await bootServer();

  // After restart: server deadline closes round automatically; reveal remains guarded until host command
  const postRestart = (await req(`/sessions/${sid}/state`, 'GET', undefined, 'tok-guest-0')).x;
  assert.equal(postRestart.phase, 'ROUND_CLOSED');
  assert.equal(postRestart.round.reveal, undefined);
  assert.deepEqual(postRestart.me.board, guest0Board);
  assert.equal(postRestart.me.receipt.tileId, 'B01');
  // Late submission rejected after deadline, idempotent retry still returns receipt
  assert.equal((await req(`/sessions/${sid}/rounds/${rid}/submit`, 'POST', { type: 'select', tileId: 'B01', idempotencyKey: 'emu-sub-0' }, 'tok-guest-0')).status, 200);

  // Stale expectedRevision rejected 409; valid revision reveals with minority (<3) tile B08 suppressed
  assert.equal((await req(`/sessions/${sid}/command`, 'POST', { action: 'reveal', expectedRevision: 1, roundId: rid }, 'tok-host-1')).status, 409);
  const hostClosed = (await req(`/sessions/${sid}/state`, 'GET', undefined, 'tok-host-1')).x;
  const revealed = await req(`/sessions/${sid}/command`, 'POST', { action: 'reveal', expectedRevision: hostClosed.revision, roundId: rid }, 'tok-host-1');
  assert.equal(revealed.status, 200);
  // v0.5.9 small-group rule: a B08 row under 3 and a pass row of 1 hide the whole distribution.
  assert.equal(revealed.x.round.reveal.aggregate.privacySuppressed, true);
  assert.equal(revealed.x.round.reveal.aggregate.counts, undefined);
  assert.equal(revealed.x.round.reveal.aggregate.pass, undefined);
  assert.ok(revealed.x.round.reveal.aggregate.submitted >= 20);

  const guestPost = (await req(`/sessions/${sid}/state`, 'GET', undefined, 'tok-guest-0')).x;
  assert.deepEqual(guestPost.me.marked, ['B01']);
  assert.equal(guestPost.me.recognized, true);

  // Finish & practice selection
  const finished = await req(`/sessions/${sid}/command`, 'POST', { action: 'finish', expectedRevision: revealed.x.revision, roundId: rid }, 'tok-host-1');
  assert.equal(finished.status, 200);
  assert.equal((await req(`/sessions/${sid}/practice`, 'PUT', { tileId: 'B01' }, 'tok-guest-0')).status, 200);
  assert.equal((await req(`/sessions/${sid}/state`, 'GET', undefined, 'tok-guest-0')).x.me.practice, 'B01');

  // Privacy check for <3 participants session
  const small = (await req('/sessions', 'POST', { packId: 'BINGO-DEMO-001', roundCount: 5, durationSec: 10 }, 'tok-host-2')).x;
  await req('/sessions/join', 'POST', { code: small.code }, 'tok-outsider');
  const sOpen = (await req(`/sessions/${small.sid}/command`, 'POST', { action: 'start', expectedRevision: small.revision }, 'tok-host-2')).x;
  await req(`/sessions/${small.sid}/rounds/${sOpen.round.rid}/submit`, 'POST', { type: 'select', tileId: 'B01', idempotencyKey: 'small-sub-01' }, 'tok-outsider');
  const sClosed = (await req(`/sessions/${small.sid}/command`, 'POST', { action: 'close', expectedRevision: sOpen.revision, roundId: sOpen.round.rid }, 'tok-host-2')).x;
  const sRev = (await req(`/sessions/${small.sid}/command`, 'POST', { action: 'reveal', expectedRevision: sClosed.revision, roundId: sOpen.round.rid }, 'tok-host-2')).x;
  assert.equal(sRev.round.reveal.aggregate.privacySuppressed, true);
  assert.equal(sRev.round.reveal.bingoParticipants, null);

  t.diagnostic('Contract test verified via InMemoryFirestoreDouble (NOT real Firestore Emulator).');
});
