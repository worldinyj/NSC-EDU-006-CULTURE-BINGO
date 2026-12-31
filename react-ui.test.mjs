import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createServer } from './server.mjs';

// Ensure React DOM detects full browser input/change event support upon module initialization
const bootstrapWindow = new Window({ url: 'http://127.0.0.1:3000/' });
globalThis.window = bootstrapWindow;
globalThis.document = bootstrapWindow.document;
globalThis.HTMLElement = bootstrapWindow.HTMLElement;
globalThis.HTMLInputElement = bootstrapWindow.HTMLInputElement;
globalThis.HTMLSelectElement = bootstrapWindow.HTMLSelectElement;
globalThis.HTMLButtonElement = bootstrapWindow.HTMLButtonElement;
globalThis.HTMLFormElement = bootstrapWindow.HTMLFormElement;
globalThis.Node = bootstrapWindow.Node;
globalThis.Event = bootstrapWindow.Event;
globalThis.InputEvent = bootstrapWindow.InputEvent;
globalThis.MouseEvent = bootstrapWindow.MouseEvent;
globalThis.KeyboardEvent = bootstrapWindow.KeyboardEvent;

const { createRoot } = await import('react-dom/client');

const distDir = path.resolve('dist');
fs.mkdirSync(distDir, { recursive: true });
const appBundlePath = path.join(distDir, `.react-ui-test-${process.pid}.mjs`);

esbuild.buildSync({
  entryPoints: [path.resolve('client/src/App.tsx')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  jsx: 'automatic',
  external: ['react', 'react-dom', 'react/jsx-runtime', '/client/firebase-auth.js'],
  outfile: appBundlePath,
});

const { App } = await import(pathToFileURL(appBundlePath).href);

test.after(() => {
  bootstrapWindow.close();
  fs.rmSync(appBundlePath, { force: true });
});

function createMemoryStorage() {
  const map = new Map();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    key(i) {
      return [...map.keys()][i] ?? null;
    },
    removeItem(k) {
      map.delete(k);
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
  };
}

async function flush(ticks = 6) {
  for (let i = 0; i < ticks; i++) {
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 10));
    });
  }
}

async function waitFor(predicate, timeoutMs = 2500) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return;
    await flush(1);
  }
  assert.fail('Timed out waiting for React UI state condition');
}

function setupDomEnvironment(url = 'http://127.0.0.1:3000/') {
  const win = new Window({ url });
  const prev = {
    window: globalThis.window,
    document: globalThis.document,
    navigator: globalThis.navigator,
    HTMLElement: globalThis.HTMLElement,
    Node: globalThis.Node,
    Event: globalThis.Event,
    MouseEvent: globalThis.MouseEvent,
    KeyboardEvent: globalThis.KeyboardEvent,
    location: globalThis.location,
    sessionStorage: globalThis.sessionStorage,
    IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT,
  };

  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = win;
  globalThis.document = win.document;
  globalThis.HTMLElement = win.HTMLElement;
  globalThis.Node = win.Node;
  globalThis.Event = win.Event;
  globalThis.MouseEvent = win.MouseEvent;
  globalThis.KeyboardEvent = win.KeyboardEvent;
  globalThis.location = win.location;

  const storage = createMemoryStorage();
  globalThis.sessionStorage = storage;

  const container = win.document.createElement('div');
  win.document.body.appendChild(container);
  const root = createRoot(container);

  return {
    win,
    container,
    storage,
    async mount(element) {
      await act(async () => {
        root.render(element);
      });
      await flush(3);
    },
    async cleanup() {
      await act(async () => {
        root.unmount();
      });
      win.close();
      globalThis.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
      globalThis.window = prev.window;
      globalThis.document = prev.document;
      globalThis.HTMLElement = prev.HTMLElement;
      globalThis.Node = prev.Node;
      globalThis.Event = prev.Event;
      globalThis.MouseEvent = prev.MouseEvent;
      globalThis.KeyboardEvent = prev.KeyboardEvent;
      globalThis.location = prev.location;
      globalThis.sessionStorage = prev.sessionStorage;
    },
  };
}

