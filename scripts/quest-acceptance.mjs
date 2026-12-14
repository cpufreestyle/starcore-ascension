#!/usr/bin/env node
// Quest 插上后的一键验收：起服务 → adb reverse →（可选）装桌面图标 → 拉起页面 →
// 收集 probe 事件 → 对着判据打分，输出一张「到底行不行」的表，而不是让人盯日志。
//
// 判据都写死在这里（judge），改口径改一处即可；分析逻辑与设备无关，可 --simulate 自测。
//
// 用法：
//   node scripts/quest-acceptance.mjs                     # 默认 45s，端口 8080
//   node scripts/quest-acceptance.mjs --seconds=90 --install   # 顺手装两个桌面图标
//   node scripts/quest-acceptance.mjs --simulate          # 无设备时自测采集+判分链路
import { spawnSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { detectPlatform, pickBrowser } from '../webxr/candy-device.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const arg = (k, d) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.split('=').slice(1).join('=') : d; };
const has = (k) => process.argv.includes(`--${k}`);
const PORT = Number(arg('port', 8080));
const SECONDS = Number(arg('seconds', 45));
const PAGE = arg('page', 'webxr/candy.html');
const PARAMS = arg('params', 'probe=1&autoxr=mr');
const SIM = has('simulate');
const VIA_LAN = has('lan');   // --lan：监听 0.0.0.0 + 自签 https，同 Wi-Fi 头显直连，拔了 USB 也能测

const CANDIDATES = ['/opt/homebrew/bin/adb', path.join(process.env.HOME || '', 'Library/Android/sdk/platform-tools/adb')];
const ADB = CANDIDATES.find((c) => fs.existsSync(c)) || 'adb';
const run = (args, opt = {}) => spawnSync(ADB, args, { encoding: 'utf8', ...opt });

/* ---------------- 判据（纯函数，可离线自测） ---------------- */
export function judge(events, opts = {}) {
  const last = (n) => [...events].reverse().find((e) => e.name === n);
  const all = (n) => events.filter((e) => e.name === n);
  const dev = (last('device_info') || {}).data || {};   // 注意：last() 返回事件包装，判据要的是 .data
  const perfs = all('perf');
  const hands = all('hands_status');
  const targetFps = Number(opts.targetFps || 72);
  const xrPerf = perfs.filter((p) => p.data.xr && p.data.xr !== 'desktop');
  const rows = [];
  const add = (item, pass, detail, note = '') => rows.push({ item, verdict: pass === null ? '—' : pass ? 'PASS' : 'FAIL', detail, note });

  add('页面在头显里起来了', dev.status !== undefined || perfs.length > 0, dev.ua ? String(dev.ua).slice(0, 46) : '没抓到 device_info');
  add('MR 会话可用（immersive-ar）', dev.ar === true || !!last('session_start'), `ar=${dev.ar}${dev.vr !== undefined ? ` vr=${dev.vr}` : ''}`, 'ar=false 是浏览器不支持，不是页面 bug');
  const assetKnown = dev.glbMB !== undefined || dev.assetSrc !== undefined;
  add('加载的是压缩资产', assetKnown ? ((dev.assetSrc || '') === 'web' || (dev.glbMB || 0) < 6) : null,
    assetKnown ? `${dev.glbMB ?? '?'}MB / ${dev.assetSrc || '?'}` : '没有 device_info，无法判断', '>6MB 说明回落到 assets/export 了');
  if (xrPerf.length) {
    const worst = Math.max(...xrPerf.map((p) => p.data.fps || 0));
    const best = Math.max(...xrPerf.map((p) => p.data.fps || 0));
    const avg = xrPerf.reduce((a, p) => a + (p.data.fps || 0), 0) / xrPerf.length;
    add('XR 内帧率达到目标', avg >= targetFps, `平均 ${avg.toFixed(1)}fps / 峰值 ${best} · 目标 ≥${targetFps}`, `最坏帧 ${Math.max(...xrPerf.map((p) => p.data.worstFrameMs || 0)).toFixed(1)}ms；降档级别 ${Math.max(...xrPerf.map((p) => p.data.level ?? 0))}`);
    add('自动降档状态', null, xrPerf.some((p) => (p.data.level ?? 0) > 0) ? `已降到 L${Math.max(...xrPerf.map((p) => p.data.level ?? 0))}（说明帧率一度不达预算）` : '未触发（帧率有余量）', '仅供参考，不计入通过/失败');
    add('面数/批次在预算内', Math.max(...xrPerf.map((p) => p.data.tris || 0)) <= 60000, `峰值 ${Math.max(...xrPerf.map((p) => p.data.tris || 0))} 面 / ${Math.max(...xrPerf.map((p) => p.data.calls || 0))} draw call`, '预算 6 万面');
    void worst;
  } else add('XR 内帧率', null, '本轮没进 XR（桌面模式或未点进入）');
  if (hands.length) {
    const hs = hands[hands.length - 1].data;
    const joints = Math.max(0, ...(hs.joints || [0]));
    add('手势关节真的给到了', (hs.handSources || 0) > 0 && joints >= 12, `handSources=${hs.handSources} 每只手关节=${(hs.joints || []).join(',')}`, '全 0 = 该运行时没把手交给 WebXR，此时应退回射线点选');
    add('捏合换糖走通', !!last('pinch_swap'), last('pinch_swap') ? JSON.stringify(last('pinch_swap').data) : '没抓到 pinch_swap', '需要你亲手捏一次');
  } else add('手势 tracking', null, '没有 hands_status 上报', '进 MR 后每 2s 一条');
  const placed = last('board_placed');
  add('棋盘成功放置', !!placed, placed ? `方式=${placed.data?.method || 'reticle?'}` : '没放置过（没命中蓝环/没扣扳机）',
    'viewer-offset 是没给 hit-test 时的兜底，同样算放置成功');
  /* 「手柄手势全都无响应」必须先分清是哪一环断了：
     loop_error = 页面每帧在抛异常（画面在但逻辑死了）
     inputs 为空 = 运行时没把输入源交给页面
     xr_input 为 0 = 输入源在但事件没到（监听挂错对象）
     hand_intents 全空 = 关节读到了但意图判定没产出 */
  const inputs = last('inputs');
  const xrInputs = all('xr_input');
  add('输入源清单', !!inputs, inputs ? JSON.stringify(inputs.data).slice(0, 90) : '没有 inputs 上报', '空数组 = 运行时没交输入源');
  add('输入事件到达', xrInputs.length > 0, `${xrInputs.length} 次（${[...new Set(xrInputs.map((x) => x.data.type))].join('/') || '无'}）`, '0 次 = select/squeeze 监听没生效');
  const li = last('loop_error');
  add('渲染循环异常', li === undefined, li ? String(li.data?.msg || '').slice(0, 80) : '无 loop_error（循环健康）', '出现即解释「画面在但全无操作」');
  const hi = last('hand_intents');
  add('手势意图产出', hi ? (hi.data.kinds.length > 0 ? null : false) : null, hi ? JSON.stringify(hi.data.kinds).slice(0, 80) : '没有 hand_intents', '空数组 = 关节在但意图判定为空');
  const ss = last('session_start');
  const gesture = last('autoxr_needs_gesture') || last('session_fail');
  add('会话特性谈判结果', !!ss, ss ? `placement=${ss.data?.placement} features=${Array.isArray(ss.data?.features) ? ss.data.features.join('/') : ss.data?.features}` : '没抓到 session_start',
    ss ? 'ladderDepth>0 说明退过档'
      : (gesture && /user activation/i.test(JSON.stringify(gesture.data)) ? '浏览器要求先有一次点击（Quest 安全规则，非页面故障）：戴上后点脉动的「进入 MR」按钮' : '没进会话'));
  if (last('autoxr_ok') && !ss) add('探针一致性', false, 'autoxr_ok 与 session_start 矛盾（探针在说谎）', '上一版就是这个：拒绝时 Promise 仍 resolve');
  add('设备机型识别', !!dev.device, `device=${dev.device || '?'}`, '仅标签，功能不看它');
  return rows;
}

const table = (rows) => rows.map((r) => `  ${r.verdict === 'PASS' ? '✔' : r.verdict === 'FAIL' ? '✘' : '·'} ${r.item.padEnd(22)} ${r.detail}${r.note ? '   （' + r.note + '）' : ''}`).join('\n');

/* ---------------- 采集 ---------------- */
function parseLine(line) {
  const m = line.match(/\[probe \+[\d.]+s\] (\w+) (\{.*\}|\[.*\]|.*)$/);
  if (!m) return null;
  let data = m[2];
  try { data = JSON.parse(data); } catch (e) { /* 原样 */ }
  return { name: m[1], data };
}

/** 起站点服务并把 probe 行解析成事件（真机与采集自测共用同一条代码路径，避免「测的不是跑的那份」）
   端口被别的服务占着时自动往后找空位——否则会撞 EADDRINUSE，子进程一死事件就全丢了（真机上踩过）。 */
function portBusy(port) {
  return spawnSync('curl', ['-s', '-o', '/dev/null', '-m', '2', `http://127.0.0.1:${port}/`]).status === 0;
}
function freePort(start) {
  for (let n = 0; n < 20; n++) { const p = start + n; if (!portBusy(p)) return p; }
  return start;
}
async function startCapture(port = PORT) {
  const events = [];
  for (let n = 0; n < 20; n++) {
    const used = port + n;
    if (portBusy(used)) continue;                       // 已被别的服务占着，直接跳下一个
    let died = null;
    const extra = [...(VIA_LAN ? ['--lan', '--https'] : [])];
    const server = spawn(process.execPath, [path.join(ROOT, 'scripts/serve-with-probes.mjs'), String(used), ...extra], { cwd: ROOT, stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, PROBE_LOG: process.env.PROBE_LOG || '1' } });
    /* 必须跨 data 事件缓冲：长探针行（device_info 有 500+ 字节）经常被 chunk 边界切开，
       逐块 split('\n') 会把整行丢掉——之前几轮「没有 device_info」其实是解析丢了，
       不是头显没发。短行（perf）恰好没被切，所以看起来一切正常，最具误导性。 */
    let carry = '';
    server.stdout.on('data', (b) => {
      const parts = (carry + String(b)).split('\n');
      carry = parts.pop();
      for (const l of parts) { const e = parseLine(l); if (e) events.push(e); else if (l.trim()) process.stdout.write(l + '\n'); }
    });
    server.stdout.on('close', () => { if (carry) { const e = parseLine(carry); if (e) events.push(e); carry = ''; } });
    server.once('exit', (code) => { died = code; });
    /* 这里必须真的 await：上一版用 spawnSync 等 300ms，把事件循环整个阻塞住，
       子进程 EADDRINUSE 退出的 'exit' 回调根本没机会跑，于是「没死」被误判成启动成功，
       结果整轮验收一个事件都收不到。 */
    await new Promise((r) => setTimeout(r, 500));
    if (died === null) {
      await new Promise((r) => setTimeout(r, 300));
      if (died === null) return { server, events, port: used };
    }
    try { server.kill(); } catch (e) {}
  }
  console.error(`端口 ${port} 起不来（往后试了 20 个）。先关掉占用的服务，或加 --port=NNNN`);
  process.exit(1);
}

