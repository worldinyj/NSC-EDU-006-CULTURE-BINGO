/**
 * Targeted DOM / CSS regression tests for the React accessibility contract.
 * Happy DOM is NOT a physical device, browser layout engine or screen reader.
 * Focus and native control activation handlers are tested in simulation only;
 * these assertions do not claim trusted keyboard events or actual Tab traversal.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import { Window } from 'happy-dom';
import React, { act } from 'react';

const project = path.dirname(fileURLToPath(import.meta.url));
const css = fs.readFileSync(path.join(project, 'styles.css'), 'utf8');
const win = new Window({ url: 'http://127.0.0.1:3000/join', width: 375, height: 667,
  settings: { device: { prefersReducedMotion: 'reduce' } } });
for (const key of ['window', 'document', 'HTMLElement', 'HTMLInputElement', 'HTMLSelectElement',
  'HTMLButtonElement', 'HTMLFormElement', 'Node', 'Event', 'InputEvent', 'MouseEvent', 'KeyboardEvent']) {
  globalThis[key] = key === 'window' ? win : win[key];
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { createRoot } = await import('react-dom/client');

const tempDir = fs.mkdtempSync(path.join(project, '.a11y-audit-'));
const bundlePath = path.join(tempDir, 'components.mjs');
try {
  esbuild.buildSync({
    stdin: {
      contents: `export {PlayerScreen} from './client/src/components/PlayerScreen';
      export {PracticeDebrief} from './client/src/components/PracticeDebrief';
      export {AppHeader} from './client/src/components/AppHeader';
      export {PreviewBanner} from './client/src/components/PreviewBanner';
      export {App} from './client/src/App';`,
      resolveDir: project, sourcefile: 'entry.mjs',
    },
    bundle: true, platform: 'node', format: 'esm', jsx: 'automatic',
    outfile: bundlePath, external: ['react', 'react-dom', 'react/jsx-runtime', '/client/firebase-auth.js'],
  });
} catch (error) {
  fs.rmSync(tempDir, { recursive: true, force: true });
  win.close();
  throw error;
}
const { PlayerScreen, PracticeDebrief, AppHeader, PreviewBanner, App } = await import(pathToFileURL(bundlePath).href);
const h = React.createElement;
const noop = () => {};
const asyncNoop = async () => {};
const style = win.document.createElement('style');
style.textContent = css;
win.document.head.append(style);

async function mount(t, element) {
  const container = document.createElement('main');
  container.className = 'shell shell-player-open';
  document.body.append(container);
  const root = createRoot(container);
  const render = async node => { await act(async () => root.render(node)); };
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  await render(element);
  return { container, render };
}
test.after(() => {
  win.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

const board = Array.from({ length: 9 }, (_, i) => ({
  id: 'B' + String(i + 1).padStart(2, '0'),
  label: ['업무 확인', '질문하기', '명확한 소통', '기준 준수', '신뢰와 존중', '지속적인 학습', '문제 확인', '보수적 결정', '책임 있는 행동'][i],
}));
function state(phase = 'ROUND_OPEN', me = {}, extra = {}) {
  const now = 1788000000000;
  return {
    sid: 'synthetic-accessibility-session', role: 'guest', code: '123456', phase,
    revision: 1, serverNow: now,
    pack: { id: 'synthetic-a11y', title: '가상 접근성 테스트', version: 1, draft: true },
    settings: { roundCount: 5, durationSec: 30, manualClose: false }, participants: 12,
    round: { rid: 'r1', index: 1, deadlineAt: now + 30000, scenario: '업무 전에 질문을 받았습니다.', submittedCount: 0 },
    me: { name: '가상 참가자', board, marked: [], lines: [], practice: null, receipt: null, ...me },
    ...extra,
  };
}
function playerProps(overrides = {}) {
  return {
    state: state(), previewAvailable: false, previewMode: false, initialJoinCode: '',
    chosenTileId: null, pendingSubmission: null, busy: false, remainingSec: 30, isLowTime: false,
    onJoinSession: asyncNoop, onStartPreview: asyncNoop, onResetPreview: noop,
    onLeaveSession: asyncNoop, onSwitchRole: noop, onSelectTile: noop,
    onSubmitSelection: asyncNoop, onSubmitPass: asyncNoop, onChoosePractice: asyncNoop, ...overrides,
  };
}
const activate = async button => { await act(async () => { button.click(); }); };
function expectNativeFocus(el) {
  assert.ok(el instanceof win.HTMLButtonElement, 'native button semantics');
  assert.equal(el.disabled, false);
  assert.ok(el.tabIndex >= 0, 'sequential focus candidate, not a browser Tab traversal result');
  el.focus();
  assert.equal(document.activeElement, el, 'programmatic focus works in Happy DOM');
}
const buttonsOf = (container, selector) => Array.from(container.querySelectorAll(selector));

// Role controls and join form remain accessible through native buttons/input.
test('a11y DOM: role selection has accessible name/state and join has explicit numeric label', async t => {
  let selectedRole = 'player';
  const joins = [];
  const props = playerProps({ state: null, initialJoinCode: '123456', onJoinSession: async code => joins.push(code) });
  const make = () => h(React.Fragment, null,
    h(AppHeader, { role: selectedRole, authMode: 'local', previewMode: false, onSelectRole: role => { selectedRole = role; } }),
    h(PlayerScreen, props));
  const {container, render} = await mount(t, make());
  const nav = container.querySelector('.tabs');
  assert.equal(nav.getAttribute('aria-label'), '입장 화면 선택');
  const tabs = buttonsOf(nav, 'button');
  assert.equal(tabs.length, 3);
  assert.deepEqual(tabs.map(e => e.textContent.trim()), ['교육생 입장', '강사 화면', '프로젝터']);
  assert.equal(nav.getAttribute('role'), 'tablist');
  assert.ok(tabs.every(e=> e.getAttribute('role')==='tab'));
  assert.deepEqual(tabs.map(e=>e.tabIndex), [0,-1,-1]);
  assert.deepEqual(tabs.map(e=>e.getAttribute('aria-selected')), ['true','false','false']);
  expectNativeFocus(tabs[0]);
  await activate(tabs[1]);
  assert.equal(selectedRole, 'host');
  await render(make());
  assert.deepEqual(tabs.map(e=>e.tabIndex), [-1,0,-1]);
  assert.deepEqual(tabs.map(e=>e.getAttribute('aria-selected')), ['false','true','false']);
  const input = container.querySelector('input[name="code"]');
  const label = container.querySelector(`label[for="${input.id}"]`);
  assert.match(label.textContent, /참가코드/);
  assert.equal(input.inputMode, 'numeric');
  assert.equal(input.maxLength, 6);
  assert.equal(input.pattern, '[0-9]{6}');
  assert.equal(input.required, true);
  input.focus();
  assert.equal(document.activeElement, input);
  const join = container.querySelector('button[type="submit"]');
  expectNativeFocus(join);
  await activate(join);
  assert.deepEqual(joins, ['123456']);
});

test('a11y DOM: full App role tabs have reciprocal panel IDs, roving focus and arrow/Home/End activation', async t => {
  const transport = {getRuntime: async()=>{throw new Error('synthetic offline')}, api:async()=>{throw new Error('synthetic offline')}};
  const {container} = await mount(t,h(App,{transport,initialRole:'player',pollIntervalMs:0,storage:win.sessionStorage}));
  const tabs=buttonsOf(container,'[role="tab"]');
  assert.equal(tabs.length,3);
  const assertActive = index => {
    const panels=buttonsOf(container,'[role="tabpanel"]');
    assert.equal(panels.length,3);
    assert.equal(new Set(panels.map(e=>e.id)).size,3);
    assert.equal(new Set(tabs.map(e=>e.id)).size,3);
    tabs.forEach((tab,i)=>{
      assert.equal(tab.tabIndex,i===index?0:-1);
      assert.equal(tab.getAttribute('aria-selected'),String(i===index));
      const panel=panels.find(e=>e.id===tab.getAttribute('aria-controls'));
      assert.ok(panel);
      assert.equal(panel.getAttribute('aria-labelledby'),tab.id);
      assert.equal(panel.hidden,i!==index);
      if(i===index) assert.equal(panel.tabIndex,0);
    });
    assert.equal(document.activeElement,tabs[index]);
  };
  tabs[0].focus();
  assertActive(0);
  const move=async (key,index) => {
    const event=new win.KeyboardEvent('keydown',{key,bubbles:true,cancelable:true});
    await act(async()=>document.activeElement.dispatchEvent(event));
    assert.equal(event.defaultPrevented,true);
    assertActive(index);
  };
  await move('ArrowRight',1);
  await move('ArrowRight',2);
  await move('ArrowRight',0);
  await move('ArrowLeft',2);
  await move('Home',0);
  await move('End',2);
  await move('ArrowLeft',1);
});

test('a11y DOM: nine board controls keep focus on selection and provide non-color names/pressed state; dock actions activate', async t => {
  let picked = null;
  let submissions = 0, passes = 0;
  const props = playerProps({
    state: state('ROUND_OPEN', { marked: ['B01'] }),
    onSelectTile: id => { picked = id; },
    onSubmitSelection: async () => { submissions++; },
    onSubmitPass: async () => { passes++; },
  });
  const make = () => h(PlayerScreen, { ...props, chosenTileId: picked });
  const {container, render} = await mount(t, make());
  const group = container.querySelector('[role="group"][aria-label="나의 실천 빙고 3×3 보드"]');
  assert.ok(group);
  const tiles = buttonsOf(group, '[data-tile]');
  assert.equal(tiles.length, 9);
  assert.equal(tiles[0].disabled, true);
  assert.equal(tiles[0].getAttribute('aria-pressed'), 'true');
  assert.match(tiles[0].getAttribute('aria-label'), /01번 업무 확인, 완료/);
  for (const [i, tile] of tiles.entries()) {
    assert.match(tile.getAttribute('aria-label'), new RegExp(String(i+1).padStart(2, '0')+'번 '+board[i].label));
    if (!tile.disabled) expectNativeFocus(tile);
  }
  const dock = container.querySelector('[data-round-action-bar="sticky"]');
  assert.equal(dock.getAttribute('role'), 'region');
  assert.equal(dock.getAttribute('aria-label'), '라운드 남은 시간 및 제출 조작');
  const pass = dock.querySelector('[data-action="pass"]');
  const submit = dock.querySelector('[data-action="submit"]');
  assert.ok(tiles.at(-1).compareDocumentPosition(pass) & win.Node.DOCUMENT_POSITION_FOLLOWING);
  assert.ok(pass.compareDocumentPosition(submit) & win.Node.DOCUMENT_POSITION_FOLLOWING);
  assert.equal(submit.disabled, true);
  expectNativeFocus(tiles.at(-1));
  await activate(tiles.at(-1));
  assert.equal(picked, 'B09');
  await render(make());
  assert.equal(document.activeElement, tiles.at(-1), 'keyed tile retained focus after selection rerender');
  assert.equal(tiles.at(-1).getAttribute('aria-pressed'), 'true');
  assert.match(tiles.at(-1).getAttribute('aria-label'), /선택됨/);
  assert.match(dock.querySelector('[data-dock-selection]').textContent, /✓ 선택됨 · 책임 있는 행동/);
  expectNativeFocus(pass);
  expectNativeFocus(submit);
  await activate(submit);
  await activate(pass);
  assert.deepEqual([submissions, passes], [1, 1]);
});

test('a11y DOM: pending, received, expired and closed states announce status and lock unavailable controls', async t => {
  const props = playerProps({ chosenTileId: 'B09', remainingSec: 5, isLowTime: true });
  const {container, render} = await mount(t, h(PlayerScreen, props));
  const renderProps = async p => render(h(PlayerScreen, {...props, ...p}));
  const status = () => container.querySelector('[role="status"]');
  assert.equal(status().getAttribute('aria-live'), 'polite');
  assert.match(container.querySelector('[data-dock-timer]').textContent, /마감 임박/);
  assert.equal(container.querySelector('[data-dock-timer]').getAttribute('aria-live'), 'off');
  assert.equal(container.querySelector('.timer').getAttribute('aria-live'), 'off');
  const progress = container.querySelector('[role="progressbar"]');
  assert.equal(progress.getAttribute('aria-label'), '라운드 진행 1/5');
  assert.equal(progress.getAttribute('aria-valuenow'), '1');
  assert.equal(progress.getAttribute('aria-valuemax'), '5');

  const warning = '마감 임박: 응답할 시간이 얼마 남지 않았어요.';
  assert.equal(status().textContent, warning);
  await renderProps({remainingSec:4});
  assert.equal(status().textContent, warning, 'warning text stays stable while timer ticks');
  await renderProps({remainingSec:3});
  assert.equal(status().textContent, warning);
  await renderProps({remainingSec:6,isLowTime:false});
  assert.doesNotMatch(status().textContent,/마감 임박/);

  // Reconfirm is a native focusable action; pass and tiles are locked while pending.
  await renderProps({ pendingSubmission: { type: 'select', tileId: 'B09', idempotencyKey: 'synthetic' } });
  assert.ok(buttonsOf(container, '[data-tile]').every(e => e.disabled));
  assert.equal(container.querySelector('[data-action="pass"]').disabled, true);
  expectNativeFocus(container.querySelector('[data-action="submit"]'));
  assert.match(container.querySelector('[data-action="submit"]').textContent, /접수 재확인/);
  assert.match(status().textContent, /재확인/);

  await renderProps({ state: state('ROUND_OPEN', { receipt: { type:'select', tileId:'B09', receivedAt:1 } }) });
  assert.ok(buttonsOf(container, '[data-tile], [data-action="submit"], [data-action="pass"]').every(e => e.disabled));
  assert.match(container.querySelector('[data-dock-selection]').textContent, /✓ 접수됨/);
  assert.match(status().textContent, /응답 접수 완료/);

  await renderProps({ remainingSec: 0, state: state() });
  assert.ok(buttonsOf(container, '[data-tile], [data-action="submit"], [data-action="pass"]').every(e => e.disabled));
  assert.match(status().textContent, /응답 시간이 종료/);
  await renderProps({ state: state('ROUND_CLOSED'), remainingSec: 0, isLowTime: false });
  assert.equal(container.querySelector('[data-round-action-bar="sticky"]'), null);
  assert.ok(container.querySelector('[data-round-action-bar="static"]'));
  assert.match(status().textContent, /마감됐어요/);
});

test('a11y DOM: practice selection is named and focusable; closed choice remains visible and private but all nine actions lock', async t => {
  const choices = [];
  const props = playerProps({ state: state('FINISHED', { practice: null }, {practiceCollection:'open'}),
    onChoosePractice: async id => choices.push(id) });
  const {container,render} = await mount(t, h(PlayerScreen, props));
  const group = container.querySelector('[role="group"][aria-label="다음 업무 실천 행동 선택"]');
  let controls = buttonsOf(group, 'button[data-practice]');
  assert.equal(controls.length, 9);
  for (const [i, control] of controls.entries()) {
    assert.match(control.textContent, new RegExp(board[i].label));
    assert.equal(control.getAttribute('aria-pressed'), 'false');
    expectNativeFocus(control);
  }
  await activate(controls[8]);
  assert.deepEqual(choices, ['B09']);
  await render(h(PlayerScreen, {...props,state:state('FINISHED',{practice:'B09'},{practiceCollection:'open'})}));
  assert.equal(controls[8].getAttribute('aria-pressed'),'true');
  assert.match(controls[8].textContent,/선택됨 ✓/);
  assert.equal(document.activeElement, controls[8]);
  assert.match(container.querySelector('[role="status"]').textContent,/마감 전까지 바꿀 수 있어요/);
  await render(h(PlayerScreen, {...props,state:state('FINISHED',{practice:'B09'},{practiceCollection:'closed'})}));
  controls = buttonsOf(container, 'button[data-practice]');
  assert.ok(controls.every(e => e.disabled));
  assert.equal(controls[8].getAttribute('aria-pressed'),'true');
  assert.match(controls[8].textContent,/선택됨 ✓/);
  assert.match(container.querySelector('[role="status"]').textContent,/실천 선택이 마감됐어요/);
  assert.match(container.querySelector('[role="status"]').textContent,/내 선택은 나에게만 보이고/);
  assert.doesNotMatch(container.textContent, /학급 전체 익명 실천 행동 집계/);
});

test('a11y DOM: facilitator confirmation is a two-action flow, privacy fallback is text-only and safe chart values are textual', async t => {
  const summary = {kind:'distribution', rows:[
    {tileId:'B01',label:'업무 확인',count:5},{tileId:'B02',label:'질문하기',count:4},{tileId:'B03',label:'명확한 소통',count:3},
  ]};
  const makeState = (role,collection,practiceSummary) => state('FINISHED',{},{
    role, me: role === 'host' ? undefined : {name:'가상',board,marked:[],lines:[],practice:null,receipt:null},
    practiceCollection:collection, practiceSummary,
  });
  const closed = [];
  const {container,render} = await mount(t, h(PracticeDebrief,{state:makeState('host','open',summary),onClose:()=>closed.push(true)}));
  const section = container.querySelector('[aria-label="실천 행동 마무리"]');
  const close = section.querySelector('[data-command="closePractice"]');
  assert.equal(section.querySelector('.debrief-bars'),null,'no live chart while open');
  expectNativeFocus(close);
  await activate(close);
  assert.equal(closed.length,0,'first action asks for confirmation only');
  assert.match(close.textContent,/마감 확정/);
  assert.match(section.querySelector('[role="status"]').textContent,/추가 선택 및 수정이 불가/);
  const keep = buttonsOf(section,'button').find(e=>e.textContent.includes('계속 받기'));
  expectNativeFocus(keep);
  await activate(keep);
  assert.match(close.textContent,/마감 및 요약/);
  await activate(close);
  await activate(close);
  assert.equal(closed.length,1,'confirmation invokes action exactly once');

  await render(h(PracticeDebrief,{state:makeState('host','closed',{kind:'withheld'}),onClose:noop}));
  assert.equal(container.querySelector('[data-command="closePractice"]'),null);
  assert.equal(container.querySelector('.debrief-bars'),null);
  assert.match(container.textContent,/개인 선택 보호를 위해 분포를 공개하지 않습니다/);
  assert.match(container.textContent,/공유는 원하는 분만 해 주세요/);
  assert.doesNotMatch(container.textContent,/\d+명|\d+%/);

  await render(h(PracticeDebrief,{state:makeState('guest','closed',summary)}));
  assert.equal(container.querySelector('.debrief-bars'),null,'guest does not render even a mistakenly provided summary');
  assert.doesNotMatch(container.textContent,/\d+명|\d+%/);

  await render(h(PracticeDebrief,{state:makeState('host','closed',summary)}));
  const rows = buttonsOf(container,'.debrief-bars li');
  assert.deepEqual(rows.map(li=>[li.querySelector('.debrief-row span').textContent,li.querySelector('strong').textContent]),
    [['업무 확인','5명'],['질문하기','4명'],['명확한 소통','3명']]);
  assert.ok(buttonsOf(container,'.debrief-track').every(el=>el.getAttribute('aria-hidden')==='true'));
});

test('a11y CSS: simulated responsive cascade preserves 44px min-height, focus rule, portrait dock and reduced-motion contract', async t => {
  const props = playerProps({chosenTileId:'B09'});
  const make=() => h(React.Fragment,null,
    h(AppHeader,{role:'player',authMode:'local',previewMode:true,compact:true,onSelectRole:noop}),
    h(PreviewBanner,{busy:false,compact:true,onReset:noop,onExit:asyncNoop}),
    h(PlayerScreen,props),
    h(PlayerScreen,{...props,state:state('FINISHED',{},{practiceCollection:'open'})}),
    h(PracticeDebrief,{state:state('FINISHED',{},{role:'host',practiceCollection:'open'}),onClose:noop}));
  const {container} = await mount(t, make());
  // No declaration here measures rendered pixels or proves that width/scroll/zoom is unclipped.
  const viewports=[[320,640],[360,640],[375,667],[390,844],[430,932],[667,375],[1100,800],[375,539],[375,540]];
  for (const [width,height] of viewports) {
    // A fresh Window avoids Happy DOM cached computed styles at changed viewports.
    const w = new Window({width,height,settings:{device:{prefersReducedMotion:'reduce'}}});
    try {
      const viewportStyle=w.document.createElement('style');
      viewportStyle.textContent=css;
      w.document.head.append(viewportStyle);
      w.document.body.innerHTML=container.outerHTML+'<button class="retry-btn">상태 다시 확인</button>';
      const controls=buttonsOf(w.document, '.tabs button, .demo-actions button, [data-tile], .actions button, .practice-list button, .debrief-controls button, .retry-btn');
      assert.ok(controls.length >= 20);
      for(const control of controls) {
        const min=parseFloat(w.getComputedStyle(control).minHeight);
        assert.ok(min>=44, `${width}×${height} ${control.getAttribute('aria-label')||control.textContent}: CSS min-height=${min}`);
      }
      const dock=w.document.querySelector('.player-action-dock');
      const stickyExpected=width<=780 && height>=540;
      const position=w.getComputedStyle(dock).position;
      assert.equal(position==='sticky',stickyExpected,`${width}×${height} computed dock position=${position}`);
      if (stickyExpected) {
        assert.equal(w.getComputedStyle(dock).bottom,'0px');
        assert.equal(w.getComputedStyle(w.document.querySelector('.tile')).scrollMarginBottom,'132px');
      }
      assert.match(w.getComputedStyle(w.document.querySelector('.board')).gridTemplateColumns,/repeat\(3,\s*minmax\(0,\s*1fr\)\)/);
      assert.ok(w.matchMedia('(prefers-reduced-motion: reduce)').matches);
      assert.equal(w.getComputedStyle(w.document.querySelector('.tile')).transition,'none');
    } finally { w.close(); }
  }
  // CSS source and computed media matching are separate checks.
  assert.match(css,/button:focus-visible,\s*select:focus-visible,\s*input:focus-visible\s*\{[^}]*outline:\s*3px solid var\(--focus\);[^}]*outline-offset:\s*2px/s);
  assert.match(css,/scroll-padding-bottom:\s*132px/);
  assert.match(css,/env\(safe-area-inset-bottom,\s*0px\)/);
  assert.ok(win.matchMedia('(prefers-reduced-motion: reduce)').matches);
  assert.match(css,/@media \(prefers-reduced-motion: reduce\)\s*\{\s*\*\s*\{[^}]*scroll-behavior:\s*auto\s*!important;[^}]*animation:\s*none\s*!important;[^}]*transition:\s*none\s*!important/s);
  const sample = container.querySelector('.tile');
  assert.equal(win.getComputedStyle(sample).transition,'none');
});
