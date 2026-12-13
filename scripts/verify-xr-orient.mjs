#!/usr/bin/env node
/* xr-orient 单测：纯逻辑，Node 直接跑。
   重点不是「有没有算子」，而是把真机上翻过车的场景钉住：
     · 朝下指着桌面时转手腕（旧实现退化 → 完全转不动）
     · 抬起/侧倾手掌（旧实现被水平投影抹掉 → z 轴/俯仰压根没有）
   四元数运算额外和仓库自带的 three.js 参考实现对拍，防自己把乘法顺序/共轭写反。
   用法：node scripts/verify-xr-orient.mjs
*/
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  Q_IDENTITY, qmul, qinv, qnorm, qrot, qfromAxisAngle, qfromBasis, qangleDeg, qpow,
  handFrame, createOrientGrab, createMoveGrab, clampTilt, eulerOf, poseReport, vnorm,
} from '../webxr/xr-orient.js';

let pass = 0, fail = 0;
const ok = (c, m) => { c ? (pass++, console.log('  ✔ ' + m)) : (fail++, console.log('  ✘ ' + m)); };
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

console.log('[1] 四元数基础');
ok(qangleDeg(qmul(qinv(qfromAxisAngle([0, 1, 0], 0.7)), qfromAxisAngle([0, 1, 0], 0.7)), Q_IDENTITY) < 1e-6, 'qinv(q)·q = 单位');
const r90 = qfromAxisAngle([0, 0, 1], Math.PI / 2);
const v = qrot(r90, [1, 0, 0]);
ok(near(v[0], 0, 1e-9) && near(v[1], 1, 1e-9), '绕 Z 转 90°：(1,0,0)→(0,1,0)');
ok(near(qangleDeg(Q_IDENTITY, r90), 90, 1e-6), 'qangleDeg 读出 90°');
ok(qnorm([0, 0, 0, 0]) && qnorm([0, 0, 0, 0])[3] === 1, '零四元数退化为单位而不 NaN');

console.log('\n[2] 与 three.js 参考实现对拍');
try {
  const threeUrl = pathToFileURL(path.resolve('webxr/vendor/three/build/three.module.js')).href;
  const THREE = await import(threeUrl);
  let worst = 0, cases = 0;
  const rnd = (seed) => { let s = seed; return () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648 - 0.5; };
  const R = rnd(7);
  for (let i = 0; i < 300; i++) {
    const a = qnorm([R(), R(), R(), R() + 0.4]), b = qnorm([R(), R(), R(), R() + 0.4]);
    const qa = new THREE.Quaternion(a[0], a[1], a[2], a[3]);
    const qb = new THREE.Quaternion(b[0], b[1], b[2], b[3]);
    const ref = qa.clone().multiply(qb);
    const mine = qmul(a, b);
    // 只看旋转效果是否一致（共轭 -q 与 q 表示同一旋转，用向量比对规避符号歧义）
    const t = [1, 0.3, -0.7];
    const p1 = qrot(mine, t);
    const tv = new THREE.Vector3(...t).applyQuaternion(ref);
    worst = Math.max(worst, Math.hypot(p1[0] - tv.x, p1[1] - tv.y, p1[2] - tv.z));
    cases++;
  }
  ok(worst < 1e-6, `300 组随机四元数乘法与 three 一致（最大偏差 ${worst.toExponential(2)}）`);

  // qfromBasis 也对拍：随机正交基
  let wb = 0;
  for (let i = 0; i < 120; i++) {
    const ax = vnorm([R(), R(), R() + 0.2]);
    let b1 = vnorm([R(), R() + 0.3, R()]);
    const dot = ax[0] * b1[0] + ax[1] * b1[1] + ax[2] * b1[2];
    b1 = vnorm([b1[0] - dot * ax[0], b1[1] - dot * ax[1], b1[2] - dot * ax[2]]);
    const c1 = vnorm([
      ax[1] * b1[2] - ax[2] * b1[1], ax[2] * b1[0] - ax[0] * b1[2], ax[0] * b1[1] - ax[1] * b1[0],
    ]);
    const q = qfromBasis(ax, b1, c1);
    const m = new THREE.Matrix4().makeBasis(new THREE.Vector3(...ax), new THREE.Vector3(...b1), new THREE.Vector3(...c1));
    const tq = new THREE.Quaternion().setFromRotationMatrix(m);
    const p1 = qrot(q, [0.4, -0.9, 0.2]);
    const tv = new THREE.Vector3(0.4, -0.9, 0.2).applyQuaternion(tq);
    wb = Math.max(wb, Math.hypot(p1[0] - tv.x, p1[1] - tv.y, p1[2] - tv.z));
  }
  ok(wb < 1e-6, `120 组随机正交基 qfromBasis 与 three 一致（最大偏差 ${wb.toExponential(2)}）`);
} catch (e) {
  console.log('  · 跳过对拍（three 不可直接导入：' + String(e.message).slice(0, 70) + '）');
}

