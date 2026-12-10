// 手势逻辑层单测：用合成关节数据验证捏合判定、抖动鲁棒性与拖动换糖意图。
// 用法：node scripts/verify-candy-hand.mjs
import {
  pinchStrength, handScale, palmCenter, aimRay, rayToCell, dragSwap, PinchTracker, createHandController,
  pinchPoint, pointToCell,
} from '../webxr/candy-hand.js';

const fails = [];
const ok = (name, cond, extra = '') => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); if (!cond) fails.push(name); };

/**
 * 造一只右手：掌心在原点附近，手指朝 +Z 伸出。
 * gap = 拇指尖与食指尖的间距（米），用来模拟捏合程度。
 * 典型成人掌长（手腕→中指根）约 0.09m。
 */
function hand({ gap = 0.05, palm = 0.09, offset = { x: 0, y: 0, z: 0 } } = {}) {
  const j = {
    wrist: { x: 0, y: 0, z: -palm },
    'middle-finger-metacarpal': { x: 0, y: 0, z: 0 },
    'index-finger-metacarpal': { x: 0.018, y: 0, z: -0.005 },
    'ring-finger-metacarpal': { x: -0.018, y: 0, z: -0.005 },
    'pinky-finger-metacarpal': { x: -0.034, y: 0, z: -0.004 },
    'thumb-metacarpal': { x: 0.03, y: 0, z: -0.01 },
    'index-finger-phalanx-proximal': { x: 0.02, y: 0, z: 0.04 },
    'index-finger-phalanx-distal': { x: 0.02, y: 0, z: 0.07 },
    'middle-finger-tip': { x: 0, y: 0, z: 0.1 },
    'ring-finger-phalanx-proximal': { x: -0.02, y: 0, z: 0.04 },
    'pinky-finger-phalanx-proximal': { x: -0.036, y: 0, z: 0.035 },
  };
  const half = gap / 2;
  j['index-finger-tip'] = { x: 0.02 + half, y: 0, z: 0.09 };
  j['thumb-phalanx-proximal'] = { x: 0.04, y: 0, z: 0.02 };
  j['thumb-phalanx-distal'] = { x: 0.03, y: 0, z: 0.06 };
  j['thumb-tip'] = { x: 0.02 - half, y: 0, z: 0.09 };
  for (const k of Object.keys(j)) j[k] = { x: j[k].x + offset.x, y: j[k].y + offset.y, z: j[k].z + offset.z };
  return j;
}

// 1) 手掌尺度：与合成参数一致（±5%）
{
  const hs = handScale(hand({ palm: 0.09 }));
  ok('handScale 还原掌长', Math.abs(hs - 0.09) < 0.005, `=${hs.toFixed(4)}`);
}

// 2) 捏合强度随间距单调上升，且按掌长归一（大手不因绝对距离更大而更难捏合）
{
  const open = pinchStrength(hand({ gap: 0.12 }));
  const mid = pinchStrength(hand({ gap: 0.018 }));
  const shut = pinchStrength(hand({ gap: 0.002 }));
  ok('张开→0', open === 0, `=${open}`);
  ok('半捏 0<s<1', mid > 0 && mid < 1, `=${mid.toFixed(3)}`);  // 0.018/0.09=0.20，落在 0.10~0.28 之间
  ok('捏满→1', shut === 1, `=${shut}`);
  const small = pinchStrength(hand({ gap: 0.002, palm: 0.07 }));
  const big = pinchStrength(hand({ gap: 0.002, palm: 0.11 }));
  ok('大小手都判为捏上', small === 1 && big === 1, `small=${small} big=${big}`);
}

// 3) 关节噪声（±3mm 随机抖动）不应翻转判定
{
  let flips = 0;
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed / 0x7fffffff - 0.5) * 0.006; };
  for (let i = 0; i < 200; i++) {
    const j = hand({ gap: 0.004 });
    for (const k of Object.keys(j)) { const p = j[k]; p.x += rnd(); p.y += rnd(); p.z += rnd(); }
    if (pinchStrength(j) < 0.62) flips++;
  }
  ok('捏合态噪声不翻转（200 次）', flips === 0, `翻转 ${flips} 次`);
}

