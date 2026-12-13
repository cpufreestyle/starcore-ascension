#!/usr/bin/env node
/* 棋盘「三轴旋转 + 搬动 + 倾斜后仍能准确取格」的真浏览器回归。
   重点不是「有没有回调」，而是把用户报的三件事钉住：
     1) z 轴（自身滚转 / 俯仰）必须真的能动 —— 旧的水平投影做法在数学上就产不出这些分量
     2) 倾斜之后，相邻交换仍然准确（取格走棋盘局部系，不靠世界 Y）
     3) 松手后棋盘保持姿态、mesh 不散、不越界到没法玩
   用法：node scripts/verify-xr-grab.mjs [页面 URL]
*/
import { pathToFileURL } from 'node:url';

const URL0 = process.argv[2] || 'http://localhost:8080/webxr/candy.html?debug=1';
async function loadPW() {
  for (const g of ['/tmp/qwenwork/node_modules/playwright/index.mjs']) { try { return await import(pathToFileURL(g).href); } catch (e) {} }
  try { return await import('playwright'); } catch (e) { console.error('缺 playwright：cd /tmp/qwenwork && npm i playwright@1.65.2'); process.exit(3); }
}
let pass = 0, fail = 0;
const ok = (c, m) => { c ? (pass++, console.log('  PASS ' + m)) : (fail++, console.log('  FAIL ' + m)); };

const { chromium } = await loadPW();
const browser = await chromium.launch({ channel: 'chrome' });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 140)));
await page.goto(URL0, { waitUntil: 'domcontentloaded', timeout: 120000 });
for (let i = 0; i < 60; i++) {
  const n = await page.evaluate(() => performance.getEntriesByType('resource').filter((r) => r.name.includes('.glb')).length).catch(() => 0);
  if (n === 11) break;
  await page.waitForTimeout(1500);
}
ok(await page.evaluate(() => !!(window.__candyDebug && window.__candyDebug.beginGrab)), '页面就绪，抓取通道已接线');

console.log('\n[1] 三轴：握住后把手柄姿态直驱棋盘（逐步施加、每步立刻读数）');
// 用页面里的 THREE 实例做复合，而不是在测试里手算四元数——
// 上一版手算复合顺序把 roll 也叠进去了，读到的 yaw 是被污染的（红得很像模块错，其实是我错）
const step = await page.evaluate(async () => {
  const D = window.__candyDebug;
  const QQ = D.boardRoot.quaternion.constructor, VV = D.boardRoot.position.constructor;
  const ax = (x, y, z) => new VV(x, y, z);
  const qaa = (v, ang) => new QQ().setFromAxisAngle(v, ang);
  const read = () => {
    const n = new VV(0, 1, 0).applyQuaternion(D.boardRoot.quaternion);
    const f = new VV(0, 0, 1).applyQuaternion(D.boardRoot.quaternion);
    return { yaw: +(Math.atan2(f.x, f.z) * 180 / Math.PI).toFixed(1), tilt: +(Math.acos(Math.max(-1, Math.min(1, n.y))) * 180 / Math.PI).toFixed(1) };
  };
  const out = {};
  D.restart(); D.xrState.mode = 'ar'; D.xrState.placed = true;
  D.boardRoot.position.set(0, 0.2, -0.8); D.boardRoot.rotation.set(0, 0, 0); D.boardRoot.updateMatrixWorld(true);
  const P0 = [0, 0.2, -0.8];
  // 起手：手朝下指着桌面（这正是旧实现退化的姿态）
  const down = qaa(ax(1, 0, 0), Math.PI / 2);
  D.beginGrab('controller', 0, [down.x, down.y, down.z, down.w], P0);
  out.grabbing = !!D.grab;
  // ① 朝下 + 绕世界竖直轴转手腕 40°（旧水平投影做法在此 = 完全转不动）
  const s1 = qaa(ax(0, 1, 0), 40 * Math.PI / 180).multiply(down);
  D.applyGrab((() => { const q = s1; return [q.x, q.y, q.z, q.w]; })(), P0);
  out.yawOnly = read();
  // ② 再叠加绕世界 X 的俯仰 25°（水平投影做法根本没有这个维度）
  const s2 = qaa(ax(1, 0, 0), 25 * Math.PI / 180).multiply(s1);
  D.applyGrab([s2.x, s2.y, s2.z, s2.w], P0);
  out.thenPitch = read();
  // ③ 再叠加绕世界 Z 的侧翻 20°
  const s3 = qaa(ax(0, 0, 1), 20 * Math.PI / 180).multiply(s2);
  D.applyGrab([s3.x, s3.y, s3.z, s3.w], P0);
  out.thenRoll = read();
  out.held = [D.boardRoot.quaternion.x, D.boardRoot.quaternion.y, D.boardRoot.quaternion.z, D.boardRoot.quaternion.w].map((x) => +x.toFixed(4));
  D.endGrab();
  out.afterRelease = [D.boardRoot.quaternion.x, D.boardRoot.quaternion.y, D.boardRoot.quaternion.z, D.boardRoot.quaternion.w].map((x) => +x.toFixed(4));
  return out;
});
ok(step.grabbing, 'beginGrab 后处于握住状态');
ok(Math.abs(step.yawOnly.yaw) > 30 && step.yawOnly.tilt < 5,
  `朝下指桌面 + 转手腕 40° → yaw ${step.yawOnly.yaw}° / tilt ${step.yawOnly.tilt}°（旧做法在此退化，读数会是 0）`);
