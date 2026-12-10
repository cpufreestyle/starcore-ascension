/* 糖果 MR 特效层
 * 配方全部沿用星核已验证的做法，避免重踩坑：
 *  - 粒子：单个 THREE.Points + AdditiveBlending + depthWrite:false（1 个 draw call）
 *  - 飘字：固定 8 个 CanvasTexture 槽位复画（纹理总数恒定，防显存上传尖峰——星核实测尖峰源头）
 *  - 冲击波：4 个 RingGeometry 复用
 * 新增（糖果题材特有，对标 Jolly Match 3 MR 的「特效越出棋盘」）：
 *  - 粒子带朝玩家的溢出速度分量（overflowMeters）
 *  - 条纹糖的行/列光束扫过
 *  - 消除瞬间的自发光闪烁峰值
 */
import * as THREE from 'three';

export function createFx({ root, boardRoot, cellPos, cellSize, colors, specialColors, maxBurst = 900, overflow = 0.6 }) {
  const dotTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d');
    const rad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    rad.addColorStop(0, 'rgba(255,255,255,1)');
    rad.addColorStop(0.35, 'rgba(255,255,255,.75)');
    rad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = rad; g.fillRect(0, 0, 64, 64);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();

  /* ---------- 粒子池（单 draw call） ---------- */
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(maxBurst * 3);
  const col = new Float32Array(maxBurst * 3);
  const vel = new Float32Array(maxBurst * 3);
  const life = new Float32Array(maxBurst);
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const points = new THREE.Points(geo, new THREE.PointsMaterial({
    size: 0.045, map: dotTex, transparent: true, opacity: 0.95, vertexColors: true,
    blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true,
  }));
  points.frustumCulled = false;
  boardRoot.add(points);
  let cursor = 0;
  let budget = 1;             // 自适应降载：0.35 / 0.6 / 1
  let levelScale = 1;         // 外部画质档位（星核那套 applyXrQuality 的落点），与自适应相乘
  const counters = { burst: 0, ring: 0, beam: 0, pop: 0, flash: 0, particles: 0 };             // 自适应降载：0.35 / 0.6 / 1

  /**
   * @param toward  世界空间「朝玩家」的单位向量（用于越出棋盘的溢出分量），可为 null
   */
  function burst(worldPos, hex, n = 14, speed = 1.1, toward = null) {
    const c = new THREE.Color(hex || '#ffffff');
    const count = Math.max(3, Math.round(n * budget * levelScale));
    counters.burst++; counters.particles += count;
    for (let k = 0; k < count; k++) {
      const i = cursor; cursor = (cursor + 1) % maxBurst;
      const th = Math.random() * Math.PI * 2, ph = Math.acos(Math.random() * 2 - 1);
      const s = speed * (0.35 + Math.random() * 0.9);
      pos[i * 3] = worldPos.x; pos[i * 3 + 1] = worldPos.y; pos[i * 3 + 2] = worldPos.z;
      let vx = Math.sin(ph) * Math.cos(th) * s;
      let vy = Math.abs(Math.cos(ph)) * s * 1.15;
      let vz = Math.sin(ph) * Math.sin(th) * s;
      if (toward) { vx += toward.x * overflow; vy += toward.y * overflow * 0.5; vz += toward.z * overflow; }
      vel[i * 3] = vx; vel[i * 3 + 1] = vy; vel[i * 3 + 2] = vz;
      col[i * 3] = Math.min(1, c.r + (Math.random() - 0.5) * 0.25);
      col[i * 3 + 1] = Math.min(1, c.g + (Math.random() - 0.5) * 0.25);
      col[i * 3 + 2] = Math.min(1, c.b + (Math.random() - 0.5) * 0.25);
      life[i] = 1;
    }
    geo.attributes.position.needsUpdate = true;
    geo.attributes.color.needsUpdate = true;
  }

  /* ---------- 冲击波环池 ---------- */
  const rings = [];
  for (let i = 0; i < 4; i++) {
    const m = new THREE.Mesh(
      new THREE.RingGeometry(0.34, 0.42, 48).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
    );
    m.visible = false; m.renderOrder = 6;
    boardRoot.add(m);
    rings.push({ m, life: 0, speed: 2.6, max: 2 });
  }
  let ringCursor = 0;
  function ring(r, c, hex, scale = 1.6, speed = 2.6) {
    counters.ring++;
    const slot = rings[ringCursor]; ringCursor = (ringCursor + 1) % rings.length;
    const p = cellPos(r, c);
    slot.m.position.set(p.x, 0.03, p.z);
    slot.m.material.color.set(hex || '#ffffff');
    slot.m.material.opacity = 0.9;
    slot.m.scale.setScalar(0.3);
    slot.m.visible = true;
    slot.life = 1; slot.speed = speed; slot.max = scale;
  }

  /* ---------- 条纹光束：沿整行 / 整列扫过（8 格长度） ---------- */
  const beams = [];
  for (let i = 0; i < 3; i++) {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
    );
    m.rotation.x = -Math.PI / 2;
    m.visible = false; m.renderOrder = 7;
    boardRoot.add(m);
    beams.push({ m, life: 0, axis: 'x' });
  }
  let beamCursor = 0;
  function stripeBeam(axis, index, hex, gridSize, cellM) {
    counters.beam++;
    const slot = beams[beamCursor]; beamCursor = (beamCursor + 1) % beams.length;
    const span = gridSize * cellM;
    slot.axis = axis;
    slot.m.material.color.set(hex || '#ffffff');
    slot.m.material.opacity = 0.85;
    // 从细到粗 + 沿长度方向走一趟：用 scale 与 position 联合表达
    if (axis === 'row') {
      const z = (index - (gridSize - 1) / 2) * cellM;
      slot.m.scale.set(0.12, span, 1);
      slot.m.position.set(-span / 2 + cellM / 2, 0.04, z);
    } else {
      const x = (index - (gridSize - 1) / 2) * cellM;
      slot.m.scale.set(span, 0.12, 1);
      slot.m.position.set(x, 0.04, -span / 2 + cellM / 2);
    }
    slot.m.visible = true;
    slot.life = 1;
  }

  /* ---------- 飘字池（纹理数恒定） ---------- */
  const POP_N = 8;
  const pops = [];
  for (let i = 0; i < POP_N; i++) {
    const cv = document.createElement('canvas'); cv.width = 224; cv.height = 112;
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({
      map: tex, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false,
    }));
    s.scale.set(0.34, 0.17, 1);
    s.visible = false; s.renderOrder = 9;
    boardRoot.add(s);
    pops.push({ s, life: 0, cv, tex, ctx: cv.getContext('2d') });
  }
  function pop(text, r, c, hex) {
    counters.pop++;
    const slot = pops.find((p) => p.life <= 0) || pops[0];
    const g = slot.ctx;
    g.clearRect(0, 0, 224, 112);
    g.font = '700 68px -apple-system, "PingFang SC", sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.shadowColor = 'rgba(0,0,0,.8)'; g.shadowBlur = 14;
    g.fillStyle = hex || '#ffffff';
    g.fillText(String(text), 112, 60);
    slot.tex.needsUpdate = true;
    const p = cellPos(r, c);
    slot.s.position.set(p.x, 0.12, p.z);
    slot.s.material.opacity = 1;
    slot.s.visible = true;
    slot.life = 1;
  }

  /* ---------- 全糖闪白：消除瞬间的 emissive 峰值 ---------- */
  const flashes = [];
  function flash(mesh, hex) {
    if (!mesh) return;
    const mats = [];
    mesh.traverse((o) => { if (o.isMesh && o.material) mats.push({ mat: o.material, e: o.material.emissiveIntensity ?? 1, c: o.material.emissive ? o.material.emissive.clone() : null }); });
    if (!mats.length) return;
    counters.flash++;
    flashes.push({ mats, life: 1, hex: new THREE.Color(hex || '#ffffff') });
  }

  /* ---------- 逐帧更新 ---------- */
  function update(dt, camera) {
    const d = Math.min(dt, 0.05);
    for (let i = 0; i < maxBurst; i++) {
      if (life[i] <= 0) continue;
      life[i] -= d * 1.6;
      if (life[i] <= 0) { pos[i * 3 + 1] = -999; continue; }
      vel[i * 3 + 1] -= 2.6 * d;                       // 重力，让糖屑往下坠而不是悬浮
      pos[i * 3] += vel[i * 3] * d;
      pos[i * 3 + 1] += vel[i * 3 + 1] * d;
      pos[i * 3 + 2] += vel[i * 3 + 2] * d;
      const f = life[i];
      col[i * 3] *= 0.995; col[i * 3 + 1] *= 0.995; col[i * 3 + 2] *= 0.995;
      if (f < 0.02) pos[i * 3 + 1] = -999;
    }
    geo.attributes.position.needsUpdate = true;
    geo.attributes.color.needsUpdate = true;

    for (const r of rings) {
      if (r.life <= 0) continue;
      r.life -= d * 1.8;
      const k = 1 - Math.max(0, r.life);
      r.m.scale.setScalar(0.3 + k * r.max);
      r.m.material.opacity = Math.max(0, r.life) * 0.9;
      if (r.life <= 0) r.m.visible = false;
    }
    for (const bm of beams) {
      if (bm.life <= 0) continue;
      bm.life -= d * 3.2;
      const span = 8 * cellSize;
      const k = 1 - Math.max(0, bm.life);
      bm.m.material.opacity = Math.max(0, bm.life) * 0.85;
      if (bm.axis === 'row') {
        bm.m.scale.set(0.1 + k * 0.22, span * (0.35 + k * 0.9), 1);
        bm.m.position.z = bm.m.position.z;
        bm.m.position.x = -span / 2 + cellSize / 2 + k * (span - cellSize);
      } else {
        bm.m.scale.set(span * (0.35 + k * 0.9), 0.1 + k * 0.22, 1);
        bm.m.position.z = -span / 2 + cellSize / 2 + k * (span - cellSize);
      }
      if (bm.life <= 0) bm.m.visible = false;
    }
    for (const p of pops) {
      if (p.life <= 0) continue;
      p.life -= d * 1.5;
      p.s.position.y += d * 0.22;
      p.s.material.opacity = Math.max(0, p.life);
      p.s.scale.setScalar(1 + (1 - Math.max(0, p.life)) * 0.35);
      p.s.scale.y *= 0.5;
      if (p.life <= 0) p.s.visible = false;
    }
    for (let i = flashes.length - 1; i >= 0; i--) {
      const f = flashes[i];
      f.life -= d * 4;
      const k = Math.max(0, f.life);
      for (const mm of f.mats) {
        if (mm.mat.emissive && mm.c) { mm.mat.emissive.copy(mm.c).lerp(f.hex, k * 0.8); mm.mat.emissiveIntensity = mm.e + k * 2.2; }
      }
      if (f.life <= 0) flashes.splice(i, 1);
    }

    // 自适应降载：掉帧就收粒子预算（星核同思路，阈值保守）
    if (camera && perfFrames.length >= 30) {
      const avg = perfFrames.reduce((a, b) => a + b, 0) / perfFrames.length;
      budget = avg > 22 ? 0.35 : avg > 16 ? 0.6 : 1;
    }
  }

  const perfFrames = [];
  function sampleFrame(ms) { perfFrames.push(ms); if (perfFrames.length > 30) perfFrames.shift(); }

  function colorForCell(cell) {
    if (cell?.special) return specialColors[cell.special] || '#ffffff';
    return colors[cell?.type] || '#ffffff';
  }
  function stats() {
    let alive = 0;
    for (let i = 0; i < maxBurst; i++) if (life[i] > 0) alive++;
    return { alive, capacity: maxBurst, budget, levelScale, ...counters,
      rings: rings.filter(r => r.life > 0).length, pops: pops.filter(p => p.life > 0).length, beams: beams.filter(b => b.life > 0).length };
  }
  function reset() {
    for (let i = 0; i < maxBurst; i++) { life[i] = 0; pos[i * 3 + 1] = -999; }
    for (const r of rings) { r.life = 0; r.m.visible = false; }
    for (const b of beams) { b.life = 0; b.m.visible = false; }
    for (const p of pops) { p.life = 0; p.s.visible = false; }
    geo.attributes.position.needsUpdate = true;
  }
  /* 进场前预上传，避免对局中首次使用踩显存上传尖峰（星核实测教训） */
  function prewarm(renderer) {
    for (const t of [dotTex, ...pops.map((p) => p.tex)]) { try { renderer.initTexture(t); } catch (e) { /* 退回首次使用时上传 */ } }
  }

  function setParticle(v) { levelScale = Math.max(0.1, Math.min(1, v)); }
  return { burst, ring, stripeBeam, pop, flash, update, sampleFrame, stats, reset, prewarm, colorForCell, points, setParticle, get budget() { return budget; } };
}
