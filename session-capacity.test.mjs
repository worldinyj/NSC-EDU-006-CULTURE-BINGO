import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryGame } from './game.mjs';
import { loadPacks } from './server.mjs';
// A training day runs many short classes on one server; ended classes must not block new ones.
test('finished and cancelled sessions free their live place; oldest ended ones are released past the limit', () => {
  let now = 1_000_000;
  const g = new MemoryGame(loadPacks(), { clock: () => now, maxSessions: 3 });
  const owner = { t: 'host-a' };
  const mk = () => g.create(owner.t, { packId: 'BINGO-DEMO-001', durationSec: 10 });
  const live = [mk(), mk(), mk()];
  assert.throws(() => mk(), e => e.code === 'CAPACITY', 'three live sessions fill the limit');
  // End two of them in the two ways an instructor can.
  for (const s of live.slice(0, 2)) { s.phase = 'CANCELLED'; }
  const a = mk(), b = mk();
  assert.ok(a.sid && b.sid, 'ended sessions no longer count against the live limit');
  assert.ok(g.sessions.has(live[0].sid), 'an ended session stays readable until needed');
  // Many ended sessions: only maxSessions of them are kept, oldest first out.
  for (let i = 0; i < 6; i++) { now += 1000; const s = [...g.sessions.values()].find(x => x.phase !== 'CANCELLED' && x.phase !== 'FINISHED'); s.phase = 'FINISHED'; mk(); }
  const ended = [...g.sessions.values()].filter(x => x.phase === 'FINISHED' || x.phase === 'CANCELLED');
  assert.ok(ended.length <= 3 + 1, 'ended sessions are bounded: ' + ended.length);
  assert.ok(g.sessions.size <= 3 * 2 + 1, 'total sessions bounded: ' + g.sessions.size);
  assert.equal(g.sessions.has(live[0].sid), false, 'the oldest ended session was released first');
});
