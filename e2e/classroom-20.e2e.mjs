// Real Chromium: 20 trainees, each in its own browser context, answer one round. Local mode, synthetic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startServer, shot, contexts, hostCreateSession, traineeJoin } from './helpers.mjs';

test('real Chromium: 20 separate trainee browsers join by code and answer; counts match everywhere', { timeout: 300000 }, async t => {
  const { base, hostKey } = await startServer(t);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const errors = [];
  const ctx = contexts(browser, errors);
  const host = await ctx('host', { viewport: { width: 1280, height: 900 } });
  const code = await hostCreateSession(host, base, hostKey);
  await host.locator('[data-action="projector-link"]').click();
  const pair = (await host.locator('[data-projector-pair-code]').textContent()).trim();
  const proj = await ctx('projector', { viewport: { width: 1920, height: 1080 } });
  await proj.goto(base + '/projector');
  await proj.locator('#projector-pair-code').fill(pair);
  await proj.locator('#projector-pair [type="submit"]').first().click();
  await proj.getByText('함께 참여해 주세요').waitFor();

  const N = 20;
  const trainees = await Promise.all(Array.from({ length: N }, (_, i) => ctx('t' + i, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })));
  // People join over a few seconds in a real room; join in waves of 5 so a 2-core CI runner is not the bottleneck.
  for (let i = 0; i < N; i += 5) {
    await Promise.all(trainees.slice(i, i + 5).map(async (p, k) => {
      try { await traineeJoin(p, base, code); }
      catch (e) { throw new Error(`trainee ${i + k} did not reach the waiting screen: ${(await p.locator('body').innerText()).slice(0, 300)}`); }
    }));
  }
  await proj.getByText(new RegExp('현재 참가 인원\\s*' + N + '\\s*명')).first().waitFor({ timeout: 20000 });

  await host.locator('[data-command="start"]').click();
  const started = Date.now();
  const times = await Promise.all(trainees.map(async (p, i) => {
    await p.locator('[data-tile]:not([disabled])').first().waitFor({ timeout: 20000 });
    const seen = Date.now() - started;
    // Boards are shuffled per trainee, so choose by tile id (sorted) to spread answers over 3 tiles.
    const ids = (await p.locator('[data-tile]:not([disabled])').evaluateAll(els => els.map(e => e.dataset.tile))).sort();
    assert.ok(ids.length >= 3, 'trainee ' + i + ' has ' + ids.length + ' open tiles');
    await p.locator(`[data-tile="${ids[i % 3]}"]`).click();
    const t0 = Date.now();
    await p.locator('[data-action="submit"]').click();
    await p.getByText('접수됨').first().waitFor({ timeout: 20000 });
    return { seen, submit: Date.now() - t0 };
  }));
  await proj.getByText(new RegExp(N + '\\s*/\\s*' + N)).first().waitFor({ timeout: 20000 });
  const sorted = k => times.map(x => x[k]).sort((a, b) => a - b);
  const p95 = k => sorted(k)[Math.ceil(N * 0.95) - 1];
  console.info(JSON.stringify({ trainees: N, roundVisibleP95ms: p95('seen'), submitP95ms: p95('submit'), submitMaxms: Math.max(...sorted('submit')) }));
  assert.ok(p95('submit') < 5000, 'submission p95 under 5 s on a CI runner');

  await host.locator('[data-command="close"]').click();
  await host.locator('[data-command="reveal"]').click();
  await proj.locator('.projector-reveal').waitFor();
  await shot(proj, '40-projector-20-reveal');
  const revealText = await proj.locator('.projector-reveal').innerText();
  assert.doesNotMatch(revealText, /비공개/, '20 answers over 3 tiles meet the disclosure rule, so the distribution shows');
  assert.deepEqual(errors, [], 'no page errors');
});