function makeServerTransport(baseUrl, { onRequest } = {}) {
  const realFetch = globalThis.fetch.bind(globalThis);
  const wrappedFetch = async (input, init) => {
    const url = typeof input === 'string' && input.startsWith('/') ? baseUrl + input : input;
    onRequest?.(String(input), init);
    return realFetch(url, init);
  };

  return {
    async getRuntime(signal) {
      const r = await wrappedFetch('/api/v1/runtime', { signal });
      if (!r.ok) throw new Error('runtime failed');
      return r.json();
    },
    async api(apiPath, req = {}) {
      const headers = {};
      if (req.token) headers.Authorization = 'Bearer ' + req.token;
      if (req.data !== undefined && req.data !== null) headers['Content-Type'] = 'application/json';
      const r = await wrappedFetch('/api/v1' + apiPath, {
        method: req.method ?? 'GET',
        headers,
        signal: req.signal,
        ...(req.data !== undefined && req.data !== null ? { body: JSON.stringify(req.data) } : {}),
      });
      const x = await r.json();
      if (!r.ok) {
        const e = new Error(x.error?.message || '요청 실패');
        e.code = x.error?.code;
        e.status = r.status;
        throw e;
      }
      return x;
    },
    async previewApi(apiPath, req = {}) {
      const headers = {};
      if (req.token) headers.Authorization = 'Bearer ' + req.token;
      if (req.data !== undefined && req.data !== null) headers['Content-Type'] = 'application/json';
      const r = await wrappedFetch('/api/v1/preview' + apiPath, {
        method: req.method ?? 'GET',
        headers,
        signal: req.signal,
        ...(req.data !== undefined && req.data !== null ? { body: JSON.stringify(req.data) } : {}),
      });
      const x = await r.json();
      if (!r.ok) {
        const e = new Error(x.error?.message || '미리보기 요청 실패');
        e.code = x.error?.code;
        e.status = r.status;
        throw e;
      }
      return x;
    },
    async fetchQrBlob(sid, token, format = 'svg', signal) {
      const r = await wrappedFetch(`/api/v1/sessions/${sid}/qr?format=${format}`, {
        headers: { Authorization: 'Bearer ' + token },
        signal,
      });
      if (!r.ok) throw new Error('QR failed');
      return r.blob();
    },
  };
}

async function clickEl(el) {
  assert.ok(el, 'Expected element to click');
  await act(async () => {
    el.click();
  });
  await flush(3);
}

async function setInputValue(win, input, value) {
  const descriptor = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value');
  await act(async () => {
    descriptor.set.call(input, value);
    input.dispatchEvent(new win.Event('input', { bubbles: true }));
    input.dispatchEvent(new win.Event('change', { bubbles: true }));
  });
}

