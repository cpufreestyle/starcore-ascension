/* 手势 tracking 纯逻辑层（无 three / 无 DOM，可在 Node 直接单测）
 *
 * WebXR 的 XRHand 只给关节坐标（规范 25 个，页面取 21 个），「捏合」要自己从关节距离推出来。
 * 这里把所有判定做成纯函数：喂进关节坐标，吐 Out 意图（选中 / 拖动 / 释放）。
 * 接线层（candy.html）只负责每帧把 frame.getJointPose() 的结果搬进来。
 *
 * 关键设计（都是真机上会翻车的点）：
 *  1. 捏合阈值按「手掌尺寸」归一化——同一套绝对距离对大手/小手、远近不同完全不可用。
 *  2. 迟滞 + 连续帧确认：关节数据每帧都有毫米级抖动，单帧过阈值会疯狂误触发。
 *  3. 射线起点用「掌心」而不是手腕，方向用手腕→中指根，比指尖连线稳。
 *  4. 拖动换糖要求「捏住的那颗」与「释放落点」相邻，否则视为取消（不回弹错格）。
 */

export const HAND_JOINTS = [
  'wrist',
  'thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip',
  'index-finger-metacarpal', 'index-finger-phalanx-proximal', 'index-finger-phalanx-distal', 'index-finger-tip',
  'middle-finger-metacarpal', 'middle-finger-phalanx-proximal', 'middle-finger-phalanx-distal', 'middle-finger-tip',
  'ring-finger-metacarpal', 'ring-finger-phalanx-proximal', 'ring-finger-phalanx-distal', 'ring-finger-tip',
  'pinky-finger-metacarpal', 'pinky-finger-phalanx-proximal', 'pinky-finger-phalanx-distal', 'pinky-finger-tip',
];

const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const len = (v) => Math.hypot(v.x, v.y, v.z);
const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const scale = (v, s) => ({ x: v.x * s, y: v.y * s, z: v.z * s });
const norm = (v) => { const l = len(v) || 1; return scale(v, 1 / l); };

/** 手掌尺度基准：手腕 → 中指根的距离（米）。用它归一化所有阈值。 */
export function handScale(joints) {
  const w = joints.wrist, m = joints['middle-finger-metacarpal'];
  if (!w || !m) return 0;
  return len(sub(m, w));
}

/** 掌心位置（四指根 + 手腕取均值）——射线起点，比手腕贴手。 */
export function palmCenter(joints) {
  const pts = [joints.wrist, joints['index-finger-metacarpal'], joints['middle-finger-metacarpal'], joints['ring-finger-metacarpal'], joints['pinky-finger-metacarpal']].filter(Boolean);
  if (pts.length < 3) return null;
  const s = pts.reduce((a, p) => add(a, p), { x: 0, y: 0, z: 0 });
  return scale(s, 1 / pts.length);
}

/**
 * 捏合强度 0..1（1 = 完全捏上）。
 * 依据：拇指尖 ↔ 食指尖距离，按手掌尺度归一。
 * pinchIn 在 0.28 掌长以下开始收紧，0.10 掌长以下算捏上（数值参照 Meta 手型典型掌宽 ~0.09m 折算）。
 */
export function pinchStrength(joints) {
  const t = joints['thumb-tip'], i = joints['index-finger-tip'];
  const hs = handScale(joints);
  if (!t || !i || hs <= 0) return 0;
  const gap = len(sub(t, i)) / hs;
  const IN = 0.28, OUT = 0.10;
  if (gap >= IN) return 0;
  return Math.min(1, (IN - gap) / (IN - OUT));
}

/** 指向射线：掌心为原点，方向 = 掌心 → 中指根再延伸到中指外侧（食中指之间更贴近「指尖指向」）*/
export function aimRay(joints) {
  const palm = palmCenter(joints);
  const mc = joints['middle-finger-metacarpal'];
  const tip = joints['middle-finger-tip'];
  if (!palm || !mc || !tip) return null;
  const dir = norm(sub(add(tip, joints['index-finger-tip'] || tip), scale(palm, 2)));
  if (!dir.x && !dir.y && !dir.z) return null;
  return { origin: palm, direction: dir };
}

