// Real browser: the development preview with the KINS OPIS public-report packs switched on.
// Instructor picks a 7-round OPIS pack (round choices capped at 7), runs one round, and after reveal
// the instructor and trainee screens show the public report source; a fictional pack shows none.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, shot, contexts, launch, engine } from './helpers.mjs';

test(`[${engine}] OPIS pack in the preview: 7-round cap, public-report label, source shown only after reveal`, { timeout: 180000 }, async t => {
  const { base } = await startServer(t, {
    PREVIEW_DEMO_MODE: '1',
    CONTENT_BUNDLE_PATH: 'content-drafts/opis/content-bundle.with-opis.json',
    CONTENT_PUBLIC_SOURCE_HOSTS: 'opis.kins.re.kr',
  });
  const browser = await launch();
  t.after(() => browser.close());
  const errors = [];
  const ctx = contexts(browser, errors);
  const host = await ctx('host', { viewport: { width: 1280, height: 900 } });
  await host.goto(base + '/host');
  await host.locator('[data-action="preview-start"]').click();
  await host.locator('[data-metric="participants"]', { hasText: '6' }).waitFor();
  assert.equal(await host.locator('[data-public-source]').count(), 0, 'fictional default pack shows no report source');

  await host.locator('[data-action="preview-reset"]').first().click();
  const packSelect = host.locator('#session-pack-select');
  const labels = await packSelect.locator('option').allTextContents();
  assert.equal(labels.filter(l => l.includes('공개 사건보고서')).length, 3, 'three OPIS packs listed and labelled');
  await packSelect.selectOption('BINGO-OPIS-OPERATION-001');
  const rounds = await host.locator('select[name="roundCount"] option').allTextContents();
  assert.deepEqual(rounds.map(Number), [7, 6, 5], 'a 7-round pack offers at most 7 rounds');
  await host.getByRole('button', { name: '모의 세션 만들기' }).click();
  await host.getByText('공개 사건보고서 기반 팩').first().waitFor();

  await host.locator('[data-command="start"]').click();
  await host.locator('[data-preview="simulate-bots"]').click();
  await host.locator('[data-metric="submitted"]', { hasText: '5' }).waitFor();
  assert.equal(await host.locator('[data-public-source]').count(), 0, 'no source before reveal');
  await host.locator('[data-command="close"]').click();
  await host.locator('[data-command="reveal"]').click();
  const source = host.locator('[data-public-source]').first();
  await source.waitFor();
  assert.match(await source.textContent(), /KINS OPIS.*관리번호/);
  await shot(host, '30-opis-reveal-host');

  await host.locator('[data-role="player"]').click();
  await host.locator('[data-public-source]').first().waitFor();
  await shot(host, '31-opis-reveal-trainee');
  assert.deepEqual(errors, []);
});
