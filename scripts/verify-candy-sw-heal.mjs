#!/usr/bin/env node
/* 目标：证明「Quest/PICO 桌面上已装着旧版、且旧 service worker 会把请求挂死」的情况下，
   部署新版后页面能自己恢复，而不是必须删图标重装。
   做法：自建静态服务，/sw.js 可在「legacy 挂死 worker」与「仓库真 worker」之间切换；
   用真浏览器先复现卡死，再切成新版，看页面是否自愈。
   用法：node scripts/verify-candy-sw-heal.mjs [站点根目录]   默认仓库根
*/
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const ROOT = path.resolve(process.argv[2] || path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const PORT = Number(process.env.HEAL_PORT || 8082);

/* 模拟线上曾经那份「缓存读取永不返回」的旧 worker：只挂真源与 GLB，
   这样模块图能加载、页面停在 0/11 —— 与模拟器实测的黑屏形态一致。 */
const LEGACY_SW = `
const STICKY = ['candy.shared.json', '.glb'];
self.addEventListener('install', (e) => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const u = e.request.url;
  if (STICKY.some((k) => u.includes(k))) { e.respondWith(new Promise(() => {})); return; }
  e.respondWith(fetch(e.request));
});
`;

const MIME = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html', '.json': 'application/json', '.png': 'image/png', '.glb': 'model/gltf-binary', '.wasm': 'application/wasm', '.css': 'text/css' };
let mode = 'legacy';
const probeEvents = [];

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  if (url.pathname === '/__xrev') {
    probeEvents.push({ n: url.searchParams.get('n'), d: url.searchParams.get('d'), at: Date.now() });
    res.writeHead(204).end();
    return;
  }
  if (url.pathname === '/__mode') {
    const m = url.searchParams.get('mode');
    mode = m === 'real' || m === 'slow' ? m : 'legacy';
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ mode }));
    return;
  }
  let rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
  const respond = (code, headers, body) => {
    if (mode === 'slow' && rel.includes('candy.shared.json')) {
      setTimeout(() => { res.writeHead(code, headers); res.end(body); }, 7000);   // 冷 CDN 实测区间
      return;
    }
    res.writeHead(code, headers); res.end(body);
  };
  if (!rel) rel = 'index.html';
  if (rel === 'sw.js' && mode === 'legacy') {
    respond(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' }, LEGACY_SW);
    return;
  }
  const file = path.join(ROOT, rel);
  if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404).end('not found');
    return;
  }
  respond(200, {
    'content-type': MIME[path.extname(file)] || 'application/octet-stream',
    'cache-control': 'no-store',   // 缓存行为全部交给 worker，排除 HTTP 缓存干扰
  }, fs.readFileSync(file));
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (c, m) => { c ? (pass++, console.log('  PASS ' + m)) : (fail++, console.log('  FAIL ' + m)); };

async function loadPlaywright() {
  const guesses = ['/tmp/qwenwork/node_modules/playwright/index.mjs', '/usr/local/lib/node_modules/playwright/index.mjs'];
  for (const g of guesses) { try { return await import(pathToFileURL(g).href); } catch (e) {} }
  try { return await import('playwright'); } catch (e) {
    console.error('找不到 playwright。先跑：cd /tmp/qwenwork && npm i playwright@1.65.2');
    process.exit(3);
  }
}

