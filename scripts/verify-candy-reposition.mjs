#!/usr/bin/env node
/* 重定位（把棋盘挪个位置）回归：
   - 把手几何不与最外一格重叠（否则「点格子」和「搬棋盘」会互相误触）
   - VR 路径：只搬棋盘，棋局（分数/步数/盘面）必须原样保留
   - AR·有 hit-test 路径：进入「待重新放置」而不是立刻乱跳
   - AR·无 hit-test 且拿不到 viewer pose：也必须真的挪动（静默失败比不响应更糟）
   - 搬完后糖果的世界坐标跟着走，视觉与引擎仍逐格一致
   用法：node scripts/verify-candy-reposition.mjs [页面 URL]
*/
import { pathToFileURL } from 'node:url';

const URL0 = process.argv[2] || 'http://localhost:8080/webxr/candy.html?debug=1';
async function loadPlaywright() {
  for (const g of ['/tmp/qwenwork/node_modules/playwright/index.mjs', '/usr/local/lib/node_modules/playwright/index.mjs']) {
    try { return await import(pathToFileURL(g).href); } catch (e) {}
  }
  try { return await import('playwright'); } catch (e) {
    console.error('找不到 playwright。先跑：cd /tmp/qwenwork && npm i playwright@1.65.2');
    process.exit(3);
  }
}
let pass = 0, fail = 0;
const ok = (c, m) => { c ? (pass++, console.log('  PASS ' + m)) : (fail++, console.log('  FAIL ' + m)); };

const { chromium } = await loadPlaywright();
const browser = await chromium.launch({ channel: 'chrome' });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 140)));
await page.goto(URL0, { waitUntil: 'domcontentloaded', timeout: 120000 });
for (let i = 0; i < 60; i++) {
  const n = await page.evaluate(() => performance.getEntriesByType('resource').filter((r) => r.name.includes('.glb')).length).catch(() => 0);
  if (n === 11) break;
  await page.waitForTimeout(1500);
}
ok(await page.evaluate(() => !!window.__candyDebug), '页面就绪（钩子在位）');

console.log('\n[1] 把手几何');
const geo = await page.evaluate(() => {
  const D = window.__candyDebug, H = D.HANDLE;
  const GRID = 8, CELL = 0.15;
  const outerCellEdge = ((GRID - 1) / 2) * CELL + CELL / 2;   // 最外一格的外沿
  return { H, outerCellEdge, attached: !!D.handleMesh.parent && D.handleMesh.parent === D.boardRoot,
    inGrid: D.hitHandle({ x: 0, z: 0 }, H), onHandle: D.hitHandle({ x: 0, z: (H.z0 + H.z1) / 2 }, H),
    tooWide: D.hitHandle({ x: H.hw + 0.05, z: (H.z0 + H.z1) / 2 }, H), halfCell: D.hitHandle({ x: 0, z: H.z0 - 0.02 }, H) };
});
ok(geo.attached, '把手挂在 boardRoot 上（搬棋盘时跟着走）');
ok(geo.H.z0 > geo.outerCellEdge, `把手起点 ${geo.H.z0.toFixed(3)}m 在最外一格之外 ${geo.outerCellEdge.toFixed(3)}m（不会和点格子打架）`);
ok(geo.onHandle && !geo.inGrid && !geo.tooWide && !geo.halfCell,
  `判定正确：把手中心 true / 盘心 ${geo.inGrid} / 左右越界 ${geo.tooWide} / 差半格 ${geo.halfCell}`);

console.log('\n[2] VR：搬棋盘但不动棋局');
const vr = await page.evaluate(async () => {
  const D = window.__candyDebug;
  D.game.reset(); D.restart();
  await new Promise((r) => setTimeout(r, 400));
  D.boardRoot.position.set(0.4, 0, -0.25);          // 人为摆到个别处
  D.boardRoot.updateMatrixWorld(true);
  const before = { ...D.snapshot(), pos: D.boardRoot.position.toArray().map((x) => +x.toFixed(3)) };
  D.xrState.mode = 'vr'; D.xrState.placed = true; D.xrState.lastFrame = null;
  const ret = D.startReposition('test');
  await new Promise((r) => setTimeout(r, 300));
  D.boardRoot.updateMatrixWorld(true);
  return { ret, before, after: { ...D.snapshot(), pos: D.boardRoot.position.toArray().map((x) => +x.toFixed(3)) },
    placed: D.xrState.placed, desync: D.desync().bad };
});
ok(vr.ret === true, 'startReposition 返回已处理');
const moved = vr.before.pos.join() !== vr.after.pos.join();
ok(moved, `棋盘位置变了 ${JSON.stringify(vr.before.pos)} → ${JSON.stringify(vr.after.pos)}`);
ok(vr.after.moves === vr.before.moves && vr.after.score === vr.before.score && JSON.stringify(vr.after.board) === JSON.stringify(vr.before.board),
  `棋局原样保留（步数 ${vr.before.moves}→${vr.after.moves}，分数 ${vr.before.score}→${vr.after.score}）`);