console.log('\n[3] 附着式相对旋转：起握不跳、三轴全覆盖');
{
  const B0 = qfromAxisAngle([0, 1, 0], 0.4);
  const H0 = qfromAxisAngle([1, 0, 0], -0.9);   // 手是歪着握住棋盘的
  const g = createOrientGrab({ boardQuat: B0, ptrQuat: H0 });
  const start = g.apply(H0);
  ok(qangleDeg(start.quat, B0) < 1e-6, 't=0 时棋盘姿态 = 起手时姿态（不会跳一下）');

  // 旧实现翻车点：朝下指着桌面，绕世界竖直轴转手腕
  const down = qfromAxisAngle([1, 0, 0], Math.PI / 2);           // 让指针局部 -Z 指向世界 -Y
  const g2 = createOrientGrab({ boardQuat: Q_IDENTITY, ptrQuat: down });
  ok(g2.apply(down).changed === false || qangleDeg(g2.apply(down).quat, Q_IDENTITY) < 1e-6, '朝下握稳（无抖动）');
  for (const deg of [15, 45, 90]) {
    const twist = qmul(qfromAxisAngle([0, 1, 0], deg * Math.PI / 180), down);
    const out = createOrientGrab({ boardQuat: Q_IDENTITY, ptrQuat: down }).apply(twist);
    const yaw = Math.abs(eulerOf(out.quat).yaw);
    ok(near(yaw, deg, 0.6), `朝下指桌面 + 转手腕 ${deg}° → 棋盘 yaw ${eulerOf(out.quat).yaw}°（旧实现在这里直接退化）`);
  }

  // 旧实现根本没有的：绕指针自身轴的滚转 / 抬掌俯仰
  const rollOnly = qmul(qfromAxisAngle([0, 0, 1], 30 * Math.PI / 180), down);
  const g3 = createOrientGrab({ boardQuat: Q_IDENTITY, ptrQuat: down }).apply(rollOnly);
  ok(g3.changed && qangleDeg(g3.quat, Q_IDENTITY) > 20, `绕自身轴滚转 30° 生效（转角 ${qangleDeg(g3.quat, Q_IDENTITY).toFixed(1)}°）`);
  const pitchOnly = qmul(qfromAxisAngle([1, 0, 0], 25 * Math.PI / 180), down);
  const g4 = createOrientGrab({ boardQuat: Q_IDENTITY, ptrQuat: down }).apply(pitchOnly);
  ok(g4.changed && qangleDeg(g4.quat, Q_IDENTITY) > 15, `俯仰 25° 生效（转角 ${qangleDeg(g4.quat, Q_IDENTITY).toFixed(1)}°）`);

  // 死区
  const g5 = createOrientGrab({ boardQuat: Q_IDENTITY, ptrQuat: Q_IDENTITY, deadDeg: 3 });
  ok(g5.apply(qfromAxisAngle([0, 1, 0], 1 * Math.PI / 180)).changed === false, '1° 落在 3° 死区内 → 不响应（防抖）');
  ok(g5.apply(qfromAxisAngle([0, 1, 0], 8 * Math.PI / 180)).changed === true, '8° 超过死区 → 响应');
}

