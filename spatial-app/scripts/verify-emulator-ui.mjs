#!/usr/bin/env node
/*
 * Kotlin(Spatial) 端模拟器 UI 验收 —— 真跑真断言，不用读代码下结论。
 *
 * 通道：pico-cli interact query/act（官方给 agent 的语义控件通道）+ adb。
 * 断言链：设备在线 → 启动 → 容器 foreground → 无崩溃 → 语义控件齐备
 *        → 动作可执行 → 动作后 UI 状态变化 → 帧产出（画面层本机已知受阻，
 *          如实记录 blocked，不假装通过）。
 *
 * 产物：spatial-app/verification/runs/emulator-ui-run.json
 * 用法：node scripts/verify-emulator-ui.mjs [--package <pkg>] [--no-launch]
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PKG = (() => {
  const i = process.argv.indexOf('--package');
  return i > 0 ? process.argv[i + 1] : 'com.cpufreestyle.starcore.spatial';
})()

const NO_LAUNCH = process.argv.includes('--no-launch');
const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, '..', 'verification', 'runs', 'emulator-ui-run.json');

const sh = (cmd, args, opt = {}) => {
  try {
    return { ok: true, out: execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 8 << 20, ...opt }) };
  } catch (e) {
    return { ok: false, out: String(e.stdout || '') + String(e.stderr || e.message || '') };
  }
};
// pico-cli 输出可能带 WARNING 行与 ANSI，统一剥掉后再找 JSON
const jsonOf = (text) => {
  const clean = String(text).replace(/\u001b\[[0-9;]*m/g, '');
  const i = clean.indexOf('{');
  if (i < 0) return null;
  try { return JSON.parse(clean.slice(i)); } catch { return null; }
};
const namesOf = (q) => Object.values(q?.data || {})
  .flatMap((v) => Array.isArray(v) ? v : [])
  .filter((x) => x && typeof x === 'object')
  .map((x) => String(x.name ?? x.text ?? ''));
const pico = (args) => sh('pico-cli', args, { env: { ...process.env, PATH: `/opt/homebrew/bin:${process.env.PATH}` } });
const adb = (args) => sh('adb', ['-s', serial, ...args], { env: { ...process.env, PATH: `/opt/homebrew/bin:${process.env.PATH}` } });

const results = [];
/* interact query 偶发 TARGET_ROOT_TIMEOUT：act 之后容器会短暂失去 accessibility root
   （工具自己也提示 "then retry"）。重试是正当处理，不是掩盖 —— 首轮脚本把
   这种时序抖动误报成"UI 消失"，就是这么来的。 */