ok(vr.placed === true, 'VR 重定位一步到位（无需再次点击）');
ok(vr.desync === 0, `搬完后视觉与引擎仍逐格一致（desync=${vr.desync}）`);

console.log('\n[3] AR·有 hit-test：进入待放置，不乱跳');
const ar = await page.evaluate(async () => {
  const D = window.__candyDebug;
  D.restart();
  D.xrState.mode = 'ar'; D.xrState.placed = true;
  D.xrState.placement = { method: 'hit-test', needsReticle: true, autoPlace: false };
  D.boardRoot.position.set(0.1, 0, -0.4);
  const pos0 = D.boardRoot.position.toArray().map((x) => +x.toFixed(3));
  const ret = D.startReposition('test');
  const pos1 = D.boardRoot.position.toArray().map((x) => +x.toFixed(3));
  const p = D.game.moves;
  await new Promise((r) => setTimeout(r, 300));
  return { ret, awaiting: D.xrState.placed === false, stayed: pos0.join() === pos1.join(), moves: D.game.moves === p,
    selCleared: !D.game.over, desync: D.desync().bad };
});
ok(ar.ret && ar.awaiting, '置为「待重新放置」，下一次 select 才落位');
ok(ar.stayed, '没有立刻乱跳（位置保持，等用户瞄准）');
ok(ar.desync === 0, `待放置期间盘面没散（desync=${ar.desync}）`);

console.log('\n[4] AR·无 hit-test 且拿不到 pose：也必须真挪动');
const nof = await page.evaluate(async () => {
  const D = window.__candyDebug;
  D.restart();
  D.xrState.mode = 'ar'; D.xrState.placed = true;
  D.xrState.placement = { method: 'viewer-offset', needsReticle: false, autoPlace: true };
  D.xrState.lastFrame = null;                       // placeNow 会失败 → 逼出相机兜底
  D.boardRoot.position.set(-0.5, 0, 0.35);
  const p0 = D.boardRoot.position.toArray().map((x) => +x.toFixed(3));
  const ret = D.startReposition('test');
  await new Promise((r) => setTimeout(r, 250));
  return { ret, p0, p1: D.boardRoot.position.toArray().map((x) => +x.toFixed(3)), placed: D.xrState.placed, desync: D.desync().bad };
});
ok(nof.p0.join() !== nof.p1.join(), `静默失败被兜底接住：${JSON.stringify(nof.p0)} → ${JSON.stringify(nof.p1)}`);
ok(nof.placed === true && nof.desync === 0, `重放完成且盘面一致（desync=${nof.desync}）`);

console.log('\n[5] 搬完还能正常换糖');
const play = await page.evaluate(async () => {
  const D = window.__candyDebug;
  D.restart(); D.xrState.mode = null;
  await new Promise((r) => setTimeout(r, 400));
  const g = D.game;
  for (let r = 0; r < 8; r++) for (let c = 0; c < 7; c++) if (g.canSwap(r, c, r, c + 1)) {
    const m0 = g.moves;
    const s1 = D.cellToScreen(r, c), s2 = D.cellToScreen(r, c + 1);
    return { a: { r, c }, s1, s2, m0 };
  }
  return null;
});
if (!play) console.log('  · 这盘没可换的对，跳过');
else {
  await page.mouse.click(Math.round(play.s1.x), Math.round(play.s1.y));
  await page.waitForTimeout(90);
  await page.mouse.click(Math.round(play.s2.x), Math.round(play.s2.y));
  await page.evaluate(() => window.__candyDebug.settle());
  const st = await page.evaluate(() => ({ moves: window.__candyDebug.game.moves, bad: window.__candyDebug.desync().bad }));
  ok(st.moves < play.m0, `重定位后交换照常生效（步数 ${play.m0}→${st.moves}）`);
  ok(st.bad === 0, `视觉仍同步（desync=${st.bad}）`);
}
ok(errors.length === 0, `无未捕获 JS 报错${errors.length ? '：' + errors[0] : ''}`);
await browser.close();
console.log(`\n重定位回归：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