console.log('\n[4] 只有关节位置时推手姿态（XRHand 不给姿态）');
{
  // 掌平放：腕在原点，中指根朝 -Z（前方），食指根在 +X，小指根在 -X
  const mk = (rot) => {
    const P = (x, y, z) => ({ x, y, z });
    let pts = { wrist: P(0, 0, 0), 'index-finger-metacarpal': P(0.04, 0, -0.08), 'middle-finger-metacarpal': P(0, 0, -0.09), 'pinky-finger-metacarpal': P(-0.04, 0, -0.08) };
    if (rot) { const q = rot; const out = {}; for (const [k, p] of Object.entries(pts)) { const r = qrot(q, [p.x, p.y, p.z]); out[k] = { x: r[0], y: r[1], z: r[2] }; } pts = out; }
    return pts;
  };
  const flat = handFrame(mk(null));
  ok(!!flat, '掌平放时能推出姿态');
  ok(flat && Math.abs(Math.abs(flat.normal[1]) - 1) < 0.05, `平放时掌法线≈竖直（|n.y|=${flat ? flat.normal[1].toFixed(3) : '-'}）`);
  // 转手腕：绕前向轴 f(0,0,-1) 转 40°，法线应倾斜
  const twist = handFrame(mk(qfromAxisAngle([0, 0, -1], 40 * Math.PI / 180)));
  ok(twist && qangleDeg(flat.quat, twist.quat) > 35, `转手腕 40° → 姿态变化 ${twist ? qangleDeg(flat.quat, twist.quat).toFixed(1) : '-'}°`);
  // 抬手掌：绕指节连线（X）转 30°
  const lift = handFrame(mk(qfromAxisAngle([1, 0, 0], 30 * Math.PI / 180)));
  ok(lift && Math.abs(lift.normal[1]) < 0.95, `抬掌 30° → 法线不再竖直（n.y=${lift ? lift.normal[1].toFixed(3) : '-'}）`);
  ok(handFrame(null) === null, '手不在 → null');
  const broken = { wrist: { x: 0, y: 0, z: 0 }, 'index-finger-metacarpal': { x: 0.04, y: 0, z: -0.08 } };
  ok(handFrame(broken) === null, '关节残缺（缺中指/小指根）→ null，不猜');
  const coll = { wrist: { x: 0, y: 0, z: 0 }, 'index-finger-metacarpal': { x: 0, y: 0, z: -0.05 }, 'middle-finger-metacarpal': { x: 0, y: 0, z: -0.09 }, 'pinky-finger-metacarpal': { x: 0, y: 0, z: -0.13 } };
  ok(handFrame(coll) === null, '指节几乎共线 → 判退化返回 null（避免推出乱转的坐标系）');
}