// 4) 迟滞状态机：单帧毛刺不误触发；连续帧才 enter/release
{
  let enters = 0, releases = 0;
  const t = new PinchTracker({ onEnter: () => enters++, onRelease: () => releases++, confirmFrames: 2 });
  t.update(0.9, true); t.update(0.2, true); t.update(0.9, true); // 一帧高、一帧掉、再一帧高
  ok('毛刺不触发 enter', enters === 0, `enters=${enters}`);
  t.update(0.95, true);
  ok('连续两帧才 enter', enters === 1, `enters=${enters}`);
  t.update(0.1, true);
  ok('单帧松手不 release', releases === 0, `releases=${releases}`);
  t.update(0.05, true);
  ok('连续两帧才 release', releases === 1, `releases=${releases}`);
}

// 5) 丢追踪必须释放（否则会卡在「一直捏着」）
{
  let rel = 0;
  const t = new PinchTracker({ onEnter: () => {}, onRelease: () => rel++, confirmFrames: 1 });
  t.update(0.9, true);
  t.update(0.9, false);
  ok('手丢失 → 触发 release(lost)', rel === 1, `rel=${rel}`);
}

// 6) 射线→格坐标：正下方打中心格，偏移一格打到邻格，越界返回 null
{
  const board = { x: 0, y: 0, z: 0 }, grid = 8, cell = 0.15;
  const down = (x, z) => ({ origin: { x, y: 0.4, z }, direction: { x: 0, y: -1, z: 0 } });
  ok('中心命中 (3,3) 或 (4,4)', (() => { const c = rayToCell(down(-0.075, -0.075), board, grid, cell); return c && c.r === 3 && c.c === 3; })());
  ok('右移一格 → (3,4)', (() => { const c = rayToCell(down(0.075, -0.075), board, grid, cell); return c && c.r === 3 && c.c === 4; })());
  ok('越界返回 null', rayToCell(down(1.4, 1.4), board, grid, cell) === null);
  ok('射线朝上返回 null', rayToCell({ origin: { x: 0, y: 0.4, z: 0 }, direction: { x: 0, y: 1, z: 0 } }, board, grid, cell) === null);
}

// 7) 拖动换糖：相邻可换，斜向 / 远距离 / 原地取消
{
  ok('相邻 → 交换', !!dragSwap({ r: 2, c: 3 }, { r: 2, c: 4 }));
  ok('斜向 → 不换', dragSwap({ r: 2, c: 3 }, { r: 3, c: 4 }) === null);
  ok('跨两格 → 不换', dragSwap({ r: 2, c: 3 }, { r: 2, c: 5 }) === null);
  ok('原地 → 不换', dragSwap({ r: 2, c: 3 }, { r: 2, c: 3 }) === null);
}

// 8) 捏合点投影：高度窗口、越界
{
  const board = { x: 0, y: 0, z: 0 };
  ok('捏合点 = 拇食指尖中点', (() => { const pp = pinchPoint(hand({ gap: 0.04 })); return Math.abs(pp.y) < 1e-9; })());
  ok('桌面上方 5cm 命中', !!pointToCell({ x: -0.075, y: 0.05, z: -0.075 }, board, 8, 0.15));
  ok('抬高 30cm 视为没碰到', pointToCell({ x: -0.075, y: 0.30, z: -0.075 }, board, 8, 0.15) === null);
  ok('穿到板下 5cm 仍算（容差）', !!pointToCell({ x: -0.075, y: -0.05, z: -0.075 }, board, 8, 0.15));
  ok('棋盘外 → null', pointToCell({ x: 0.9, y: 0.05, z: -0.075 }, board, 8, 0.15) === null);  // 8×0.15 半宽 0.6
}

