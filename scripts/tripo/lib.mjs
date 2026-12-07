// Tripo API v3 客户端（Game Jam 资产管线用）
// 依赖 Node 26 的 fetch + 环境变量代理：NODE_USE_ENV_PROXY=1 HTTPS_PROXY=http://127.0.0.1:1082
// 密钥从环境变量读取，切勿硬编码或提交进仓库：TRIPO_API_KEY

const BASE = 'https://openapi.tripo3d.ai/v3';

function key() {
  const k = process.env.TRIPO_API_KEY;
  if (!k) throw new Error('缺少 TRIPO_API_KEY 环境变量');
  return k;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 统一请求：处理 429（按 Retry-After 退避）与业务错误码
export async function api(method, path, body, attempt = 0) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${key()}`,
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  if (res.status === 429) {
    if (attempt >= 5) throw new Error(`429 重试超限: ${path}`);
    const wait = Number(res.headers.get('retry-after') || 2 ** attempt);
    await sleep(wait * 1000);
    return api(method, path, body, attempt + 1);
  }

  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`${method} ${path} → HTTP ${res.status} 非 JSON: ${text.slice(0, 200)}`);
  }
  if (!res.ok || json.code !== 0) {
    const err = new Error(`${method} ${path} → HTTP ${res.status} code=${json.code} ${json.message || ''}`);
    err.payload = json;
    throw err;
  }
  return json.data;
}

export const getBalance = () => api('GET', '/account/balance');

export const createTextToModel = (prompt, opts = {}) =>
  api('POST', '/generation/text-to-model', {
    prompt,
    model: opts.model || 'v3.1-20260211',
    face_limit: opts.faceLimit ?? 30000,
    ...(opts.negativePrompt ? { negative_prompt: opts.negativePrompt } : {}),
    ...(typeof opts.seed === 'number' ? { model_seed: opts.seed } : {}),
  });

// 出参考图（seedream_v5 任何尺寸都是 5 积分），给图生 3D 用
export const createTextToImage = (prompt, opts = {}) =>
  api('POST', '/generation/text-to-image', {
    prompt,
    model: opts.model || 'seedream_v5',
    size: opts.size || '1024x1024',
  });

// 图生 3D：input 可直接传 text_to_image 的 task_id
export const createImageToModel = (input, opts = {}) =>
  api('POST', '/generation/image-to-model', {
    input,
    model: opts.model || 'v3.1-20260211',
    face_limit: opts.faceLimit ?? 20000,
    ...(opts.textureAlignment ? { texture_alignment: opts.textureAlignment } : {}),
  });

// 重拓扑 + 顺带展 UV（v3.0 的 smart_uv 不额外计费）
export const createDecimate = (input, opts = {}) =>
  api('POST', '/mesh/decimate', {
    input,
    model: opts.model || 'v3.0',
    smart_uv: opts.smartUv !== false,
    face_limit: opts.faceLimit ?? 3000,
    quad: opts.quad === true,
    bake: opts.bake !== false,
  });

export const createConvert = (input, format = 'GLB') =>
  api('POST', '/models/convert', { input, format });

export const getTask = (taskId) => api('GET', `/tasks/${taskId}`);

// 轮询到终态。成功返回 task，失败/超时抛错（失败任务不扣积分）
export async function waitTask(taskId, { timeoutMs = 300000, intervalMs = 2000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const task = await getTask(taskId);
    if (task.status === 'success') return task;
    if (task.status === 'failed' || task.status === 'canceled') {
      const err = new Error(`任务 ${taskId} ${task.status}: ${task.message || '无原因'}`);
      err.taskId = taskId;
      throw err;
    }
    await sleep(intervalMs);
  }
  const err = new Error(`任务 ${taskId} 轮询超时（${timeoutMs / 1000}s）`);
  err.taskId = taskId;
  throw err;
}

export async function download(url, destPath) {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${key()}` } });
  if (!res.ok) throw new Error(`下载失败 HTTP ${res.status}: ${url.slice(0, 90)}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const { writeFile, mkdir } = await import('node:fs/promises');
  await mkdir(destPath.slice(0, destPath.lastIndexOf('/')), { recursive: true });
  await writeFile(destPath, buf);
  return buf.length;
}

// 并发上限的小工具：限制同时进行的任务数，避免撞限流
export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return out;
}
