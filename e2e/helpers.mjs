// Shared helpers for the real-browser E2E files. Local server only, synthetic data, throwaway keys.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { chromium, webkit } from 'playwright';

// E2E_BROWSER=webkit runs the same scenario on Safari's engine.
export const engine = process.env.E2E_BROWSER === 'webkit' ? 'webkit' : 'chromium';
export const launch = () => (engine === 'webkit' ? webkit : chromium).launch();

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

// Accessibility basics on the current page: lang, names for controls, alt text, text contrast (WCAG AA).
export async function a11yProblems(page, label) {
  return page.evaluate(label => {
    const out = [];
    if (document.documentElement.lang !== 'ko') out.push(`${label}: html lang is "${document.documentElement.lang}"`);
    const visible = el => { const r = el.getBoundingClientRect(); const st = getComputedStyle(el); return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none' && !el.closest('[hidden]') && !el.closest('[aria-hidden="true"]'); };
    const nameOf = el => {
      const lb = el.getAttribute('aria-labelledby');
      const byId = lb ? lb.split(/\s+/).map(id => document.getElementById(id)?.textContent || '').join(' ') : '';
      const forLabel = el.id ? [...document.querySelectorAll('label')].find(l => l.htmlFor === el.id)?.textContent || '' : '';
      const wrap = el.closest('label')?.textContent || '';
      return (el.getAttribute('aria-label') || byId || forLabel || wrap || (el.tagName === 'INPUT' ? '' : el.textContent) || el.getAttribute('title') || '').trim();
    };
    for (const el of document.querySelectorAll('button, input:not([type=hidden]), select, textarea, a[href], [role=tab], [role=button]')) {
      if (!visible(el)) continue;
      if (!nameOf(el)) out.push(`${label}: ${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''} has no accessible name`);
    }
    for (const img of document.querySelectorAll('img')) if (visible(img) && !img.hasAttribute('alt')) out.push(`${label}: image without alt (${(img.getAttribute('src') || '').slice(0, 30)})`);
    const parse = c => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const [r, g, b, a = 1] = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r, g, b, a }; };
    const lum = ({ r, g, b }) => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    const blend = (top, under) => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1 });
    const bgOf = el => {
      const layers = [];
      for (let n = el; n; n = n.parentElement) {
        const st = getComputedStyle(n);
        if (st.backgroundImage && st.backgroundImage !== 'none') return null; // gradient or picture: not judged here
        const c = parse(st.backgroundColor);
        if (c && c.a > 0) { layers.push(c); if (c.a >= 1) break; }
      }
      let base = { r: 255, g: 255, b: 255, a: 1 };
      for (const c of layers.reverse()) base = blend(c, base);
      return base;
    };
    const seen = new Set();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const t = walker.currentNode; const el = t.parentElement;
      if (!el || !t.textContent.trim() || seen.has(el) || !visible(el)) continue;
      seen.add(el);
      if (el.closest('button:disabled, input:disabled, select:disabled, [aria-disabled="true"]')) continue; // WCAG exempts inactive controls
      const st = getComputedStyle(el);
      if (st.clip === 'rect(0px, 0px, 0px, 0px)' || st.clipPath === 'inset(50%)') continue; // screen-reader-only text
      const fg = parse(st.color); const bg = bgOf(el);
      if (!fg || !bg) continue;
      const fgc = blend(fg, bg);
      const L1 = lum(fgc), L2 = lum(bg); const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
      const size = parseFloat(st.fontSize), bold = Number(st.fontWeight) >= 700;
      const need = size >= 24 || (bold && size >= 18.66) ? 3 : 4.5;
      if (ratio + 0.01 < need) out.push(`${label}: "${t.textContent.trim().slice(0, 30)}" contrast ${ratio.toFixed(2)} < ${need}`);
    }
    return out;
  }, label);
}

// Projector readability at 1920×1080: no visible text under minPx.
export async function smallTextProblems(page, label, minPx = 18) {
  return page.evaluate(({ label, minPx }) => {
    const out = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const seen = new Set();
    while (walker.nextNode()) {
      const el = walker.currentNode.parentElement;
      if (!el || seen.has(el) || !walker.currentNode.textContent.trim()) continue;
      seen.add(el);
      const r = el.getBoundingClientRect(); const st = getComputedStyle(el);
      if (!r.width || !r.height || st.visibility === 'hidden' || el.closest('[hidden]') || st.clip === 'rect(0px, 0px, 0px, 0px)') continue;
      const size = parseFloat(st.fontSize);
      if (size < minPx) out.push(`${label}: "${walker.currentNode.textContent.trim().slice(0, 30)}" is ${size}px`);
    }
    return out;
  }, { label, minPx });
}

// Press Tab until the focused element matches selector; returns false if not reached.
export async function tabTo(page, selector, max = 40) {
  for (let i = 0; i < max; i++) {
    if (await page.evaluate(s => document.activeElement?.matches(s) ?? false, selector)) return true;
    await page.keyboard.press('Tab');
  }
  return page.evaluate(s => document.activeElement?.matches(s) ?? false, selector);
}

export async function focusVisible(page) {
  return page.evaluate(() => {
    const el = document.activeElement; if (!el || el === document.body) return false;
    const st = getComputedStyle(el);
    return (st.outlineStyle !== 'none' && parseFloat(st.outlineWidth) > 0) || (st.boxShadow && st.boxShadow !== 'none');
  });
}

// With reduced motion on, nothing on the page should keep animating or slide for more than a blink.
export async function motionProblems(page, label) {
  return page.evaluate(label => {
    const out = [];
    const secs = v => Math.max(...v.split(',').map(x => parseFloat(x) * (x.trim().endsWith('ms') ? 0.001 : 1)));
    for (const el of document.querySelectorAll('body *')) {
      const st = getComputedStyle(el);
      const a = st.animationName !== 'none' ? secs(st.animationDuration) * (st.animationIterationCount === 'infinite' ? 1000 : 1) : 0;
      const t = secs(st.transitionDuration || '0s');
      if (a > 0.05 || t > 0.05) out.push(`${label}: ${el.tagName.toLowerCase()}.${[...el.classList].join('.')} animation ${a}s transition ${t}s`);
    }
    return [...new Set(out)].slice(0, 20);
  }, label);
}
