// Real-browser classroom E2E (Chromium via Playwright), local mode only, synthetic data.
// Run: npm run build:client && npm i --no-save playwright && npx playwright install chromium && node --test e2e/classroom.e2e.mjs
// One instructor, three trainees and one projector, each in its own browser context (separate storage).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { chromium } from 'playwright';

const root = resolve(import.meta.dirname, '..');
const shots = process.env.E2E_SCREENSHOT_DIR || join(root, 'e2e-artifacts');

async function startServer(t) {
  const dir = mkdtempSync(join(tmpdir(), 'bingo-e2e-'));
  const port = 3100 + Math.floor(Math.random() * 800);
  const hostKey = 'e2e-' + randomBytes(12).toString('hex'); // throwaway, per run
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: root,
    env: { PATH: process.env.PATH, LOCAL_DEMO: '1', HOST: '127.0.0.1', PORT: String(port), HOST_KEY: hostKey, DATA_FILE: join(dir, 'state.json') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', d => { out += d; });
  child.stderr.on('data', d => { out += d; });
  t.after(() => { child.kill('SIGTERM'); rmSync(dir, { recursive: true, force: true }); });
  const base = 'http://127.0.0.1:' + port;
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch(base + '/'); if (r.ok) return { base, hostKey }; } catch {}
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('server did not start: ' + out.slice(-500));
}

async function shot(page, name) {
  mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: join(shots, name + '.png'), fullPage: true });
}

test('real Chromium: instructor, 3 trainees and a paired projector run one round', { timeout: 180000 }, async t => {
  const { base, hostKey } = await startServer(t);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const errors = [];
  let projectorRevoked = false;
  const ctx = async (name, viewport) => {
    const c = await browser.newContext({ viewport });
    const p = await c.newPage();
    p.on('pageerror', e => errors.push(name + ': ' + e.message));
    p.on('console', m => {
      if (m.type() !== 'error') return;
      // After the instructor ends the link, the projector's next poll is meant to get 401: that is how it learns.
      if (name === 'projector' && projectorRevoked && /status of 401/.test(m.text())) return;
      errors.push(name + ' console: ' + m.text());
    });
    return p;
  };

  // Instructor logs in and creates a session.
  const host = await ctx('host', { width: 1280, height: 900 });
  await host.goto(base + '/host');
  await host.locator('#host-key').fill(hostKey);
  await host.locator('#login button[type="submit"], #login [type="submit"]').first().click();
  await host.locator('#create').waitFor();
  await host.locator('#create [type="submit"]').first().click();
  const qr = host.locator('img[alt="참가용 QR 코드"]');
  await qr.waitFor();
  assert.ok(await qr.evaluate(img => img.complete && img.naturalWidth > 0), 'QR image decoded in the browser');
  const code = (await host.locator('.code:not([data-projector-pair-code])').first().textContent()).trim();
  assert.match(code, /^\d{6}$/);
  await shot(host, '01-host-lobby');

  // Projector pairs with the 6-digit code in its own context (no shared storage with the host).
  await host.locator('[data-action="projector-link"]').click();
  const pair = (await host.locator('[data-projector-pair-code]').textContent()).trim();
  assert.match(pair, /^\d{6}$/);
  const proj = await ctx('projector', { width: 1920, height: 1080 });
  await proj.goto(base + '/projector');
  await proj.locator('#projector-pair-code').fill(pair);
  assert.equal(await proj.locator('#projector-pair-code').getAttribute('autocomplete'), 'off');
  await proj.locator('#projector-pair [type="submit"]').first().click();
  await proj.getByText('함께 참여해 주세요').waitFor();
  await proj.getByText(code).first().waitFor();
  await shot(proj, '02-projector-lobby');

  // Three trainees join by the join URL (as a QR scan would open it), phone-sized.
  const trainees = [];
  for (let i = 0; i < 3; i++) {
    const p = await ctx('trainee' + i, { width: 390, height: 844 });
    await p.goto(base + '/join?code=' + code);
    const input = p.locator('#join-code-input');
    if ((await input.inputValue()) !== code) await input.fill(code);
    await p.locator('#join [type="submit"]').first().click();
    await p.getByText('시작을 기다리고 있어요.').waitFor();
    trainees.push(p);
  }
  await shot(trainees[0], '03-trainee-waiting');
  await proj.getByText(/현재 참가 인원\s*3\s*명/).first().waitFor();

  // Start the round.
  await host.locator('[data-command="start"]').click();
  await proj.locator('.projector-round').waitFor();
  assert.equal(await proj.getByText(code).count(), 0, 'join code hidden once the round starts');
  assert.equal(await proj.locator('.projector-reveal').count(), 0, 'no answer before reveal');

  // Each trainee picks a tile and submits.
  for (const p of trainees) {
    const tile = p.locator('[data-tile]:not([disabled])').first();
    await tile.waitFor();
    await tile.click();
    await p.locator('[data-action="submit"]').click();
    await p.getByText('접수됨').first().waitFor();
  }
  await shot(trainees[0], '04-trainee-submitted');
  await proj.getByText(/3\s*\/\s*3/).first().waitFor();
  assert.equal(await proj.locator('.projector-reveal').count(), 0, 'still nothing revealed while open');
  await shot(proj, '05-projector-round');

  // Close, then reveal; the projector shows the reveal only after the instructor reveals.
  await host.locator('[data-command="close"]').click();
  await host.locator('[data-command="reveal"]').waitFor();
  await new Promise(r => setTimeout(r, 1500));
  assert.equal(await proj.locator('.projector-reveal').count(), 0, 'closed but not revealed');
  await host.locator('[data-command="reveal"]').click();
  await proj.locator('.projector-reveal').waitFor();
  await shot(proj, '06-projector-reveal');
  await shot(host, '07-host-reveal');

  // Ending the projector link stops the projector screen.
  projectorRevoked = true;
  await host.locator('[data-action="projector-revoke"]').click();
  await proj.getByText('프로젝터 링크가 끝났어요').waitFor({ timeout: 15000 });

  const text = await proj.locator('body').innerText();
  assert.doesNotMatch(text, /local-instructor|uid-|@/, 'projector shows no identities');
  assert.deepEqual(errors, [], 'no page errors');
});
