/**
 * AI Studio private development preview launcher.
 * Preserves server.mjs's strict LOCAL_DEMO / LOCAL_DEMO_ALLOW_LAN / PUBLIC_BASE_URL
 * guards and HOST_KEY boundary while binding port 3000 (0.0.0.0) with explicit
 * isolated PREVIEW_DEMO_MODE=1 for mock-data preview (no real participant collection).
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = dirname(fileURLToPath(import.meta.url));
const port = String(Number(process.env.DEFAULT_APP_PORT || 3000));
const explicitBase = process.env.PUBLIC_BASE_URL?.trim();
const isLoopbackBase = Boolean(explicitBase && /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/i.test(explicitBase));
const rawBase = (!explicitBase || isLoopbackBase) && process.env.APP_URL
  ? process.env.APP_URL
  : (explicitBase || `http://127.0.0.1:${port}`);
const baseUrl = rawBase.replace(/\/+$/, '');

const env = {
  ...process.env,
  LOCAL_DEMO: '1',
  LOCAL_DEMO_ALLOW_LAN: '1',
  HOST: '0.0.0.0',
  PORT: port,
  PUBLIC_BASE_URL: baseUrl,
  PREVIEW_DEMO_MODE: process.env.PREVIEW_DEMO_MODE === '0' ? '0' : '1',
};
// Development preview: KINS OPIS public-report packs are switched on (owner approval 2027-01-02).
// OPIS_PACKS=0 or an explicit CONTENT_BUNDLE_PATH turns this off.
if (process.env.OPIS_PACKS !== '0' && !process.env.CONTENT_BUNDLE_PATH) {
  env.CONTENT_BUNDLE_PATH = resolve(root, 'content-drafts/opis/content-bundle.with-opis.json');
  env.CONTENT_PUBLIC_SOURCE_HOSTS = 'opis.kins.re.kr';
}

const child = spawn(process.execPath, [resolve(root, 'server.mjs')], {
  stdio: 'inherit',
  env,
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    if (!child.killed) child.kill(signal);
  });
}

child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 0);
});