/**
 * 捏合状态机：把每帧的 strength 变成 enter / hold / release 事件。
 * 迟滞：捏上阈值 0.62、松开阈值 0.34；且需连续 CONFIRM_FRAMES 帧才认定，防抖。
 */
export class PinchTracker {
  constructor({ onEnter, onHold, onRelease, confirmFrames = 2 } = {}) {
    this.onEnter = onEnter; this.onHold = onHold; this.onRelease = onRelease;
    this.CONFIRM = confirmFrames;
    this.reset();
  }
  reset() { this.pinchOn = false; this.inFrames = 0; this.outFrames = 0; }
  /** @param active 这只手当前是否被追踪到（丢追踪时必须走 onRelease，否则会卡住「一直捏着」） */
  update(strength, active = true, joints = null) {
    if (!active) {
      if (this.pinchOn) { this.pinchOn = false; this.inFrames = 0; this.outFrames = 0; this.onRelease && this.onRelease({ lost: true }); }
      return;
    }
    if (!this.pinchOn) {
      if (strength > 0.62) {
        if (++this.inFrames >= this.CONFIRM) { this.pinchOn = true; this.inFrames = 0; this.outFrames = 0; this.onEnter && this.onEnter(joints); }
      } else this.inFrames = 0;
    } else {
      if (strength < 0.34) {
        if (++this.outFrames >= this.CONFIRM) { this.pinchOn = false; this.inFrames = 0; this.outFrames = 0; this.onRelease && this.onRelease({}); }
      } else { this.outFrames = 0; this.onHold && this.onHold(joints); }
    }
  }
}

/** 捏合点：拇指尖与食指尖的中点——「手要去抓的那一点」 */
export function pinchPoint(joints) {
  const t = joints['thumb-tip'], i = joints['index-finger-tip'];
  if (!t || !i) return null;
  return scale(add(t, i), 0.5);
}

/** 直触投影的分类结果：区分「够不着」与「这里就是没格子」——
   这两者在兜底策略上必须不同，见 pickCellWithRay。 */
export function pointProbe(pt, board, grid, cellMeters, maxPickHeight = 0.18) {
  if (!pt) return { cell: null, why: 'invalid' };
  const dy = pt.y - board.y;
  if (dy < -maxPickHeight || dy > maxPickHeight) return { cell: null, why: 'high' };   // 手抬太高 → 该用指向射线
  const half = (grid - 1) / 2;
  const hx = pt.x - board.x, hz = pt.z - board.z;
  const c = Math.round(hx / cellMeters + half), r = Math.round(hz / cellMeters + half);
  if (r < 0 || c < 0 || r >= grid || c >= grid) return { cell: null, why: 'outside' };
  if (Math.abs(hx - (c - half) * cellMeters) > cellMeters * 0.62) return { cell: null, why: 'outside' };
  if (Math.abs(hz - (r - half) * cellMeters) > cellMeters * 0.62) return { cell: null, why: 'outside' };
  return { cell: { r, c }, why: 'ok' };
}

/**
 * 选格：捏合点直触优先；**只有「手抬太高、够不着」时才退回掌心射线**。
 * 旧写法是 `pointToCell(...) || rayToCell(...)`，把「这里没格子」也当成失败去兜底——
 * 于是手平放在板边想抓棋盘时，掌心的射线会替用户选中一颗它根本没碰的糖，
 * 结果棋盘永远抓不住（真机上表现为「一捏就换了别的糖」）。
 */
export function pickCellWithRay(joints, board, grid, cellMeters, opts = {}) {
  const direct = pointProbe(pinchPoint(joints), board, grid, cellMeters, opts.maxPickHeight);
  if (direct.why === 'ok') return direct.cell;
  if (direct.why !== 'high') return null;               // 够得着但没格子 → 就是不落在糖上
  return rayToCell(aimRay(joints), board, grid, cellMeters);
}

