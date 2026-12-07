#!/usr/bin/env node
// Tripo 资产管线：manifest → 生成候选 → 人工挑选 → 重拓扑+UV → GLB
//
// 用法（密钥走环境变量，不落盘）：
//   export TRIPO_API_KEY=tsk_xxx
//   export NODE_USE_ENV_PROXY=1 HTTPS_PROXY=http://127.0.0.1:1082
//   node scripts/tripo/run.mjs manifests/starcore.json --stage=plan
//   node scripts/tripo/run.mjs manifests/starcore.json --stage=generate --max-spend=600
//
// ⚠️ 同一时刻只跑一个写入进程：写入已做与磁盘合并，但任务台账仍可能交错，串行最稳。
//   node scripts/tripo/run.mjs manifests/starcore.json --choose=core-lv3:2   (1 基，对应 cand-2.png)
//   node scripts/tripo/run.mjs manifests/starcore.json --stage=process --max-spend=400
//   node scripts/tripo/run.mjs manifests/starcore.json --stage=status
//
// 单价（developers.tripo3d.ai/zh/pricing，1 积分 = $0.01）：
//   text_to_model 20 · decimate v3.0 三角面 35（smart_uv 不加价，输出即 GLB）
// 失败/取消的任务不扣积分，因此重试是免费的。

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  getBalance, createTextToModel, createTextToImage, createImageToModel, createDecimate,
  waitTask, download, mapLimit,
} from './lib.mjs';

const COST = { textToModel: 20, imageRoute: 35, decimate: 35 }; // imageRoute = seedream_v5 出图 5 + 图生 3D 30
const routeCost = (item) => (item.route === 'B' ? COST.imageRoute : COST.textToModel);

const arg = (name, dflt = null) => {
  const hit = process.argv.slice(2).find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : dflt;
};

const manifestPath = process.argv[2];
if (!manifestPath || manifestPath.startsWith('--')) {
  console.error('用法: node scripts/tripo/run.mjs <manifest.json> [--stage=plan|generate|process|status]');
  process.exit(1);
}

const manifest = JSON.parse(await readFile(resolve(manifestPath), 'utf8'));
const root = resolve(manifest.outDir || `assets/models/${manifest.game}`);
const lockPath = resolve(root, 'tripo.lock.json');
const stage = arg('stage', 'plan');
const concurrency = Number(arg('concurrency', 2));
const maxSpend = Number(arg('max-spend', 1000));
const reserve = Number(arg('reserve', 9000)); // 熔断线：余额低于此值就停
const retries = Number(arg('retries', 2));
const only = arg('only');

manifest.items = only ? manifest.items.filter((i) => only.split(',').includes(i.id)) : manifest.items;
if (!manifest.items.length) { console.error(`--only 没有匹配到条目`); process.exit(1); }

async function readLock() {
  try {
    return JSON.parse(await readFile(lockPath, 'utf8'));
  } catch {
    return { game: manifest.game, items: {}, spent: 0 };
  }
}
// 写入前与磁盘现状合并：另一个进程刚写的条目不能被本次整体覆盖（实测发生过静默丢数据）
async function writeLock(next) {
  await mkdir(root, { recursive: true });
  const disk = await readLock();
  const merged = { ...disk, ...next, items: { ...disk.items } };
  for (const [id, it] of Object.entries(next.items || {})) {
    const old = disk.items?.[id];
    merged.items[id] = old ? {
      ...old, ...it,
      // 候选列表按序号取并集，保留对方新写入的候选
      candidates: (it.candidates || old.candidates || []).map((c, i) => c || old.candidates?.[i]).filter(Boolean),
    } : it;
  }
  // 消耗取两边较大值，避免并发写回退
  merged.spent = Math.max(disk.spent || 0, next.spent || 0);
  Object.assign(next, merged);
  await writeFile(lockPath, JSON.stringify(merged, null, 2));
}

const lock = await readLock();
const balance = await getBalance();
console.log(`账号余额 ${balance.balance} 积分 ($${balance.balance_amount}) · 已记录消耗 ${lock.spent} 积分`);

// --choose=ID:N 记录人工挑选结果
if (arg('choose')) {
  const [id, n] = arg('choose').split(':');
  const item = lock.items[id];
  if (!item) { console.error(`lock 中没有 ${id}`); process.exit(1); }
  const idx = Number(n) - 1; // CLI 用 1 基，对应 cand-1/cand-2/...
  if (!(item.candidates || [])[idx]) { console.error(`${id} 没有候选 #${n}`); process.exit(1); }
  // 守卫按「源模型 task_id」判定，而不是按索引：
  // 索引相同但候选被替换（例如重跑生成覆盖了 cand-N）时，旧减面结果必须作废，
  // 否则会静默复用上一个模型的成品（实测发生过，余额不动就是证据）。
  const nextSrc = item.candidates[idx]?.task_id;
  if (item.decimateFrom && item.decimateFrom !== nextSrc) { delete item.final; delete item.decimateTask; }
  else if (item.chosen !== idx && item.final) { delete item.final; delete item.decimateTask; }
  item.chosen = idx;
  await writeLock(lock);
  console.log(`已选择 ${id} 的候选 #${n}（task ${item.candidates[idx].task_id}）`);
  process.exit(0);
}

if (stage === 'status') {
  for (const [id, it] of Object.entries(lock.items)) {
    const c = it.candidates || [];
    console.log(`${id.padEnd(16)} 候选 ${c.length} · 已选 ${it.chosen ?? '-'} · 成品 ${it.final ? 'yes' : 'no'}`);
  }
  process.exit(0);
}

