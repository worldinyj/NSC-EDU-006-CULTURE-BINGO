/**
 * Projector capability + 6-digit pairing against the REAL Firebase Auth + Firestore Emulator.
 * Run: npm run test:projector-emulator
 * Synthetic demo accounts only (demo-nsc-edu-006). Verifies hashed storage in real Firestore,
 * two server instances sharing one database, exactly-once pair redemption under concurrency,
 * read-only scope, no answers before reveal, and revoke.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer, loadPacks } from './server.mjs';
import { initEmulatorAdmin } from './firebase-emulator-guard.mjs';
import { createFirebaseAuthVerifier } from './firebase-auth-adapter.mjs';
import { FirestoreGameRepository } from './firestore-repository.mjs';

const sha = s => createHash('sha256').update(s).digest('hex');
async function authSignUp(authHost, body = {}) {
  const res = await fetch(`http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-fake-key`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ returnSecureToken: true, ...body }),
  });
  const json = await res.json(); assert.equal(res.status, 200); return json;
}

test('REAL emulator: projector link and pairing code are hashed, shared across instances, single use, read-only, revocable', async t => {
  const admin = initEmulatorAdmin({ env: { ...process.env, FIREBASE_EMULATOR_MODE: '1', FIREBASE_PROJECT_ID: process.env.GCLOUD_PROJECT || 'demo-nsc-edu-006' }, requireAuth: true, requireFirestore: true });
  t.after(() => admin.close());
  let now = 700000;
  const host = await authSignUp(admin.config.authEmulatorHost, { email: 'emu-projector-host@demo.invalid', password: 'demo-password-1234' });
  const guests = await Promise.all(Array.from({ length: 12 }, () => authSignUp(admin.config.authEmulatorHost, {})));
  const servers = [];
  t.after(() => Promise.all(servers.map(s => new Promise(r => s.close(r)))));
  async function boot() {
    const repo = new FirestoreGameRepository({ db: admin.db, packs: loadPacks(), clock: () => now });
    await repo.setInstructorAllowlist(host.localId, { enabled: true });
    const verifyBearerToken = createFirebaseAuthVerifier({ auth: admin.auth, isInstructorAllowed: uid => repo.isInstructorAllowed(uid), checkRevoked: true });
    const { server } = createServer({ baseUrl: 'https://proj-emu.example', clock: () => now, previewDemoMode: false, emulatorAdapter: { projectId: admin.config.projectId, verifyBearerToken, repo } });
    await new Promise(r => server.listen(0, '127.0.0.1', r)); servers.push(server);
    const api = 'http://127.0.0.1:' + server.address().port + '/api/v1';
    return async (p, method = 'GET', b, tok, ip) => {
      const headers = {}; if (tok) headers.Authorization = 'Bearer ' + tok; if (b !== undefined) headers['Content-Type'] = 'application/json';
      if (ip) headers['X-Forwarded-For'] = ip;
      const r = await fetch(api + p, { method, headers, ...(b !== undefined ? { body: JSON.stringify(b) } : {}) });
      const ct = r.headers.get('content-type') || '';
      return { status: r.status, x: ct.includes('json') ? await r.json() : null };
    };
  }
  const A = await boot(), B = await boot();
  const created = await A('/sessions', 'POST', { packId: 'BINGO-DEMO-001', roundCount: 5, durationSec: 30 }, host.idToken);
  assert.equal(created.status, 201);
  const { sid, code } = created.x;
  for (const g of guests) assert.equal((await A('/sessions/join', 'POST', { code }, g.idToken)).status, 200);

  // Only the owning instructor can issue.
  assert.equal((await A(`/sessions/${sid}/projector`, 'POST', {}, guests[0].idToken)).status, 403);
  const issued = await A(`/sessions/${sid}/projector`, 'POST', {}, host.idToken);
  assert.equal(issued.status, 201);
  const { projectorToken: linkToken, pairCode } = issued.x;
  assert.match(pairCode, /^\d{6}$/);

  // Real Firestore holds only hashes.
  const cap = await admin.db.collection('projectorCapabilities').doc(sha(linkToken)).get();
  assert.ok(cap.exists, 'capability stored under token hash');
  const pair = await admin.db.collection('projectorPairs').doc(sha(pairCode)).get();
  assert.ok(pair.exists, 'pair code stored under code hash');
  const raw = JSON.stringify([cap.data(), pair.data()]);
  assert.ok(!raw.includes(linkToken) && !raw.includes('"' + pairCode + '"'), 'raw secrets not stored');

  // Exactly-once redemption when two instances race the same code.
  const race = await Promise.all([
    A('/projector/pair', 'POST', { code: pairCode }, undefined, '198.51.100.1'),
    B('/projector/pair', 'POST', { code: pairCode }, undefined, '198.51.100.2'),
    B('/projector/pair', 'POST', { code: pairCode }, undefined, '198.51.100.3'),
  ]);
  const wins = race.filter(r => r.status === 201);
  assert.equal(wins.length, 1, 'one winner: ' + race.map(r => r.status).join(','));
  assert.ok(race.filter(r => r.status !== 201).every(r => r.status === 404));
  const pairedToken = wins[0].x.projectorToken;

  // Read-only view from the other instance; no identities, no session id.
  const lobby = (await B('/projector/state', 'GET', undefined, pairedToken)).x;
  assert.equal(lobby.role, 'projector'); assert.equal(lobby.code, code); assert.equal(lobby.participants, 12);
  const lobbyJson = JSON.stringify(lobby);
  assert.ok(!lobbyJson.includes(sid) && !lobbyJson.includes(host.localId) && !guests.some(g => lobbyJson.includes(g.localId)));
  for (const [p, m] of [[`/sessions/${sid}/state`, 'GET'], [`/sessions/${sid}/command`, 'POST'], [`/sessions/${sid}/projector`, 'POST']])
    assert.equal((await A(p, m, m === 'POST' ? { action: 'start' } : undefined, pairedToken)).status, 401, m + ' ' + p);

  // Round: no answer key, no distribution before reveal.
  const started = await A(`/sessions/${sid}/command`, 'POST', { action: 'start', expectedRevision: created.x.revision }, host.idToken);
  assert.equal(started.status, 200);
  const rid = started.x.round.rid;
  const live = (await A('/projector/state', 'GET', undefined, linkToken)).x;
  assert.equal(live.phase, 'ROUND_OPEN'); assert.ok(!live.code, 'join code hidden after start');
  assert.equal(live.round.reveal, undefined);
  assert.ok(!/acceptedTileIds|explanation|counts/.test(JSON.stringify(live)));
  assert.equal((await A('/projector/qr?format=svg', 'GET', undefined, linkToken)).status, 409, 'no join QR after start');
  // Spread selections so the disclosure rule shows the distribution after reveal.
  const tiles = ['B01', 'B02'];
  for (let i = 0; i < guests.length; i++)
    assert.equal((await A(`/sessions/${sid}/rounds/${rid}/submit`, 'POST', { type: 'select', tileId: tiles[i % 2], idempotencyKey: 'proj-emu-' + i }, guests[i].idToken)).status, 200);
  const mid = (await B('/projector/state', 'GET', undefined, pairedToken)).x;
  assert.ok(!/acceptedTileIds|explanation|counts/.test(JSON.stringify(mid)), 'nothing leaks while open');
  const st = (await A(`/sessions/${sid}/state`, 'GET', undefined, host.idToken)).x;
  const closed = await A(`/sessions/${sid}/command`, 'POST', { action: 'close', roundId: rid, expectedRevision: st.revision }, host.idToken);
  assert.equal(closed.status, 200);
  const beforeReveal = (await B('/projector/state', 'GET', undefined, pairedToken)).x;
  assert.equal(beforeReveal.round.reveal, undefined, 'closed but not revealed: still hidden');
  const revealed = await A(`/sessions/${sid}/command`, 'POST', { action: 'reveal', roundId: rid, expectedRevision: closed.x.revision }, host.idToken);
  assert.equal(revealed.status, 200);
  const shown = (await B('/projector/state', 'GET', undefined, pairedToken)).x;
  assert.ok(shown.round.reveal, 'reveal visible after instructor reveals');
  assert.equal(shown.round.reveal.aggregate.submitted, 12);

  // Revoke kills both the link token and the paired token on every instance, and pending codes.
  const fresh = (await A(`/sessions/${sid}/projector`, 'POST', {}, host.idToken)).x.pairCode;
  const rev = await A(`/sessions/${sid}/projector/revoke`, 'POST', {}, host.idToken);
  assert.equal(rev.status, 200); assert.ok(rev.x.revoked >= 2);
  assert.equal((await B('/projector/state', 'GET', undefined, pairedToken)).status, 401);
  assert.equal((await A('/projector/state', 'GET', undefined, linkToken)).status, 401);
  assert.equal((await B('/projector/pair', 'POST', { code: fresh }, undefined, '198.51.100.9')).status, 404);

  // Expiry: codes are valid 10 minutes.
  const late = (await A(`/sessions/${sid}/projector`, 'POST', {}, host.idToken)).x.pairCode;
  now += 600001;
  assert.equal((await B('/projector/pair', 'POST', { code: late }, undefined, '198.51.100.10')).status, 404, 'expired');
  console.info('REAL emulator projector capability + pairing: PASS');
});
