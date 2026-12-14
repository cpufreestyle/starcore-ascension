#!/usr/bin/env node
/* Quest 浏览器 CDP 直诊：不依赖 probe 通道（装在 GitHub Pages 上的 PWA 探针回不来），
   直接透过 adb 转发的 DevTools 套接字读页面内部状态。
   回答四个问题：
     1) 设备上跑的是不是最新页（build 钢印）
     2) 会话进没进、什么模式、negotiated 特性
     3) 输入源清单 + select/squeeze 有没有事件到达（xr_input 计数）
     4) grab 是否卡死、渲染循环有没有每帧抛错
   用法：node scripts/quest-cdp-diag.mjs [--open]   # --open 顺带拉起页面
*/
import { execSync, spawnSync } from 'node:child_process';

const ADB = ['/opt/homebrew/bin/adb', `${process.env.HOME}/Library/Android/sdk/platform-tools/adb`].find((c) => { try { return require('node:fs').existsSync(c); } catch (e) { return false; } }) || 'adb';
const sh = (c) => execSync(c, { encoding: 'utf8' });
const OPEN = process.argv.includes('--open');
const PORT = 9339;

const devs = sh(`${ADB} devices`).split('\n').slice(1).filter((l) => /\tdevice$/.test(l)).map((l) => l.split('\t')[0]);
const quest = devs.find((d) => /eureka|quest/i.test(d) && !/^emulator/.test(d)) || devs[0];
if (!quest) { console.error('没有可用设备：' + devs.join(', ')); process.exit(1); }
console.log(`设备 ${quest}`);

if (OPEN) {
  /* 先杀浏览器再拉起：同一个 URL 的 am start 只会把旧标签切到前台、不会重载，
     于是「按了不行」测的可能是上一轮的旧文档；而且旧后台 tab 会被节流到 1fps，
     perf 里 `fps:1 + worstFrameMs:1` 就是它的指纹。 */
  sh(`${ADB} -s ${quest} shell am force-stop com.oculus.browser`);
  await new Promise((r) => setTimeout(r, 2000));
  sh(`${ADB} -s ${quest} shell input keyevent KEYCODE_WAKEUP`);
  sh(`${ADB} -s ${quest} reverse tcp:8080 tcp:8080`);
  /* & 必须整体加引号：裸 & 会被设备端 shell 当成后台分隔符，autoxr 就丢了（实测踩过） */
  sh(`${ADB} -s ${quest} shell "am start -a android.intent.action.VIEW -d 'http://localhost:8080/webxr/candy.html?probe=1&debug=1&n=${Date.now()}' com.oculus.browser"`);
  console.log('已拉起页面，轮询等模块就绪（最多 90s）…');
}

/* 浏览器冷启动后套接字要几秒才出现，轮询别一击即溃 */
let target = null;
for (let i = 0; i < 20 && !target; i++) {
  await new Promise((r) => setTimeout(r, 1500));
  const sock = sh(`${ADB} -s ${quest} shell cat /proc/net/unix`).split('\n').map((x) => x.trim()).filter((x) => x.includes('devtools_remote'));
  target = sock.map((l) => l.split(' ').pop().replace(/^@/, '')).find((n) => /chrome_devtools_remote|weblayer/.test(n));
  if (!target && i === 4) console.log('  · 还没有 DevTools 套接字（浏览器可能还在启动/没解压完）…');
}
const sock = [];
if (!target) { console.error('30s 内没有出现 DevTools 套接字——浏览器可能没成功启动，或需在头显设置里开启 USB 调试。'); process.exit(1); }
try { sh(`${ADB} -s ${quest} forward --remove tcp:${PORT}`); } catch (e) { /* 没有旧监听时 adb 会报错，不是故障 */ }
sh(`${ADB} -s ${quest} forward tcp:${PORT} localabstract:${target}`);

const { chromium } = await import('/tmp/qwenwork/node_modules/playwright/index.mjs').catch(async () => await import('playwright'));
const b = await chromium.connectOverCDP(`http://localhost:${PORT}`);
const ctx = b.contexts()[0];
const p = ctx.pages().find((x) => x.url().includes('candy.html'));
if (!p) { console.log('标签页：' + ctx.pages().map((x) => x.url()).join(' | ')); await b.close(); process.exit(0); }
console.log('URL:', p.url().slice(0, 90));

const errs = [];
p.on('pageerror', (e) => errs.push('PAGEERROR: ' + String(e.message).slice(0, 150)));
p.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text().slice(0, 140)); });

/* 等 hook 出现再读状态：USB reverse 下 4.6MB + 模块图比想象慢，固定等 20s 会把
   「还在加载」误读成「页面坏了」。 */
let st = null;
for (let i = 0; i < 60; i++) {
  await new Promise((r) => setTimeout(r, 1500));
  st = await p.evaluate(() => {
    const D = window.__candyDebug;
    return D ? { ready: true, mesh: D.candyMesh.flat().filter(Boolean).length, glb: performance.getEntriesByType('resource').filter((r) => r.name.includes('.glb')).length } : { ready: false, glb: performance.getEntriesByType('resource').filter((r) => r.name.includes('.glb')).length };
  }).catch(() => null);
  if (st && st.ready) break;
}
console.log('就绪轮询:', JSON.stringify(st));
st = await p.evaluate(() => {
  const D = window.__candyDebug, X = D && D.xrState;
  return {
    build: (window.__candyDebug && window.__candyDebug.build) || null, hook: !!D,
    mode: X && X.mode, placed: X && X.placed, placement: X && X.placement,
    grab: !!D && !!D.grab, grabKind: D && D.grab && D.grab.kind,
    busy: D ? D.busy : null, desync: D ? D.desync().bad : null,
    hasXR: !!navigator.xr, secure: window.isSecureContext,
    presenting: D ? D.renderer.xr.isPresenting : null,
    mesh: D ? D.candyMesh.flat().filter(Boolean).length : 0,
  };
}).catch((e) => ({ err: String(e).slice(0, 150) }));
console.log('页面状态:', JSON.stringify(st, null, 1));

// 实时监听 15s：输入事件 / 循环异常 / 会话事件
let listening = false;
if (st.hook) {
  await p.evaluate(() => {
    window.__diag = { select: 0, squeeze: 0, sessionstart: 0, sessionend: 0, errors: [] };
    const s = window.__candyDebug.renderer.xr.getSession();
    if (!s) { window.__diag.noSession = true; return; }
    window.__diag.inputs = [...s.inputSources].map((x) => ({ mode: x.targetRayMode, hand: !!x.hand, h: x.handedness }));
    for (const t of ['select', 'squeeze']) s.addEventListener(t, () => { window.__diag[t] = (window.__diag[t] || 0) + 1; });
    s.addEventListener('end', () => { window.__diag.sessionend++; });
  }).catch((e) => console.log('监听挂载失败:', String(e).slice(0, 110)));
  listening = true;
  console.log('实时监听 15s：请在头显里扣扳机 / 按握持键 / 捏一下…');
  await new Promise((r) => setTimeout(r, 15000));
  const live = await p.evaluate(() => window.__diag).catch(() => null);
  console.log('实时结果:', JSON.stringify(live, null, 1));
}
console.log('报错:', errs.length ? errs.slice(0, 4).join(' | ') : '无');
await b.close();
void spawnSync;