// 9) 端到端控制器：捏住 A → 拖到相邻 B → 松手，产出 swap 意图
{
  // 让捏合点落在指定世界坐标：合成手的捏合点基准 (0.02, 0, 0.09)
  const atCell = (r, c, gap = 0.004) => hand({
    gap,
    offset: { x: (c - 3.5) * 0.15 - 0.02, y: 0.05, z: (r - 3.5) * 0.15 - 0.09 },
  });
  const hc = createHandController({ grid: 8, cellMeters: 0.15 });
  const ev = [];
  // 松手需要连续 CONFIRM_FRAMES=2 帧低于迟滞阈值，所以末尾给两帧张开
  for (const j of [atCell(2, 2), atCell(2, 2), atCell(2, 3), atCell(2, 3), atCell(2, 3, 0.14), atCell(2, 3, 0.14)]) ev.push(...hc.update(j));
  const grab = ev.find((e) => e.type === 'grab');
  const rel = ev.find((e) => e.type === 'release');
  ok('grab 命中 (2,2)', !!grab && grab.cell && grab.cell.r === 2 && grab.cell.c === 2, JSON.stringify(grab && grab.cell));
  ok('拖到邻格松手 → swap', !!rel && !!rel.swap && rel.swap.a.c === 2 && rel.swap.b.c === 3, JSON.stringify(rel && rel.swap));
}

// 10) 原地松手（只抖一格都没移动）→ 不交换
{
  const at = (gap) => hand({ gap, offset: { x: (2 - 3.5) * 0.15 - 0.02, y: 0.05, z: (3 - 3.5) * 0.15 - 0.09 } });
  const hc = createHandController({ grid: 8, cellMeters: 0.15 });
  const ev = [...hc.update(at(0.004)), ...hc.update(at(0.004)), ...hc.update(at(0.004)), ...hc.update(at(0.14)), ...hc.update(at(0.14))];
  const rel = ev.find((e) => e.type === 'release');
  ok('原地松手不交换', !!rel && rel.swap === null, JSON.stringify(rel));
}

// 11) 丢追踪 → release(lost) 且不产出 swap（防止手消失时乱换）
{
  const at = (gap) => hand({ gap, offset: { x: (1 - 3.5) * 0.15 - 0.02, y: 0.05, z: (1 - 3.5) * 0.15 - 0.09 } });
  const hc = createHandController({ grid: 8, cellMeters: 0.15 });
  hc.update(at(0.004)); hc.update(at(0.004));
  const ev = hc.update(null);
  const rel = ev.find((e) => e.type === 'release');
  ok('丢追踪 release 标记 lost 且不换', !!rel && rel.lost === true && rel.swap === null, JSON.stringify(rel));
}

// 12) 控制器复位后不残留抓取状态
{
  const at = (gap) => hand({ gap, offset: { x: (3 - 3.5) * 0.15 - 0.02, y: 0.05, z: (3 - 3.5) * 0.15 - 0.09 } });
  const hc = createHandController({ grid: 8, cellMeters: 0.15 });
  hc.update(at(0.004)); hc.update(at(0.004));
  hc.reset();
  ok('reset 后 pinching=false', hc.pinching === false);
}

// 13) 关节残缺 / 关键指尖缺失时不得误触发（半途丢追踪的真实形态）
{
  const at = (gap) => hand({ gap, offset: { x: (5 - 3.5) * 0.15 - 0.02, y: 0.05, z: (5 - 3.5) * 0.15 - 0.09 } });
  const noThumb = at(0.004); delete noThumb['thumb-tip'];
  ok('缺拇指尖 → 强度 0', pinchStrength(noThumb) === 0);
  ok('缺拇指尖 → 无捏合点', pinchPoint(noThumb) === null);
  const noWrist = at(0.004); delete noWrist.wrist;
  ok('缺手腕 → 掌长 0（判为不可用）', handScale(noWrist) === 0);
  const hc = createHandController({ grid: 8, cellMeters: 0.15 });
  const ev = [...hc.update(noThumb), ...hc.update(noThumb), ...hc.update(noThumb)];
  ok('残缺关节不产出 grab', !ev.some((e) => e.type === 'grab'), JSON.stringify(ev.map(e => e.type)));
}

if (fails.length) { console.error('\nFAILURES: ' + fails.join('; ')); process.exit(1); }
console.log('\nALL PASS');
