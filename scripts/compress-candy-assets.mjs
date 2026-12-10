// 糖果资产压缩：把 assets/export/candy-*.glb 的贴图按「角色」分别降采样，输出到 assets/web/。
//
// 为什么按角色而不是统一尺寸：Tripo 每颗糖导出三张贴图——
//   baseColorTexture    2048 JPEG  → 视觉主体，保 1024
//   normalTexture       1024 JPEG  → 保 1024（法线细节糊了会直接看见）
//   metallicRoughnessTexture 1024 PNG → 低频通道图，512 足够，砍一半
// 面数不动（已在 ≤900 面预算内），只动贴图，所以是「画质几乎无损、体积大幅缩小」。
//
// 用法：
//   cd scripts && npm i            # 一次性装依赖（node_modules 被根 .gitignore 排除）
//   node scripts/compress-candy-assets.mjs [--src=assets/export] [--out=assets/web] [--q=82]
//
// 输出的 candy.web.json 是台账（每张图的原始/压缩后尺寸与字节），便于复核与回归。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import sharp from 'sharp';

const argv = Object.fromEntries(process.argv.slice(2).map((a) => {
  const m = a.match(/^--([^=]+)(?:=(.*))?$/);
  return m ? [m[1], m[2] === undefined ? true : m[2]] : [a, true];
}));
const ROOT = path.resolve(import.meta.dirname, '..');
const SRC = path.resolve(ROOT, argv.src || 'assets/export');
const OUT = path.resolve(ROOT, argv.out || 'assets/web');
const Q = Number(argv.q || 82);
const PREFIX = argv.prefix || 'candy';

// 角色 → 目标最长边 / 编码
const POLICY = {
  baseColor: { size: Number(argv.base || 1024), format: 'jpeg' },
  normal: { size: Number(argv.normal || 1024), format: 'jpeg' },
  metallicRoughness: { size: Number(argv.mr || 512), format: 'jpeg' },
  occlusion: { size: Number(argv.occ || 512), format: 'jpeg' },
  emissive: { size: Number(argv.emissive || 1024), format: 'jpeg' },
};

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
fs.mkdirSync(OUT, { recursive: true });

/** 找出每张贴图被哪些材质槽引用（同一张图可能复用，取最保守=最大尺寸的策略） */
function roleOfTexture(doc, texture) {
  const roles = new Set();
  for (const mat of doc.getRoot().listMaterials()) {
    for (const [role, getter] of [
      ['baseColor', 'getBaseColorTexture'],
      ['metallicRoughness', 'getMetallicRoughnessTexture'],
      ['occlusion', 'getOcclusionTexture'],
      ['emissive', 'getEmissiveTexture'],
      ['normal', 'getNormalTexture'],
    ]) {
      if (mat[getter]?.() === texture) roles.add(role);
    }
  }
  if (!roles.size) return null;                       // 没被引用：交给 prune 清掉
  let best = 'baseColor';
  for (const r of roles) if ((POLICY[r]?.size ?? 0) > (POLICY[best]?.size ?? 0)) best = r;
  return best;
}

async function shrink(image, policy) {
  let img = sharp(image);
  const meta = await img.metadata();
  const longSide = Math.max(meta.width, meta.height);
  if (longSide > policy.size) img = img.resize({ width: policy.size, height: policy.size, fit: 'inside', withoutEnlargement: true });
  // 4:4:4：通道图（MR/法线）一旦做色度二次采样，roughness/metallic 会被邻居污染
  const chroma = '4:4:4';
  if (policy.format === 'png') return { buf: await img.png({ compressionLevel: 9, effort: 8 }).toBuffer(), mime: 'image/png' };
  return { buf: await img.jpeg({ quality: Q, chromaSubsampling: chroma, progressive: true }).toBuffer(), mime: 'image/jpeg' };
}

const md5 = (b) => crypto.createHash('md5').update(b).digest('hex');
const ledger = { generatedBy: 'scripts/compress-candy-assets.mjs', quality: Q, policy: POLICY, assets: [] };
let before = 0, after = 0, texBefore = 0, texAfter = 0;