ok(step.thenPitch.tilt > 10, `叠加俯仰 25° → tilt 由 ${step.yawOnly.tilt}° 变到 ${step.thenPitch.tilt}°（z/俯仰不再是死的）`);
ok(Math.abs(step.thenRoll.tilt - step.thenPitch.tilt) > 3 || Math.abs(step.thenRoll.yaw - step.thenPitch.yaw) > 3,
  `叠加侧翻 20° → 姿态继续变化（yaw ${step.thenPitch.yaw}→${step.thenRoll.yaw}，tilt ${step.thenPitch.tilt}→${step.thenRoll.tilt}）`);
ok(JSON.stringify(step.held) === JSON.stringify(step.afterRelease), '松手后姿态保持（不弹回）');

console.log('\n[2] 倾斜限幅：不能把棋盘立起来');
const clamp = await page.evaluate(() => {
  const D = window.__candyDebug;
  D.restart(); D.xrState.mode = 'ar'; D.xrState.placed = true;
  D.boardRoot.rotation.set(0, 0, 0); D.boardRoot.updateMatrixWorld(true);
  const mk = (ax, ang) => { const h = ang / 2, s = Math.sin(h), l = Math.hypot(...ax); return { x: ax[0] / l * s, y: ax[1] / l * s, z: ax[2] / l * s, w: Math.cos(h) }; };
  D.beginGrab('controller', 0, { x: 0, y: 0, z: 0, w: 1 }, [0, 0.2, -0.8]);
  D.applyGrab(mk([1, 0, 0], 150 * Math.PI / 180), [0, 0.2, -0.8]);   // 试图翻 150°
  const q = D.boardRoot.quaternion;
  const V = Object.getPrototypeOf(D.boardRoot.position).constructor;
  const n = new V(0, 1, 0).applyQuaternion(q);
  const tilt = Math.acos(Math.max(-1, Math.min(1, n.y))) * 180 / Math.PI;
  D.endGrab();
  return { tilt: +tilt.toFixed(1), max: D.ORIENT.maxTilt };
});
ok(clamp.tilt <= clamp.max + 1, `手翻 150° 被夹到 ${clamp.tilt}°（上限 ${clamp.max}°）——不会出现立起来没法玩`);

console.log('\n[3] 倾斜后取格 / 交换仍准确（保规则）');
const play = await page.evaluate(async () => {
  const D = window.__candyDebug;
  D.restart(); D.xrState.mode = null;
  await new Promise((r) => setTimeout(r, 500));
  // 任意角度：yaw 35°、pitch 18°、roll 12°
  D.boardRoot.rotation.set(0, 0, 0);
  D.boardRoot.rotateY(35 * Math.PI / 180);
  D.boardRoot.rotateX(18 * Math.PI / 180);
  D.boardRoot.rotateZ(12 * Math.PI / 180);
  D.boardRoot.position.set(0.15, 0.25, -0.7);
  D.boardRoot.updateMatrixWorld(true);
  const g = D.game;
  for (let r = 0; r < 8; r++) for (let c = 0; c < 7; c++) if (g.canSwap(r, c, r, c + 1)) {
    return { a: { r, c }, b: { r, c: c + 1 }, moves: g.moves, s1: D.cellToScreen(r, c), s2: D.cellToScreen(r, c + 1),
      before: D.desync(), key0: D.snapshot().board.join('') };
  }
  return null;
});
ok(!!play, '倾斜后的棋盘里找到了可交换的一对');
if (play) {
  ok(play.before.bad === 0, `倾斜后 mesh 与引擎仍逐格一致（desync=${play.before.bad}）`);
  await page.mouse.click(Math.round(play.s1.x), Math.round(play.s1.y));
  await page.waitForTimeout(100);
  await page.mouse.click(Math.round(play.s2.x), Math.round(play.s2.y));
  await page.evaluate(() => window.__candyDebug.settle());
  const after = await page.evaluate(() => ({ moves: window.__candyDebug.game.moves, bad: window.__candyDebug.desync().bad, score: window.__candyDebug.game.score }));
  ok(after.moves < play.moves, `倾斜姿态下真实点击交换生效（步数 ${play.moves}→${after.moves}，得分 ${after.score}）`);
  ok(after.bad === 0, `连锁/补位后仍同步（desync=${after.bad}）`);
}

