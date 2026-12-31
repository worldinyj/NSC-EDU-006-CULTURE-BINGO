import test from 'node:test';
import assert from 'node:assert/strict';
import jsQR from 'jsqr';
import { PNG } from 'pngjs';
import { createServer } from './server.mjs';
import { encodeJoinQr, validateJoinQrUrl, MAX_QR_BYTES } from './qr-encoder.mjs';

/**
 * Independently rasterizes a QR SVG (viewBox + horizontal stroke path commands)
 * into an RGBA pixel buffer so jsQR can decode the exact SVG output emitted by HTTP /qr.
 */
function rasterizeQrSvgToRgba(svgText, scale = 8) {
  const vb = svgText.match(/viewBox="0 0 (\d+) (\d+)"/);
  assert.ok(vb, 'SVG must define integer viewBox');
  const modW = Number(vb[1]);
  const modH = Number(vb[2]);
  const w = modW * scale;
  const h = modH * scale;
  const data = new Uint8ClampedArray(w * h * 4).fill(255);

  // Extract stroke path (dark modules rendered as horizontal runs: M x y h len ...)
  const strokePath = svgText.match(/stroke="[^"]+"\s+d="([^"]+)"/);
  assert.ok(strokePath, 'SVG must contain dark module stroke path');
  const tokens = strokePath[1].match(/[A-Za-z]|-?\d+(?:\.\d+)?/g) || [];

  let x = 0;
  let y = 0;
  let cmd = '';
  for (let i = 0; i < tokens.length; ) {
    const tk = tokens[i];
    if (/^[A-Za-z]$/.test(tk)) {
      cmd = tk;
      i++;
      continue;
    }
    if (cmd === 'M') {
      x = Number(tokens[i++]);
      y = Number(tokens[i++]);
      cmd = 'L';
    } else if (cmd === 'm') {
      x += Number(tokens[i++]);
      y += Number(tokens[i++]);
      cmd = 'l';
    } else if (cmd === 'h') {
      const dx = Number(tokens[i++]);
      const row = Math.floor(y);
      const startX = Math.floor(Math.min(x, x + dx));
      const endX = Math.ceil(Math.max(x, x + dx));
      for (let mx = startX; mx < endX; mx++) {
        for (let py = row * scale; py < (row + 1) * scale; py++) {
          for (let px = mx * scale; px < (mx + 1) * scale; px++) {
            const idx = (py * w + px) * 4;
            data[idx] = 0;
            data[idx + 1] = 0;
            data[idx + 2] = 0;
            data[idx + 3] = 255;
          }
        }
      }
      x += dx;
    } else if (cmd === 'H') {
      const nx = Number(tokens[i++]);
      const row = Math.floor(y);
      const startX = Math.floor(Math.min(x, nx));
      const endX = Math.ceil(Math.max(x, nx));
      for (let mx = startX; mx < endX; mx++) {
        for (let py = row * scale; py < (row + 1) * scale; py++) {
          for (let px = mx * scale; px < (mx + 1) * scale; px++) {
            const idx = (py * w + px) * 4;
            data[idx] = 0;
            data[idx + 1] = 0;
            data[idx + 2] = 0;
            data[idx + 3] = 255;
          }
        }
      }
      x = nx;
    } else {
      i++;
    }
  }
  return { data, width: w, height: h };
}

test('qr-encoder validates join URLs strictly and enforces format allowlist', async () => {
  assert.equal(
    validateJoinQrUrl('https://virtual-classroom.example/join?code=123456'),
    'https://virtual-classroom.example/join?code=123456'
  );
  for (const bad of [
    '',
    'javascript:alert(1)',
    'data:text/html,hi',
    'https://user:pass@virtual.example/join?code=123456',
    'https://virtual.example/host?code=123456',
    'https://virtual.example/join?code=12345',
    'https://virtual.example/join?code=DEMO00',
    'https://virtual.example/join?code=123456&extra=1',
    'https://virtual.example/join?code=123456#frag',
    'https://' + 'a'.repeat(510) + '.example/join?code=123456',
  ]) {
    assert.throws(() => validateJoinQrUrl(bad), /INVALID_QR_URL/);
  }
  await assert.rejects(
    () => encodeJoinQr('https://virtual.example/join?code=123456', 'gif'),
    /INVALID_QR_FORMAT/
  );
});

test('HTTP /qr round-trips exact virtual join URL in both SVG and PNG via independent jsQR decoder; enforces host auth, scope, headers, and preview isolation', async t => {
  const virtualBase = 'https://virtual-training.example';
  const { server } = createServer({
    hostKey: 'qr-test-host-key',
    baseUrl: virtualBase,
    previewDemoMode: true,
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => server.close(r)));
  const apiBase = 'http://127.0.0.1:' + server.address().port + '/api/v1';

  const hostRes = await fetch(apiBase + '/auth/host', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: 'qr-test-host-key' }),
  });
  const hostToken = (await hostRes.json()).token;

  const sessionRes = await fetch(apiBase + '/sessions', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + hostToken, 'Content-Type': 'application/json' },
    body: JSON.stringify({ packId: 'BINGO-DEMO-001' }),
  });
  assert.equal(sessionRes.status, 201);
  const session = await sessionRes.json();
  const expectedJoinUrl = `${virtualBase}/join?code=${session.code}`;
  assert.equal(session.joinUrl, expectedJoinUrl);

  // 1. Default SVG endpoint -> independent rasterize + jsQR round-trip decode
  const svgRes = await fetch(`${apiBase}/sessions/${session.sid}/qr`, {
    headers: { Authorization: 'Bearer ' + hostToken },
  });
  assert.equal(svgRes.status, 200);
  assert.equal(svgRes.headers.get('content-type'), 'image/svg+xml; charset=utf-8');
  assert.equal(svgRes.headers.get('cache-control'), 'no-store');
  assert.equal(svgRes.headers.get('x-content-type-options'), 'nosniff');
  assert.match(svgRes.headers.get('content-security-policy') || '', /script-src 'none'/);
  assert.match(svgRes.headers.get('content-security-policy') || '', /sandbox/);
  const svgText = await svgRes.text();
  assert.ok(Buffer.byteLength(svgText, 'utf8') <= MAX_QR_BYTES);
  assert.doesNotMatch(svgText, /<script/i);
  const svgImg = rasterizeQrSvgToRgba(svgText);
  const svgDecoded = jsQR(svgImg.data, svgImg.width, svgImg.height);
  assert.ok(svgDecoded, 'Independent jsQR decoder must decode SVG QR');
  assert.equal(svgDecoded.data, expectedJoinUrl);

  // 2. PNG endpoint -> independent pngjs + jsQR round-trip decode
  const pngRes = await fetch(`${apiBase}/sessions/${session.sid}/qr?format=png`, {
    headers: { Authorization: 'Bearer ' + hostToken },
  });
  assert.equal(pngRes.status, 200);
  assert.equal(pngRes.headers.get('content-type'), 'image/png');
  assert.equal(pngRes.headers.get('cache-control'), 'no-store');
  assert.equal(pngRes.headers.get('x-content-type-options'), 'nosniff');
  const pngBuf = Buffer.from(await pngRes.arrayBuffer());
  assert.ok(pngBuf.length <= MAX_QR_BYTES);
  const parsedPng = PNG.sync.read(pngBuf);
  const pngDecoded = jsQR(
    new Uint8ClampedArray(parsedPng.data.buffer, parsedPng.data.byteOffset, parsedPng.data.byteLength),
    parsedPng.width,
    parsedPng.height
  );
  assert.ok(pngDecoded, 'Independent jsQR decoder must decode PNG QR');
  assert.equal(pngDecoded.data, expectedJoinUrl);

  // 3. Invalid format rejected with 400
  const badFmt = await fetch(`${apiBase}/sessions/${session.sid}/qr?format=jpeg`, {
    headers: { Authorization: 'Bearer ' + hostToken },
  });
  assert.equal(badFmt.status, 400);

  // 4. Auth & session scope enforcement
  assert.equal((await fetch(`${apiBase}/sessions/${session.sid}/qr`)).status, 401);
  const guestToken = (await (await fetch(apiBase + '/auth/guest', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  })).json()).token;
  assert.equal((await fetch(`${apiBase}/sessions/${session.sid}/qr`, {
    headers: { Authorization: 'Bearer ' + guestToken },
  })).status, 403);
  assert.equal((await fetch(`${apiBase}/sessions/00000000-0000-4000-8000-000000000000/qr`, {
    headers: { Authorization: 'Bearer ' + hostToken },
  })).status, 404);

  // 5. Preview demo mode MUST NOT expose real QR endpoint or external join URL
  const previewStart = await (await fetch(apiBase + '/preview/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  })).json();
  assert.equal(previewStart.hostState.joinUrl, undefined);
  assert.equal(previewStart.hostState.code, 'DEMO00');
  assert.equal((await fetch(`${apiBase}/preview/sessions/${previewStart.hostState.sid}/qr`, {
    headers: { Authorization: 'Bearer ' + previewStart.token },
  })).status, 404);
  assert.equal((await fetch(`${apiBase}/sessions/${session.sid}/qr`, {
    headers: { Authorization: 'Bearer ' + previewStart.token },
  })).status, 401);

  t.diagnostic(`Node QR encoder verified: SVG (${Buffer.byteLength(svgText, 'utf8')}B) & PNG (${pngBuf.length}B) independently decoded via jsQR to exact virtual URL ${expectedJoinUrl}`);
});

