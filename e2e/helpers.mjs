// Shared helpers for the real-browser E2E files. Local server only, synthetic data, throwaway keys.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';

export const root = resolve(import.meta.dirname, '..');
const shots = process.env.E2E_SCREENSHOT_DIR || join(root, 'e2e-artifacts');

export async function startServer(t, extraEnv = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'bingo-e2e-'));
  const port = 3100 + Math.floor(Math.random() * 800);
  const hostKey = 'e2e-' + randomBytes(12).toString('hex');
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: root,
    env: { PATH: process.env.PATH, LOCAL_DEMO: '1', HOST: '127.0.0.1', PORT: String(port), HOST_KEY: hostKey, DATA_FILE: join(dir, 'state.json'), ...extraEnv },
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

export async function shot(page, name) {
  mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: join(shots, name + '.png'), fullPage: true });
}

// Each page gets its own context (own storage). allow(name, text) may whitelist an expected console error.
export function contexts(browser, errors, allow = () => false) {
  return async (name, options) => {
    const c = await browser.newContext(options);
    const p = await c.newPage();
    p.on('pageerror', e => errors.push(name + ': ' + e.message));
    p.on('console', m => { if (m.type() === 'error' && !allow(name, m.text())) errors.push(name + ' console: ' + m.text()); });
    return p;
  };
}

export async function hostCreateSession(host, base, hostKey) {
  await host.goto(base + '/host');
  await host.locator('#host-key').fill(hostKey);
  await host.locator('#login [type="submit"]').first().click();
  await host.locator('#create').waitFor();
  await host.locator('#create [type="submit"]').first().click();
  await host.locator('img[alt="참가용 QR 코드"]').waitFor();
  return (await host.locator('.code:not([data-projector-pair-code])').first().textContent()).trim();
}

export async function traineeJoin(p, base, code) {
  await p.goto(base + '/join?code=' + code);
  const input = p.locator('#join-code-input');
  if ((await input.inputValue()) !== code) await input.fill(code);
  await p.locator('#join [type="submit"]').first().click();
  await p.getByText('시작을 기다리고 있어요.').waitFor();
}

// Phone layout: no sideways scrolling, and every visible control is at least 44×44 CSS px.
export async function phoneLayoutProblems(page, label) {
  return page.evaluate(label => {
    const out = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > window.innerWidth + 1) out.push(`${label}: page is ${doc.scrollWidth}px wide on a ${window.innerWidth}px screen`);
    for (const el of document.querySelectorAll('button, [data-tile], input:not([type=hidden]), select, [role=tab], a.button')) {
      const r = el.getBoundingClientRect();
      const st = getComputedStyle(el);
      if (r.width === 0 || r.height === 0 || st.visibility === 'hidden' || st.display === 'none') continue;
      if (el.closest('[hidden]')) continue;
      if (r.height < 44 || r.width < 44) {
        const name = (el.getAttribute('aria-label') || el.textContent || el.id || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 40);
        out.push(`${label}: "${name}" is ${Math.round(r.width)}×${Math.round(r.height)}`);
      }
      if (r.right > window.innerWidth + 1) out.push(`${label}: "${(el.textContent || el.tagName).trim().slice(0, 30)}" runs off the right edge`);
    }
    return out;
  }, label);
}