/** 把一点投影到棋盘面，得到格坐标。高度超出抓取窗口（手抬太高）算没碰到。 */
export function pointToCell(pt, board, grid, cellMeters, maxPickHeight = 0.18) {
  if (!pt) return null;
  const dy = pt.y - board.y;
  if (dy < -maxPickHeight || dy > maxPickHeight) return null;
  const half = (grid - 1) / 2;
  const hx = pt.x - board.x, hz = pt.z - board.z;
  const c = Math.round(hx / cellMeters + half);
  const r = Math.round(hz / cellMeters + half);
  if (r < 0 || c < 0 || r >= grid || c >= grid) return null;
  if (Math.abs(hx - (c - half) * cellMeters) > cellMeters * 0.62) return null;
  if (Math.abs(hz - (r - half) * cellMeters) > cellMeters * 0.62) return null;
  return { r, c };
}

/** 射线打水平棋盘面（远指模式用）：返回格坐标，越界 null */
export function rayToCell(ray, board, grid, cellMeters) {
  if (!ray) return null;
  const { origin, direction } = ray;
  if (Math.abs(direction.y) < 1e-6) return null;
  const t = (board.y - origin.y) / direction.y;
  if (t <= 0) return null;
  const hx = origin.x + direction.x * t - board.x;
  const hz = origin.z + direction.z * t - board.z;
  const half = (grid - 1) / 2;
  const c = Math.round(hx / cellMeters + half);
  const r = Math.round(hz / cellMeters + half);
  if (r < 0 || c < 0 || r >= grid || c >= grid) return null;
  // 只接受落在格子内的命中（指尖越界一点点仍算，超过 0.62 格算没指到，避免边缘乱跳）
  if (Math.abs(hx - (c - half) * cellMeters) > cellMeters * 0.62) return null;
  if (Math.abs(hz - (r - half) * cellMeters) > cellMeters * 0.62) return null;
  return { r, c };
}

/** 拖动换糖：捏住起点格，移到相邻格后释放 → 交换；非相邻/原地 → 取消 */
export function dragSwap(from, to) {
  if (!from || !to) return null;
  const d = Math.abs(from.r - to.r) + Math.abs(from.c - to.c);
  return d === 1 ? { a: from, b: to } : null;
}

/**
 * 每帧的手势控制器（纯状态，不碰渲染）。
 * 用法：hand.update(jointsOrNull) → 返回该帧意图（可能多条）。
 */
export function createHandController({ grid = 8, cellMeters = 0.15, onCursor } = {}) {
  const out = [];
  let grabbed = null;          // {cell, from}
  const board = { x: 0, y: 0, z: 0 };
  // 主路径：捏合点直触投影（桌面 MR 最自然）；手抬太高时退回指向射线
  const cellOf = (j) => pickCellWithRay(j, board, grid, cellMeters);
  /* 捏合点在棋盘面上的局部坐标（可能落在网格外）。页面用它判「压在重定位把手上」——
     没有这个字段，手就永远只能换糖、没法搬棋盘。 */
  const localOf = (j) => { const p = pinchPoint(j); return p ? { x: p.x - board.x, z: p.z - board.z } : null; };
  const tracker = new PinchTracker({
    onEnter: (j) => {
      const cell = cellOf(j);
      grabbed = { cell, from: cell };
      out.push({ type: 'grab', cell, local: localOf(j) });
    },
    onHold: (j) => {
      const cell = cellOf(j);
      if (onCursor) onCursor(cell);
      out.push({ type: 'hold', cell, local: localOf(j) });
    },
    onRelease: ({ lost }) => {
      const last = grabbed && grabbed.cell;
      const swap = !lost ? dragSwap(grabbed && grabbed.from, last) : null;
      grabbed = null;
      out.push({ type: 'release', lost: !!lost, swap });
    },
  });
  return {
    update(joints) {
      out.length = 0;
      if (joints) {
        tracker.update(pinchStrength(joints), true, joints);
        if (grabbed) grabbed.cell = cellOf(joints) || grabbed.cell;
      } else tracker.update(0, false);
      return out.slice();
    },
    get pinching() { return tracker.pinchOn; },
    reset() { tracker.reset(); grabbed = null; out.length = 0; },
  };
}