if (has('selftest-capture')) {
  // 只验采集链路：真起服务、真发 probe、真解析
  const CP = Number(arg('capturePort', 8085));
  const { server, events, port } = await startCapture(CP);
  await new Promise((r) => setTimeout(r, 1500));
  const fire = (n, d) => spawnSync('curl', ['-s', '-o', '/dev/null', '-m', '5', `http://127.0.0.1:${CP}/__xrev?n=${n}&d=${encodeURIComponent(JSON.stringify(d))}`]);
  void port;
  fire('device_info', { ua: 'PicoBrowser/1.2.0', ar: true, glbMB: 4.63, assetSrc: 'web', device: 'pico' });
  fire('perf', { xr: 'ar', fps: 88, worstFrameMs: 11, tris: 54738, calls: 67, level: 0 });
  fire('hands_status', { sources: 2, handSources: 2, joints: [25, 25], pinch: [0.8] });
  fire('pinch_swap', { a: { r: 1, c: 1 }, b: { r: 1, c: 2 } });
  fire('session_start', { mode: 'ar', placement: 'viewer-offset', features: ['local-floor'], ladderDepth: 1 });
  fire('board_placed', { method: 'viewer-offset' });   // 全绿样本要包含放置事件，否则这条会正确报 FAIL
  /* 并发打 12 条长事件：上一版逐块 split('\n')，长行被 chunk 切开就整条丢，
     于是真机上表现为「有 perf、没 device_info」——最难归因的一类观测错误。 */
  const big = JSON.stringify({ ua: 'x'.repeat(260), ar: true, vr: true, glbMB: 4.63, assetSrc: 'web', device: 'quest', gpu: 'Adreno (TM) 740', build: 'orient-1213' });
  const fires = [];
  for (let i = 0; i < 12; i++) fires.push(spawn('curl', ['-s', '-o', '/dev/null', '-m', '5', `http://127.0.0.1:${CP}/__xrev?n=device_info_long${i}&d=${encodeURIComponent(big)}`]));
  await new Promise((r) => setTimeout(r, 1200));
  fires.forEach((c) => c.kill?.());
  await new Promise((r) => setTimeout(r, 600));
  server.kill();
  console.log(`解析到 ${events.length} 条事件：${events.map((e) => e.name).join(', ')}`);
  const rows = judge(events);
  console.log(table(rows));
  const longs = events.filter((e) => /^device_info_long/.test(e.name));
  console.log(`长行并发解析：发出 12 条 / 收到 ${longs.length} 条${longs.length === 12 ? '（一条不丢）' : ' ← 有丢行，缓冲未生效'}`);
  const okAll = events.length === 6 + longs.length && !rows.some((r) => r.verdict === 'FAIL') && longs.length === 12;
  console.log(okAll ? '\n采集+判分链路自测 PASS' : '\n采集+判分链路自测 FAIL');
  process.exit(okAll ? 0 : 1);
}

