/* 多头显兼容层（纯逻辑，无 three / 无 DOM，可 Node 单测：scripts/verify-candy-device.mjs）
 *
 * 为什么这么切：Quest 与 PICO 的浏览器 WebXR 支持面不一致，而且**同一个厂商不同系统版本也不一样**——
 * 公开资料里 PICO 4 Ultra 的 hand-tracking 2025 年实测「浏览器不给」，2026 年文档又写「给」；
 * hit-test / anchors 官方只文档化到 PICO OS 6。PICO Space Pro 更是连发布时间与规格都没官宣。
 * 所以这里的原则是：
 *   1) 机型名只用来「贴标签 + 选 adb 包名」，任何功能开关都不得依赖 UA；
 *   2) 会话特性走降级梯（ladder），谈得下来就用，谈不下来照样进得去；
 *   3) 放置与输入必须有 hit-test / 手部都缺失时的兜底路径，否则 MR 里就是黑屏。
 */

/* ---------------- 平台识别（仅用于标签与 adb 包名） ---------------- */

export const BROWSER_PACKAGES = [
  { family: 'quest', pkg: 'com.oculus.browser', label: 'Meta Quest Browser' },
  { family: 'quest', pkg: 'com.oculus.vrshell', label: 'Quest System Shell' },
  { family: 'pico', pkg: 'com.pvr.browser', label: 'PICO Browser' },
  { family: 'pico', pkg: 'com.pvr.vrshell', label: 'PICO Launcher' },
  { family: 'wolvic', pkg: 'org.mozilla.tv.firefox', label: 'Wolvic' },
  { family: 'android-xr', pkg: 'com.android.chrome', label: 'Chrome (Android XR)' },
];

export function detectPlatform({ ua = '', gpu = '' } = {}) {
  const s = `${ua} ${gpu}`;
  // PICO 放前面：部分 PICO 浏览器 UA 里也带 "Quest" 无关的通用 Android 字段
  if (/PICO|Pico_Neo|pvr|com\.pvr/i.test(ua) || /Adreno 740.*PICO/i.test(s)) return fam('pico');
  if (/Quest|OculusBrowser|oculus/i.test(ua)) return fam('quest');
  if (/Firefox.*TV|Wolvic/i.test(ua)) return fam('wolvic');
  if (/Apple.*Vision ?OS|visionOS/i.test(ua)) return fam('apple');
  // 注意不要把手机型号（SM-S9380 之类）当成 Android XR 头显
  if (/Galaxy ?XR|Android XR|Zephyr|Moohan/i.test(s)) return fam('android-xr');
  if (/Android/i.test(ua)) return fam('android');
  return fam('desktop');
}
const fam = (family) => ({ family, xrHeadset: ['quest', 'pico', 'wolvic', 'android-xr'].includes(family) });

/** 把机型标签映射到 adb 上该拉起的浏览器包名；未知机型返回候选表让调用方按已装列表挑 */
export function browserCandidates(family) {
  const exact = BROWSER_PACKAGES.filter((b) => b.family === family).map((b) => b.pkg);
  return [...exact, 'com.android.chrome'];
}
export function pickBrowser(family, installed = []) {
  for (const pkg of browserCandidates(family)) if (installed.includes(pkg)) return pkg;
  const any = BROWSER_PACKAGES.find((b) => installed.includes(b.pkg));
  return any ? any.pkg : null;
}

/* ---------------- 会话特性降级梯 ---------------- */

/**
 * mode: 'ar' | 'vr'
 * 返回从「特性最全」到「裸会话」的候选 init 列表。逐步 try，第一个成功即用——
 * 这样 PICO 这种「给了 AR 但不给 hit-test」的运行时也能进去，而不是整场失败。
 */
export function sessionLadder(mode, { domOverlayRoot = null, extraOptional = [] } = {}) {
  const hasDom = !!(domOverlayRoot && typeof domOverlayRoot === 'object');
  if (mode === 'ar') {
    const step = (req, opt, dom) => {
      const init = { requiredFeatures: req, optionalFeatures: [...new Set([...opt, ...extraOptional])] };
      if (dom && hasDom) { init.domOverlay = { root: domOverlayRoot }; if (!init.optionalFeatures.includes('dom-overlay')) init.optionalFeatures.push('dom-overlay'); }
      return init;
    };
    return [
      step(['local-floor'], ['hit-test', 'anchors', 'plane-detection', 'hand-tracking', 'light-estimation'], true),
      step(['local-floor'], ['hit-test', 'hand-tracking'], true),
      step(['local-floor'], ['hand-tracking']),
      step(['local-floor'], []),
      step([], ['local-floor', 'local']),          // 连 floor 都没有（无身高估计的老设备）
    ];
  }
  return [
    { requiredFeatures: ['local-floor'], optionalFeatures: ['hand-tracking', 'bounded-floor', 'anchors', ...extraOptional] },
    { requiredFeatures: ['local-floor'], optionalFeatures: ['hand-tracking', ...extraOptional] },
    { optionalFeatures: ['local-floor', 'hand-tracking', ...extraOptional] },
    { optionalFeatures: [...extraOptional] },
  ];
}

/** 裸会话时该用哪个参考空间：required 梯降级后 floor 未必有 */
export function referenceSpaceFor(session) {
  const g = grantedFeatures(session);
  if (!g || g.has('local-floor') || g.has('bounded-floor')) return 'local-floor';
  return 'local';
}

/** Chromium 会暴露 session.enabledFeatures；没有就当「未知」，功能判定退回到 API 存在性探测 */
export function grantedFeatures(session) {
  const list = session && session.enabledFeatures;
  if (!Array.isArray(list)) return null;
  return new Set(list);
}

