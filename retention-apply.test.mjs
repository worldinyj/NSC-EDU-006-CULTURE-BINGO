import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { applyRetention, DEFAULT_RETENTION_POLICY } from './retention-apply.mjs';

const PROJECT = 'demo-nsc-edu-006-retention-apply';
const DAY = 24 * 60 * 60 * 1000;
const safeEnv = { FIREBASE_EMULATOR_MODE: '1', FIREBASE_PROJECT_ID: PROJECT, FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080' };
const untouchable = { collection() { throw new Error('must-not-touch-db'); }, runTransaction() { throw new Error('must-not-touch-db'); }, getAll() { throw new Error('must-not-touch-db'); } };

test('guards: refuses non-emulator, non-demo, remote host, cloud credentials, bad policy/mode/clock before touching the database', async () => {
  assert.deepEqual({ ...DEFAULT_RETENTION_POLICY }, { participantDataDays: 7, keepAggregates: false, aggregateDays: 90 });
  for (const env of [
    { ...safeEnv, FIREBASE_EMULATOR_MODE: '0' },
    { ...safeEnv, FIREBASE_PROJECT_ID: 'production-project' },
    { ...safeEnv, FIRESTORE_EMULATOR_HOST: 'firestore.googleapis.com:443' },
    { ...safeEnv, FIRESTORE_EMULATOR_HOST: undefined },
    { ...safeEnv, GOOGLE_APPLICATION_CREDENTIALS: '/private/stub.json' },
  ]) {
    await assert.rejects(applyRetention({ db: untouchable, guard: { env }, mode: 'apply' }), e => !String(e.message).includes('must-not-touch-db'));
  }
  for (const policy of [{ participantDataDays: 8 }, { participantDataDays: 0 }, { keepAggregates: 'yes' }, { aggregateDays: 91 }, { somethingElse: 1 }]) {
    await assert.rejects(applyRetention({ db: untouchable, guard: { env: safeEnv }, policy }), /INVALID_POLICY/);
  }
  await assert.rejects(applyRetention({ db: untouchable, guard: { env: safeEnv }, mode: 'delete-all' }), /INVALID_MODE/);
  await assert.rejects(applyRetention({ db: untouchable, guard: { env: safeEnv }, now: NaN }), /INVALID_CLOCK/);
  await assert.rejects(applyRetention({ db: untouchable, guard: { env: safeEnv }, mode: 'apply', now: Date.now() + 30 * DAY }), /CLOCK_OVERRIDE_REFUSED/);
  await assert.rejects(applyRetention({ db: untouchable, guard: null }), /GUARD_REQUIRED/);
});

test('CLI: unknown arguments and missing emulator configuration fail closed without revealing values', () => {
  const opts = { encoding: 'utf8', env: { PATH: process.env.PATH, FIREBASE_PROJECT_ID: 'production-secret-placeholder' } };
  for (const args of [[], ['--dry-run'], ['--apply'], ['--execute'], ['--apply', '--dry-run']]) {
    const r = spawnSync(process.execPath, ['retention-apply.mjs', ...args], opts);
    assert.equal(r.status, 1);
    assert.equal(r.stdout, '');
    assert.match(r.stderr, /RETENTION_APPLY_FAILED/);
    assert.doesNotMatch(r.stderr, /production-secret-placeholder/);
  }
});

test('MemoryGame parity: finish and cancel record finishedAt / cancelledAt from the server clock', async () => {
  const { MemoryGame } = await import('./game.mjs');
  const { loadPacks } = await import('./server.mjs');
  let now = 10_000;
  const g = new MemoryGame(loadPacks(), { clock: () => now });
  const c = g.create('host', { packId: 'BINGO-DEMO-001' });
  now += 500;
  g.command(c, 'host', { action: 'cancel', expectedRevision: c.revision });
  assert.equal(c.cancelledAt, 10_500);
  assert.equal(c.finishedAt, undefined);
  const f = g.create('host', { packId: 'BINGO-DEMO-001', roundCount: 5 });
  g.join(f.code, 'guest-a');
  g.command(f, 'host', { action: 'start', expectedRevision: f.revision });
  g.command(f, 'host', { action: 'close', roundId: f.rounds[0].rid, expectedRevision: f.revision });
  g.command(f, 'host', { action: 'reveal', roundId: f.rounds[0].rid, expectedRevision: f.revision });
  now += 700;
  g.command(f, 'host', { action: 'finish', roundId: f.rounds[0].rid, expectedRevision: f.revision });
  assert.equal(f.phase, 'FINISHED');
  assert.equal(f.finishedAt, 11_200);
  assert.equal(f.cancelledAt, undefined);
});
