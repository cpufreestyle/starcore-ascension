#!/usr/bin/env node
// 兼容层单测：用「假运行时」证明降级梯真的能谈下会话、放置真的有兜底。
// 覆盖三种真实差异：Quest（特性齐全）/ PICO 型（AR 有但不给 hit-test）/ 老设备（连 local-floor 都不给）。
import assert from 'node:assert/strict';
import {
  detectPlatform, browserCandidates, pickBrowser, sessionLadder, grantedFeatures, UA_TRAP,
  classifySessionError, ladderShouldContinue, sessionErrorHint, withTimeout, arBackgroundFor,
  featureProbe, referenceSpaceFor, placementPlan, viewerOffsetPlacement, inputPlan, perfPolicy, handleRect, hitHandle, needsUserActivation,
} from '../webxr/candy-device.js';

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ✔ ' + msg); } else { fail++; console.log('  ✘ ' + msg); } };
const eq = (a, b, msg) => ok(a === b, `${msg} → ${JSON.stringify(a)}${a === b ? '' : ` (期望 ${JSON.stringify(b)})`}`);

/* ---------- 1. 平台识别：只用真机 UA 样本 ---------- */
const UA = {
  quest3: 'Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/33.0.0 Safari/537.36',
  pico4u: 'Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 PicoBrowser/1.2.0',
  wolvic: 'Mozilla/5.0 (X11; Linux aarch64; rv:128.0) Gecko/20100101 Firefox/128.0 Wolvic/1.5.0',
  avp: 'Mozilla/5.0 (Macintosh; Apple visionOS 27.0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
  phone: 'Mozilla/5.0 (Linux; Android 15; SM-S9380 Build/AP3A) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/140.0 Safari/537.36',
};
console.log('【平台识别】');
eq(detectPlatform({ ua: UA.pico4u }).family, 'pico', 'PICO 浏览器认成 pico');
eq(detectPlatform({ ua: UA.quest3 }).family, 'quest', 'Quest 浏览器认成 quest');
eq(detectPlatform({ ua: UA.wolvic }).family, 'wolvic', 'Wolvic 认成 wolvic');
eq(detectPlatform({ ua: UA.avp }).family, 'apple', 'Vision Pro 认出 apple');
eq(detectPlatform({ ua: UA.avp }).xrHeadset, false, 'apple 不走 Quest/PICO 那套包名与判据');
eq(detectPlatform({ ua: UA.mac }).family, 'desktop', '桌面判 desktop');
eq(detectPlatform({ ua: UA.phone }).family, 'android', '手机判 android（SM-S9380 不是头显）');
eq(detectPlatform({ ua: UA.phone }).xrHeadset, false, '手机不算头显');
ok(detectPlatform({ ua: '完全未知的 UA 串', gpu: 'Adreno 840' }).xrHeadset === false,
  'GPU 里出现传闻芯片名也不当机型证据（仅标签，功能不据此开关）');
ok(browserCandidates('pico').includes('com.picoxr.browser'), 'PICO 候选含 OS6 真实包名 com.picoxr.browser');
ok(browserCandidates('pico').includes('com.pvr.browser'), 'PICO 候选仍含 OS5 老包名');
eq(browserCandidates('pico')[0], 'com.picoxr.browser', 'OS 6 包名优先（模拟器实测）');
eq(pickBrowser('pico', ['com.android.chrome', 'com.pvr.browser']), 'com.pvr.browser', '已装列表里挑到 PICO 浏览器');
eq(pickBrowser('quest', ['com.oculus.browser']), 'com.oculus.browser', 'Quest 包名解析');
eq(pickBrowser('pico', ['com.oculus.browser']), 'com.oculus.browser', '跨厂商兜底：只有别的浏览器时仍返回可用项');
eq(pickBrowser('pico', ['com.other.app']), null, '一个浏览器都没装 → null（调用方报错，不乱拉）');