server.listen(PORT, async () => {
  console.log(`站点根 ${ROOT}\n端口 ${PORT}`);
  const { chromium } = await loadPlaywright();

  /* ── 步骤 0：静态一致性 —— 页面请求带 ?v=N，预缓存清单必须同版本，否则离线首开必 miss */
  const page0 = fs.readFileSync(path.join(ROOT, 'webxr/candy.html'), 'utf8');
  const swSrc = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  const pv = (page0.match(/const ASSET_V = (\d+)/) || [])[1];
  const sv = (swSrc.match(/const CANDY_ASSET_V = (\d+)/) || [])[1];
  console.log('\n[0] 资产版本一致性');
  ok(pv && sv && pv === sv, `页面 ASSET_V=${pv} 与 sw CANDY_ASSET_V=${sv} 一致（旧 worker 的缓存键命中不到新 URL）`);

  const browser = await chromium.launch({ channel: 'chrome' });
  const ctx0 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const t0p = await ctx0.newPage();
  const url0 = `http://localhost:${PORT}/webxr/candy.html?probe=1&debug=1`;
  await t0p.evaluate(() => fetch('/__mode?mode=slow')).catch(() => {});
  console.log('\n[-1] 只是慢（7s 首字节），不是挂死 —— 必须正常启动且不触发自愈');
  await t0p.goto(url0, { waitUntil: 'domcontentloaded' }).catch(() => {});
  let slowReady = false;
  for (let i = 0; i < 20; i++) { await sleep(1000); if (await t0p.evaluate(() => !!(window.__candyDebug && window.__candyDebug.game)).catch(() => false)) { slowReady = true; break; } }
  const slowHeal = probeEvents.filter((e) => e.n === 'sw_heal').length;
  ok(slowReady, '慢网络下页面照常起来');
  ok(slowHeal === 0, `没有误触发自愈（sw_heal=${slowHeal}）—— 上一版 6s 超时正是在这里把「慢」误判成「挂死」`);
  await ctx0.close();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const tab = await ctx.newPage();
  const errors = [];
  tab.on('pageerror', (e) => errors.push(String(e.message || e)));
  const url = `http://localhost:${PORT}/webxr/candy.html?probe=1&debug=1`;
  const ready = () => tab.evaluate(() => !!(window.__candyDebug && window.__candyDebug.game)).catch(() => false);

  /* ── 步骤 1：装上「会挂死」的旧 worker，复现卡死 ── */
  console.log('\n[1] 复现：旧 worker 挂住真源请求');
  await tab.goto(url, { waitUntil: 'domcontentloaded' });
  await tab.waitForFunction(() => navigator.serviceWorker.ready.then(() => true), null, { timeout: 15000 }).catch(() => {});
  await tab.reload({ waitUntil: 'domcontentloaded' });
  await sleep(11000);
  const stuckAt = await ready();
  ok(!stuckAt, `11 秒内起不来（hasHook=${stuckAt}）—— 这就是设备上「黑屏」的成因`);

  /* ── 步骤 2：切成新版 worker，页面必须自己爬起来（不手动重载） ── */
  console.log('\n[2] 部署新版：等待页面自愈');
  await tab.evaluate(() => fetch('/__mode?mode=real')).catch(() => {});
  let healed = false;
  for (let i = 0; i < 60; i++) {           // 最多多等 60 秒（重试预算 8+20+20）
    await sleep(1000);
    if (await ready()) { healed = true; break; }
  }
  ok(healed, '新版上线后页面自行恢复（自愈重试 + 卸载旧 worker + 重载）');
  /* 卡死阶段的超时错误是设计内的（顶层 await 抛出后立刻重载），只要求恢复之后不再有新报错 */
  const errorsAtHeal = errors.length;
  const healFired = probeEvents.filter((e) => e.n === 'sw_heal').length;
  const retried = probeEvents.filter((e) => e.n === 'shared_retry').length;
  ok(retried > 0, `真源超时重试有记录（${retried} 次 shared_retry）`);
  console.log(`  · sw_heal 事件 ${healFired} 次${healFired ? '（卸载旧 worker 并清缓存后重载）' : '（旧 worker 已被新 worker 顶替，未触发自愈）'}`);

  /* ── 步骤 3：恢复后必须真的能玩，且只剩新版缓存 ── */
  console.log('\n[3] 恢复后的功能与残留检查');
  const st = await tab.evaluate(async () => {
    const D = window.__candyDebug;
    const regs = (await navigator.serviceWorker.getRegistrations()).map((r) => r.scope);
    const cachesKeys = await caches.keys();
    return {
      moves: D && D.game.moves, score: D && D.game.score, meshRows: D ? (D.candyMesh || []).length : 0,
      regs, cachesKeys, ready: !!D,
    };
  });
  ok(st.ready, '调试钩子在位');
  const pair = await tab.evaluate(() => {
    const g = window.__candyDebug.game;
    for (let r = 0; r < 8; r++) for (let c = 0; c < 7; c++) if (g.canSwap(r, c, r, c + 1)) return { a: { r, c }, b: { r, c: c + 1 }, before: g.moves };
    for (let r = 0; r < 7; r++) for (let c = 0; c < 8; c++) if (g.canSwap(r, c, r + 1, c)) return { a: { r, c }, b: { r: r + 1, c }, before: g.moves };
    return null;
  });
  if (!pair) {
    console.log(`  · 这盘没有可用交换（mesh 行 ${st.meshRows}），只核对状态`);
  } else {
    const [s1, s2] = await tab.evaluate(([a, b]) => [window.__candyDebug.cellToScreen(a.r, a.c), window.__candyDebug.cellToScreen(b.r, b.c)], [pair.a, pair.b]);
    await tab.mouse.click(Math.round(s1.x), Math.round(s1.y));
    await tab.waitForTimeout(90);
    await tab.mouse.click(Math.round(s2.x), Math.round(s2.y));
    await tab.evaluate(() => window.__candyDebug.settle());
    const after = await tab.evaluate(() => ({ moves: window.__candyDebug.game.moves, score: window.__candyDebug.game.score, bad: window.__candyDebug.desync().bad }));
    ok(after.moves < pair.before, `真实点击换糖生效：步数 ${pair.before}→${after.moves}，得分 ${after.score}，错位 ${after.bad}`);
    ok(after.bad === 0, `恢复后视觉与引擎仍逐格一致（desync=${after.bad}）`);
  }
  ok(!st.cachesKeys.some((k) => /legacy/i.test(k)), `旧缓存已清（现存 ${JSON.stringify(st.cachesKeys)}）`);
  ok(st.regs.length === 1, `worker 注册数 ${st.regs.length}（应为 1）`);
  const post = errors.slice(errorsAtHeal);
  ok(post.length === 0, `恢复后无新的 JS 报错${post.length ? '：' + post[0].slice(0, 120) : ''}（卡死阶段 ${errorsAtHeal} 条为设计内超时诊断）`);

  await browser.close();
  server.close();
  console.log(`\n合计 ${pass} 通过 / ${fail} 失败`);
  process.exit(fail ? 1 : 0);
});
