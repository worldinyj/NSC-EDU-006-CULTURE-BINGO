// Real Chromium: keyboard-only trainee, accessible names, contrast, lang, projector text size. Local mode, synthetic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, shot, contexts, a11yProblems, smallTextProblems, tabTo, focusVisible, motionProblems, traineeJoin, launch, engine } from './helpers.mjs';

test(`[${engine}] keyboard-only trainee and basic accessibility on every screen`, { timeout: 240000 }, async t => {
  const { base, hostKey } = await startServer(t);
  const browser = await launch();
  t.after(() => browser.close());
  const errors = [];
  const ctx = contexts(browser, errors);
  const problems = [];

  const host = await ctx('host', { viewport: { width: 1280, height: 900 } });
  await host.goto(base + '/host');
  await host.locator('#host-key').waitFor();
  problems.push(...await a11yProblems(host, 'host login'));
  await host.locator('#host-key').fill(hostKey);
  await host.locator('#login [type="submit"]').first().click();
  await host.locator('#create').waitFor();
  problems.push(...await a11yProblems(host, 'host setup'));
  await host.locator('#create [type="submit"]').first().click();
  await host.locator('img[alt="참가용 QR 코드"]').waitFor();
  const code = (await host.locator('.code:not([data-projector-pair-code])').first().textContent()).trim();
  await host.locator('[data-action="projector-link"]').click();
  const pair = (await host.locator('[data-projector-pair-code]').textContent()).trim();
  problems.push(...await a11yProblems(host, 'host lobby'));

  const proj = await ctx('projector', { viewport: { width: 1920, height: 1080 } });
  await proj.goto(base + '/projector');
  await proj.locator('#projector-pair-code').fill(pair);
  await proj.locator('#projector-pair [type="submit"]').first().click();
  await proj.getByText('함께 참여해 주세요').waitFor();
  problems.push(...await a11yProblems(proj, 'projector lobby'), ...await smallTextProblems(proj, 'projector lobby'));

  // Keyboard only: no mouse from here on for this trainee.
  const kb = await ctx('keyboard', { viewport: { width: 390, height: 844 } });
  await kb.goto(base + '/join');
  assert.ok(await tabTo(kb, '#join-code-input'), 'Tab reaches the join code field');
  assert.ok(await focusVisible(kb), 'focus ring visible on the code field');
  await kb.keyboard.type(code);
  await kb.keyboard.press('Enter');
  await kb.getByText('시작을 기다리고 있어요.').waitFor();
  problems.push(...await a11yProblems(kb, 'trainee waiting'));

  const calm = await ctx('calm', { viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  await traineeJoin(calm, base, code);
  problems.push(...await motionProblems(calm, 'reduced-motion lobby'));

  await host.locator('[data-command="start"]').click();
  await kb.locator('[data-tile]').first().waitFor();
  problems.push(...await a11yProblems(kb, 'trainee round'));
  await proj.locator('.projector-round').waitFor();
  problems.push(...await a11yProblems(proj, 'projector round'), ...await smallTextProblems(proj, 'projector round'));

  // A trainee who asked the phone for less motion sees no sliding or pulsing in the round.
  await calm.locator('[data-tile]').first().waitFor();
  await calm.waitForTimeout(500);
  problems.push(...await motionProblems(calm, 'reduced-motion trainee'));

  assert.ok(await tabTo(kb, '[data-tile]:not([disabled])'), 'Tab reaches a tile');
  assert.ok(await focusVisible(kb), 'focus ring visible on a tile');
  const picked = await kb.evaluate(() => document.activeElement.dataset.tile);
  await kb.keyboard.press('Enter');
  // What a screen reader gets: the chosen tile is a pressed button whose name says its number and label.
  const pressed = kb.getByRole('button', { pressed: true });
  await pressed.first().waitFor();
  assert.match(await pressed.first().getAttribute('aria-label'), /^0\d번 .+/, 'tile name has its number and label');
  assert.ok(await tabTo(kb, '[data-action="submit"]:not([disabled])'), 'Tab reaches the submit button after choosing');
  assert.ok(await focusVisible(kb), 'focus ring visible on submit');
  await kb.keyboard.press('Enter');
  await kb.getByText('접수됨').first().waitFor();
  assert.ok(picked, 'a tile was chosen by keyboard');
  // The receipt is announced through a polite live region, not only shown.
  const status = kb.getByRole('status');
  await kb.waitForFunction(() => [...document.querySelectorAll('[role=status]')].some(e => /접수/.test(e.textContent)), null, { timeout: 10000 });
  assert.ok(await status.count() >= 1, 'a status region exists');
  const tree = await kb.locator('main').ariaSnapshot();
  assert.match(tree, /button "0\d번 [^"]+"/, 'tiles appear as named buttons in the accessibility tree');
  await shot(kb, '30-keyboard-submitted');

  await host.locator('[data-command="close"]').click();
  await host.locator('[data-command="reveal"]').click();
  await proj.locator('.projector-reveal').waitFor();
  await kb.waitForTimeout(1500);
  problems.push(...await a11yProblems(kb, 'trainee revealed'), ...await a11yProblems(host, 'host revealed'));
  problems.push(...await a11yProblems(proj, 'projector reveal'), ...await smallTextProblems(proj, 'projector reveal'));
  await shot(proj, '31-projector-reveal-1080p');

  assert.deepEqual([...new Set(problems)], [], 'accessibility problems');
  assert.deepEqual(errors, [], 'no page errors');
});
