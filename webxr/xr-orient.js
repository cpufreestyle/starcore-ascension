/* XR 棋盘姿态操控（旋转 / 搬动）——纯逻辑，不依赖 three，可在 Node 里断言。
 *
 * 为什么要有这个模块：星核页此前试过两条路，都被真机打回——
 *   ① 「绕射线自身轴的滚转」：棋盘摆在桌面上，玩家自然朝下指着它，此时射线≈世界竖直轴，
 *      滚转参考系退化，通道整个关掉（等于转不动）。
 *   ② 改用「水平面朝向角」：把输入投影到水平面取 atan2。这个数学构造**只能产出 yaw**，
 *      投影本身就抹掉了绕自身轴与俯仰的分量——z 轴不是没修好，是被主动丢掉了。
 *
 * 这里换成**附着式相对旋转**，不再做任何平面投影，因此不存在退化轴：
 *   握住瞬间记下「手柄/手在棋盘坐标系里的相对姿态」O = qinv(H0) · B0，
 *   之后每帧   B(t) = H(t) · O
 *   t=0 时 B = H0·qinv(H0)·B0 = B0 → 不会跳；三轴全覆盖；倾斜自然跟着棋盘转（body frame 右乘）。
 *
 * 四元数一律 [x, y, z, w]，避免和页面的 THREE 实例混用（页面自己负责转换）。
 */

export const Q_IDENTITY = [0, 0, 0, 1];