export function featureProbe(session, name) {
  const g = grantedFeatures(session);
  if (g) return g.has(name);
  return null;               // 未知，不判 false——交给运行时探测
}

/* ---------------- 放置策略（hit-test 缺失时必须有兜底） ---------------- */

/**
 * 优先级：hit-test（桌面吸附，主场景）→ plane-detection → 视线前方投影到地面。
 * 关键：autoPlace。没有 hit-test 时**必须自动放置**，否则页面停在「棋盘已隐藏、等待点击」的死状态，
 * 这正是老代码在 PICO 上的表现——requestHitTestSource 抛错后整块逻辑不执行。
 */
export function placementPlan({ hitTest = null, planeDetection = null, canRequestHitTestSource = false } = {}) {
  const hitOk = hitTest === true || (hitTest === null && canRequestHitTestSource);
  if (hitOk) return { method: 'hit-test', needsReticle: true, autoPlace: false };
  if (planeDetection === true) return { method: 'plane', needsReticle: true, autoPlace: true };
  return { method: 'viewer-offset', needsReticle: false, autoPlace: true };
}

/**
 * 没有 hit-test 时，把棋盘摆在「视线前方、贴地」的位置并转向面对用户。
 * 纯数学（{x,y,z} 进出），便于 Node 断言；three 的 Vector3 由调用方转换。
 */
export function viewerOffsetPlacement({
  eye, dir, floorY = 0,
  dist = 0.62, minDist = 0.42, maxDist = 1.15, boardY = 0.01,
} = {}) {
  const e = v3(eye), d = v3(dir);
  const hl = Math.hypot(d.x, d.z);
  let pos;
  if (d.y < -0.05) {
    // 向下看：射线打到地面平面
    const t = (floorY - e.y) / d.y;
    pos = { x: e.x + d.x * t, y: floorY + boardY, z: e.z + d.z * t };
  } else {
    // 平视或仰视：水平向前推，高度仍落在桌面/地面，否则糖会飘在天花板
    const ux = hl > 1e-6 ? d.x / hl : 0, uz = hl > 1e-6 ? d.z / hl : -1;
    pos = { x: e.x + ux * dist, y: floorY + boardY, z: e.z + uz * dist };
  }
  // 水平距离才是「够不够得着」的真实尺度：射线距离在近垂直低头时会把落点压到脚下，
  // 所以按水平分量再夹一次（而不是夹射线长度）。
  const ox = pos.x - e.x, oz = pos.z - e.z;
  const hd = Math.hypot(ox, oz);
  if (hd > 1e-6) {
    const k = clamp(hd, minDist, maxDist) / hd;
    pos = { x: e.x + ox * k, y: floorY + boardY, z: e.z + oz * k };
  } else {
    pos = { x: e.x, y: floorY + boardY, z: e.z - dist };
  }
  const yaw = Math.atan2(e.x - pos.x, e.z - pos.z);   // 板面朝用户
  return { position: pos, yaw };
}

/* ---------------- 输入策略 ---------------- */

/**
 * sources: session.inputSources 的 profiles 简写，['tracked-pointer','gaze','screen',...]
 * handsLive: 运行时是否真的给到了关节（candy-hand 实测，不是 UA 猜的）
 */
export function inputPlan({ sourceModes = [], handsLive = false } = {}) {
  const hasRay = sourceModes.includes('tracked-pointer') || sourceModes.includes('screen');
  // transient-pointer = 「看一眼 + 捏一下」产生的短命输入源（visionOS 与 PICO OS 6 的默认眼手交互都是它）。
  // 它只在捏合的一瞬间出现，所以 session.inputSources 常常列不到，但 select 事件会带上 targetRaySpace，
  // 因此点选换糖这条路径天然可用——不需要手柄，也不需要 hand-tracking 谈判成功。
  const transient = sourceModes.includes('transient-pointer') || sourceModes.includes('gaze');
  return {
    pinch: !!handsLive,                    // 只有真拿到关节才认为「拖拽捏合」可用
    ray: !!handsLive || hasRay || transient,
    controller: sourceModes.includes('tracked-pointer'),
    gaze: transient,
    tapTap: transient || hasRay || !!handsLive,   // 点两格交换：最普适的一条路
    hint: handsLive ? '捏合拖拽 + 射线'
      : hasRay ? '射线点选（手势未生效）'
      : transient ? '眼动+捏合点选（无手柄也可玩）'
      : '暂未发现可用输入源',
  };
}

/* ---------------- 性能档（不允许靠爆料加码） ---------------- */

/**
 * 原代码用 /Adreno 840|SM8850/ 匹配到就 1.5× 粒子、并把降档上限压到 L1。
 * Space Pro 的芯片与发布时间都未官宣，等于拿未证实的规格赌真机帧率——这里改成：
 * 默认一律保守基线，谁想在已到手的高配机上加密，用 ?particles=1.4 显式声明（自己肉眼验收）。
 */
export function perfPolicy({ params = {} } = {}) {
  const raw = Number(params.particles);
  const particle = Number.isFinite(raw) && raw > 0 ? clamp(raw, 0.25, 2) : 1;
  const ff = Number(params.ffr);
  return {
    particle,
    particleExplicit: Number.isFinite(raw) && raw > 0,
    maxLevel: 2,
    foveationBias: Number.isFinite(ff) ? 0 : 0,   // 保留位：foveation 由页面自己按档位算
    note: particle !== 1 ? `粒子密度由 ?particles 显式设为 ${particle}` : '保守基线（不因机型猜测加码）',
  };
}

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
function v3(p) {
  if (Array.isArray(p)) return { x: p[0] || 0, y: p[1] || 0, z: p[2] || 0 };
  const q = p || {};
  return { x: q.x || 0, y: q.y || 0, z: q.z || 0 };
}
