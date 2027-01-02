import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from './server.mjs';
// Malformed and hostile input must end in a clear 4xx, never a 500, never a stack trace, and the server keeps serving.
const bad = [
  undefined, null, 0, 'x', [], {}, { code: 123 }, { code: {} }, { code: ['123456'] }, { code: '１２３４５６' },
  { key: 7 }, { key: { $ne: null } }, { packId: [] }, { packId: 'x'.repeat(5000) }, { durationSec: 'abc' }, { durationSec: -5 }, { durationSec: 1e308 },
  { roundCount: {} }, { action: [] }, { action: 'start', expectedRevision: 'a' }, { action: 'reveal', roundId: {} },
  { type: 'select', tileId: {} }, { type: 'select', tileId: ['B01'] }, { type: 'pass', tileId: 'B01' }, { type: {}, idempotencyKey: 'k' },
  { type: 'select', tileId: 'B01', idempotencyKey: 'k'.repeat(10000) }, { type: 'select', tileId: 'B01', idempotencyKey: {} },
  JSON.parse('{"__proto__":{"admin":true},"constructor":{"prototype":{"x":1}}}'),
  { a: JSON.parse('['.repeat(200) + ']'.repeat(200)) },
];
function leaks(text) { return /\bat [\w.<>]+ \(|\/home\/|node:internal|\.mjs:\d+|TypeError|ReferenceError|SyntaxError/.test(text); }
test('API: malformed and hostile input gives 4xx without internals, and the server keeps working', async t => {
  let now = 9000000;
  const { server } = createServer({ hostKey: 'robust-host-key-0001', clock: () => now });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); t.after(() => new Promise(r => server.close(r)));
  const base = 'http://127.0.0.1:' + server.address().port + '/api/v1';
  const raw = async (path, { method = 'POST', tok, body, type = 'application/json' } = {}) => {
    const r = await fetch(base + path, { method, headers: { ...(tok ? { authorization: 'Bearer ' + tok } : {}), ...(body !== undefined ? { 'content-type': type } : {}) }, ...(body !== undefined ? { body } : {}) });
    return { status: r.status, text: await r.text(), headers: r.headers };
  };
  const json = (path, data, tok) => raw(path, { tok, body: data === undefined ? undefined : JSON.stringify(data) });
  const host = JSON.parse((await json('/auth/host', { key: 'robust-host-key-0001' })).text).token;
  const s = JSON.parse((await json('/sessions', { packId: 'BINGO-DEMO-001', durationSec: 30 }, host)).text);
  const guest = JSON.parse((await json('/auth/guest', {})).text).token;
  assert.equal((await json('/sessions/join', { code: s.code }, guest)).status, 200);
  const started = JSON.parse((await json('/sessions/' + s.sid + '/command', { action: 'start', expectedRevision: s.revision }, host)).text);
  const rid = started.round.rid;
  const targets = [
    ['/auth/host', null], ['/auth/guest', null], ['/sessions', host], ['/sessions/join', guest],
    ['/sessions/' + s.sid + '/command', host], ['/sessions/' + s.sid + '/rounds/' + rid + '/submit', guest],
    ['/sessions/' + s.sid + '/projector', host], ['/projector/pair', null], ['/sessions/' + s.sid + '/practice', guest],
  ];
  const failures = [];
  const check = (label, r) => {
    if (r.status >= 500 || r.status < 400 && r.status !== 200 && r.status !== 201) failures.push(`${label}: status ${r.status} ${r.text.slice(0, 120)}`);
    if (leaks(r.text)) failures.push(`${label}: response shows internals: ${r.text.slice(0, 160)}`);
    if (r.status >= 400) { try { const e = JSON.parse(r.text).error; if (!e?.code || !e?.message) failures.push(`${label}: error without code/message`); } catch { failures.push(`${label}: error body is not JSON`); } }
  };
  for (const [path, tok] of targets) {
    for (const [i, data] of bad.entries()) check(`${path} #${i}`, await json(path, data, tok));
    check(`${path} broken json`, await raw(path, { tok, body: '{"code":' }));
    check(`${path} text/plain`, await raw(path, { tok, body: '{}', type: 'text/plain' }));
    check(`${path} too large`, await raw(path, { tok, body: JSON.stringify({ x: 'y'.repeat(20000) }) }));
    check(`${path} binary`, await raw(path, { tok, body: Buffer.from([0xff, 0xfe, 0x00, 0x01]), type: 'application/json' }));
  }
  for (const p of ['/sessions/not-a-uuid/state', '/sessions/' + s.sid + '/rounds/../../state', '/%E0%A4%A', '/sessions/' + s.sid + '/qr?format=gif', '/projector/state'])
    check('GET ' + p, await raw(p, { method: 'GET', tok: host }));
  for (const tok of ['x', 'Bearer', 'a'.repeat(5000), '\u0000'])
    check('bad token', await raw('/sessions/' + s.sid + '/state', { method: 'GET', tok: encodeURIComponent(tok) }));
  assert.deepEqual(failures, []);
  // Still works afterwards, and the session was not altered by the noise.
  const st = await raw('/sessions/' + s.sid + '/state', { method: 'GET', tok: host });
  assert.equal(st.status, 200);
  const state = JSON.parse(st.text);
  assert.equal(state.phase, 'ROUND_OPEN'); assert.equal(state.participants, 1);
  assert.equal(({}).admin, undefined, 'no prototype pollution');
  const ok = await json('/sessions/' + s.sid + '/rounds/' + rid + '/submit', { type: 'pass', idempotencyKey: 'after-noise' }, guest);
  assert.equal(ok.status, 200);
});
test('HTTP: every page and API answer carries the security headers', async t => {
  const { server } = createServer({ hostKey: 'header-host-key-0001' });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); t.after(() => new Promise(r => server.close(r)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const missing = [];
  for (const p of ['/', '/join', '/host', '/projector', '/styles.css', '/client/app.js', '/api/v1/runtime', '/api/v1/packs', '/api/v1/nope', '/nope']) {
    const r = await fetch(base + p); await r.arrayBuffer();
    const h = r.headers;
    if (h.get('x-content-type-options') !== 'nosniff') missing.push(p + ' nosniff');
    if (h.get('referrer-policy') !== 'no-referrer') missing.push(p + ' referrer-policy');
    if (!/camera=\(\)/.test(h.get('permissions-policy') || '')) missing.push(p + ' permissions-policy');
    if (h.get('x-powered-by')) missing.push(p + ' x-powered-by');
    if (h.get('content-type')?.startsWith('text/html') && !h.get('content-security-policy')) missing.push(p + ' csp');
    if (p.startsWith('/api/') && h.get('cache-control') !== 'no-store') missing.push(p + ' no-store');
  }
  assert.deepEqual(missing, []);
});