test('HTTP /qr returns 503 QR_UNAVAILABLE fallback cleanly when encoder fails while preserving code/joinUrl state', async t => {
  const { server } = createServer({
    hostKey: 'qr-fallback-key',
    baseUrl: 'https://fallback-test.example',
    qrEncoder: async () => {
      throw new Error('SIMULATED_ENCODER_FAILURE');
    },
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => server.close(r)));
  const apiBase = 'http://127.0.0.1:' + server.address().port + '/api/v1';

  const hostToken = (await (await fetch(apiBase + '/auth/host', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: 'qr-fallback-key' }),
  })).json()).token;
  const session = await (await fetch(apiBase + '/sessions', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + hostToken, 'Content-Type': 'application/json' },
    body: JSON.stringify({ packId: 'BINGO-DEMO-001' }),
  })).json();

  const qrRes = await fetch(`${apiBase}/sessions/${session.sid}/qr`, {
    headers: { Authorization: 'Bearer ' + hostToken },
  });
  assert.equal(qrRes.status, 503);
  const errBody = await qrRes.json();
  assert.equal(errBody.error.code, 'QR_UNAVAILABLE');
  assert.match(errBody.error.message, /참가 링크 또는 코드/);
  assert.match(session.joinUrl, /^https:\/\/fallback-test\.example\/join\?code=\d{6}$/);
});