const files = fs.readdirSync(SRC).filter((f) => f.startsWith(PREFIX) && f.endsWith('.glb')).sort();
if (!files.length) { console.error(`在 ${SRC} 下找不到 ${PREFIX}*.glb`); process.exit(1); }

for (const f of files) {
  const srcPath = path.join(SRC, f);
  const doc = await io.read(srcPath);
  const root = doc.getRoot();

  for (const tex of root.listTextures()) {
    const role = roleOfTexture(doc, tex);
    if (!role) continue;
    const policy = POLICY[role];
    if (!policy) continue;
    const orig = tex.getImage();
    const meta = await sharp(orig).metadata();
    const { buf, mime } = await shrink(orig, policy);
    if (buf.length < orig.length) { tex.setImage(buf).setMimeType(mime); }
    texBefore += orig.length; texAfter += buf.length;
    ledger.assets.push({ file: f, role, from: `${meta.width}x${meta.height}`, toSize: policy.size, beforeKB: Math.round(orig.length / 1024), afterKB: Math.round(buf.length / 1024) });
  }

  const outPath = path.join(OUT, f);
  await io.write(outPath, doc);
  const bs = fs.statSync(srcPath).size, as = fs.statSync(outPath).size;
  before += bs; after += as;
  console.log(`${f.padEnd(34)} ${(bs / 1024 | 0) + 'KB'} → ${(as / 1024 | 0) + 'KB'}  (${(100 - as / bs * 100).toFixed(0)}%↓)`);
}

// 回读校验：几何必须逐颗一致（面数 / 顶点数 / 材质数），否则这是回归不是优化
const report = [];
for (const f of files) {
  const a = (await io.read(path.join(SRC, f))).getRoot();
  const b = (await io.read(path.join(OUT, f))).getRoot();
  const stat = (root) => {
    let tris = 0, verts = 0, prims = 0;
    for (const mesh of root.listMeshes()) for (const p of mesh.listPrimitives()) {
      const idx = p.getIndices();
      tris += (idx ? idx.getCount() : p.getAttribute('POSITION').getCount()) / 3;
      verts += p.getAttribute('POSITION').getCount();
      prims++;
    }
    return { tris: Math.round(tris), verts, prims, mats: root.listMaterials().length, tex: root.listTextures().length };
  };
  const sa = stat(a), sb = stat(b);
  const same = sa.tris === sb.tris && sa.verts === sb.verts && sa.prims === sb.prims && sa.mats === sb.mats;
  report.push({ file: f, ...sb, geometryIdentical: same });
  if (!same) console.error(`几何被改动！${f}: ${JSON.stringify(sa)} vs ${JSON.stringify(sb)}`);
}
if (report.some((r) => !r.geometryIdentical)) process.exit(2);

ledger.summary = {
  files: files.length,
  glbMB: { before: +(before / 1048576).toFixed(2), after: +(after / 1048576).toFixed(2) },
  textureMB: { before: +(texBefore / 1048576).toFixed(2), after: +(texAfter / 1048576).toFixed(2) },
  trisMax: Math.max(...report.map((r) => r.tris)),
  md5: Object.fromEntries(files.map((f) => [f.replace('.glb', ''), md5(fs.readFileSync(path.join(OUT, f)))])),
  geometry: report.map(({ file, tris, verts, mats, tex, geometryIdentical }) => ({ file, tris, verts, mats, tex, geometryIdentical })),
};
fs.writeFileSync(path.join(OUT, `${PREFIX}.web.json`), JSON.stringify(ledger, null, 2));
console.log(`\nGLB ${ledger.summary.glbMB.before}MB → ${ledger.summary.glbMB.after}MB | 贴图 ${ledger.summary.textureMB.before}MB → ${ledger.summary.textureMB.after}MB`);
console.log(`最大三角面 ${ledger.summary.trisMax}（面数未改动）｜台账 → ${path.relative(ROOT, OUT)}/${PREFIX}.web.json`);