/* ---------- 1b. PICO 的真实 UA 陷阱与会话错误分类 ---------- */
const PICO_UA = 'Mozilla/5.0 (X11; Linux x86_64; swan OS6.3.0 like Quest) AppleWebKit/537.36 (KHTML, like Gecko) PicoBrowser/5.0.0 Chrome/138.0.7204.55 VR Safari/537.36 OculusBrowser/7.0';
console.log('\n【PICO UA 陷阱与错误分类】');
ok(UA_TRAP.test(PICO_UA), '识别出「UA 里带 like Quest / OculusBrowser」这类坑');
eq(detectPlatform({ ua: PICO_UA }).family, 'pico', '带 Quest 字样的 PICO UA 仍判为 pico（顺序优先）');
const BUSY = new Error("Failed to execute 'requestSession' on 'XRSystem': There is already an active, immersive XRSession.");
eq(classifySessionError(BUSY), 'busy', '模拟器实测的 busy 错误分类正确');
eq(ladderShouldContinue('busy'), false, 'busy 不再徒劳退档重试');
eq(ladderShouldContinue('feature'), true, 'feature 类失败继续退档');
eq(classifySessionError(new Error('snapshot is not supported')), 'feature', '特性类失败识别');
eq(classifySessionError(new Error('The request is not allowed by the user agent')), 'denied', '授权类失败识别');
try { await withTimeout(new Promise(() => {}), 25, 'requestSession'); }
catch (e) { eq(classifySessionError(e), 'timeout', '挂死归类为 timeout（不是当成特性问题）'); }
ok(ladderShouldContinue('timeout'), 'timeout 允许再试一档，但由页面总预算兜住');
ok(sessionErrorHint('timeout').includes('授权框'), 'timeout 给出可操作的提示');
ok(sessionErrorHint('busy').includes('其它沉浸式'), 'busy 给出人话提示');
try { await withTimeout(new Promise(() => {}), 30, 'requestSession'); ok(false, '超时应当抛出'); }
catch (e) { ok(e.timeout === true && /requestSession/.test(e.message), '挂死的 requestSession 会被超时兜住', e.message); }
eq(await withTimeout(Promise.resolve('ok'), 300), 'ok', '正常完成的 promise 不受超时影响');

console.log('\n【透视不可用时不能把背景置空】');
eq(arBackgroundFor({ environmentBlendMode: 'alpha-blend' }).keep, null, '真给透视 → 背景可置空');
eq(arBackgroundFor({ environmentBlendMode: 'additive' }).keep, null, 'additive 透视同样置空');
ok(arBackgroundFor({ environmentBlendMode: 'opaque' }).note !== null, 'opaque（无透视）→ 保留背景并说明原因');
eq(arBackgroundFor({}).keep, 0x101018, '字段缺失按 opaque 处理：宁可不透明也别黑屏');

/* ---------- 2. 假运行时：会话特性谈判 ---------- */
function fakeXR({ supports, grantOptional, exposeEnabled = true, allowDom = true }) {
  return {
    async requestSession(mode, init = {}) {
      for (const f of init.requiredFeatures || []) if (!supports.includes(f)) throw new Error(`unsupported required feature: ${f}`);
      if (init.domOverlay && !allowDom) throw new Error('dom-overlay not available');
      const granted = supports.filter((f) => (init.optionalFeatures || []).includes(f) || (init.requiredFeatures || []).includes(f));
      const session = { mode, inputSources: [{ targetRayMode: 'tracked-pointer' }],
        requestReferenceSpace: async (t) => (supports.includes(t) ? { t } : (() => { throw new Error('no ' + t); })()),
        requestHitTestSource: supports.includes('hit-test') ? async () => ({}) : undefined, end: async () => {} };
      if (exposeEnabled) session.enabledFeatures = granted;
      return session;
    },
  };
}
/** 沿梯逐档尝试——页面里就是这么用的，这里复现以证明梯真的有效 */
async function negotiate(xr, mode, opts) {
  for (const init of sessionLadder(mode, opts)) {
    try { const s = await xr.requestSession(mode, init); return { session: s, init }; } catch (e) { /* 下一档 */ }
  }
  return { session: null };
}

console.log('\n【会话谈判】');
const questXR = fakeXR({ supports: ['local-floor', 'hit-test', 'anchors', 'hand-tracking', 'plane-detection', 'dom-overlay', 'light-estimation'], grantOptional: true });
const picoXR = fakeXR({ supports: ['local-floor', 'dom-overlay', 'hand-tracking'], grantOptional: true });     // 关键：没有 hit-test
const legacyXR = fakeXR({ supports: ['local', 'viewer'], grantOptional: false });
const domlessXR = fakeXR({ supports: ['local-floor'], grantOptional: true, allowDom: false });
const noInfoXR = fakeXR({ supports: ['local-floor'], grantOptional: true, exposeEnabled: false });  // 老 Chromium 不暴露 enabledFeatures