test('React UI full 6-participant preview lifecycle: board selection, immutability, pre-reveal hide, close/reveal, projector, finish & practice', async t => {
  const { server } = createServer({
    hostKey: 'react-preview-test-key',
    previewDemoMode: true,
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));

  const baseUrl = 'http://127.0.0.1:' + server.address().port;
  const requests = [];
  const transport = makeServerTransport(baseUrl, {
    onRequest: (reqPath, init) => requests.push({ path: reqPath, method: init?.method ?? 'GET' }),
  });

  const env = setupDomEnvironment(baseUrl + '/');
  t.after(() => env.cleanup());

  await env.mount(
    React.createElement(App, {
      initialRole: 'player',
      pollIntervalMs: 0,
      transport,
      storage: env.storage,
    }),
  );

  // Version & preview entry rendered
  await waitFor(() => Boolean(env.container.querySelector('[data-action="preview-start"]')));
  assert.match(env.container.textContent, /v0\.4\.0-dev/);
  assert.match(env.container.textContent, /비운영 개발용/);

  // 1. Start isolated 6-participant preview session
  await clickEl(env.container.querySelector('[data-action="preview-start"]'));
  await waitFor(() => env.container.querySelector('[data-metric="participants"]')?.textContent === '6');
  assert.match(env.container.textContent, /모의 데이터 미리보기 전용 모드/);
  assert.match(env.container.textContent, /DEMO00/);
  assert.equal(env.container.querySelector('[data-metric="submitted"]').textContent, '0');
  assert.equal(requests.some(r => r.path.includes('/qr')), false, 'Preview mode must never request QR');

  // 2. Start round 1; pre-reveal explanation must NOT exist
  await clickEl(env.container.querySelector('[data-command="start"]'));
  await waitFor(() => Boolean(env.container.querySelector('[data-preview="simulate-bots"]')));
  assert.doesNotMatch(env.container.textContent, /공개 결과/);
  assert.doesNotMatch(env.container.textContent, /관련 행동을 찾았어요/);

  // 3. Simulate 5 mock participants
  await clickEl(env.container.querySelector('[data-preview="simulate-bots"]'));
  await waitFor(() => env.container.querySelector('[data-metric="submitted"]')?.textContent === '5');

  // 4. Switch to player view -> verify 9 tiles, select 1 tile, submit, verify immutability & pre-reveal hide
  await clickEl(env.container.querySelector('[data-role="player"]'));
  await waitFor(() => env.container.querySelectorAll('[data-tile]').length === 9);
  assert.doesNotMatch(env.container.textContent, /관련 행동을 찾았어요/);
  assert.doesNotMatch(env.container.textContent, /함께 확인해 볼 행동/);

  const tiles = [...env.container.querySelectorAll('[data-tile]')];
  assert.equal(tiles.length, 9);
  await clickEl(tiles[0]);
  assert.equal(tiles[0].getAttribute('aria-pressed'), 'true');

  const submitRequestsBefore = requests.filter(r => r.path.includes('/submit')).length;
  await clickEl(env.container.querySelector('[data-action="submit"]'));
  await waitFor(() => /응답 접수 완료/.test(env.container.textContent));
  assert.equal(
    requests.filter(r => r.path.includes('/submit')).length,
    submitRequestsBefore + 1,
  );

  // Submission immutability: all 9 tiles and submit/pass buttons are disabled after receipt
  const tilesAfterSubmit = [...env.container.querySelectorAll('[data-tile]')];
  assert.ok(tilesAfterSubmit.every(btn => btn.disabled));
  assert.equal(env.container.querySelector('[data-action="submit"]').disabled, true);
  assert.equal(env.container.querySelector('[data-action="pass"]').disabled, true);

  // 5. Switch to host -> verify 6/6 submitted, close round (still hidden), then reveal
  await clickEl(env.container.querySelector('[data-role="host"]'));
  await waitFor(() => env.container.querySelector('[data-metric="submitted"]')?.textContent === '6');
  assert.equal(env.container.querySelector('[data-metric="participants"]').textContent, '6');

  await clickEl(env.container.querySelector('[data-command="close"]'));
  await waitFor(() => Boolean(env.container.querySelector('[data-command="reveal"]')));
  assert.doesNotMatch(env.container.textContent, /공개 결과/, 'Reveal must remain hidden while ROUND_CLOSED');

  await clickEl(env.container.querySelector('[data-command="reveal"]'));
  await waitFor(() => /공개 결과/.test(env.container.textContent));
  assert.match(env.container.textContent, /다음 상황/);

  // 6. Switch to projector -> verify 6/6 response, revealed explanation & preview badge
  await clickEl(env.container.querySelector('[data-role="projector"]'));
  await waitFor(() => /6 \/ 6 응답 \(100%\)/.test(env.container.textContent));
  assert.match(env.container.textContent, /PREVIEW DEMO · 모의 전용/);
  assert.ok(env.container.querySelectorAll('.action-list span').length >= 1);

  // 7. Finish session -> switch to player -> choose personal practice action
  await clickEl(env.container.querySelector('[data-role="host"]'));
  await waitFor(() => Boolean(env.container.querySelector('[data-command="finish"]')));
  await clickEl(env.container.querySelector('[data-command="finish"]'));
  await waitFor(() => env.container.querySelector('[data-metric="phase"]')?.textContent === '완료');

  await clickEl(env.container.querySelector('[data-role="player"]'));
  await waitFor(() => env.container.querySelectorAll('[data-practice]').length === 9);
  const practiceButtons = [...env.container.querySelectorAll('[data-practice]')];
  await clickEl(practiceButtons[0]);
  await waitFor(() => /선택이 저장됐어요/.test(env.container.textContent));
  assert.equal(
    env.container.querySelector(`[data-practice="${practiceButtons[0].dataset.practice}"]`).getAttribute('aria-pressed'),
    'true',
  );

  // 8. Exit preview -> isolated state cleared
  await clickEl(env.container.querySelector('[data-action="preview-exit"]'));
  await waitFor(() => !env.container.querySelector('.demo-banner'));
  assert.equal(requests.some(r => r.path.includes('/qr')), false, 'Preview mode must never call /qr');
  assert.equal(requests.some(r => r.path.startsWith('/api/v1/sessions')), false, 'Preview must never hit real session routes');
});

