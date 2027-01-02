// Real Chromium: small-phone layout, reload and network loss mid-round. Local mode, synthetic data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startServer, shot, contexts, hostCreateSession, traineeJoin, phoneLayoutProblems } from './helpers.mjs';

const phones = [
  { name: 'small', viewport: { width: 360, height: 640 } },
  { name: 'iphone', viewport: { width: 390, height: 844 } },
];

test('real Chromium: phone layout, reload keeps the receipt, network loss recovers', { timeout: 240000 }, async t => {
  const { base, hostKey } = await startServer(t);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const errors = [];
  // While a trainee is offline, failed fetches are expected and shown to the trainee as a reconnect notice.
  let offlineWindow = false;
  const ctx = contexts(browser, errors, (name, text) => offlineWindow && name === 'offline' && /ERR_INTERNET_DISCONNECTED|Failed to load resource|net::/.test(text));
  const host = await ctx('host', { viewport: { width: 1280, height: 900 } });
  const code = await hostCreateSession(host, base, hostKey);

  const problems = [];
  const trainees = [];
  for (const ph of phones) {
    const p = await ctx(ph.name, { viewport: ph.viewport, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    await p.goto(base + '/join?code=' + code);
    problems.push(...await phoneLayoutProblems(p, ph.name + ' join'));
    await traineeJoin(p, base, code);
    problems.push(...await phoneLayoutProblems(p, ph.name + ' waiting'));
    trainees.push(p);
  }
  const reloader = trainees[0];
  const offline = await ctx('offline', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await traineeJoin(offline, base, code);

  await host.locator('[data-command="start"]').click();
  for (const [i, p] of trainees.entries()) {
    await p.locator('[data-tile]').first().waitFor();
    problems.push(...await phoneLayoutProblems(p, phones[i].name + ' round'));
    await shot(p, `10-${phones[i].name}-round`);
  }

  // Reload before answering: same board comes back and the answer still goes in.
  const boardBefore = await reloader.locator('[data-tile]').evaluateAll(els => els.map(e => e.dataset.tile));
  await reloader.reload();
  await reloader.locator('[data-tile]').first().waitFor();
  const boardAfter = await reloader.locator('[data-tile]').evaluateAll(els => els.map(e => e.dataset.tile));
  assert.deepEqual(boardAfter, boardBefore, 'board order survives a reload');
  await reloader.locator('[data-tile]:not([disabled])').first().click();
  await reloader.locator('[data-action="submit"]').click();
  await reloader.getByText('접수됨').first().waitFor();
  problems.push(...await phoneLayoutProblems(reloader, 'small submitted'));

  // Reload after answering: the receipt is still shown and cannot be changed.
  await reloader.reload();
  await reloader.getByText('접수됨').first().waitFor();
  assert.ok(await reloader.locator('[data-action="submit"]').isDisabled(), 'no second answer after reload');

  // Network drops for a few seconds, then the trainee answers once it is back.
  offlineWindow = true;
  await offline.context().setOffline(true);
  await new Promise(r => setTimeout(r, 4000));
  await offline.context().setOffline(false);
  await offline.locator('[data-tile]:not([disabled])').first().click();
  await offline.locator('[data-action="submit"]').click();
  await offline.getByText('접수됨').first().waitFor({ timeout: 20000 });
  offlineWindow = false;

  // The second phone answers too, then the instructor closes and reveals.
  await trainees[1].locator('[data-tile]:not([disabled])').first().click();
  await trainees[1].locator('[data-action="submit"]').click();
  await trainees[1].getByText('접수됨').first().waitFor();
  await host.locator('[data-command="close"]').click();
  await host.locator('[data-command="reveal"]').click();
  for (const [i, p] of trainees.entries()) {
    await p.waitForFunction(() => !document.querySelector('[data-action="submit"]') || document.body.innerText.includes('해설') || document.body.innerText.includes('공개'), null, { timeout: 15000 });
    problems.push(...await phoneLayoutProblems(p, phones[i].name + ' revealed'));
    await shot(p, `11-${phones[i].name}-revealed`);
  }

  assert.deepEqual(problems, [], 'phone layout problems');
  assert.deepEqual(errors, [], 'no page errors');
});