const q = await negotiate(questXR, 'ar', { domOverlayRoot: {} });
const p = await negotiate(picoXR, 'ar', { domOverlayRoot: {} });
const l = await negotiate(legacyXR, 'ar', { domOverlayRoot: {} });
const d = await negotiate(domlessXR, 'ar', { domOverlayRoot: {} });
ok(q.session && p.session && l.session && d.session, '四种运行时都能拿到会话（不会整场进不去）');
eq(referenceSpaceFor(q.session), 'local-floor', 'Quest 用 local-floor');
eq(referenceSpaceFor(l.session), 'local', '不给 floor 的运行时退回 local（而不是抛错）');
eq(featureProbe(q.session, 'hit-test'), true, 'Quest 会话确实含 hit-test');
eq(featureProbe(p.session, 'hit-test'), false, 'PICO 型会话不含 hit-test → 判定为 false 而不是装作好');
const n = await negotiate(noInfoXR, 'ar', { domOverlayRoot: {} });
ok(!!n.session, '不暴露 enabledFeatures 的运行时照样能进会话');
eq(featureProbe(n.session, 'hit-test'), null, '没暴露 enabledFeatures → 返回 null（未知，不判死）');
eq(grantedFeatures(n.session), null, '未知特性集返回 null');
eq(referenceSpaceFor(n.session), 'local-floor', '未知时按主流假设有 floor（拿不到会再退）');

/* ---------- 3. 放置：这才是 PICO 上真正会崩死的地方 ---------- */
console.log('\n【放置策略】');
eq(placementPlan({ hitTest: featureProbe(q.session, 'hit-test') }).method, 'hit-test', 'Quest → 射线吸附桌面');
eq(placementPlan({ hitTest: featureProbe(p.session, 'hit-test'), canRequestHitTestSource: !!p.session.requestHitTestSource }).method,
  'viewer-offset', 'PICO 型（无 hit-test）→ 视线前方投影，不抛错');
eq(placementPlan({ hitTest: featureProbe(p.session, 'hit-test'), canRequestHitTestSource: !!p.session.requestHitTestSource }).autoPlace,
  true, '兜底路径必须自动放置（否则停在「棋盘隐藏等点击」的死状态）');
eq(placementPlan({ hitTest: null, canRequestHitTestSource: true }).method, 'hit-test', '未知但 API 存在 → 先信运行时');
eq(placementPlan({ hitTest: null, canRequestHitTestSource: false }).method, 'viewer-offset', '未知且无 API → 兜底，绝不抛错');
eq(placementPlan({ hitTest: false, planeDetection: true }).method, 'plane', 'plane-detection 排在视线前方之前');
ok(!p.session.requestHitTestSource, '前提核对：假 PICO 会话确实没有 requestHitTestSource（老代码在此必抛）');

console.log('\n【视线前方投影的数学】');
const level = viewerOffsetPlacement({ eye: { x: 0, y: 1.6, z: 0 }, dir: { x: 0, y: 0, z: -1 } });
ok(Math.abs(level.position.y - 0.01) < 1e-9, '平视也落在桌面上（y≈0），糖不会飘在半空');
ok(Math.hypot(level.position.x, level.position.z + 0.62) < 1e-6, '平视时水平前推 0.62m');
const down = viewerOffsetPlacement({ eye: { x: 0, y: 1.6, z: 0 }, dir: { x: 0, y: -Math.sin(0.6), z: -Math.cos(0.6) } });
ok(Math.abs(down.position.y - 0.01) < 1e-9 && Math.abs(down.position.z) > 0.4 && Math.abs(down.position.z) < 1.2,
  `俯视 34° → 距离 ${Math.abs(down.position.z).toFixed(2)}m 落在舒适区间`);
const steep = viewerOffsetPlacement({ eye: { x: 0, y: 1.6, z: 0 }, dir: { x: 0, y: -0.99, z: -0.14 } });
ok(Math.hypot(steep.position.x, steep.position.z) >= 0.4, `垂直低头也不贴脸：水平 ${Math.hypot(steep.position.x, steep.position.z).toFixed(2)}m`);
const up = viewerOffsetPlacement({ eye: { x: 0, y: 1.6, z: 0 }, dir: { x: 0, y: 0.8, z: -0.6 } });
ok(up.position.y < 0.1, '仰视时不把棋盘挂到天花板');
const diag = viewerOffsetPlacement({ eye: { x: 0, y: 1.6, z: 0 }, dir: { x: 0.6, y: -0.5, z: 0.6 } });
ok(Math.abs(diag.yaw - Math.atan2(0 - diag.position.x, 0 - diag.position.z)) < 1e-9, 'yaw 就是「板子指向眼睛」的转角');
ok(Math.abs(diag.yaw) > 2.0, `斜着低头时板子真的转过去了（yaw=${diag.yaw.toFixed(2)} rad，不是 0）`);
const hd = Math.hypot(diag.position.x, diag.position.z);
ok(hd >= 0.42 - 1e-9 && hd <= 1.15 + 1e-9, `斜向落点水平距离 ${hd.toFixed(2)}m 在伸手可及范围内`);

