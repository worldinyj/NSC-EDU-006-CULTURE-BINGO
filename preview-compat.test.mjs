import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createServer } from './server.mjs';

test('preview demo mode is disabled by default; CSP defaults to frame-ancestors none and rejects directive injection', async t => {
  const { server } = createServer({
    hostKey: 'default-mode-key',
    frameAncestors: "frame-ancestors 'self'; script-src 'unsafe-inline'",
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => server.close(r)));
  const base = 'http://127.0.0.1:' + server.address().port;

  const page = await fetch(base + '/');
  assert.equal(page.status, 200);
  const csp = page.headers.get('content-security-policy');
  assert.match(csp, /frame-ancestors 'none'/);
  assert.doesNotMatch(csp, /script-src 'unsafe-inline'/);

  const runtime = await (await fetch(base + '/api/v1/runtime')).json();
  assert.deepEqual(runtime, { previewDemoAvailable: false });

  const start = await fetch(base + '/api/v1/preview/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(start.status, 404);
});

test('server CLI preserves LOCAL_DEMO and LOCAL_DEMO_ALLOW_LAN guards', () => {
  const noDemo = spawnSync(process.execPath, ['server.mjs'], {
    env: { ...process.env, LOCAL_DEMO: '' },
    encoding: 'utf8',
  });
  assert.notEqual(noDemo.status, 0);
  assert.match(noDemo.stderr, /LOCAL_DEMO=1/);

  const noLan = spawnSync(process.execPath, ['server.mjs'], {
    env: { ...process.env, LOCAL_DEMO: '1', HOST: '0.0.0.0', LOCAL_DEMO_ALLOW_LAN: '' },
    encoding: 'utf8',
  });
  assert.notEqual(noLan.status, 0);
  assert.match(noLan.stderr, /LOCAL_DEMO_ALLOW_LAN=1/);
});

test('isolated PREVIEW_DEMO_MODE enforces strict separation, server security, no persistence, and valid AI Studio CSP', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bingo-preview-'));
  const dataFile = path.join(dir, 'state.json');
  let now = 500000;
  const { server } = createServer({
    hostKey: 'real-secret-host-key',
    clock: () => now,
    dataFile,
    previewDemoMode: true,
    frameAncestors: "frame-ancestors 'self' https://aistudio.google.com;",
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(async () => {
    await new Promise(r => server.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const base = 'http://127.0.0.1:' + server.address().port;

  // Valid AI Studio frame-ancestors allowed without loosening script-src
  const page = await fetch(base + '/');
  const csp = page.headers.get('content-security-policy');
  assert.match(csp, /frame-ancestors 'self' https:\/\/aistudio\.google\.com$/);
  assert.match(csp, /script-src 'self'/);

  // Runtime advertises previewDemoAvailable only (no secrets/packs)
  const runtime = await (await fetch(base + '/api/v1/runtime')).json();
  assert.deepEqual(runtime, { previewDemoAvailable: true });

  // Cross-origin POST to preview blocked
  const badOrigin = await fetch(base + '/api/v1/preview/start', {
    method: 'POST',
    headers: { Origin: 'https://unrelated.example', 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(badOrigin.status, 403);

  // Start isolated preview sandbox
  const startRes = await fetch(base + '/api/v1/preview/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ packId: 'BINGO-DEMO-001', durationSec: 10 }),
  });
  assert.equal(startRes.status, 201);
  const started = await startRes.json();
  assert.equal(started.previewOnly, true);
  assert.equal(started.realParticipantsAllowed, false);
  assert.equal(started.hostState.code, 'DEMO00');
  assert.equal(started.hostState.joinUrl, undefined);
  assert.equal(started.hostState.participants, 6);
  assert.equal(started.playerState.me.board.length, 9);
  assert.equal(started.playerState.round, null);
  const pToken = started.token;
  const sid = started.hostState.sid;

  // Preview token MUST NOT access real /api/v1/* routes
  assert.equal((await fetch(base + '/api/v1/packs', { headers: { Authorization: 'Bearer ' + pToken } })).status, 401);
  assert.equal((await fetch(base + '/api/v1/sessions', { headers: { Authorization: 'Bearer ' + pToken } })).status, 401);

  // Real guest token MUST NOT access preview routes or join preview session
  const realGuest = await (await fetch(base + '/api/v1/auth/guest', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  })).json();
  assert.equal((await fetch(base + '/api/v1/preview/sessions/' + sid + '/state', {
    headers: { Authorization: 'Bearer ' + realGuest.token },
  })).status, 401);
  assert.equal((await fetch(base + '/api/v1/sessions/join', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + realGuest.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: 'DEMO00' }),
  })).status, 400);

  // Start round in preview sandbox; answer keys remain hidden before reveal
  const pReq = async (p, method = 'GET', b) => {
    const headers = { Authorization: 'Bearer ' + pToken };
    if (b !== undefined) headers['Content-Type'] = 'application/json';
    const r = await fetch(base + '/api/v1/preview' + p, {
      method,
      headers,
      ...(b !== undefined ? { body: JSON.stringify(b) } : {}),
    });
    return { status: r.status, x: await r.json() };
  };

  const open = await pReq('/sessions/' + sid + '/command', 'POST', {
    action: 'start',
    expectedRevision: started.hostState.revision,
  });
  assert.equal(open.status, 200);
  assert.equal(open.x.hostState.phase, 'ROUND_OPEN');
  assert.equal(open.x.playerState.round.reveal, undefined);
  const rid = open.x.hostState.round.rid;

  // Guarded reveal rejected while open
  assert.equal((await pReq('/sessions/' + sid + '/command', 'POST', {
    action: 'reveal',
    expectedRevision: open.x.hostState.revision,
    roundId: rid,
  })).status, 409);

  // Simulate bots does NOT leak accepted tiles
  const bots = await pReq('/sessions/' + sid + '/rounds/' + rid + '/simulate-bots', 'POST', {});
  assert.equal(bots.status, 200);
  assert.equal(bots.x.simulated, 5);
  assert.equal(bots.x.accepted, undefined);

  // Player submits choice; duplicate with different tile rejected
  const sub1 = await pReq('/sessions/' + sid + '/rounds/' + rid + '/submit', 'POST', {
    type: 'select',
    tileId: 'B01',
    idempotencyKey: 'preview-submit-01',
  });
  assert.equal(sub1.status, 200);
  const subDup = await pReq('/sessions/' + sid + '/rounds/' + rid + '/submit', 'POST', {
    type: 'select',
    tileId: 'B02',
    idempotencyKey: 'preview-submit-02',
  });
  assert.equal(subDup.status, 409);

  // Server deadline closes round automatically; reveal unlocks explanation & aggregate
  now += 10000;
  const closedState = await pReq('/sessions/' + sid + '/state?view=player');
  assert.equal(closedState.x.phase, 'ROUND_CLOSED');
  assert.equal(closedState.x.round.reveal, undefined);

  const revealed = await pReq('/sessions/' + sid + '/command', 'POST', {
    action: 'reveal',
    expectedRevision: closedState.x.revision,
    roundId: rid,
  });
  assert.equal(revealed.status, 200);
  assert.ok(revealed.x.hostState.round.reveal.explanation.length > 0);
  // 6 simulated participants are below the v0.5.9 small-group rule: no distribution at all.
  assert.equal(revealed.x.hostState.round.reveal.aggregate.privacySuppressed, true);
  assert.equal(revealed.x.hostState.round.reveal.aggregate.counts, undefined);
  assert.ok(revealed.x.playerState.me.marked.includes('B01'));

  // Preview session MUST NOT be persisted into real SnapshotStore
  if (fs.existsSync(dataFile)) {
    const saved = fs.readFileSync(dataFile, 'utf8');
    assert.ok(!saved.includes(sid));
    assert.ok(!saved.includes('preview-host-'));
  }

  // Logout cleans up preview session
  assert.equal((await pReq('/logout', 'POST', {})).status, 200);
  assert.equal((await pReq('/sessions/' + sid + '/state')).status, 401);
});