if (stage === 'plan') {
  let gen = 0, proc = 0;
  for (const item of manifest.items) {
    const have = (lock.items[item.id]?.candidates || []).length;
    const need = Math.max(0, item.candidates - have);
    gen += need * routeCost(item);
    if (!lock.items[item.id]?.final) proc += COST.decimate;
  }
  for (const item of manifest.items) {
    const have = (lock.items[item.id]?.candidates || []).length;
    const need = Math.max(0, item.candidates - have);
    if (need) console.log(`  ${item.id.padEnd(16)} route ${item.route || 'A'} × ${need} = ${need * routeCost(item)} 积分`);
  }
  console.log(`计划：生成 ${gen} 积分 · 后处理 ${proc} 积分 · 合计 ${gen + proc} 积分`);
  console.log(`余额 ${balance.balance}，熔断线 ${reserve} → 可用 ${(balance.balance - reserve).toFixed(0)} 积分`);
  process.exit(0);
}

// 熔断：跑完这一批后余额不能低于 reserve
async function assertBudget(need) {
  const live = await getBalance();
  if (need > maxSpend) {
    console.error(`本批预估 ${need} 积分 > --max-spend ${maxSpend}，已停止。请分批跑。`);
    process.exit(1);
  }
  if (live.balance - need < reserve) {
    console.error(`熔断：跑完会剩 ${(live.balance - need).toFixed(0)} 积分，低于保留线 ${reserve}，已停止。`);
    process.exit(1);
  }
}

const runGenerate = async () => {
  const todo = [];
  for (const item of manifest.items) {
    const have = (lock.items[item.id]?.candidates || []).length;
    for (let n = have; n < item.candidates; n++) todo.push({ item, n });
  }
  if (!todo.length) { console.log('所有候选已生成，无需操作'); return; }

  const est = todo.reduce((a, t) => a + routeCost(t.item), 0);
  await assertBudget(est);
  console.log(`生成 ${todo.length} 个候选，预估 ${est} 积分`);

  await mapLimit(todo, concurrency, async ({ item, n }) => {
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
          let created;
        if (item.route === 'B') {
          // 先出参考图，再图生 3D：剪影可控性最高（A/B 实测三项维度全部提升）
          const ref = await createTextToImage(item.imagePrompt || item.prompt, { size: '2048x2048' });
          await waitTask(ref.task_id);
          created = await createImageToModel(ref.task_id, { faceLimit: item.faceLimit, model: manifest.modelVersion });
        } else {
          created = await createTextToModel(item.prompt, {
            faceLimit: item.faceLimit, model: manifest.modelVersion,
            negativePrompt: item.negativePrompt,
          });
        }
        const cost = routeCost(item);
        const task = await waitTask(created.task_id);
        const out = resolve(root, item.id, `cand-${n + 1}`);
        const glb = task.output?.model_url;
        const png = task.output?.rendered_image_url;
        if (glb) await download(glb, `${out}.glb`);
        if (png) await download(png, `${out}.png`);
        lock.items[item.id] ??= { candidates: [] };
        lock.items[item.id].candidates[n] = {
          task_id: created.task_id, glb: `${out}.glb`, png: `${out}.png`, credits: cost, route: item.route || 'A',
        };
        lock.spent += cost;
        await writeLock(lock);
        console.log(`  ✓ ${item.id} #${n + 1} ${created.task_id}`);
        return;
      } catch (e) {
        console.warn(`  ✗ ${item.id} #${n + 1} 第 ${attempt + 1} 次失败：${e.message}`);
        if (attempt === retries) throw e;
      }
    }
  });
};

const runProcess = async () => {
  const todo = manifest.items.filter((item) => {
    const it = lock.items[item.id];
    return it?.chosen != null && !it.final;
  });
  if (!todo.length) { console.log('没有待后处理的条目（先用 --choose=ID:N 挑选候选）'); return; }

  await assertBudget(todo.length * COST.decimate);
  console.log(`后处理 ${todo.length} 个，预估 ${todo.length * COST.decimate} 积分`);

  for (const item of todo) {
    const it = lock.items[item.id];
    const src = it.candidates[it.chosen];
    // 复用已记录的 decimate 任务：中断后重跑不会重复扣积分
    // 只有源模型一致时才复用已记录的减面任务
    if (it.decimateTask && it.decimateFrom !== src.task_id) { delete it.decimateTask; delete it.final; }
    const decId = it.decimateTask || (await createDecimate(src.task_id, {
      faceLimit: item.gameFaceLimit ?? 3000, quad: false,
    })).task_id;
    if (!it.decimateTask) {
      it.decimateTask = decId;
      it.decimateFrom = src.task_id;
      lock.spent += COST.decimate;
      await writeLock(lock);
    }
    const decTask = await waitTask(decId);
    const final = resolve(root, item.id, 'final.glb');
    await download(decTask.output?.model_url, final);
    it.final = { task_id: decId, path: final, from: src.task_id };
    await writeLock(lock);
    console.log(`  ✓ ${item.id} → ${final}`);
  }
};

try {
  if (stage === 'generate') await runGenerate();
  else if (stage === 'process') await runProcess();
  else { console.error(`未知 stage: ${stage}`); process.exit(1); }
  const after = await getBalance();
  console.log(`完成。余额 ${after.balance} 积分 ($${after.balance_amount})`);
} catch (e) {
  console.error('中断：' + e.message);
  await writeLock(lock);
  process.exit(1);
}