test('React UI prevents stale polling response from overriding newer role switch', async t => {
  let resolveStalePlayerPoll;
  const stalePollPromise = new Promise(resolve => {
    resolveStalePlayerPoll = resolve;
  });

  const baseBoard = Array.from({ length: 9 }, (_, i) => ({
    id: `B0${i + 1}`,
    label: `실천 행동 ${i + 1}`,
  }));

  const mockTransport = {
    async getRuntime() {
      return { previewDemoAvailable: false };
    },
    async api(apiPath, req = {}) {
      if (apiPath === '/sessions/sid-player/state') {
        const result = await stalePollPromise;
        if (req.signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        return result;
      }
      if (apiPath === '/packs') {
        return [{ id: 'PACK-1', title: '테스트 팩', version: 1, roundCount: 5, audience: ['all'], draft: true }];
      }
      if (apiPath === '/sessions') {
        return [];
      }
      throw new Error('Unexpected API call: ' + apiPath);
    },
    async previewApi() {
      throw new Error('Not used');
    },
    async fetchQrBlob() {
      throw new Error('Not used');
    },
  };

  const env = setupDomEnvironment('http://127.0.0.1:3000/');
  t.after(() => env.cleanup());

  env.storage.setItem('nsc006:guest:token', 'guest-token');
  env.storage.setItem('nsc006:guest:sid', 'sid-player');
  env.storage.setItem('nsc006:host:token', 'host-token');

  await env.mount(
    React.createElement(App, {
      initialRole: 'player',
      pollIntervalMs: 0,
      transport: mockTransport,
      storage: env.storage,
    }),
  );

  // Switch role to host BEFORE the player poll resolves
  await clickEl(env.container.querySelector('[data-role="host"]'));
  await waitFor(() => /교실 열기/.test(env.container.textContent));

  // Now resolve the stale player poll response — it must be ignored!
  resolveStalePlayerPoll({
    sid: 'sid-player',
    role: 'guest',
    code: '123456',
    phase: 'ROUND_OPEN',
    revision: 2,
    serverNow: Date.now(),
    pack: { id: 'PACK-1', title: '테스트 팩', version: 1, draft: true },
    settings: { roundCount: 5, durationSec: 30, manualClose: false },
    participants: 3,
    round: { rid: 'r1', index: 1, deadlineAt: null, scenario: '구버전 응답', submittedCount: 0 },
    me: { name: '초록별 01', board: baseBoard, marked: [], lines: [], practice: null, receipt: null },
  });
  await flush(4);

  assert.match(env.container.textContent, /교실 열기/);
  assert.doesNotMatch(env.container.textContent, /구버전 응답/);
  assert.equal(env.container.querySelector('[data-role="host"]').getAttribute('aria-selected'), 'true');
});

test('React UI error & reconnect handling preserves idempotencyKey on network retry', async t => {
  const receivedKeys = [];
  let failFirstSubmit = true;
  let hasReceipt = false;

  const board = Array.from({ length: 9 }, (_, i) => ({
    id: `B0${i + 1}`,
    label: `안전 행동 ${i + 1}`,
  }));

  const makeState = () => ({
    sid: 'sid-retry',
    role: 'guest',
    code: '654321',
    phase: 'ROUND_OPEN',
    revision: 3,
    serverNow: Date.now(),
    pack: { id: 'PACK-1', title: '테스트 팩', version: 1, draft: true },
    settings: { roundCount: 5, durationSec: 30, manualClose: true },
    participants: 4,
    round: {
      rid: 'round-1',
      index: 1,
      deadlineAt: null,
      scenario: '네트워크 재시도 상황 테스트',
      submittedCount: hasReceipt ? 1 : 0,
    },
    me: {
      name: '초록별 01',
      board,
      marked: [],
      lines: [],
      practice: null,
      receipt: hasReceipt ? { type: 'select', tileId: 'B02', receivedAt: Date.now() } : null,
    },
  });

  const mockTransport = {
    async getRuntime() {
      return { previewDemoAvailable: false };
    },
    async api(apiPath, req = {}) {
      if (apiPath === '/sessions/sid-retry/state') {
        return makeState();
      }
      if (apiPath === '/sessions/sid-retry/rounds/round-1/submit') {
        receivedKeys.push(req.data.idempotencyKey);
        if (failFirstSubmit) {
          failFirstSubmit = false;
          throw new Error('일시적인 네트워크 오류');
        }
        hasReceipt = true;
        return {
          status: 'accepted',
          roundId: 'round-1',
          tileId: req.data.tileId,
          type: req.data.type,
          receivedAt: Date.now(),
        };
      }
      throw new Error('Unexpected: ' + apiPath);
    },
    async previewApi() {
      throw new Error('Not used');
    },
    async fetchQrBlob() {
      throw new Error('Not used');
    },
  };

  const env = setupDomEnvironment('http://127.0.0.1:3000/');
  t.after(() => env.cleanup());

  env.storage.setItem('nsc006:guest:token', 'guest-retry-token');
  env.storage.setItem('nsc006:guest:sid', 'sid-retry');

  await env.mount(
    React.createElement(App, {
      initialRole: 'player',
      pollIntervalMs: 0,
      transport: mockTransport,
      storage: env.storage,
    }),
  );

  await waitFor(() => env.container.querySelectorAll('[data-tile]').length === 9);
  await clickEl(env.container.querySelector('[data-tile="B02"]'));

  // First submit fails with transient network error -> error alert + button switches to 접수 재확인
  await clickEl(env.container.querySelector('[data-action="submit"]'));
  await waitFor(() => env.container.querySelector('[data-action="submit"]')?.textContent === '접수 재확인');
  assert.equal(receivedKeys.length, 1);

  // Retry submit -> MUST reuse the exact same idempotencyKey and recover cleanly
  await clickEl(env.container.querySelector('[data-action="submit"]'));
  await waitFor(() => /응답 접수 완료/.test(env.container.textContent));
  assert.equal(receivedKeys.length, 2);
  assert.equal(receivedKeys[0], receivedKeys[1], 'Idempotency key must stay identical across network retry');
  assert.equal(env.container.querySelector('#connection'), null, 'Error banner should clear after successful recovery');
});

test('React UI real mode: host login, QR blob create & revokeObjectURL cleanup, guest join separation, and XSS safety', async t => {
  const { server } = createServer({
    hostKey: 'real-mode-host-secret',
    previewDemoMode: false,
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));

  const baseUrl = 'http://127.0.0.1:' + server.address().port;
  const transport = makeServerTransport(baseUrl);

  const createdObjectUrls = [];
  const revokedObjectUrls = [];
  const origCreateObjectURL = URL.createObjectURL;
  const origRevokeObjectURL = URL.revokeObjectURL;
  URL.createObjectURL = () => {
    const fakeUrl = 'blob:nsc006-test-' + (createdObjectUrls.length + 1);
    createdObjectUrls.push(fakeUrl);
    return fakeUrl;
  };
  URL.revokeObjectURL = url => {
    revokedObjectUrls.push(url);
  };
  t.after(() => {
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
  });

  const env = setupDomEnvironment(baseUrl + '/host');
  t.after(() => env.cleanup());

  await env.mount(
    React.createElement(App, {
      initialRole: 'host',
      pollIntervalMs: 0,
      transport,
      storage: env.storage,
    }),
  );

  // Preview card must NOT appear when previewDemoMode is false
  await waitFor(() => Boolean(env.container.querySelector('#login')));
  assert.equal(env.container.querySelector('[data-action="preview-start"]'), null);

  // Host logs in via form
  await setInputValue(env.win, env.container.querySelector('input[name="key"]'), 'real-mode-host-secret');
  await act(async () => {
    env.container.querySelector('#login').dispatchEvent(new env.win.Event('submit', { bubbles: true, cancelable: true }));
  });
  await waitFor(() => Boolean(env.container.querySelector('#create')));

  // Create real session -> QR blob fetched & rendered
  await act(async () => {
    env.container.querySelector('#create').dispatchEvent(new env.win.Event('submit', { bubbles: true, cancelable: true }));
  });
  await waitFor(() => Boolean(env.container.querySelector('img[alt="참가용 QR 코드"]')));
  assert.equal(createdObjectUrls.length, 1);
  const joinCode = env.container.querySelector('.code').textContent.trim();
  assert.match(joinCode, /^\d{6}$/);

  // Switch to player -> QR blob URL must be revoked cleanly on role switch!
  await clickEl(env.container.querySelector('[data-role="player"]'));
  await waitFor(() => Boolean(env.container.querySelector('#join')));
  assert.deepEqual(revokedObjectUrls, [createdObjectUrls[0]], 'QR blob object URL must be revoked when leaving host/projector');

  // Guest joins with 6-digit code -> separate guest/host tokens preserved
  await setInputValue(env.win, env.container.querySelector('input[name="code"]'), joinCode);
  await act(async () => {
    env.container.querySelector('#join').dispatchEvent(new env.win.Event('submit', { bubbles: true, cancelable: true }));
  });
  await waitFor(() => /시작을 기다리고 있어요/.test(env.container.textContent));
  assert.ok(env.storage.getItem('nsc006:guest:token'));
  assert.ok(env.storage.getItem('nsc006:host:token'));
  assert.notEqual(
    env.storage.getItem('nsc006:guest:token'),
    env.storage.getItem('nsc006:host:token'),
    'Host and guest tokens must remain strictly separated',
  );
});

test('React UI reuses client/firebase-auth.ts emulator adapter with separate host/guest auth and ID Token headers', async t => {
  const calls = [];
  let hostSignedIn = false;

  const fakeEmulatorClient = {
    async ready() {
      calls.push('ready');
    },
    signedIn(r) {
      return r === 'host' ? hostSignedIn : false;
    },
    async guestSignIn() {
      calls.push('guestSignIn');
      return 'fake-guest-id-token';
    },
    async hostSignIn(email) {
      calls.push('hostSignIn:' + email);
      hostSignedIn = true;
      return 'fake-host-id-token';
    },
    async token(r) {
      return r === 'host' && hostSignedIn ? 'fake-host-id-token' : null;
    },
    async logout(r) {
      calls.push('logout:' + r);
      if (r === 'host') hostSignedIn = false;
    },
    async dispose() {
      calls.push('dispose');
    },
  };

  const authHeaders = [];
  const mockTransport = {
    async getRuntime() {
      return {
        previewDemoAvailable: false,
        authMode: 'firebase_emulator',
        projectId: 'demo-nsc-edu-006',
        authEmulatorUrl: 'http://127.0.0.1:9099',
      };
    },
    async api(apiPath, req = {}) {
      authHeaders.push({ apiPath, token: req.token });
      if (apiPath === '/packs') {
        return [{ id: 'PACK-EMU', title: '에뮬레이터 팩', version: 1, roundCount: 5, audience: ['all'], draft: true }];
      }
      if (apiPath === '/sessions') {
        return [];
      }
      throw new Error('Unexpected: ' + apiPath);
    },
    async previewApi() {
      throw new Error('Not used');
    },
    async fetchQrBlob() {
      throw new Error('Not used');
    },
  };

  const env = setupDomEnvironment('http://127.0.0.1:3000/host');
  t.after(() => env.cleanup());

  await env.mount(
    React.createElement(App, {
      initialRole: 'host',
      pollIntervalMs: 0,
      transport: mockTransport,
      storage: env.storage,
      loadEmulatorAuthModule: async () => ({
        createEmulatorClient(runtime, origin) {
          assert.equal(runtime.projectId, 'demo-nsc-edu-006');
          assert.equal(origin, 'http://127.0.0.1:3000');
          return fakeEmulatorClient;
        },
      }),
    }),
  );

  await waitFor(() => Boolean(env.container.querySelector('input[name="email"]')));
  await setInputValue(env.win, env.container.querySelector('input[name="email"]'), 'instructor@demo.invalid');
  await setInputValue(env.win, env.container.querySelector('input[name="password"]'), 'demo-pass-123');
  await act(async () => {
    env.container.querySelector('#login').dispatchEvent(new env.win.Event('submit', { bubbles: true, cancelable: true }));
  });

  await waitFor(() => Boolean(env.container.querySelector('#create')));
  assert.ok(calls.includes('ready'));
  assert.ok(calls.includes('hostSignIn:instructor@demo.invalid'));
  assert.ok(authHeaders.some(h => h.apiPath === '/packs' && h.token === 'fake-host-id-token'));
});

test('Server static allowlist serves React entry & bundle with strict CSP and blocks source/content leakage', async t => {
  const { server } = createServer({
    hostKey: 'static-check-key',
    previewDemoMode: true,
    frameAncestors: '',
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;

  for (const route of ['/', '/join', '/host', '/projector']) {
    const res = await fetch(base + route);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /\/client\/app\.js/);
    assert.match(html, /CULTURE BINGO/);
    const csp = res.headers.get('content-security-policy');
    assert.match(csp, /script-src 'self'/);
    assert.match(csp, /frame-ancestors 'none'/);
  }

  // Explicit legacy fallback remains available locally
  const legacyRes = await fetch(base + '/legacy');
  assert.equal(legacyRes.status, 200);
  assert.match(await legacyRes.text(), /\/app\.js/);

  // Non-whitelisted sources and content bundles must remain 404
  for (const forbidden of [
    '/content-bundle.json',
    '/server.mjs',
    '/game.mjs',
    '/client/src/App.tsx',
    '/client/firebase-auth.ts',
    '/dist/app.js',
    '/package.json',
  ]) {
    assert.equal((await fetch(base + forbidden)).status, 404, `${forbidden} must return 404`);
  }

  // Ensure client/src never imports server modules or answer bundle
  const clientFiles = [
    'client/src/App.tsx',
    'client/src/main.tsx',
    'client/src/types/api.ts',
    'client/src/api/transport.ts',
    'client/src/api/auth.ts',
    'client/src/hooks/useCultureBingo.ts',
    'client/src/hooks/useQrObjectUrl.ts',
    'client/src/hooks/useServerClock.ts',
  ];
  for (const rel of clientFiles) {
    const src = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.doesNotMatch(src, /content-bundle\.json|acceptedTileIds|server\.mjs|game\.mjs/);
  }
});

test('React UI renders untrusted strings as inert text (XSS safe) and preserves server minority-response privacy suppression', async t => {
  const malicious = '<img src=x onerror=alert(1)>';
  const mockTransport = {
    async getRuntime() {
      return { previewDemoAvailable: false };
    },
    async api(apiPath) {
      if (apiPath === '/sessions/sid-priv/state') {
        return {
          sid: 'sid-priv',
          role: 'host',
          code: '777888',
          phase: 'ROUND_REVEALED',
          revision: 4,
          serverNow: Date.now(),
          pack: { id: 'PACK-X', title: malicious, version: 1, draft: true },
          settings: { roundCount: 5, durationSec: 30, manualClose: false },
          participants: 2,
          round: {
            rid: 'r-priv',
            index: 1,
            deadlineAt: null,
            scenario: `상황 ${malicious}`,
            submittedCount: 2,
            reveal: {
              accepted: [{ id: 'B01', label: '안전 확인', principleRefs: ['P01'], attributeRefs: ['A01'] }],
              explanation: `해설 ${malicious}`,
              sourceRefs: ['A01'],
              aggregate: { submitted: 2, privacySuppressed: true },
              bingoParticipants: null,
            },
          },
        };
      }
      throw new Error('Unexpected: ' + apiPath);
    },
    async previewApi() {
      throw new Error('Not used');
    },
    async fetchQrBlob() {
      throw new Error('Not used');
    },
  };

  const env = setupDomEnvironment('http://127.0.0.1:3000/host');
  t.after(() => env.cleanup());
  env.storage.setItem('nsc006:host:token', 'host-priv-token');
  env.storage.setItem('nsc006:host:sid', 'sid-priv');

  await env.mount(
    React.createElement(App, {
      initialRole: 'host',
      pollIntervalMs: 0,
      transport: mockTransport,
      storage: env.storage,
    }),
  );

  await waitFor(() => /선택 분포 비공개/.test(env.container.textContent));
  assert.match(env.container.textContent, /빙고 수 비공개/);
  assert.equal(env.container.querySelectorAll('img[src="x"]').length, 0, 'Malicious HTML must never be parsed as DOM nodes');
  assert.ok(env.container.textContent.includes(malicious), 'Escaped string should appear safely as literal text');
});


// TRD T09/T16: two distinct failure boundaries, real local HTTP server and React DOM.
// No actual users or external Firebase endpoints; synthetic identities only.
test('React reconnect recovery: committed response lost versus request never delivered, same board/receipt and no next-round replay', async t => {
  const {server}=createServer({hostKey:'synthetic-reconnect-test-key',previewDemoMode:false});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const baseUrl='http://127.0.0.1:'+server.address().port;
  const real=makeServerTransport(baseUrl);
  const host=(await real.api('/auth/host',{method:'POST',data:{key:'synthetic-reconnect-test-key'}})).token;
  const session=await real.api('/sessions',{method:'POST',token:host,data:{packId:'BINGO-DEMO-001',roundCount:5,durationSec:60,manualClose:true}});
  const sid=session.sid;
  const first=(await real.api('/auth/guest',{method:'POST',data:{}})).token;
  const second=(await real.api('/auth/guest',{method:'POST',data:{}})).token;
  const joinA=await real.api('/sessions/join',{method:'POST',token:first,data:{code:session.code}});
  const joinB=await real.api('/sessions/join',{method:'POST',token:second,data:{code:session.code}});
  const hostState=()=>real.api('/sessions/'+sid+'/state',{token:host});
  const guestState=token=>real.api('/sessions/'+sid+'/state',{token});
  const command=async action=>{
    const state=await hostState();
    return real.api('/sessions/'+sid+'/command',{method:'POST',token:host,data:{action,expectedRevision:state.revision,roundId:state.round?.rid}});
  };
  const boardIds=env=>Array.from(env.container.querySelectorAll('[data-tile]'),el=>el.dataset.tile);
  const makeFault=mode=>{
    let offline=false;
    const stats={attempts:0,forwarded:0};
    return {
      stats,
      reconnect(){offline=false;},
      transport:{
        ...real,
        async api(path,req={}){
          if(path.endsWith('/submit')){
            stats.attempts++;
            if(offline)throw new Error('synthetic transport offline');
            if(mode==='after'){
              // Real server finishes the request before the learner loses delivery.
              await real.api(path,req);
              stats.forwarded++;
            }
            // mode 'before': never send this request to the server.
            offline=true;
            throw new Error('synthetic connection lost');
          }
          if(offline)throw new Error('synthetic transport offline');
          return real.api(path,req);
        },
      },
    };
  };
  async function mount(env,token,transport){
    env.storage.setItem('nsc006:guest:token',token);
    env.storage.setItem('nsc006:guest:sid',sid);
    await env.mount(React.createElement(App,{initialRole:'player',pollIntervalMs:0,transport,storage:env.storage}));
    await waitFor(()=>boardIds(env).length===9);
  }
  await command('start');
  // Case A: response lost after server actually stores immutable submission.
  const a=setupDomEnvironment(baseUrl+'/join');
  const faultA=makeFault('after');
  try{
    await mount(a,first,faultA.transport);
    assert.deepEqual(boardIds(a),joinA.me.board.map(x=>x.id));
    const selected=joinA.me.board[0].id;
    await clickEl(a.container.querySelector('[data-tile="'+selected+'"]'));
    await clickEl(a.container.querySelector('[data-action="submit"]'));
    await waitFor(()=>a.container.querySelector('[data-action="submit"]')?.textContent==='접수 재확인');
    assert.doesNotMatch(a.container.textContent,/응답 접수 완료/,'Client must not fabricate receipt while disconnected');
    const acceptedState=await guestState(first);
    assert.equal(acceptedState.me.receipt.tileId,selected);
    assert.equal((await hostState()).round.submittedCount,1);
    assert.equal(faultA.stats.forwarded,1);
    await command('close');
    // Reload/remount within the same simulated browser profile, retaining storage.
    await a.mount(null); faultA.reconnect();
    await mount(a,first,faultA.transport);
    assert.deepEqual(boardIds(a),joinA.me.board.map(x=>x.id));
    assert.match(a.container.textContent,/응답 접수 완료|응답 마감|공개를 기다려/);
    assert.equal(a.container.querySelector('[data-action="submit"]').disabled,true);
    assert.equal(a.container.querySelector('[data-tile="'+selected+'"]').getAttribute('aria-pressed'),'true');
    assert.equal((await guestState(first)).me.receipt.receivedAt,acceptedState.me.receipt.receivedAt);
    assert.equal((await hostState()).round.submittedCount,1);
    assert.equal(faultA.stats.attempts,1);
  }finally{await a.cleanup();}
  // Explicit reveal then next. Because count is <3, server suppresses distribution.
  await command('reveal');
  await command('next');
  // Case B: select and press submit while disconnected; request never reaches server.
  const b=setupDomEnvironment(baseUrl+'/join');
  const faultB=makeFault('before');
  try{
    await mount(b,second,faultB.transport);
    assert.deepEqual(boardIds(b),joinB.me.board.map(x=>x.id));
    const tile=joinB.me.board[0].id;
    await clickEl(b.container.querySelector('[data-tile="'+tile+'"]'));
    await clickEl(b.container.querySelector('[data-action="submit"]'));
    await waitFor(()=>b.container.querySelector('[data-action="submit"]')?.textContent==='접수 재확인');
    assert.doesNotMatch(b.container.textContent,/응답 접수 완료/);
    assert.equal(faultB.stats.forwarded,0);
    const noReceipt=await guestState(second);
    assert.equal(noReceipt.me.receipt,null);
    assert.equal((await hostState()).round.submittedCount,0);
    await command('close');
    // Reconnect while closed: no false receipt or retroactive submit.
    await b.mount(null);faultB.reconnect();
    await mount(b,second,faultB.transport);
    assert.deepEqual(boardIds(b),joinB.me.board.map(x=>x.id));
    assert.doesNotMatch(b.container.textContent,/응답 접수 완료/);
    assert.equal(b.container.querySelector('[data-action="submit"]').disabled,true);
    assert.equal((await hostState()).round.submittedCount,0);
    assert.equal((await guestState(second)).me.receipt,null);
    await command('reveal');await command('next');
    await b.mount(null);
    await mount(b,second,faultB.transport);
    assert.equal(b.container.querySelector('[data-action="submit"]').disabled,true,'No pending old-round submission in new round');
    assert.doesNotMatch(b.container.textContent,/응답 접수 완료/);
    assert.equal(faultB.stats.attempts,1);
    assert.equal((await hostState()).round.submittedCount,0);
    assert.equal((await guestState(second)).me.receipt,null);
  }finally{await b.cleanup();}
});
