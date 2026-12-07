#!/usr/bin/env node
// 风格 A/B：专治"剪影碎、果冻感"。三条路线对比，跑完打印成本与产物路径。
//   A 强对称 prompt + negative_prompt（H3.1 文本转3D，20 积分/次）
//   B 先出参考图再图生 3D（seedream_v5 5 积分 + H3.1 图生3D 30 积分）
//   C H3.5 预览版文本转 3D（40 积分/次，官方称"忠于几何、边缘清晰"）
// 用法：TRIPO_API_KEY=... NODE_USE_ENV_PROXY=1 HTTPS_PROXY=... node scripts/tripo/ab.mjs

import { mkdir, writeFile } from 'node:fs/promises';
import {
  getBalance, createTextToModel, createTextToImage, createImageToModel,
  waitTask, download,
} from './lib.mjs';

const OUT = 'assets/models/starcore-ab';
const NEG = 'shards, debris, jagged edges, explosion fragments, asymmetric, cracked shell, messy silhouette, low quality, blurry, broken mesh';

// 与 manifest 里 core-lv3 同一物象，只改"控制方式"，保证可比
const CORE = 'A single glowing energy core for a merge puzzle game: a perfectly smooth sphere with two thin symmetrical orbital rings crossing at the equator, soft inner light, clean rounded silhouette, centered single object, no background';

const jobs = [
  { id: 'A1', route: 'A', run: async () => {
      const t = await createTextToModel(CORE + ', stylized 3D game icon, glossy crystal', { negativePrompt: NEG });
      return { task: await waitTask(t.task_id), credits: 20 };
    } },
  { id: 'A2', route: 'A', run: async () => {
      const t = await createTextToModel(CORE + ', stylized 3D game icon, glossy crystal', { negativePrompt: NEG });
      return { task: await waitTask(t.task_id), credits: 20 };
    } },
  { id: 'B1', route: 'B', run: async () => {
      const img = await createTextToImage(
        'Clean mobile game asset concept art: a single glowing energy core, perfectly smooth sphere, two thin symmetrical orbital rings crossing at the equator, sharp clean silhouette, centered, orthographic front view, solid dark background, high contrast, no debris, no explosion fragments',
        { size: '2048x2048' });
      const ref = await waitTask(img.task_id);
      const m = await createImageToModel(img.task_id, { faceLimit: 20000 });
      return { task: await waitTask(m.task_id), credits: 35, refImage: ref.output?.image_url };
    } },
  { id: 'B2', route: 'B', run: async () => {
      const img = await createTextToImage(
        'Clean 3D render of a single energy core game asset: smooth glowing sphere with two thin symmetrical metal rings crossing at the equator, studio lighting, centered, plain dark background, sharp silhouette, no shards, no debris',
        { size: '2048x2048' });
      const ref = await waitTask(img.task_id);
      const m = await createImageToModel(img.task_id, { faceLimit: 20000 });
      return { task: await waitTask(m.task_id), credits: 35, refImage: ref.output?.image_url };
    } },
  { id: 'C1', route: 'C', run: async () => {
      const t = await createTextToModel(CORE + ', premium game icon, glossy crystal shell', {
        model: 'v3.5-20261108', negativePrompt: NEG,
      });
      return { task: await waitTask(t.task_id), credits: 40 };
    } },
];

const only = (process.argv.find((a) => a.startsWith('--only=')) || '').split('=')[1];
const selected = only ? jobs.filter((j) => only.split(',').includes(j.id)) : jobs;
if (!selected.length) { console.error('--only 没匹配到任务'); process.exit(1); }

const before = await getBalance();
console.log(`起始余额 ${before.balance} 积分`);
await mkdir(OUT, { recursive: true });

const rows = [];
for (const job of selected) {
  try {
    const { task, credits, refImage } = await job.run();
    const base = `${OUT}/${job.id}`;
    const files = [];
    if (task.output?.model_url) files.push(await download(task.output.model_url, `${base}.glb`) && `${base}.glb`);
    if (task.output?.rendered_image_url) files.push(await download(task.output.rendered_image_url, `${base}.png`) && `${base}.png`);
    if (refImage) files.push(await download(refImage, `${base}-ref.png`) && `${base}-ref.png`);
    rows.push({ id: job.id, route: job.route, status: 'ok', credits, task_id: task.task_id, files: files.filter(Boolean) });
    console.log(`  ✓ ${job.id} (${job.route}) ${credits}积分 → ${files.filter(Boolean).join(', ')}`);
  } catch (e) {
    rows.push({ id: job.id, route: job.route, status: 'fail', error: e.message });
    console.warn(`  ✗ ${job.id} (${job.route}) ${e.message}`);
  }
}

const after = await getBalance();
const prev = await import('node:fs/promises').then(m => m.readFile(`${OUT}/ab-report.json`, 'utf8').catch(() => null));
const merged = prev ? { ...JSON.parse(prev), rows: [...JSON.parse(prev).rows.filter(r => !selected.some(j => j.id === r.id)), ...rows] } : { rows };
await writeFile(`${OUT}/ab-report.json`, JSON.stringify({
  before: before.balance, after: after.balance, actualSpend: before.balance - after.balance, ...merged,
}, null, 2));

console.log('\n路线 | 状态 | 预估积分');
for (const r of rows) console.log(`${r.id} (${r.route}) | ${r.status} | ${r.credits ?? '-'}`);
console.log(`\n实付 ${before.balance - after.balance} 积分（$${((before.balance - after.balance) / 100).toFixed(2)}）· 余额 ${after.balance}`);
