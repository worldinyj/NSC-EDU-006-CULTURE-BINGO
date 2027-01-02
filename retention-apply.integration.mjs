import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { applyRetention, DEFAULT_RETENTION_POLICY } from './retention-apply.mjs';

const PROJECT = 'demo-nsc-edu-006-retention-apply';
const DAY = 24 * 60 * 60 * 1000;
const safeEnv = { FIREBASE_EMULATOR_MODE: '1', FIREBASE_PROJECT_ID: PROJECT, FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080' };
const untouchable = { collection() { throw new Error('must-not-touch-db'); }, runTransaction() { throw new Error('must-not-touch-db'); }, getAll() { throw new Error('must-not-touch-db'); } };

// Real Firestore Emulator only: npm run test:retention-emulator (outside npm test, like the other *.integration.mjs suites).
// ---------------------------------------------------------------------------
// Real Firestore Emulator test (npm run test:retention-emulator).
// ---------------------------------------------------------------------------
const FIXTURE_COLLECTIONS = ['sessions', 'joinCodes', 'retentionAggregates', 'projectorCapabilities', 'projectorPairs'];
const fixtureHash = label => createHash('sha256').update('retention-fixture:' + label).digest('hex');
const emulatorSkip = process.env.FIRESTORE_EMULATOR_HOST
  ? false
  : 'FIRESTORE_EMULATOR_HOST is not set: run `npm run test:retention-emulator` (local Firestore Emulator, project ' + PROJECT + ')';

test('real Firestore Emulator: deletes the 8-day-old finished session (children, root; reused code kept) and the 9-day-old abandoned mid-round session (with its code); 1-hour-old finished, active and 2-day-old cancelled kept; rule: a cancelled session is held until 7 days after it was cancelled (same 7-day participant window as finished), then deleted with its own join code; an unfinished session is held until 7 days after it started, then deleted; projector records of deleted sessions and expired orphans go, others stay; second run deletes 0; --dry-run deletes nothing; output has no ids, codes or hashes', { skip: emulatorSkip, timeout: 180000 }, async t => {
  if (process.env.GCLOUD_PROJECT) assert.equal(process.env.GCLOUD_PROJECT, PROJECT, 'refusing: emulator project is not the isolated retention-apply demo project');
  const env = { ...process.env, FIREBASE_EMULATOR_MODE: '1', FIREBASE_PROJECT_ID: PROJECT };
  const { initEmulatorAdmin } = await import('./firebase-emulator-guard.mjs');
  const { FirestoreGameRepository } = await import('./firestore-repository.mjs');
  const { loadPacks } = await import('./server.mjs');
  const admin = initEmulatorAdmin({ env, requireAuth: false, requireFirestore: true });
  t.after(() => admin.close());
  const db = admin.db;
  for (const name of FIXTURE_COLLECTIONS) {
    assert.ok((await db.collection(name).limit(1).get()).empty, 'fixture database must be empty; refusing to seed otherwise');
  }

  const packs = loadPacks();
  const packId = packs[0].packId;
  const NOW = Date.now();
  const host = 'fixture-host-uid-01';
  const secrets = new Set([host]);
  const at = t0 => { const clock = { t: t0 }; return { clock, repo: new FirestoreGameRepository({ db, packs, clock: () => clock.t }) }; };

  async function create(t0, guests) {
    const { clock, repo } = at(t0);
    const st = await repo.createSession(host, { packId, roundCount: 5 });
    secrets.add(st.sid); secrets.add(st.code);
    const boards = {};
    for (const g of guests) {
      secrets.add(g);
      clock.t += 1000;
      boards[g] = (await repo.joinSession(st.code, g)).me.board;
    }
    return { clock, repo, sid: st.sid, code: st.code, revision: st.revision, boards };
  }
  async function playToFinish(t0, guests) {
    const s = await create(t0, guests);
    const { clock, repo, sid } = s;
    const step = async input => { clock.t += 1000; const st = await repo.command(sid, host, { ...input, expectedRevision: s.revision }); s.revision = st.revision; return st; };
    const started = await step({ action: 'start' });
    const rid = started.round.rid;
    for (const [i, g] of guests.entries()) {
      clock.t += 100;
      await repo.submit(sid, rid, g, i === 0 ? { type: 'select', tileId: s.boards[g][0].id, idempotencyKey: 'fixture-key-' + i } : { type: 'pass', idempotencyKey: 'fixture-key-' + i });
    }
    await step({ action: 'close', roundId: rid });
    await step({ action: 'reveal', roundId: rid });
    await step({ action: 'finish', roundId: rid });
    for (const g of guests) { clock.t += 100; await repo.practice(sid, g, s.boards[g][1].id); }
    await step({ action: 'closePractice', roundId: rid });
    return s;
  }

  const old = await playToFinish(NOW - 8 * DAY, ['fixture-old-guest-1', 'fixture-old-guest-2', 'fixture-old-guest-3']);
  const recent = await playToFinish(NOW - 60 * 60 * 1000, ['fixture-recent-guest-1', 'fixture-recent-guest-2']);
  const cancelled = await create(NOW - 2 * DAY, ['fixture-cancel-guest-1', 'fixture-cancel-guest-2']);
  cancelled.clock.t += 1000;
  await cancelled.repo.command(cancelled.sid, host, { action: 'cancel', expectedRevision: cancelled.revision });
  const active = await create(NOW - 10 * 60 * 1000, ['fixture-active-guest-1']);
  // Reused join code: the allocator may hand an expired code to a new session.
  // Simulate that the active session received the old session's code.
  const activeMeta = (await db.collection('sessions').doc(active.sid).get()).data();
  await db.collection('joinCodes').doc(active.code).delete();
  await db.collection('joinCodes').doc(old.code).set({ sessionId: active.sid, expiresAt: activeMeta.expiresAt });
  await db.collection('sessions').doc(active.sid).update({ code: old.code });

  // Abandoned: started 9 days ago, a round opened and one answer submitted, never finished.
  const abandoned = await create(NOW - 9 * DAY, ['fixture-abandoned-guest-1', 'fixture-abandoned-guest-2']);
  abandoned.clock.t += 1000;
  const abStarted = await abandoned.repo.command(abandoned.sid, host, { action: 'start', expectedRevision: abandoned.revision });
  abandoned.clock.t += 100;
  await abandoned.repo.submit(abandoned.sid, abStarted.round.rid, 'fixture-abandoned-guest-1', { type: 'select', tileId: abandoned.boards['fixture-abandoned-guest-1'][0].id, idempotencyKey: 'fixture-key-ab' });

  // finishedAt / cancelledAt are written by the repository; the old session is
  // turned into a legacy document without finishedAt (createdAt anchors it).
  const meta = async sid => (await db.collection('sessions').doc(sid).get()).data();
  const recentMeta = await meta(recent.sid), cancelledMeta = await meta(cancelled.sid);
  assert.ok(Number.isSafeInteger(recentMeta.finishedAt) && recentMeta.finishedAt > recentMeta.createdAt && recentMeta.cancelledAt === undefined);
  assert.ok(Number.isSafeInteger(cancelledMeta.cancelledAt) && cancelledMeta.cancelledAt > cancelledMeta.createdAt && cancelledMeta.finishedAt === undefined);
  assert.equal((await meta(abandoned.sid)).status, 'ROUND_OPEN');
  const { FieldValue } = await import('firebase-admin/firestore');
  await db.collection('sessions').doc(old.sid).update({ finishedAt: FieldValue.delete() });

  // Projector records (hashed ids, hold sid + owner uid): the old session gets a
  // capability and a pairing code, the cancelled one a pairing code, the active
  // one a capability; plus an expired capability and a live pairing code whose
  // sessions no longer exist.
  const hashes = Object.fromEntries(['oldCap', 'oldPair', 'cancelledPair', 'activeCap', 'goneCap', 'gonePair'].map(k => [k, fixtureHash(k)]));
  for (const v of Object.values(hashes)) secrets.add(v);
  await old.repo.issueProjectorCapability(old.sid, host, hashes.oldCap);
  await old.repo.issueProjectorPairCode(old.sid, host, hashes.oldPair);
  await cancelled.repo.issueProjectorPairCode(cancelled.sid, host, hashes.cancelledPair);
  await active.repo.issueProjectorCapability(active.sid, host, hashes.activeCap);
  await db.collection('projectorCapabilities').doc(hashes.goneCap).set({ sid: 'fixture-gone-session-1', ownerUid: host, createdAt: NOW - 9 * DAY, expiresAt: NOW - 9 * DAY + 60 * 60 * 1000, revokedAt: null });
  await db.collection('projectorPairs').doc(hashes.gonePair).set({ sid: 'fixture-gone-session-2', ownerUid: host, createdAt: NOW, expiresAt: NOW + 10 * 60 * 1000, usedAt: null });
  secrets.add('fixture-gone-session-1'); secrets.add('fixture-gone-session-2');
  const cap = k => 'projectorCapabilities/' + hashes[k], pair = k => 'projectorPairs/' + hashes[k];

  async function allPaths() {
    const refs = [];
    async function walk(cols) {
      for (const col of cols) for (const doc of await col.listDocuments()) { refs.push(doc); await walk(await doc.listCollections()); }
    }
    await walk(await db.listCollections());
    const snaps = refs.length ? await db.getAll(...refs) : [];
    return new Set(snaps.filter(s => s.exists).map(s => s.ref.path));
  }
  const under = (paths, sid) => [...paths].filter(p => p === 'sessions/' + sid || p.startsWith('sessions/' + sid + '/'));
  const assertNoSecrets = text => {
    for (const v of secrets) assert.ok(!text.includes(v), 'output must not contain an id, uid or join code');
    assert.ok(!text.includes('sessions/') && !text.includes('joinCodes/') && !text.includes('projectorPairs/') && !text.includes('projectorCapabilities/'), 'output must not contain paths');
  };
  const runCli = arg => {
    const r = spawnSync(process.execPath, ['retention-apply.mjs', arg], { encoding: 'utf8', env });
    assertNoSecrets(r.stdout + r.stderr);
    assert.equal(r.status, 0, 'CLI failed: ' + r.stderr);
    return JSON.parse(r.stdout);
  };

  const before = await allPaths();
  const oldPaths = under(before, old.sid);
  // Fixture sanity: the old session really holds personal data of every kind.
  for (const kind of ['/participants/', '/submissions/', '/results/', '/practice/', '/events/', '/private/content']) {
    assert.ok(oldPaths.some(p => p.includes(kind)), 'fixture missing ' + kind);
  }
  const oldPlan = { sessions: 1, private: 1, participants: 3, rounds: 1, submissions: 3, results: 1, practice: 3, events: 6, joinCodes: 0 };
  assert.equal(oldPaths.length, Object.values(oldPlan).reduce((a, b) => a + b, 0));
  // Abandoned: root, private/content, 2 participants, 1 round, 1 submission, 2 events (create, start) + its own join code.
  const abandonedPaths = under(before, abandoned.sid);
  const abandonedPlan = { sessions: 1, private: 1, participants: 2, rounds: 1, submissions: 1, results: 0, practice: 0, events: 2, joinCodes: 1 };
  assert.equal(abandonedPaths.length, Object.values(abandonedPlan).reduce((a, b) => a + b, 0) - 1);
  assert.ok(before.has('joinCodes/' + abandoned.code));
  const expectedPlan = Object.fromEntries(Object.keys(oldPlan).map(k => [k, oldPlan[k] + abandonedPlan[k]]));
  for (const p of [cap('oldCap'), pair('oldPair'), pair('cancelledPair'), cap('activeCap'), cap('goneCap'), pair('gonePair')]) assert.ok(before.has(p), 'fixture missing projector record');

  // 1) Dry run (function): plan only.
  const dry = await applyRetention({ db, now: NOW, guard: { env } });
  assertNoSecrets(JSON.stringify(dry));
  assert.equal(dry.mode, 'RETENTION_DRY_RUN_EMULATOR');
  assert.deepEqual(dry.plannedReferences, expectedPlan);
  assert.equal(dry.totalDeletedDocuments, 0);
  assert.deepEqual(dry.heldBack, { active: 1, notYetExpired: 1, expiredNonterminal: 0, malformed: 0, withinParticipantWindow: 1, unknownDescendant: 0, joinConflict: 0, deferredByRunCap: 0, changedBeforeDelete: 0, childrenRemain: 0 });
  assert.equal(dry.reusedJoinCodesPreserved, 1);
  assert.equal(dry.abandonedSessionsPlanned, 1);
  assert.deepEqual(dry.projectorRecords, { planned: { capabilities: 2, pairs: 1 }, deleted: { capabilities: 0, pairs: 0 }, forDeletedSessions: 2, expiredOrphans: 1, keptSessionNotDeleted: 0, changedBeforeDelete: 0, alreadyAbsent: 0, scanCapped: false });
  assert.equal(dry.errors, 0);
  assert.deepEqual(await allPaths(), before);

  // 2) Dry run (CLI, default and explicit flag): nothing deleted.
  const cliDry = runCli('--dry-run');
  assert.equal(cliDry.mode, 'RETENTION_DRY_RUN_EMULATOR');
  assert.deepEqual(cliDry.plannedReferences, expectedPlan);
  assert.equal(cliDry.totalDeletedDocuments, 0);
  assert.deepEqual(await allPaths(), before);

  // 3) Apply: exactly the old and abandoned sessions' documents go (plus their
  //    projector records and the expired orphan capability); the reused code stays.
  const applied = await applyRetention({ db, now: NOW, guard: { env }, mode: 'apply' });
  assertNoSecrets(JSON.stringify(applied));
  assert.equal(applied.mode, 'RETENTION_APPLY_EMULATOR');
  assert.deepEqual(applied.deletedDocuments, expectedPlan);
  assert.equal(applied.alreadyAbsentReferences, 0);
  assert.equal(applied.errors, 0);
  assert.equal(applied.aggregates.sessionsAdded, 0);
  assert.deepEqual(applied.projectorRecords.deleted, { capabilities: 2, pairs: 1 });
  assert.equal(applied.projectorRecords.changedBeforeDelete, 0);
  const afterApply = await allPaths();
  const goneInApply = new Set([...oldPaths, ...abandonedPaths, 'joinCodes/' + abandoned.code, cap('oldCap'), pair('oldPair'), cap('goneCap')]);
  assert.deepEqual(afterApply, new Set([...before].filter(p => !goneInApply.has(p))));
  for (const p of [pair('cancelledPair'), cap('activeCap'), pair('gonePair')]) assert.ok(afterApply.has(p), 'projector record of a kept session or a live orphan must stay');
  assert.ok(afterApply.has('joinCodes/' + old.code), 'reused join code must be kept');
  assert.equal((await db.collection('joinCodes').doc(old.code).get()).data().sessionId, active.sid);
  for (const s of [recent, cancelled, active]) assert.ok(afterApply.has('sessions/' + s.sid));
  assert.ok(afterApply.has('joinCodes/' + recent.code) && afterApply.has('joinCodes/' + cancelled.code));
  assert.ok((await db.collection('retentionAggregates').limit(1).get()).empty, 'no aggregate unless keepAggregates is true');

  // 4) Second run (CLI --apply): idempotent, deletes 0.
  const second = runCli('--apply');
  assert.equal(second.totalDeletedDocuments, 0);
  assert.deepEqual(second.projectorRecords.deleted, { capabilities: 0, pairs: 0 });
  assert.equal(second.errors, 0);
  assert.deepEqual(await allPaths(), afterApply);

  // 5) Five days later with keepAggregates: the cancelled session (now 7 days
  //    past its cancellation) goes, with its own join code and pairing code, and
  //    the orphan pairing code has expired; one anonymous aggregate.
  const later = NOW + 5 * DAY + 60 * 60 * 1000;
  const cancelledPaths = under(afterApply, cancelled.sid);
  const run5 = await applyRetention({ db, now: later, guard: { env, allowClockOverride: true }, mode: 'apply', policy: { keepAggregates: true } });
  assertNoSecrets(JSON.stringify(run5));
  assert.equal(run5.deletedDocuments.sessions, 1);
  assert.equal(run5.deletedDocuments.participants, 2);
  assert.equal(run5.deletedDocuments.joinCodes, 1);
  assert.equal(run5.heldBack.withinParticipantWindow, 1, 'the 1-hour-old finished session is still inside its 7 days');
  assert.equal(run5.heldBack.expiredNonterminal, 1, 'the expired, never-finished session is held until 7 days after it started');
  assert.equal(run5.abandonedSessionsPlanned, 0);
  assert.deepEqual(run5.projectorRecords.deleted, { capabilities: 0, pairs: 2 });
  assert.equal(run5.projectorRecords.forDeletedSessions, 1);
  assert.equal(run5.projectorRecords.expiredOrphans, 1);
  assert.equal(run5.aggregates.sessionsAdded, 1);
  assert.equal(run5.errors, 0);
  const after5 = await allPaths();
  const aggPaths = [...after5].filter(p => p.startsWith('retentionAggregates/'));
  const goneIn5 = new Set([...cancelledPaths, 'joinCodes/' + cancelled.code, pair('cancelledPair'), pair('gonePair')]);
  assert.deepEqual(after5, new Set([...afterApply].filter(p => !goneIn5.has(p)).concat(aggPaths)));
  assert.ok(after5.has(cap('activeCap')), 'an expired capability whose session still exists stays');
  assert.equal(aggPaths.length, 1);
  const agg = (await db.doc(aggPaths[0]).get()).data();
  assert.deepEqual(Object.keys(agg).sort(), ['keepUntil', 'kind', 'month', 'participants', 'practiceChoices', 'rounds', 'sessionsAbandoned', 'sessionsCancelled', 'sessionsFinished', 'submissions']);
  assert.deepEqual({ ...agg, keepUntil: 0, month: '' }, { kind: 'ANONYMOUS_RETENTION_AGGREGATE', month: '', keepUntil: 0, sessionsFinished: 0, sessionsCancelled: 1, sessionsAbandoned: 0, participants: 2, rounds: 0, submissions: 0, practiceChoices: 0 });
  assertNoSecrets(JSON.stringify(agg));
  const rerun5 = await applyRetention({ db, now: later, guard: { env, allowClockOverride: true }, mode: 'apply', policy: { keepAggregates: true } });
  assert.equal(rerun5.totalDeletedDocuments, 0);
  assert.equal(rerun5.aggregates.sessionsAdded, 0);
  assert.deepEqual((await db.doc(aggPaths[0]).get()).data(), agg, 'aggregate unchanged on rerun');

  // 6) Much later without aggregates: the recent session goes, the aggregate
  //    passes its 90-day keep window and is removed, and the expired LOBBY
  //    session is now abandoned (more than 7 days) and goes with the reused code
  //    it held and its capability. Nothing from the fixture is left.
  //    (Before the abandoned-session rule this LOBBY session stayed forever.)
  const much = NOW + 200 * DAY;
  const run6 = await applyRetention({ db, now: much, guard: { env, allowClockOverride: true }, mode: 'apply' });
  assertNoSecrets(JSON.stringify(run6));
  assert.equal(run6.deletedDocuments.sessions, 2);
  assert.equal(run6.deletedDocuments.participants, 3);
  assert.equal(run6.deletedDocuments.joinCodes, 2);
  assert.equal(run6.abandonedSessionsPlanned, 1);
  assert.deepEqual(run6.projectorRecords.deleted, { capabilities: 1, pairs: 0 });
  assert.equal(run6.aggregates.expiredDeleted, 1);
  assert.equal(run6.errors, 0);
  const after6 = await allPaths();
  for (const name of FIXTURE_COLLECTIONS) {
    assert.deepEqual([...after6].filter(p => p.startsWith(name + '/')), [], name + ' must be empty after the last run');
  }
  assert.equal(after6.size, 0);
});

test('real Firestore Emulator: finishedAt / cancelledAt anchor the 7-day window (finished or cancelled 5 days ago after a 10-day-old start are held); a legacy document without finishedAt falls back to createdAt', { skip: emulatorSkip, timeout: 120000 }, async t => {
  if (process.env.GCLOUD_PROJECT) assert.equal(process.env.GCLOUD_PROJECT, PROJECT, 'refusing: emulator project is not the isolated retention-apply demo project');
  const env = { ...process.env, FIREBASE_EMULATOR_MODE: '1', FIREBASE_PROJECT_ID: PROJECT };
  const { initEmulatorAdmin } = await import('./firebase-emulator-guard.mjs');
  const { FirestoreGameRepository } = await import('./firestore-repository.mjs');
  const { loadPacks } = await import('./server.mjs');
  const { FieldValue } = await import('firebase-admin/firestore');
  const admin = initEmulatorAdmin({ env, requireAuth: false, requireFirestore: true });
  t.after(() => admin.close());
  const db = admin.db;
  for (const name of FIXTURE_COLLECTIONS) {
    assert.ok((await db.collection(name).limit(1).get()).empty, 'fixture database must be empty; refusing to seed otherwise');
  }
  const packs = loadPacks();
  const packId = packs[0].packId;
  const NOW = Date.now();
  const host = 'fixture-host-uid-02';
  // A 6-day access window (test only) lets a session end 5 days after it started.
  const make = async () => {
    const clock = { t: NOW - 10 * DAY };
    const repo = new FirestoreGameRepository({ db, packs, clock: () => clock.t, ttlMs: 6 * DAY });
    const st = await repo.createSession(host, { packId, roundCount: 5 });
    clock.t += 1000;
    await repo.joinSession(st.code, 'fixture-anchor-guest');
    return { clock, repo, sid: st.sid, revision: st.revision };
  };
  const finish = async s => {
    const step = async input => { s.clock.t += 1000; const st = await s.repo.command(s.sid, host, { ...input, expectedRevision: s.revision }); s.revision = st.revision; return st; };
    const rid = (await step({ action: 'start' })).round.rid;
    await step({ action: 'close', roundId: rid });
    await step({ action: 'reveal', roundId: rid });
    s.clock.t = NOW - 5 * DAY;
    s.revision = (await s.repo.command(s.sid, host, { action: 'finish', roundId: rid, expectedRevision: s.revision })).revision;
  };
  const finished = await make(); await finish(finished);
  const legacy = await make(); await finish(legacy);
  const cancelled = await make();
  cancelled.clock.t = NOW - 5 * DAY;
  await cancelled.repo.command(cancelled.sid, host, { action: 'cancel', expectedRevision: cancelled.revision });

  const meta = async sid => (await db.collection('sessions').doc(sid).get()).data();
  assert.equal((await meta(finished.sid)).finishedAt, NOW - 5 * DAY);
  assert.equal((await meta(finished.sid)).cancelledAt, undefined);
  assert.equal((await meta(cancelled.sid)).cancelledAt, NOW - 5 * DAY);
  assert.equal((await meta(cancelled.sid)).finishedAt, undefined);
  await db.collection('sessions').doc(legacy.sid).update({ finishedAt: FieldValue.delete() });

  const sessionIds = async () => (await db.collection('sessions').get()).docs.map(d => d.id).sort();
  const first = await applyRetention({ db, now: NOW, guard: { env, allowClockOverride: true }, mode: 'apply' });
  assert.equal(first.errors, 0);
  assert.equal(first.deletedDocuments.sessions, 1, 'only the legacy document (createdAt 10 days ago) goes');
  assert.equal(first.heldBack.withinParticipantWindow, 2);
  assert.deepEqual(await sessionIds(), [finished.sid, cancelled.sid].sort());

  const second = await applyRetention({ db, now: NOW + 2 * DAY + 60 * 60 * 1000, guard: { env, allowClockOverride: true }, mode: 'apply' });
  assert.equal(second.errors, 0);
  assert.equal(second.deletedDocuments.sessions, 2);
  assert.equal(second.deletedDocuments.joinCodes, 2);
  assert.deepEqual(await sessionIds(), []);
  assert.ok((await db.collection('joinCodes').limit(1).get()).empty);
});
