import test from 'node:test';
import assert from 'node:assert/strict';
import { FirestoreGameRepository } from './firestore-repository.mjs';
import { InMemoryFirestoreDouble } from './test-firestore-double.mjs';

const repository = () => new FirestoreGameRepository({ db: new InMemoryFirestoreDouble(), packs: [] });

test('Firebase admission queue serializes one code, survives rejected work, and cleans up', async () => {
  const repo = repository();
  let active = 0;
  let max = 0;
  const results = await Promise.allSettled(Array.from({length: 100}, (_, i) => repo._queueJoin('123456', async () => {
    active++;
    max = Math.max(max, active);
    await Promise.resolve();
    active--;
    if (i === 12) throw Object.assign(new Error('transaction aborted'), {code: 10});
    return i;
  })));
  assert.equal(max, 1);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 99);
  assert.equal(results[12].reason.code, 'JOIN_BUSY');
  assert.equal(results[12].reason.status, 503);
  assert.equal(repo.joinQueues.size, 0);
});

test('Firebase admission queue caps pending requests and keeps different codes independent', async () => {
  const repo = repository();
  repo.maxQueuedJoins = 2;
  let release;
  const gate = new Promise(r => { release = r; });
  const first = repo._queueJoin('123456', () => gate);
  const second = repo._queueJoin('123456', async () => 'second');
  await assert.rejects(repo._queueJoin('123456', async () => 'unexpected'), e => e.code === 'JOIN_BUSY' && e.status === 503);
  assert.equal(await repo._queueJoin('654321', async () => 'other'), 'other');
  release('first');
  assert.deepEqual(await Promise.all([first, second]), ['first', 'second']);
  assert.equal(repo.joinQueues.size, 0);
});
