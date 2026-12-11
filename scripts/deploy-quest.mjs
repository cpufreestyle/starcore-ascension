// 一键部署糖果 MR 到 XR 头显（Quest / PICO 通用）：起站点 → adb reverse → 拉起该设备的浏览器 → 实时打印真机 probe 日志。
//
// 为什么走 adb reverse 而不是局域网 IP：WebXR 需要安全上下文，http://192.168.x.x 不是安全上下文，
// navigator.xr 直接是 undefined；而经 adb reverse 的 http://localhost 是例外，免证书、不依赖外网。
//
// 用法：
//   node scripts/deploy-quest.mjs                 # 默认 candy 页 + 8080
//   node scripts/deploy-quest.mjs --page=webxr/index.html --port=8090
//   node scripts/deploy-quest.mjs --params="probe=1&fs=0.85"
//   node scripts/deploy-quest.mjs --no-browser    # 只映射端口，浏览器自己在头显里开
//   node scripts/deploy-quest.mjs --shortcuts=install    # 顺带装两个桌面图标（在线版 / 本地版）
//   node scripts/deploy-quest.mjs --shortcuts=uninstall  # 卸载它们
//   node scripts/deploy-quest.mjs --browser=com.pvr.browser   # 指定浏览器包（默认按设备自动挑）
import { spawnSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { detectPlatform, pickBrowser, browserCandidates } from '../webxr/candy-device.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const arg = (k, d) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.split('=').slice(1).join('=') : d; };
const PORT = Number(arg('port', 8080));
const PAGE = arg('page', 'webxr/candy.html');
const PARAMS = arg('params', 'probe=1');
const NO_BROWSER = process.argv.includes('--no-browser');

const CANDIDATES = ['/opt/homebrew/bin/adb', path.join(process.env.HOME || '', 'Library/Android/sdk/platform-tools/adb'), '/usr/local/bin/adb'];
const ADB = CANDIDATES.find((c) => fs.existsSync(c)) || 'adb';
const run = (args, opt = {}) => spawnSync(ADB, args, { encoding: 'utf8', ...opt });

const EMULATOR_OK = process.argv.includes('--allow-emulator');
const listDevices = () => run(['devices']).stdout.split('\n').slice(1).filter((l) => /\tdevice$/.test(l))
  .map((l) => l.split('\t')[0]);
// 默认跳过模拟器：并行的会话可能正用 PICO SpaceOS 模拟器（model 里带 swan/gemu 等），
// 抢它的 adb reverse / am start 会把对方的验收打断。
const physical = listDevices().filter((sn) => EMULATOR_OK || !/^emulator-|^127\.0\.0\.1:/.test(sn));
if (!EMULATOR_OK && listDevices().length && !physical.length) {
  console.log('只发现模拟器（' + listDevices().join(', ') + '）。确实要往模拟器部署就加 --allow-emulator。');
  process.exit(1);
}
const devs = run(['devices']).stdout.split('\n').slice(1).filter((l) => /\tdevice$/.test(l) && physical.includes(l.split('\t')[0]));
if (!devs.length) {
  const states = run(['devices']).stdout.trim().split('\n').slice(1).filter(Boolean);
  console.error('没找到已授权的 Quest。');
  if (states.length) console.error('  当前状态：' + states.join(' | ') + '（在头显里点「允许 USB 调试」）');
  console.error(`  若不便接线：把电脑和 Quest 接同一 WiFi，浏览器开 chrome://flags 把
    http://${arg('lanIp', '本机IP')}:${PORT}/ 设为 Insecure origins treated as secure 后访问
    http://<本机IP>:${PORT}/${PAGE}?${PARAMS}（这是退路，adb reverse 仍是首选）`);
  process.exit(1);
}
const SERIAL = devs[0].split('\t')[0];
const props = run(['-s', SERIAL, 'shell', 'getprop ro.product.model; getprop ro.product.manufacturer; getprop ro.product.brand']).stdout.replace(/\r/g, '');
const family = detectPlatform({ ua: props, gpu: '' }).family;
const installed = run(['-s', SERIAL, 'shell', 'pm', 'list', 'packages']).stdout.split('\n').map((l) => l.replace('package:', '').trim());
const FORCE_BROWSER = arg('browser', '');
const BROWSER = FORCE_BROWSER || pickBrowser(family, installed);
console.log(`设备：${SERIAL}｜${props.split('\n').filter(Boolean).join(' / ')}｜识别为 ${family}${family === 'unknown' ? '（按已装浏览器兜底）' : ''}`);
if (!BROWSER) console.log('  ⚠ 没装已知 XR 浏览器（候选：' + browserCandidates(family).join(', ') + '）→ 只映射端口，请在头显里手输地址');

// 站点服务（没起就起一个）
const probing = spawnSync('curl', ['-s', '-o', '/dev/null', '-m', '3', `http://127.0.0.1:${PORT}/design/candy.shared.json`], { encoding: 'utf8' });
let server = null;
if (probing.status === 0) {
  console.log(`站点已在 ${PORT} 运行，沿用`);
} else {
  server = spawn(process.execPath, [path.join(ROOT, 'scripts/serve-with-probes.mjs'), String(PORT)], { stdio: ['ignore', 'inherit', 'inherit'], cwd: ROOT });
  await new Promise((r) => setTimeout(r, 900));
  console.log(`已起站点服务（根=${ROOT}）`);
}

run(['reverse', `tcp:${PORT}`, `tcp:${PORT}`]);
console.log(`adb reverse: ${run(['reverse', '--list']).stdout.trim()}`);

// 桌面快捷图标（quest-launcher 产的两个 APK：在线版 + 本地版）
const SHORTCUTS = arg('shortcuts', '');
if (SHORTCUTS) {
  const DIST = path.join(ROOT, 'quest-launcher/dist');
  const apks = ['candy-mr-online.apk', 'candy-mr-local.apk'].map((f) => path.join(DIST, f));
  if (!fs.existsSync(apks[0]) || !fs.existsSync(apks[1])) {
    console.log('缺少 APK，先构建…');
    const b = spawnSync(process.execPath, [path.join(ROOT, 'quest-launcher/build.mjs')], { stdio: 'inherit', cwd: ROOT });
    if (b.status !== 0) console.error('构建失败，跳过装机');
  }
  if (SHORTCUTS === 'install') {
    for (const apk of apks) {
      if (!fs.existsSync(apk)) { console.error('  缺 ' + apk); continue; }
      const r = run(['install', '-r', apk], { encoding: 'utf8', timeout: 180000 });
      const out = (r.stdout + r.stderr).trim();
      console.log(/Success/.test(out) ? `  ✔ ${path.basename(apk)} 已装` : `  ✘ ${path.basename(apk)}: ${out.split('\n').pop()}`);
      if (!/Success/.test(out) && /INSTALL_FAILED_ABORTED|USER_RESTRICTED|PERMISSION/i.test(out)) {
        console.log('    → 头显里 设置→开发者选项 打开「未知来源应用」安装许可后重试');
      }
    }
    console.log('  已安装：' + (run(['shell', 'pm', 'list', 'packages']).stdout.split('\n').filter((l) => l.includes('candy')).join(' ') || '（无，说明没装上）'));
  } else if (SHORTCUTS === 'uninstall') {
    for (const pkg of ['com.cpufreestyle.candy.mr', 'com.cpufreestyle.candy.mr.dev']) console.log('  ' + run(['uninstall', pkg]).stdout.trim());
  }
}

const url = `http://localhost:${PORT}/${PAGE}?${PARAMS}`;
if (!NO_BROWSER) {
  const args = ['shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', url];
  if (BROWSER) args.push(BROWSER); else args.push('--activity-fit');   // 交给系统默认浏览器
  const r = run(args);
  const out = (r.stdout + r.stderr).trim();
  console.log(`拉起浏览器（${BROWSER || '系统默认'}）：` + (/Error/.test(out) ? out.split('\n').pop() : 'ok'));
}
console.log('\n地址（头显 Browser 也可手输）：' + url);
console.log('进 MR 后每 2 秒会打一条 perf / hands_status。Ctrl-C 结束。');
console.log('注：PICO 若不给 hit-test，页面会自动把棋盘摆到面前（session_start 事件里 placement=viewer-offset）。');
if (server) { const stop = () => { server.kill(); process.exit(0); }; process.on('SIGINT', stop); process.on('SIGTERM', stop); }