console.log('\n[4] 搬动：水平跟随、Y 不被抬高');
const mv = await page.evaluate(() => {
  const D = window.__candyDebug;
  D.restart(); D.xrState.mode = 'ar'; D.xrState.placed = true;
  D.boardRoot.position.set(0, 0.2, -0.8); D.boardRoot.rotation.set(0, 0, 0); D.boardRoot.updateMatrixWorld(true);
  D.beginGrab('controller', 0, { x: 0, y: 0, z: 0, w: 1 }, [0, 0.5, -0.5]);
  D.applyGrab({ x: 0, y: 0, z: 0, w: 1 }, [0.4, 1.3, -1.1]);   // 手往上抬 0.8m 也横着移
  const p = D.boardRoot.position.toArray().map((x) => +x.toFixed(3));
  D.endGrab();
  return { p, lock: D.ORIENT.move };
});
ok(Math.abs(mv.p[1] - 0.2) < 1e-6, `默认锁水平面：手抬高 0.8m，棋盘 Y 仍是 ${mv.p[1]}（不会被抬离桌面）`);
ok(Math.abs(mv.p[0] - 0.4) < 1e-6, `X 跟手移动（${mv.p[0]}）`);

console.log('\n[5] 抓取期间扳机不误落到格子上');
const guard = await page.evaluate(async () => {
  const D = window.__candyDebug;
  D.restart(); D.xrState.mode = 'ar'; D.xrState.placed = true;
  await new Promise((r) => setTimeout(r, 300));
  const m0 = D.game.moves;
  D.beginGrab('controller', 0, { x: 0, y: 0, z: 0, w: 1 }, [0, 0.2, -0.8]);
  const s = D.cellToScreen(3, 3);
  const ev = new PointerEvent('pointerdown', { clientX: s.x, clientY: s.y, bubbles: true });
  window.dispatchEvent(ev);
  await new Promise((r) => setTimeout(r, 300));
  const m1 = D.game.moves;
  D.endGrab();
  return { m0, m1 };
});
ok(guard.m1 === guard.m0, `握着棋盘时点屏幕不扣步数（${guard.m0}→${guard.m1}）`);
ok(errors.length === 0, `无未捕获 JS 报错${errors.length ? '：' + errors[0] : ''}`);