export function qmul(a, b) {
  const [ax, ay, az, aw] = a, [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

/** 共轭；单位四元数下共轭即逆 */
export function qconj(q) { return [-q[0], -q[1], -q[2], q[3]]; }

export function qnorm(q) {
  if (q.length !== 4) throw new TypeError('qnorm 只接受四元数 [x,y,z,w]，三维向量请用 vnorm()');
  const l = Math.hypot(q[0], q[1], q[2], q[3]);
  if (!l) return Q_IDENTITY.slice();
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}
export const qinv = (q) => { const n = qnorm(q); return qconj(n); };

export function qfromAxisAngle(axis, ang) {
  const l = Math.hypot(axis[0], axis[1], axis[2]) || 1;
  const h = ang / 2, s = Math.sin(h);
  return qnorm([(axis[0] / l) * s, (axis[1] / l) * s, (axis[2] / l) * s, Math.cos(h)]);
}

/** 三维向量归一化。**不能**用 qnorm：qnorm 会读 q[3]，对三元组求 hypot 得到 NaN，
   再走「零输入」分支返回单位四元数 [0,0,0,1] —— 于是向量静默变成一个方向都不相关的东西。
   本轮 poseReport 的 yaw 恒为 0、clampTilt 完全不生效，根因就是这个。 */
export function vnorm(v) {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l < 1e-9 ? null : [v[0] / l, v[1] / l, v[2] / l];
}

/** 旋转向量（v 在四元数所表示的坐标系里） */
export function qrot(q, v) {
  const [x, y, z, w] = q, [vx, vy, vz] = v;
  // t = 2·(q_vec × v)；v' = v + w·t + q_vec × t  —— 比两次四元数乘省
  const tx = 2 * (y * vz - z * vy), ty = 2 * (z * vx - x * vz), tz = 2 * (x * vy - y * vx);
  return [vx + w * tx + (y * tz - z * ty), vy + w * ty + (z * tx - x * tz), vz + w * tz + (x * ty - y * tx)];
}

/** 两个姿态之间的夹角（度），用来做死区与限幅判断 */
export function qangleDeg(a, b) {
  const d = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
  return (2 * Math.acos(Math.min(1, d))) * 180 / Math.PI;
}

/**
 * 由一组标准正交基造四元数。列向量法：把 x/y/z 轴拼成旋转矩阵再开四元数。
 * 传入顺序按「局部 X、局部 Y、局部 Z 在世界里的朝向」。
 */
export function qfromBasis(x, y, z) {
  const m00 = x[0], m01 = y[0], m02 = z[0];
  const m10 = x[1], m11 = y[1], m12 = z[1];
  const m20 = x[2], m21 = y[2], m22 = z[2];
  const tr = m00 + m11 + m22;
  let q;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    q = [(m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, 0.25 * s];
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    q = [0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s];
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    q = [(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s];
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    q = [(m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s];
  }
  return qnorm(q);
}

const nrm = (v) => { const l = Math.hypot(v[0], v[1], v[2]); return l < 1e-9 ? null : [v[0] / l, v[1] / l, v[2] / l]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/**
 * 只有关节位置、没有姿态时，从手推一个稳定坐标系（XRHand 只给关节坐标、不给姿态）。
 *   f = 腕 → 中指根（手掌前方）      a = 食指根 → 小指根（指节连线）
 *   n = f × a（掌法线）
 * 棋盘局部系按「平放在桌上」对齐：X = a（横）、Y = n（法线）、Z = f（前）。
 * 掌平放桌面时 n≈竖直，转手腕就改棋盘朝向；抬起手掌则改俯仰——三轴都能到。
 * 关节不全（缺指节）返回 null，交给调用方按「手不在」处理，绝不猜。
 */
export function handFrame(joints) {
  if (!joints) return null;
  /* WebXR 规范名是 *-finger-metacarpal（不是 mcp）。写成 mcp 时 handFrame 在真机上
     永远返回 null，「手转棋盘」这条通道等于静默不存在——本轮就在注入测试里被抓到。
     两种拼法都收，防止运行时口径不一。 */
  const pick = (...names) => { for (const n of names) if (joints[n]) return joints[n]; return null; };
  const w = pick('wrist');
  const i = pick('index-finger-metacarpal', 'index-finger-mcp');
  const m = pick('middle-finger-metacarpal', 'middle-finger-mcp');
  const p = pick('pinky-finger-metacarpal', 'pinky-finger-mcp');
  if (!w || !i || !m || !p) return null;
  const f = nrm([m.x - w.x, m.y - w.y, m.z - w.z]);
  const a = nrm([p.x - i.x, p.y - i.y, p.z - i.z]);
  if (!f || !a) return null;
  if (Math.abs(f[0] * a[0] + f[1] * a[1] + f[2] * a[2]) > 0.985) return null;  // 几乎共线，退化
  const n = nrm(cross(f, a));
  if (!n) return null;
  const x = a, y = n, z = cross(x, y);   // 右手系；z 与 f 同向
  return { quat: qfromBasis(x, y, nrm(z) || f), normal: n, fwd: f, across: a };
}

/**
 * 一次「握住—转动—松开」的姿态通道。
 * gain：转动增益（手小幅度转不动时 >1 放大）；deadDeg：死区（抖动不响应）；
 * maxTiltDeg：把棋盘法线夹在世界 +Y 的某个角度内，防止竖起来之后没法玩。
 */
export function createOrientGrab({ boardQuat, ptrQuat, gain = 1, deadDeg = 0, maxTiltDeg = 90 } = {}) {
  const B0 = qnorm(boardQuat || Q_IDENTITY);
  const H0 = qnorm(ptrQuat || Q_IDENTITY);
  const O = qmul(qinv(H0), B0);          // 棋盘在手坐标系里的固定相对姿态
  let last = B0;
  return {
    offset: O,
    /** 每帧喂当前手柄/手的姿态 → 新的棋盘姿态（未变化时返回上一帧，便于页面判「有没有动」） */
    apply(ptrNow) {
      if (!ptrNow) return { changed: false, quat: last };
      let b = qmul(qmul(qnorm(ptrNow), O), Q_IDENTITY);
      b = qnorm(b);
      if (maxTiltDeg != null && maxTiltDeg < 90) b = clampTilt(b, maxTiltDeg);
      if (gain !== 1) {
        // 增益只作用于「相对上一帧的增量」，否则会把绝对姿态当增量反复放大（越转越飘）
        const rel = qmul(qinv(last), b);
        if (qangleDeg(Q_IDENTITY, rel) > 1e-6) b = qmul(last, qpow(rel, gain));
      }
      if (deadDeg > 0 && qangleDeg(last, b) < deadDeg) return { changed: false, quat: last };
      const changed = qangleDeg(last, b) > 1e-6;
      last = b;
      return { changed, quat: b };
    },
  };
}

/** 把四元数的转动量按幂次缩放（角度线性缩放，轴不变） */
export function qpow(q, k) {
  const w = Math.max(-1, Math.min(1, q[3]));
  const s2 = 1 - w * w;
  if (s2 < 1e-12) return q.slice();
  const s = Math.sqrt(s2);
  /* atan2(s, w) 得到的是**半角**（四元数 w = cos(θ/2)），而 qfromAxisAngle 收的是全角。
     上一版直接把半角乘 k 传进去，等于把转角也除了 2 —— 增益看着生效其实完全没放大。 */
  const full = 2 * Math.atan2(s, w);
  const ax = [q[0] / s, q[1] / s, q[2] / s];
  return qfromAxisAngle(ax, full * k);
}

/** 棋盘法线（局部 +Y）与世界上方 (+Y) 的夹角夹在 maxDeg 内：超了就把多出的部分转回来 */
export function clampTilt(q, maxDeg) {
  const up = [0, 1, 0];
  const n = vnorm(qrot(q, up)) || up;
  const dot = Math.max(-1, Math.min(1, n[1]));           // 与世界 +Y 的点积
  const ang = Math.acos(dot) * 180 / Math.PI;
  if (ang <= maxDeg || ang < 1e-6) return qnorm(q);
  const axis = nrm(cross(n, up));                        // 绕它「正转」才是把 n 拉向 up
  if (!axis) return qnorm(q);
  /* 符号曾经写反成 (maxDeg - ang)，结果越夹越歪（侧翻 80° 被推到 130°）——
     绕 cross(n,up) 正向转 (ang - maxDeg) 才是回正。 */
  return qnorm(qmul(qfromAxisAngle(axis, (ang - maxDeg) * Math.PI / 180), q));
}

/** 报告用（探针/回归断言）。棋盘平放在 XZ 面、法线是局部 +Y，所以：
 *   yaw  = 盘面内「前向轴」在世界水平面的投影角（**不能用法线算**：平放时法线永远指天，
 *           atan2(n.x, n.z) 恒为 0 —— 那正是星核页「转不动」的同类退化）
 *   tilt = 法线与世界上方的夹角（倾斜程度）
 *   roll = 去掉 yaw+tilt 之后绕自身法线的残余转角
 */
export function poseReport(q) {
  const deg = (r) => +(r * 180 / Math.PI).toFixed(1);
  const n = vnorm(qrot(q, [0, 1, 0])) || [0, 1, 0];
  const f = vnorm(qrot(q, [0, 0, 1])) || [0, 0, 1];
  const hl = Math.hypot(f[0], f[2]);
  const yaw = hl < 1e-6 ? 0 : deg(Math.atan2(f[0], f[2]));
  const tilt = deg(Math.acos(Math.max(-1, Math.min(1, n[1]))));
  // 反推绕自身法线的残余角：把 yaw、tilt 依次剥掉，剩下的就是 roll
  const qYaw = qfromAxisAngle([0, 1, 0], yaw * Math.PI / 180);
  const afterYaw = qmul(qinv(qYaw), q);
  const nx = vnorm(qrot(afterYaw, [0, 1, 0])) || [0, 1, 0];
  const qTilt = qfromAxisAngle(nrm(cross([0, 1, 0], [nx[0], 0, nx[2]])) || [1, 0, 0], tilt * Math.PI / 180);
  const rest = qmul(qinv(qTilt), afterYaw);
  const spin = deg(2 * Math.atan2(Math.hypot(rest[0], rest[2]), rest[3]) * (rest[1] < 0 ? -1 : 1));
  return { yaw, tilt, spin, normal: n };
}
export const eulerOf = poseReport;   // 兼容旧名

/**
 * 搬动（平移）：握住瞬间记下「指针世界位置 P0」与「棋盘位置 B0」，
 * 之后棋盘跟着指针位移走。默认锁在水平面（棋盘是桌面上玩的），
 * 传 lockY:false 则三维都跟（VR 里悬浮棋盘想竖起来搬时用）。
 */
export function createMoveGrab({ boardPos, ptrPos, lockY = true, deadM = 0.004 } = {}) {
  const P0 = ptrPos.slice(), B0 = boardPos.slice();
  return {
    apply(ptrNow) {
      const d = [ptrNow[0] - P0[0], ptrNow[1] - P0[1], ptrNow[2] - P0[2]];
      if (lockY) d[1] = 0;
      if (Math.hypot(d[0], d[1], d[2]) < deadM) return { changed: false, pos: B0.slice() };
      return { changed: true, pos: [B0[0] + d[0], B0[1] + (lockY ? 0 : d[1]), B0[2] + d[2]] };
    },
  };
}

/**
 * 捏合/射线落点是否「压在棋盘本体上」（用于区分：抓糖 vs 抓棋盘）。
 * 输入是**棋盘局部坐标**，所以棋盘任意倾斜都成立——这是「倾斜后取格仍准」的前提。
 * 法线方向的容差用局部 y（即沿棋盘法线的距离），不是世界 Y：
 * 把棋盘竖起来以后，沿世界 Y 判高度会完全失效。
 */
export function boardHit(local, { grid = 8, cellMeters = 0.15, margin = 0.06, maxNormal = 0.2 } = {}) {
  if (!local) return false;
  const half = (grid * cellMeters) / 2 + margin;
  return Math.abs(local.x) <= half && Math.abs(local.z) <= half && Math.abs(local.y) <= maxNormal;
}
