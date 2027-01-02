// Real Chromium: the AI Studio-style mock preview (PREVIEW_DEMO_MODE=1) with a projector paired by code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startServer, shot, contexts } from './helpers.mjs';

test('real Chromium: mock preview, separate projector by 6-digit code, reveal only after instructor reveals', { timeout: 180000 }, async t => {
  const { base } = await startServer(t, { PREVIEW_DEMO_MODE: '1' });
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const errors = [];
  const ctx = contexts(browser, errors);
  const host = await ctx('host', { viewport: { width: 1280, height: 900 } });
  await host.goto(base + '/host');
  await host.locator('[data-action="preview-start"]').click();
  await host.locator('[data-metric="participants"]', { hasText: '6' }).waitFor();
  await host.getByText('DEMO00').first().waitFor();

  await host.locator('[data-action="projector-link"]').click();
  const pair = (await host.locator('[data-projector-pair-code]').textContent()).trim();
  assert.match(pair, /^\d{6}$/);
  const proj = await ctx('projector', { viewport: { width: 1920, height: 1080 } });
  await proj.goto(base + '/projector');
  await proj.locator('#projector-pair-code').fill(pair);
  await proj.locator('#projector-pair [type="submit"]').first().click();
  await proj.getByText('함께 참여해 주세요').waitFor();
  await proj.getByText('DEMO00').first().waitFor();
  await shot(proj, '20-preview-projector-lobby');

  await host.locator('[data-command="start"]').click();
  await proj.locator('.projector-round').waitFor();
  await host.locator('[data-preview="simulate-bots"]').click();
  await host.locator('[data-metric="submitted"]', { hasText: '5' }).waitFor();
  assert.equal(await proj.locator('.projector-reveal').count(), 0, 'no answer while open');

  // The same browser switches to the trainee view and answers.
  await host.locator('[data-role="player"]').click();
  await host.locator('[data-tile]:not([disabled])').first().click();
  await host.locator('[data-action="submit"]').click();
  await host.getByText('응답 접수 완료').first().waitFor();
  await host.locator('[data-role="host"]').click();
  await host.locator('[data-command="close"]').click();
  await host.locator('[data-command="reveal"]').waitFor();
  assert.equal(await proj.locator('.projector-reveal').count(), 0, 'closed but not revealed');
  await host.locator('[data-command="reveal"]').click();
  await proj.locator('.projector-reveal').waitFor();
  await shot(proj, '21-preview-projector-reveal');

  const text = await proj.locator('body').innerText();
  assert.match(text, /PREVIEW|미리보기|모의/, 'projector says it is a mock preview');
  assert.deepEqual(errors, [], 'no page errors');
});