let server = null;
if (!SIM) {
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
  if (!devs.length) { console.error('没有已授权设备。插上 Quest（或在头显里开无线调试后 adb connect <ip>:<port>），再跑本脚本。'); process.exit(1); }
  const serial = arg('serial', '') || devs[0].split('\t')[0];   // 同时插着两台头显时别再靠顺序猜
  if (!devs.some((d) => d.split('\t')[0] === serial)) { console.log(`指定的 --serial=${serial} 不在已授权设备里：${devs.map((d) => d.split('\t')[0]).join(', ')}`); process.exit(1); }
  const props = run(['-s', serial, 'shell', 'getprop ro.product.model; getprop ro.product.manufacturer']).stdout.replace(/\r/g, '');
  const fam = detectPlatform({ ua: props, gpu: '' }).family;
  const headset = ['quest', 'pico', 'wolvic', 'android-xr'].includes(fam);
  console.log(`设备 ${serial}｜${props.split('\n').filter(Boolean).join(' / ')}｜${fam}${headset ? '' : '  ⚠ 不像头显，结论不能当作 XR 达标'}`);
  const cap = await startCapture();
  const events = cap.events;
  server = cap.server;
  const PORT_USE = cap.port;
  if (PORT_USE !== PORT) console.log(`  · 端口 ${PORT} 已被别的服务占着，改用 ${PORT_USE}`);
  // 多设备（同时挂着 PICO 模拟器）时，不带 -s 的 adb 命令一律报 "more than one device"，
  // 于是装不上 APK、解析不到浏览器包名、事件也收不到——本轮就是这么翻车的。
  const dev = (args, opt) => run(['-s', serial, ...args], opt);
  await new Promise((r) => setTimeout(r, 1200));
  if (has('install')) {
    for (const f of ['candy-mr-online.apk', 'candy-mr-local.apk']) {
      const apk = path.join(ROOT, 'quest-launcher/dist', f);
      if (!fs.existsSync(apk)) { console.log(`  install ${f}: 跳过（没有 APK，先跑 node quest-launcher/build.mjs）`); continue; }
      const r = dev(['install', '-r', apk], { timeout: 180000 });
      console.log(`  install ${f}: ${/Success/.test(r.stdout + r.stderr) ? 'ok' : (r.stdout + r.stderr).trim().split('\n').pop()}`);
    }
  }
  if (!VIA_LAN) dev(['reverse', `tcp:${PORT_USE}`, `tcp:${PORT_USE}`]);
  /* Quest 摘下约 1 分钟就睡，而 WebXR 在睡着时根本不会加载页面：
     本轮就是这么空跑了两次 150 秒（服务一次请求都没收到）。所以先点亮、再判佩戴，别让用户白等。 */
  dev(['shell', 'input', 'keyevent', 'KEYCODE_WAKEUP']);
  await new Promise((r) => setTimeout(r, 1200));
  const pw = dev(['shell', 'dumpsys', 'power']).stdout.replace(/\r/g, '');
  const wake = (pw.match(/mWakefulness=(\w+)/) || [])[1] || '?';
  const prox = (pw.match(/mProximityPositive=(\w+)/) || [])[1] || '?';
  console.log(`  · 电源 ${wake} / 佩戴proximity ${prox}${wake !== 'Awake' || prox !== 'true' ? '  ← 请戴上头显（睡着时浏览器不会加载页面，测出来一定是空）' : ''}`);
  const installed = dev(['shell', 'pm', 'list', 'packages']).stdout.split('\n').map((l) => l.replace('package:', '').trim());
  const browser = arg('browser', '') || pickBrowser(fam, installed);
  const host = VIA_LAN ? (arg('host', '') || lanGuess()) : `localhost`;
  const scheme = VIA_LAN ? 'https' : 'http';
  /* 同 URL 的 am start 只会把已有标签切到前台、不会重新加载：于是 boot 事件永远来自上一轮的旧文档，
     表现为「有 perf、没有 device_info / session_*」，很容易被误读成页面没发探针。
     加一次性 nonce 强制真导航（service worker 的导航缓存键是 pathname，不受影响）。 */
  const params = `${PARAMS}${has('noreload') ? '' : `${PARAMS.includes('?') ? '&' : '&'}n=${Date.now()}`}`;
  const pageUrl = `${scheme}://${host}:${PORT_USE}/${PAGE}?${params}`;
  function lanGuess() {
    const out = spawnSync('ipconfig', ['getifaddr', 'en0'], { encoding: 'utf8' }).stdout.trim();
    return out || '127.0.0.1';
  }
  if (VIA_LAN) console.log(`\n局域网模式（不依赖 USB）：\n  ${pageUrl}\n  头显浏览器会提示证书不受信 → 「高级 → 继续访问」`);
  /* adb shell 会把后续参数**拼成一条命令交给设备端 shell**，所以裸 `&` 会被当成
     「后台执行」的分隔符：`-d 'http://x/p?probe=1&autoxr=mr'` 实际只送到 `?probe=1`，
     自动进 MR 的整条路径根本没跑（本轮头显里 xr 一直是 desktop 就是这个原因）。
     必须在设备端再加一层单引号。 */
  if (browser && has('coldstart')) { dev(['shell', `am force-stop ${browser}`]); await new Promise((r) => setTimeout(r, 2000)); console.log('  · coldstart：已杀掉浏览器进程，确保是真加载而不是切回旧标签'); }
  const pkgArg = browser ? ` ${browser}` : '';
  const r = dev(['shell', `am start -a android.intent.action.VIEW -d '${pageUrl}'${pkgArg}`]);
  const startOut = (r.stdout || '') + (r.stderr || '');
  console.log(`拉起 ${browser || '系统默认浏览器'}：${/Error/i.test(startOut) ? startOut.trim().split('\n').pop().slice(0, 130) : 'ok'}`);
  if (/param|url/i.test(pageUrl) && !pageUrl.includes('%')) console.log(`  · 注意：URL 里的 & 已在设备端整体加引号，参数 ${PARAMS} 应完整送达（可用 device_info.build 核对）`);
  console.log(`已拉起 ${PAGE}?${PARAMS}，采集 ${SECONDS}s（Ctrl-C 提前结束）…`);
  await new Promise((res) => setTimeout(res, SECONDS * 1000));
  let hitInfo = null;
  try { hitInfo = JSON.parse(spawnSync('curl', ['-sk', '-m', '5', `${scheme}://127.0.0.1:${PORT_USE}/__hits`], { encoding: 'utf8' }).stdout || 'null'); } catch (e) {}
  server.kill();
  if (!events.length) {
    console.log('\n本轮一个 probe 事件都没收到。用 /__hits 分清是哪种：');
    if (hitInfo && hitInfo.hits > 0) console.log(`  服务收到 ${hitInfo.hits} 次请求（含 ${hitInfo.probes} 次 probe）→ 设备连上了但页面没跑到上报，看下面的 JS/加载问题`);
    else console.log('  服务一次请求都没收到 → 设备没访问这个地址。常见原因：USB 掉线使 adb reverse 失效、头显未戴上导致浏览器窗口未加载、或 http://局域网IP 不是安全上下文（该用 --lan 的 https）');
  }
  const rows = judge(events);
  console.log('\nQuest 验收 · ' + new Date().toLocaleString());
  console.log(table(rows));
  const out = path.join(ROOT, 'docs', 'quest-acceptance.json');
  fs.writeFileSync(out, JSON.stringify({ at: Date.now(), url: pageUrl, hits: hitInfo, rows, events }, null, 2));
  console.log(`\n原始事件与结论 → ${path.relative(ROOT, out)}`);
  process.exit(rows.some((r) => r.verdict === 'FAIL') ? 1 : 0);
} else {
  // 自测：喂两组合成事件（一好一坏），证明判分链路本身可信
  const good = [
    { name: 'device_info', data: { ua: 'QuestBrowser/13.0', ar: true, vr: true, glbMB: 4.63, assetSrc: 'web', device: 'quest' } },
    { name: 'inputs', data: [{ mode: 'tracked-pointer', hand: false, handedness: 'right', profiles: ['oculus-touch'] }, { mode: 'tracked-pointer', hand: true, handedness: 'left' }] },
    { name: 'xr_input', data: { type: 'selectstart', hand: false, mode: 'tracked-pointer' } },
    { name: 'xr_input', data: { type: 'select', hand: false, mode: 'tracked-pointer' } },
    { name: 'xr_input', data: { type: 'squeezestart', hand: false, mode: 'tracked-pointer' } },
    { name: 'hand_intents', data: { kinds: ['grab@2,3'] } },
    { name: 'session_start', data: { mode: 'ar', placement: 'hit-test', features: ['local-floor', 'hit-test', 'hand-tracking'], ladderDepth: 0 } },
    { name: 'board_placed', data: { method: 'reticle' } },
    { name: 'perf', data: { xr: 'ar', fps: 88, worstFrameMs: 11.4, tris: 54738, calls: 67, level: 0 } },
    { name: 'perf', data: { xr: 'ar', fps: 90, worstFrameMs: 10.8, tris: 54738, calls: 67, level: 0 } },
    { name: 'hands_status', data: { sources: 2, handSources: 2, joints: [25, 25], pinch: [0, 0.8] } },
    { name: 'pinch_swap', data: { a: { r: 2, c: 5 }, b: { r: 2, c: 6 } } },
  ];
  const bad = [
    { name: 'device_info', data: { ua: 'PicoBrowser/1.2.0', ar: true, glbMB: 12.98, assetSrc: 'export', device: 'pico' } },
    { name: 'inputs', data: [] },          // 运行时一个输入源都没交：手柄手势当然全无响应
    { name: 'loop_error', data: { msg: "Cannot read properties of undefined (reading 'quaternion')" } },
    { name: 'session_start', data: { mode: 'ar', placement: 'viewer-offset', features: ['local-floor', 'dom-overlay'], ladderDepth: 0 } },
    { name: 'perf', data: { xr: 'ar', fps: 41, worstFrameMs: 27.6, tris: 54738, calls: 67, level: 2 } },
    { name: 'perf', data: { xr: 'ar', fps: 44, worstFrameMs: 25.1, tris: 54738, calls: 67, level: 2 } },
    { name: 'hands_status', data: { sources: 0, handSources: 0, joints: [], pinch: [] } },
  ];
  console.log('【自测 · 合成“正常”事件】\n' + table(judge(good)));
  console.log('\n【自测 · 合成“掉帧 + 回落原件 + 无手”事件】\n' + table(judge(bad)));
  const g = judge(good), b = judge(bad);
  const failG = g.filter((r) => r.verdict === 'FAIL').map((r) => r.item);
  const failB = b.filter((r) => r.verdict === 'FAIL').map((r) => r.item);
  const expectB = ['加载的是压缩资产', 'XR 内帧率达到目标', '手势关节真的给到了', '捏合换糖走通', '棋盘成功放置'];
  const missing = expectB.filter((x) => !failB.includes(x));
  console.log(`\n判分自检：正常样本 FAIL=${failG.length}（应为 0）｜异常样本 FAIL=${failB.length}/${expectB.length}`);
  if (failG.length) console.log('  正常样本里不该失败的：' + failG.join(', '));
  if (missing.length) console.log('  异常样本里该失败却没失败的：' + missing.join(', '));
  process.exit(!failG.length && !missing.length ? 0 : 1);
}