/* ---------- 4. 输入策略 ---------- */
console.log('\n【输入策略】');
eq(inputPlan({ sourceModes: ['tracked-pointer'], handsLive: false }).pinch, false, '手势没真给到 → 不开捏合');
eq(inputPlan({ sourceModes: ['tracked-pointer'], handsLive: false }).ray, true, '手柄射线仍可用');
eq(inputPlan({ sourceModes: [], handsLive: true }).pinch, true, '只有手 → 捏合开');
eq(inputPlan({ sourceModes: ['gaze'], handsLive: false }).gaze, true, 'gaze 源被识别');
eq(inputPlan({ sourceModes: ['transient-pointer'], handsLive: false }).tapTap, true,
  '眼动+捏合（transient-pointer）能走点选换糖——PICO Space Pro 默认交互无手柄也可玩');
eq(inputPlan({ sourceModes: ['transient-pointer'], handsLive: false }).pinch, false,
  '但 transient 不算「拖拽捏合」（没有连续关节流）');
ok(inputPlan({ sourceModes: ['transient-pointer'] }).hint.includes('眼动'), '提示语指明眼手模式', inputPlan({ sourceModes: ['transient-pointer'] }).hint);
ok(inputPlan({ sourceModes: [], handsLive: false }).hint.includes('未发现'), '完全没有输入源时给出明确提示而不是沉默');

/* ---------- 5. 性能档不因爆料加码 ---------- */
console.log('\n【性能档】');
eq(perfPolicy({ params: {} }).particle, 1, '默认保守基线 1.0（不再因 GPU 猜 Space Pro 而 1.5×）');
eq(perfPolicy({ params: {} }).maxLevel, 2, '降档保留两级余量');
eq(perfPolicy({ params: { particles: '1.4' } }).particle, 1.4, '?particles=1.4 显式加密生效');
eq(perfPolicy({ params: { particles: '99' } }).particle, 2, '离谱值夹到 2');
eq(perfPolicy({ params: { particles: '0' } }).particle, 1, '0/负数视为无效，回基线');
eq(perfPolicy({ params: { particles: 'abc' } }).particleExplicit, false, '非数字不当作显式声明');


console.log('\n用户手势判定（Quest 浏览器实测的 requires user activation）');
{
  ok(needsUserActivation("Failed to execute 'requestSession' on 'XRSystem': The requested session requires user activation.") === true, 'Quest 真机那条错误能识别成「要先点一下」');
  ok(needsUserActivation('requestSession: user gesture is required') === true, '另一措辞也识别');
  ok(needsUserActivation('Failed to execute requestSession: already active') === false, '已有会话 ≠ 要手势（否则会被误引导去点按钮）');
  ok(needsUserActivation(null) === false && needsUserActivation(undefined) === false, '空消息不炸');
  ok(sessionErrorHint('activation').includes('点'), '提示文案给出了可执行动作');
}

console.log('\n重定位把手几何 + VR 绝对高度');
{
  const R = handleRect({ grid: 8, cellMeters: 0.15 });
  const outerEdge = ((8 - 1) / 2) * 0.15 + 0.15 / 2;
  ok(R.z0 > outerEdge, `把手起点 ${R.z0.toFixed(3)} > 最外格外沿 ${outerEdge.toFixed(3)} → 不会误触点格子`);
  ok(hitHandle({ x: 0, z: (R.z0 + R.z1) / 2 }, R) === true, '把手正中判定为命中');
  ok(hitHandle({ x: 0, z: outerEdge - 0.02 }, R) === false, '盘内边缘不算把手');
  ok(hitHandle({ x: R.hw + 0.01, z: (R.z0 + R.z1) / 2 }, R) === false, '左右越界不命中（避免横扫误触）');
  ok(hitHandle(null, R) === false && hitHandle({ x: 0, z: 0 }, null) === false, '空输入不炸');
  const zc = handleRect({ grid: 8, cellMeters: 0.15, width: 1.2 });
  ok(zc.hw === 0.6, '宽度可调（自定义把手）');
  const vr = viewerOffsetPlacement({ eye: { x: 0, y: 1.7, z: 0 }, dir: { x: 0, y: -0.9, z: -0.44 }, dist: 0.9, absoluteY: 0.85 });
  ok(Math.abs(vr.position.y - 0.85) < 1e-9, `VR 绝对高度生效（y=${vr.position.y}，不再被压到地面）`);
  ok(vr.position.z < 0, `落在视线前方（z=${vr.position.z.toFixed(2)}）`);
  const noY = viewerOffsetPlacement({ eye: { x: 0, y: 1.7, z: 0 }, dir: { x: 0, y: -0.9, z: -0.44 }, dist: 0.9 });
  ok(noY.position.y < 0.1, `不传 absoluteY 时仍贴地（y=${noY.position.y.toFixed(3)}）——MR 行为未变`);
}

console.log(`\n断言 ${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
