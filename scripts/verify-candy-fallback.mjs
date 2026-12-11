// PICO 型运行时的兜底路径回归：没有 hit-test 也要「看得见棋盘、点得动糖果」。
// 做法：真实 Chrome 打开页面，用假「视线姿态」驱动真·渲染循环里的自动放置分支（xrState.mode='ar' +
// placement.autoPlace + hitTestSource=null），然后用真实鼠标点击走交换。
// 用法：node scripts/verify-candy-fallback.mjs [baseUrl]   默认 http://localhost:8080/webxr/candy.html
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const candidates = [process.env.PLAYWRIGHT_DIR, '/tmp/qwenwork/node_modules/playwright',
  fileURLToPath(new URL('../node_modules/playwright', import.meta.url))].filter(Boolean).filter(existsSync);
let chromium;
try { ({ chromium } = await import('playwright')); }
catch {
  if (!candidates.length) { console.error('需要 playwright（npm i -D playwright 或设 PLAYWRIGHT_DIR）'); process.exit(2); }
  ({ chromium } = await import('file://' + candidates[0] + '/index.mjs'));
}

const BASE = (process.argv[2] || 'http://localhost:8080/webxr/candy.html').split('?')[0];
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
// 静态托管（GitHub Pages）冷启动要拉 11 个 GLB，实测 ~30s，所以别等 load、钩子等待放宽到 150s。
// 带 probe=1 时页面会向 ../__xrprobe 与 ../__xrev 发日志，静态站上必然 404——那是预期，不算失败。
await page.goto(`${BASE}?debug=1&probe=1`, { waitUntil: 'domcontentloaded', timeout: 180000 });
const hookReady = await page.waitForFunction(() => !!window.__candyDebug, null, { timeout: 150000 }).then(() => true).catch(() => false);
if (!hookReady) { console.error('FAIL: 150s 内页面未就绪（资产没加载完或有 JS 早退）'); await browser.close(); process.exit(1); }

