// PWA 装机前置条件验证 + 离线冷启动实测（真实 Chrome，不是读代码推断）。
// 用法：node scripts/verify-candy-pwa.mjs [baseUrl]     默认 http://localhost:8080
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const BASE = process.argv[2] || 'http://localhost:8080';
const candidates = [process.env.PLAYWRIGHT_DIR, fileURLToPath(new URL('../node_modules/playwright', import.meta.url)), '/tmp/qwenwork/node_modules/playwright'].filter(Boolean).filter(existsSync);
let chromium;
try { ({ chromium } = await import('playwright')); }
catch {
  if (!candidates.length) { console.error('需要 playwright'); process.exit(2); }
  ({ chromium } = await import('file://' + candidates[0] + '/index.mjs'));
}

const fails = [];
const ok = (n, c, extra = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (extra ? '  ' + extra : '')); if (!c) fails.push(n); };
const browser = await chromium.launch({ channel: 'chrome' });
const ctx = await browser.newContext({ viewport: { width: 900, height: 700 } });
const page = await ctx.newPage();
const logs = []; page.on('console', (m) => logs.push(m.type() + ':' + m.text()));
const errs = []; page.on('pageerror', (e) => errs.push(e.message));

await page.goto(`${BASE}/webxr/candy.html?probe=1&debug=1`, { waitUntil: 'load', timeout: 90000 });
// 站点前缀：仓库站点是 '/'，GitHub 项目页是 '/candy-match3-mr/'——写死 '/' 会在项目页下全 404
const PREFIX = await page.evaluate(() => location.pathname.replace(/webxr\/candy\.html.*$/, ''));
console.log('站点前缀 =', PREFIX || '/');
await page.waitForFunction(() => !!window.__candyDebug, null, { timeout: 60000 }).catch((e) => { console.error('页面未启动，JS 错误：', errs.join('; ') || logs.join(' | ').slice(0, 300)); throw e; });

