// 视觉层与引擎的一致性回归测试（真实浏览器 + 真实点击）。
// 前置：仓库根起静态服务，例如
//   python3 -m http.server 8931
// 依赖本机 Chrome：playwright 的 channel:'chrome'（无需下载浏览器内核）。
// 用法：node scripts/verify-candy-visual.mjs [baseUrl]
//   默认 http://localhost:8931/webxr/candy.html
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// playwright 是本机可选依赖：优先仓库内，其次全局，最后已知的临时安装目录
const candidates = [
  process.env.PLAYWRIGHT_DIR,
  fileURLToPath(new URL('../node_modules/playwright', import.meta.url)),   // 同上：.pathname 会把空格变成 %20
  '/tmp/qwenwork/node_modules/playwright',
].filter(Boolean).filter(existsSync);
let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch {
  if (!candidates.length) {
    console.error('需要 playwright：npm i -D playwright（或设 PLAYWRIGHT_DIR 指向已安装目录）');
    process.exit(2);
  }
  ({ chromium } = await import('file://' + candidates[0] + '/index.mjs'));
}

const URL_ = process.argv[2] || 'http://localhost:8931/webxr/candy.html?debug=1';
const TURNS = Number(process.argv[3] || 120);
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
await page.goto(URL_, { waitUntil: 'load', timeout: 90000 });
// 等资产与模块就绪（线上首屏要拉 11 个 GLB + three）
await page.waitForFunction(() => !!window.__candyDebug, null, { timeout: 60000 }).catch(() => {});

if (!(await page.evaluate(() => !!window.__candyDebug))) {
  console.error('FAIL: 页面未暴露 __candyDebug 钩子（URL 需带 ?debug=1）');
  await browser.close(); process.exit(1);
}

let turns = 0, worstDesync = 0, worstDetail = '', meshPeak = 0, restarts = 0;
for (let i = 0; i < TURNS; i++) {
  const st = await page.evaluate(async () => {
    await window.__candyDebug.settle();
    const g = window.__candyDebug.game;
    if (g.over) return { over: true };
    for (let r = 0; r < 8; r++) for (let c = 0; c < 7; c++) if (g.canSwap(r, c, r, c + 1)) return { pair: { a: { r, c }, b: { r, c: c + 1 } } };
    for (let r = 0; r < 7; r++) for (let c = 0; c < 8; c++) if (g.canSwap(r, c, r + 1, c)) return { pair: { a: { r, c }, b: { r: r + 1, c } } };
    return { nopair: true };
  });
  if (st.over) { restarts++; await page.evaluate(() => window.__candyDebug.restart()); continue; }
  if (!st.pair) break;
  const [s1, s2] = await page.evaluate(([a, b]) => [window.__candyDebug.cellToScreen(a.r, a.c), window.__candyDebug.cellToScreen(b.r, b.c)], [st.pair.a, st.pair.b]);
  await page.mouse.click(Math.round(s1.x), Math.round(s1.y));
  await page.waitForTimeout(90);
  await page.mouse.click(Math.round(s2.x), Math.round(s2.y));
  await page.evaluate(() => window.__candyDebug.settle());
  const d = await page.evaluate(() => ({ ...window.__candyDebug.desync(), mesh: window.__candyDebug.candyMesh.flat().filter(Boolean).length }));
  turns++;
  meshPeak = Math.max(meshPeak, d.mesh);
  if (d.bad > worstDesync) { worstDesync = d.bad; worstDetail = d.detail.join(' '); }
}

// 连点保护：同一对快速点 4 轮，只应消耗 1 步
const rapid = await page.evaluate(async () => {
  const D = window.__candyDebug; await D.settle();
  // 先要足余量：剩 1~2 步时第一下点击会走「终局点棋盘重开」，步数跳回 30，
  // 于是 delta 变成负数——那是取样问题，不是 busy 锁失效（上一版就在这里误报过）
  if (D.game.over || D.game.moves < 8) { D.restart(); await new Promise((res) => setTimeout(res, 400)); }
  for (let r = 0; r < 8; r++) for (let c = 0; c < 7; c++) if (D.game.canSwap(r, c, r, c + 1))
    return { before: D.game.moves, s1: D.cellToScreen(r, c), s2: D.cellToScreen(r, c + 1) };
});
let rapidOk = true, rapidDelta = null;
if (rapid) {
  for (let k = 0; k < 4; k++) {
    await page.mouse.click(Math.round(rapid.s1.x), Math.round(rapid.s1.y));
    await page.mouse.click(Math.round(rapid.s2.x), Math.round(rapid.s2.y));
    await page.waitForTimeout(30);
  }
  await page.evaluate(() => window.__candyDebug.settle());
  const after = await page.evaluate(() => ({ moves: window.__candyDebug.game.moves, bad: window.__candyDebug.desync().bad }));
  rapidDelta = rapid.before - after.moves;
  rapidOk = rapidDelta === 1 && after.bad === 0;
}

const fails = [];
if (worstDesync !== 0) fails.push(`视觉/引擎错位 ${worstDesync} 格：${worstDetail}`);
if (meshPeak > 64) fails.push(`mesh 泄漏：峰值 ${meshPeak} > 64`);
if (!rapidOk) fails.push(`连点扣步异常：4 轮点选共扣 ${rapidDelta} 步（期望 1，busy 锁应吞掉后续点击）· 错位 ${after?.bad ?? '?'}`);
if (errors.length) fails.push('JS 报错：' + errors.join('; '));

console.log(`真实点击 ${turns} 步（含 ${restarts} 次重开）· 最大错位 ${worstDesync} · mesh 峰值 ${meshPeak}`);
if (fails.length) { console.error('FAIL:\n' + fails.join('\n')); await browser.close(); process.exit(1); }
console.log('PASS：交换/连锁/特殊糖生成/重力补位后，视觉 mesh 与引擎格子逐格一致。');
await browser.close();