console.log('\n[6] 手势：捏住板边即握住，转手腕改朝向，松手放下');
const hand = await page.evaluate(async () => {
  const D = window.__candyDebug;
  D.restart(); D.xrState.mode = 'ar'; D.xrState.placed = true;
  D.boardRoot.position.set(0, 0.2, -0.8); D.boardRoot.rotation.set(0, 0, 0); D.boardRoot.updateMatrixWorld(true);
  const slot = D.makeHandSlot();
  const P = (x, y, z) => ({ x, y, z });
  // 掌平放、指尖伸到板边外沿（local z≈0.75）——那里没有糖块，正是「抓板」而不是「抓糖」
  /* 「张开」要真的张开：指腹间隔 0.04m / 掌长 0.24m = 0.166，落在捏合判定区间（0.10~0.28）里，
     上一版把它当「未捏合」，于是「未捏住」那条断言测的是半捏状态。 */
  const BASE = {
    wrist: P(0, 0.26, 0.28), 'index-finger-metacarpal': P(0.04, 0.24, 0.06), 'middle-finger-metacarpal': P(0, 0.24, 0.04),
    'pinky-finger-metacarpal': P(-0.04, 0.24, 0.06), 'thumb-tip': P(0.07, 0.21, -0.02), 'index-finger-tip': P(-0.07, 0.21, -0.08),
  };
  const PINCH = { ...BASE, 'thumb-tip': P(0, 0.205, -0.05), 'index-finger-tip': P(0, 0.205, -0.05) };
  // 绕「捏合点 + 世界竖直轴」转手腕：掌平放时这就是拧棋盘朝向的自由度
  const PIV = P(0, 0.205, -0.05);
  const twist = (J, ang) => {
    const c = Math.cos(ang), sn = Math.sin(ang), o = {};
    for (const [k, p] of Object.entries(J)) {
      const dx = p.x - PIV.x, dz = p.z - PIV.z;
      o[k] = P(PIV.x + dx * c + dz * sn, p.y, PIV.z - dx * sn + dz * c);
    }
    return o;
  };
  const repeat = (j, n) => Array.from({ length: n }, () => j);
  const out = {};
  for (const J of repeat(BASE, 5)) D.driveHandFull(slot, J);
  out.grabAfterOpen = !!D.grab;
  for (const J of repeat(PINCH, 4)) D.driveHandFull(slot, J);
  out.grabAfterPinch = !!D.grab;
  out.kind = D.grab && D.grab.kind;
  const yawOf = () => { const f = new D.boardRoot.position.constructor(0, 0, 1).applyQuaternion(D.boardRoot.quaternion); return Math.atan2(f.x, f.z) * 180 / Math.PI; };
  out.yaw0 = +yawOf().toFixed(1);
  for (const J of repeat(twist(PINCH, 35 * Math.PI / 180), 4)) D.driveHandFull(slot, J);
  out.yaw1 = +yawOf().toFixed(1);
  out.desync = D.desync().bad;
  for (const J of repeat(BASE, 5)) D.driveHandFull(slot, J);
  out.grabAfterRelease = !!D.grab;
  return out;
});
ok(hand.grabAfterOpen === false, '只是把手放上去（未捏合）不算握住');
ok(hand.grabAfterPinch === true && hand.kind === 'hand', `捏住板边即握住（kind=${hand.kind}）`);
ok(Math.abs(Math.abs(hand.yaw1 - hand.yaw0) - 35) < 4, `转手腕 35° → 棋盘 yaw ${hand.yaw0}° → ${hand.yaw1}°`);
ok(hand.desync === 0, `手部抓取后盘面仍同步（desync=${hand.desync}）`);
ok(hand.grabAfterRelease === false, '张开手就放下（不粘手）');

console.log('\n[7] 手柄：按控制器对象绑定（防“手占槽导致 getController(0) 是一只手”）');
const ctr = await page.evaluate(() => {
  const D = window.__candyDebug;
  D.restart(); D.xrState.mode = 'ar'; D.xrState.placed = true;
  D.boardRoot.position.set(0, 0.2, -0.8); D.boardRoot.rotation.set(0, 0, 0); D.boardRoot.updateMatrixWorld(true);
  const c = D.ctrlPose[0], Q = c.quaternion.constructor, V = c.position.constructor;
  c.visible = true;                                   // 模拟 WebXRManager 拿到了该控制器的位姿
  c.position.set(0, 0.45, -0.6);
  c.quaternion.set(0.7071, 0, 0, 0.7071);
  c.dispatchEvent({ type: 'squeeze' });               // 事件挂在控制器对象上，不是 session 上
  const bound = !!D.grab && D.grab.ctrl === c;
  const q = new Q().setFromAxisAngle(new V(0, 1, 0), 50 * Math.PI / 180).multiply(new Q(0.7071, 0, 0, 0.7071));
  c.quaternion.copy(q);
  D.applyGrab([q.x, q.y, q.z, q.w], [0, 0.45, -0.6]);
  const f = new V(0, 0, 1).applyQuaternion(D.boardRoot.quaternion);
  const out = { bound, yaw: +(Math.atan2(f.x, f.z) * 180 / Math.PI).toFixed(1), ctrlCount: D.ctrlPose.length };
  c.dispatchEvent({ type: 'squeezeend' });
  out.released = !D.grab;
  c.visible = false;
  return out;
});
ok(ctr.bound, `squeeze 后握住并记住了那只控制器本体（不是索引）`);
ok(Math.abs(ctr.yaw) > 30, `控制器绕 Y 转 50° → 棋盘 yaw ${ctr.yaw}°`);
ok(ctr.released, 'squeezeend 松手');
ok(ctr.ctrlCount >= 2, `注册了 ${ctr.ctrlCount} 个控制器对象（双手柄 + 手占槽时仍能对上）`);

await browser.close();
console.log(`\n三轴抓取回归：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