// 1) manifest 可达且字段满足 Quest 的约束
const man = await page.evaluate(async (pfx) => {
  const r = await fetch(pfx + 'webxr/candy.manifest.json');
  const j = await r.json().catch(() => null);
  return { status: r.status, type: r.headers.get('content-type'), json: j };
}, PREFIX);
ok('manifest 200 且是 JSON', man.status === 200 && /json/.test(man.type || ''), `${man.status} ${man.type}`);
ok('display=standalone（fullscreen 在 Quest 上不可装）', man.json?.display === 'standalone');
ok('有 maskable 图标', !!man.json?.icons?.some((i) => i.purpose === 'maskable'));
ok('start_url 带 autoxr', /autoxr=/.test(man.json?.start_url || ''), man.json?.start_url);
ok('start_url/scope 用相对写法（项目页也能装）', !/^\//.test(man.json?.start_url || '') && !/^\//.test(man.json?.scope || ''), `${man.json?.start_url} @ ${man.json?.scope}`);

// 2) 每个图标都真能取到
for (const ic of man.json?.icons || []) {
  const st = await page.evaluate((u) => fetch(new URL(u, location.href)).then((r) => r.status), ic.src);
  ok(`图标 ${ic.src}`, st === 200, `${st} ${ic.sizes} ${ic.purpose}`);
}

// 3) SW 注册并接管
const reg = await page.evaluate(async () => {
  const r = await navigator.serviceWorker.getRegistration();
  if (!r) return null;
  await (r.active ? null : new Promise((res) => (r.installing || r.waiting)?.addEventListener('statechange', () => r.active && res())));
  return { scope: r.scope, state: r.active?.state || r.installing?.state || r.waiting?.state || 'none', controlled: !!navigator.serviceWorker.controller };
});
ok('SW 已注册', !!reg && /activated|activating/.test(reg.state), JSON.stringify(reg));

// 3b) 浏览器是否真把这一页认成「可安装应用」：CDP Page.getAppId 会按清单算出 app id
//     （比 beforeinstallprompt 可靠——受控 Chrome 会话里该事件不触发，星核那次也是这样绕的）
const cdp = await ctx.newCDPSession(page);
const appId = await cdp.send('Page.getAppId', { url: page.url() }).catch((e) => ({ error: e.message.split('\n')[0] }));
ok('浏览器已识别为可安装应用（Page.getAppId）', !!appId.appId && /candy\.mr/.test(appId.appId), JSON.stringify(appId).slice(0, 160));
ok('start_url 带冷启动进 MR 参数', /autoxr=/.test(appId.recommendedId || ''), appId.recommendedId);

// 4) 预缓存清单完整性：页面跑过一遍后，缓存里应当没有缺项
await page.waitForTimeout(3500);
const cacheInfo = await page.evaluate(async () => {
  const keys = await caches.keys();
  const out = {};
  for (const k of keys) { const c = await caches.open(k); const reqs = await c.keys(); out[k] = reqs.map((r) => r.url.replace(location.origin, '')); }
  return out;
});
const names = Object.keys(cacheInfo);
/* 壳与资产是两个缓存（改代码不该重下 4.6MB），所以这里必须合并全部缓存再断言，
   只挑「最后一个名字」会在分缓存后把资产清单判成缺失。 */
const cached = names.flatMap((k) => cacheInfo[k] || []);
const htmlSrc = await (await fetch(BASE.replace(/\/+$/, '') + '/webxr/candy.html')).text();
const ASSET_V = (htmlSrc.match(/const ASSET_V = (\d+)/) || [])[1];
if (!ASSET_V) { console.log('FAIL 核心文件已预缓存：读不到页面 ASSET_V'); }
/* 版本不硬编码：清单必须跟页面请求的 ?v= 一致，否则离线首开必然 miss */
const need = ['candy.html', 'candy.manifest.json', 'candy-engine.js', 'candy-fx.js', 'candy-hand.js', 'candy-device.js', `candy.shared.json?v=${ASSET_V}`];
const glbs = (cached || []).filter((u) => u.includes('/assets/web/candy-'));
ok('核心文件已预缓存', need.every((u) => cached.some((c) => c.endsWith(u) || c.includes(u))), need.filter((u) => !cached.some((c) => c.includes(u))).join(',') || `${cached.length} 项`);
ok('11 颗糖 GLB 全部进入缓存', glbs.length === 11, `${glbs.length}/11`);
ok('没有 sw 预缓存失败告警', !logs.some((l) => l.includes('预缓存缺失')), logs.filter((l) => l.includes('预缓存缺失')).join(' | ').slice(0, 160) || 'clean');

// 5) 断网冷启动：这才是「桌面图标在飞机上也能进游戏」的真正含义
await ctx.setOffline(true);
await page.goto(`${BASE}/webxr/candy.html?launch=pwa&autoxr=mr&debug=1`, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
const offline = await page.evaluate(async () => {
  try {
    await new Promise((res, rej) => { setTimeout(rej, 30000); (function w() { if (!!window.__candyDebug) res(true); else setTimeout(w, 200); })(); });
    return true;
  } catch { return false; }
});
await ctx.setOffline(false);
ok('离线冷启动可进入游戏（SW 命中）', offline);

// 6) 在含星核的仓库里，顺带确认共享 worker 没把隔壁页弄坏（独立糖果仓库没有该页 → 跳过）
//    用全新页面探测：上一个页面刚做过断网导航，上下文可能还在重建，直接 evaluate 会踩
//    "Execution context was destroyed"。
const page2 = await ctx.newPage();
await page2.goto(BASE + '/webxr/candy.html?debug=1', { waitUntil: 'load', timeout: 60000 }).catch(() => {});
const hasStarcore = await page2.evaluate((pfx) => fetch(pfx + 'webxr/index.html').then((r) => r.status).catch(() => 0), PREFIX).catch(() => 0);
if (hasStarcore !== 200) console.log(`SKIP 星核离线对照（此站点 index.html → ${hasStarcore}）`);
else {
const errs2 = []; page2.on('pageerror', (e) => errs2.push(e.message));
await ctx.setOffline(true);
await page2.goto(`${BASE}/webxr/index.html?debug=1`, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
const scOffline = await page2.evaluate(() => new Promise((res) => {
  const t0 = Date.now();
  (function w() { if (window.__sc) return res(true); if (Date.now() - t0 > 30000) return res(false); setTimeout(w, 200); })();
}).catch(() => false)).catch(() => false);
await ctx.setOffline(false);
ok('星核离线冷启动未被本次改动破坏', scOffline, errs2.length ? 'JS: ' + errs2.join('; ').slice(0, 120) : '');
}
await page2.close().catch(() => {});
ok('无 JS 崩溃', errs.length === 0, errs.join('; ').slice(0, 160));
await browser.close();
console.log(fails.length ? `\nFAILURES: ${fails.join('; ')}` : '\nALL PASS');
process.exit(fails.length ? 1 : 0);