let pass = 0, fail = 0;
const ok = (c, m, d = '') => { c ? pass++ : fail++; console.log(`  ${c ? '✔' : '✘'} ${m}${d ? '  → ' + d : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---- 0. 按钮接线：点「进入 MR」必须真的请求 immersive-ar（曾经被写错成把 mode 传成标签） ---- */
const wiring = await page.evaluate(() => [...document.querySelectorAll('button[data-xr-mode]')]
  .map((b) => ({ text: b.textContent, mode: b.dataset.xrMode })));
ok(wiring.some((b) => b.mode === 'ar' && /MR/.test(b.text)), 'MR 按钮的目标模式是 ar', JSON.stringify(wiring));
ok(wiring.some((b) => b.mode === 'vr' && /VR/.test(b.text)), 'VR 按钮的目标模式是 vr', JSON.stringify(wiring));

const st0 = await page.evaluate(() => window.__candyDebug.desync());
ok(st0.bad === 0, '基线：桌面模式 mesh 与引擎一致', `desync=${st0.bad}`);

/* ---- 1. 无 hit-test 的 AR 会话：自动放置必须发生 ---- */
const r1 = await page.evaluate(async () => {
  const D = window.__candyDebug;
  D.stubAR();
  D.fakeViewerPose([0.45, 1.62, 0.9], [0.2, 0.0, 0.15]);   // 站着、斜向下看桌面
  await new Promise((r) => setTimeout(r, 700));            // 让真·循环自己跑几帧
  const p = D.boardRoot.position, e = [p.x, p.y, p.z];
  return {
    placed: D.xrState.placed, visible: D.boardRoot.visible, mode: D.xrState.mode,
    hitSrc: D.xrState.hitTestSource, method: D.xrState.placement.method,
    pos: [ +e[0].toFixed(3), +e[1].toFixed(3), +e[2].toFixed(3) ],
    yaw: +D.boardRoot.rotation.y.toFixed(3),
    reach: +Math.hypot(p.x - 0.45, p.z - 0.9).toFixed(3),
    probes: D.probes().filter((x) => x.name === 'board_placed'),
  };
});
ok(r1.placed === true, '假 PICO 会话里棋盘被自动放置（旧写法此时会卡在未放置）');
ok(r1.visible === true, '棋盘可见，不是隐藏等点击', `visible=${r1.visible}`);
ok(r1.hitSrc === null, '全程没有 hitTestSource（没去调那个会抛错的 API）');
ok(r1.method === 'viewer-offset', '放置方式判定为视线前方', r1.method);
ok(Math.abs(r1.pos[1] - 0.01) < 1e-6, '落在桌面高度而不是悬空', `y=${r1.pos[1]}`);
ok(r1.reach >= 0.42 - 1e-6 && r1.reach <= 1.15 + 1e-6, '水平距离伸手可及', `${r1.reach}m`);
ok(r1.probes.length === 1 && r1.probes[0].data.method === 'viewer-offset' && r1.probes[0].data.via === 'auto',
  'probe 记录了放置方式', JSON.stringify(r1.probes[0] && r1.probes[0].data));
ok(Math.abs(r1.yaw) > 0.05, '板面随视线转向用户', `yaw=${r1.yaw}`);

/* ---- 2. 这个状态下真实点击仍能换糖（点击坐标走 boardRoot.matrixWorld） ---- */
const cellOf = async (r, c) => page.evaluate(([rr, cc]) => window.__candyDebug.cellToScreen(rr, cc), [r, c]);
let swapped = null;
outer:
for (let attempt = 0; attempt < 12 && !swapped; attempt++) {
  // 每次都要现取棋盘：restart() 会重开，拿旧快照的坐标去点会点错格
  const snap = await page.evaluate(() => window.__candyDebug.snapshot());
  for (let r = 0; r < 7; r++) for (let c = 0; c < 7; c++) {
    const a = snap.board[r][c], b = snap.board[r][c + 1];
    if (a === b || a === '·' || b === '·') continue;
    const p1 = await cellOf(r, c), p2 = await cellOf(r, c + 1);
    if (p1.x < 0 || p1.x > 900 || p1.y < 0 || p1.y > 700) continue;
    await page.mouse.click(p1.x, p1.y); await sleep(90);
    await page.mouse.click(p2.x, p2.y); await sleep(1500);
    const after = await page.evaluate(() => window.__candyDebug.snapshot());
    if (after.moves < snap.moves) { swapped = { r, c, score: after.score, moves: after.moves }; break outer; }
    await page.evaluate(() => window.__candyDebug.restart());
    break;                       // 换一块新棋盘再试
  }
  await sleep(200);
}
ok(!!swapped, '无 hit-test 状态下点选两格仍能交换', JSON.stringify(swapped));
const desyncAfter = await page.evaluate(() => window.__candyDebug.desync());
ok(desyncAfter.bad === 0, '交换后仍零错位', `desync=${desyncAfter.bad} ${desyncAfter.detail.join(' ')}`);

/* ---- 3. 仰视 / 正对下方 的落点 ---- */
const r3 = await page.evaluate(async () => {
  const D = window.__candyDebug;
  const out = {};
  D.xrState.placed = false; D.fakeViewerPose([0, 1.6, 0.9], [0, 3.2, -1.4]);    // 仰头看远处天花板
  D.placeNow('select');
  out.up = { y: +D.boardRoot.position.y.toFixed(3), z: +D.boardRoot.position.z.toFixed(3) };
  D.xrState.placed = false; D.fakeViewerPose([0, 1.5, 0], [0.02, 0.0, -0.01]);  // 几乎垂直低头看脚
  D.placeNow('select');
  const p = D.boardRoot.position;
  out.down = { y: +p.y.toFixed(3), reach: +Math.hypot(p.x, p.z).toFixed(3) };
  out.probes = D.probes().filter((x) => x.name === 'board_placed').length;
  return out;
});
ok(r3.up.y < 0.1, '仰头时不把棋盘挂到天花板', `y=${r3.up.y}`);
ok(r3.down.reach >= 0.42, '垂直低头时不贴在脚下', `reach=${r3.down.reach}m`);
ok(r3.probes >= 3, '每次重放置都有 probe 记录', `count=${r3.probes}`);

/* ---- 4. 没有异常被静默吞掉 ---- */
// probe 通道（../__xrev、../__xrprobe）在静态托管上必然 404，那是预期，不计入失败
const realErrs = errors.filter((e) => !/Failed to load resource/i.test(e));
ok(realErrs.length === 0, '页面无 JS 报错（不计 probe 通道 404）', realErrs.slice(0, 2).join(' | '));
const noHtErr = errors.filter((e) => /requestHitTestSource|getHitTestResults/i.test(e));
ok(noHtErr.length === 0, '没有 hit-test 相关异常', noHtErr.join(' | '));

await browser.close();
console.log(`\n兜底路径：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