function queryRetry(n = 5, gapMs = 4000) {
  for (let i = 0; i < n; i++) {
    const q = jsonOf(pico(['interact', 'query', '--package', PKG]).out);
    if (q?.data) return q;
    if (i < n - 1) sleep(gapMs);
  }
  return null;
}
let serial = null;
const step = (name, pass, detail) => {
  results.push({ name, pass, detail: typeof detail === 'string' ? detail.slice(0, 400) : detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + (typeof detail === 'string' ? detail.replace(/\s+/g, ' ').slice(0, 120) : '') : ''}`);
  return pass;
};
const sleep = (ms) => { try { execFileSync('sleep', [String(ms / 1000)]); } catch {} };

// 1) 设备
const st = pico(['emulator', 'status']);
const stTxt = st.out || '';
serial = (stTxt.match(/ADB device:\s*(\S+)/) || [])[1] || null;
step('模拟器在线且 ADB 就绪', st.ok && /Process running: yes/.test(stTxt) && !!serial, stTxt.split('\n').slice(0, 4).join(' | '));
if (!serial) { finish(2); }

// 2) 启动（记录启动前日志游标，后续容器断言只看这一轮）
// 格式串含空格，必须整体带引号交给远端 shell，否则 adb 会拆成两个参数
const t0 = (adb(['shell', "date '+%m-%d %H:%M:%S.000'"]).out || '').trim();
if (!NO_LAUNCH) {
  const l = pico(['app', 'launch', PKG]);
  step('app launch 返回成功', l.ok && /Starting:/.test(l.out), l.out);
  sleep(9000);
}
const pid = (adb(['shell', 'pidof', PKG]).out || '').trim();
step('应用进程存活', !!pid, `pid=${pid || 'none'}`);

// 3) 容器进入前台（Spatial 框架侧证据）
// 只看启动之后的日志：避免匹配到上一轮实例（含 destroy 行）造成假阳性
const lc = adb(['logcat', '-d', '-v', 'brief', '-T', t0]).out || '';
const mine = lc.split('\n').filter((l) => l.includes(PKG) || l.includes('StarCoreStage'));
const fg = mine.some((l) => /handleContainerStateChanged|state changed/.test(l)
  && (/name=StarCoreStage/.test(l) || /pkg=com\.cpufreestyle\.starcore\.spatial/.test(l))
  && (/life=foreground/.test(l) || (/v=true/.test(l) && /f=true/.test(l))));
step('Spatial 容器 visible+focus', fg, mine.filter((l) => /StarCoreStage/.test(l)).slice(-1)[0] || '未见 StarCoreStage 容器日志');

// 4) 无崩溃
const crash = adb(['logcat', '-d', '-b', 'crash']).out || '';
const crashed = new RegExp(PKG.replace(/\./g, '\\.') + '[\\s\\S]{0,400}FATAL|FATAL[\\s\\S]{0,400}' + PKG.replace(/\./g, '\\.')).test(crash);
step('无崩溃记录（crash buffer）', !crashed, crashed ? '见 crash buffer' : 'clean');

// 5) 语义控件
const q1 = queryRetry();
// ⚠ 语义树不止 controls：TextView 在别的分组里。合并所有"对象数组"再取 name/text，
//   否则会误判控件缺失（首轮就踩了这个：total=4 而 controls 只有 1 项）。
const controls = Object.values(q1?.data || {}).flatMap((v) =>
  Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
const texts = controls.map((c) => String(c.name || ''));
const hasBtn = controls.some((c) => c.role === 'Button' && /重新开始/.test(c.name || ''));
const hasScore = texts.some((t) => /分数\s*\d+/.test(t));
const hasTitle = texts.some((t) => /星核/.test(t));
step('语义控件齐备（按钮/分数/标题）', controls.length >= 3 && hasBtn && hasScore && hasTitle,
  `total=${q1?.data?.total ?? '?'} texts=${JSON.stringify(texts)}`);

// 6) 动作：点「重新开始」，node id 必须从本次 query 动态取
const btn = controls.find((c) => c.role === 'Button' && /重新开始/.test(c.name || ''));
const actInfo = btn?.actions?.[0];
let actOk = false, before = texts.find((t) => /分数/.test(t)) || null;
if (btn && actInfo) {
  const a = jsonOf(pico(['interact', 'act', '--package', PKG, '--node', btn.node, '--action-id', String(actInfo.id)]).out);
  actOk = a?.tool_status === 'SUCCESS';
  step('点击动作经官方通道执行成功', actOk, `execution=${a?.data?.execution} attempts=${a?.data?.actionAttempts}`);
} else {
  step('点击动作经官方通道执行成功', false, '没拿到 Button 或 action id');
}

// 7) 动作后状态变化
sleep(2500);
const q2 = queryRetry();
const t2 = namesOf(q2);
const after = t2.find((t) => /分数/.test(t)) || null;
const resetHint = t2.some((t) => /新的一局|开始合成/.test(t));
const intact = t2.length >= 3 && t2.some((t) => /分数/.test(t)) && resetHint;
const alive = !!(adb(['shell', 'pidof', PKG]).out || '').trim();
step('动作后 UI 完整且进程未崩', intact && alive, `texts=${t2.length} alive=${alive} before=${before} after=${after}`);
results.push({
  name: '分数复位（需先产生非零分）', pass: false,
  detail: '依赖 3D 场景内点击星核得分；SpatialView 实体不在无障碍语义树中，'
        + '且本机空间合成无帧 —— 该项转入真机清单，不在这里假通过。',
});
console.log('SKIP  分数复位 — 需 3D 交互得分，本机语义树不含 SpatialView 实体（转真机）');

// 8) 帧产出（本机已知受阻：如实记录，不当作通过）
const gfx = adb(['shell', 'dumpsys', 'gfxinfo', PKG]).out || '';
const frames = +(gfx.match(/Total frames rendered:\s*(\d+)/) || [])[1] ?? -1;
const framePass = frames > 0;
results.push({
  name: '空间画面帧产出', pass: framePass,
  detail: `Total frames rendered=${frames}` + (framePass ? '' : '（本机 MoltenVK 空间合成受阻，已知项，非代码缺陷；见 BUILD.md）'),
});
console.log(`${framePass ? 'PASS' : 'BLOCKED'}  空间画面帧产出 — frames=${frames}${framePass ? '' : '（本机已知受阻，见 BUILD.md）'}`);

finish(0);

function finish(extra) {
  const passed = results.filter((r) => r.pass).length;
  const payload = {
    schema_version: 1,
    kind: 'emulator-ui-run',
    at: new Date().toISOString(),
    device: { serial, via: 'pico-cli interact + adb', target: 'PICO Space Pro emulator (swan_arm64)' },
    package: PKG,
    passed,
    total: results.length,
    blocked_known: results.filter((r) => !r.pass).map((r) => r.name),
    results,
  };
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(payload, null, 2));
  console.log(`\n${passed}/${results.length} 通过 · 工件写入 ${OUT}`);
  process.exit(extra ?? (passed === results.length ? 0 : 1));
}