console.log('\n[5] 倾斜限幅与搬动');
{
  const over = clampTilt(qfromAxisAngle([1, 0, 0], 80 * Math.PI / 180), 30);
  const n = qrot(over, [0, 1, 0]);
  const ang = Math.acos(Math.max(-1, Math.min(1, n[1]))) * 180 / Math.PI;
  ok(ang <= 30.5, `侧翻 80° 被夹到 ≤30°（实际 ${ang.toFixed(1)}°）——棋盘不会竖起来没法玩`);
  const under = clampTilt(qfromAxisAngle([1, 0, 0], 10 * Math.PI / 180), 30);
  ok(qangleDeg(under, qfromAxisAngle([1, 0, 0], 10 * Math.PI / 180)) < 0.5, '限幅内不动它');

  const mv = createMoveGrab({ boardPos: [0, 0.7, -1], ptrPos: [0.2, 0.3, -0.8] });
  ok(mv.apply([0.202, 0.3, -0.8]).changed === false, '4mm 以内算没动（抖动不漂移）');
  const p = mv.apply([0.5, 0.9, -1.4]).pos;   // 位移 = 手位移（Y 被锁）
  ok(near(p[1], 0.7, 1e-9), `锁定水平面搬动：Y 不变（${p[1]}）——贴桌面的棋盘不会被手抬高`);
  // 棋盘新 X = 棋盘原 X + 手的 X 位移（不是手的目标坐标，上一版断言把两者混了）
  ok(near(p[0], 0 + (0.5 - 0.2), 1e-9), `X 跟着手走（${p[0]}）`);
  const free = createMoveGrab({ boardPos: [0, 0.7, -1], ptrPos: [0, 0.3, 0], lockY: false });
  ok(Math.abs(free.apply([0, 0.8, 0]).pos[1] - 1.2) < 1e-6, 'lockY:false 时三维跟手（VR 悬浮棋盘）');
}

console.log('\n[6] 归一化与增益');
{
  ok(!qnorm([0, 0, 0, 0]).some(Number.isNaN), '退化输入不产生 NaN');
  const q = qpow(qfromAxisAngle([0, 1, 0], 20 * Math.PI / 180), 2);
  ok(near(qangleDeg(Q_IDENTITY, q), 40, 0.5), 'qpow 把转角线性放大 2 倍（轴不变）');
  const e = poseReport(Q_IDENTITY);
  ok(e.yaw === 0 && e.tilt === 0 && e.spin === 0, `单位姿态读数为 0（${JSON.stringify({ yaw: e.yaw, tilt: e.tilt, spin: e.spin })}）`);
  const e2 = poseReport(qfromAxisAngle([0, 1, 0], 30 * Math.PI / 180));
  ok(near(e2.yaw, 30, 0.1) && near(e2.tilt, 0, 0.1), `纯偏航读数正确（yaw=${e2.yaw} tilt=${e2.tilt}）`);
  const e3 = poseReport(qfromAxisAngle([1, 0, 0], 20 * Math.PI / 180));
  ok(near(e3.tilt, 20, 0.1) && near(e3.yaw, 0, 0.1), `纯倾斜读数正确（yaw=${e3.yaw} tilt=${e3.tilt}）`);
}

console.log('\n[7] 关节名拼写与页面运行时一致（这类 typo 会让手通道静默失效）');
{
  const fs = await import('node:fs');
  const page = fs.readFileSync('webxr/candy.html', 'utf8');
  const m = page.match(/const JOINT_NAMES = \[([^\]]*)\]/);
  ok(!!m, '从页面里读到 JOINT_NAMES');
  const names = (m ? m[1] : '').split(',').map((x) => x.trim().replace(/^'|'$/g, '')).filter(Boolean);
  const want = ['wrist', 'index-finger-metacarpal', 'middle-finger-metacarpal', 'pinky-finger-metacarpal'];
  const missing = want.filter((k) => !names.includes(k));
  ok(missing.length === 0, `handFrame 需要的关节都在运行时列表里${missing.length ? '（缺 ' + missing.join(',') + '）' : ''}`);
  const bogus = ['index-finger-mcp', 'middle-finger-mcp', 'pinky-finger-mcp'].filter((k) => !names.includes(k));
  // 规范 25 项含四指的 phalanx-intermediate；页面只取 21 项（少了 4 个中间节）。
  // handFrame 只需要 metacarpal 层，所以 21 项够用——但断言要按实际写，别拿规范数装样子。
  ok(names.length >= 21 && names.includes('wrist'), `运行时关节表 ${names.length} 项，覆盖 handFrame 所需；旧拼法 ${bogus.length} 项不存在 → 兼容而非依赖`);
}

console.log(`\n合计 ${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
