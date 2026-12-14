#!/usr/bin/env node
/* 发布目录同步 + 一致性核对
 *
 * 为什么需要这个：本项目已三次因「仓库改了、pages/ 副本没同步」出事故——
 * 线上跑到旧版（表现为「旋转还是不行」其实是缓存里没有那段代码）、
 * 以及本次发现的 xr-orient.js 在 PRECACHE 清单里但线上 404。
 * 手工 cp 容易漏文件，所以把「同步什么」直接交给 sw.js 的 PRECACHE 清单去定义：
 * 清单是唯一真源，条目要能离线命中，就必须既在仓库里、又在发布目录里。
 *
 * 用法：
 *   node scripts/sync-pages.mjs            # 同步并核对
 *   node scripts/sync-pages.mjs --check    # 只核对不写（CI/发布前自查）
 *   node scripts/sync-pages.mjs --live     # 额外对线上逐条发 HTTP 请求
 */
import fs from 'node:fs';
import path from 'node:path';

const REPO = path.resolve(import.meta.dirname, '..');
const PD = path.join(REPO, 'pages', 'p-m6j8xlxdbhpv');
const CHECK = process.argv.includes('--check');
const LIVE = process.argv.includes('--live');

/* 从 sw.js 里取出 PRECACHE 数组：不用正则扫源码（跨行贪婪匹配会误报，踩过），
   而是把数组体连同它依赖的三个 helper 一起求值，拿到真实的 URL 列表。 */
const src = fs.readFileSync(path.join(REPO, 'sw.js'), 'utf8');
const start = src.indexOf('const PRECACHE = [');
if (start < 0) { console.error('sw.js 里找不到 PRECACHE'); process.exit(2); }
const end = src.indexOf('\n];', start);
const body = src.slice(src.indexOf('[', start), end + 2);
const ASSET_V = +(src.match(/const ASSET_V = (\d+)/) || [])[1];
const CANDY_ASSET_V = +(src.match(/const CANDY_ASSET_V = (\d+)/) || [])[1];
const CACHE = (src.match(/const CACHE = '([^']+)'/) || [])[1];
// 真实 sw.js 里的 U() 会补站点根；这里必须等价，否则相对形式条目（CV 那批）
// 会拼成没有前导斜杠的路径，表现为一片假 ERR——踩过一次，别再当线上故障。
const U = (p) => (p.startsWith('/') ? p : '/' + p);
const V = (p) => `${U(p)}?v=${ASSET_V}`;      // 与 sw.js 同构：必须套 U()，否则相对形式条目拼出非法 URL
const CV = (p) => `${U(p)}?v=${CANDY_ASSET_V}`;
const list = eval(body);

const toRel = (u) => {
  let rel = String(u).replace(/^[/?]*/, '').split('?')[0];
  // 目录 URL（/webxr/）由该目录下的 index.html 提供，清单里也确实是这么写的
  if (rel.endsWith('/')) rel += 'index.html';
  return rel;
};

let copied = 0, missing = [], mismatch = [];
for (const rel of list.map(toRel)) {
  const from = path.join(REPO, rel);
  const to = path.join(PD, rel);
  if (!fs.existsSync(from)) { missing.push(rel); continue; }          // 清单写了但仓库没有 → 真死引用
  if (CHECK) {
    if (!fs.existsSync(to)) mismatch.push(rel);
    else if (fs.readFileSync(from).length !== fs.readFileSync(to).length) mismatch.push(rel + ' (大小不同)');
    continue;
  }
  fs.mkdirSync(path.dirname(to), { recursive: true });
  const same = fs.existsSync(to) && fs.readFileSync(from).equals(fs.readFileSync(to));
  if (!same) { fs.copyFileSync(from, to); copied++; }
}

console.log(`CACHE=${CACHE} ASSET_V=${ASSET_V} CANDY_ASSET_V=${CANDY_ASSET_V} 清单条目=${list.length}`);
console.log(`清单引用但仓库缺失: ${missing.length ? missing.join(', ') : '无'}`);
if (CHECK) console.log(`发布目录落后: ${mismatch.length ? mismatch.join(', ') : '无（与仓库一致）'}`);
else console.log(`本次复制: ${copied} 个文件${copied ? '' : '（发布目录已是最新）'}`);

// 反向检查：发布目录里有、但清单没覆盖的东西（多为历史遗留，不删只报）
if (fs.existsSync(PD)) {
  const listed = new Set(list.map(toRel));
  const stray = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (!listed.has(path.relative(PD, p))) stray.push(path.relative(PD, p));
    }
  };
  walk(PD);
  if (stray.length) console.log(`发布目录内未被清单覆盖: ${stray.length} 个（如 ${stray.slice(0, 3).join(', ')}）`);
}

if (LIVE) {
  const BASE = 'https://3yjvevrl.qwenwork.host';
  let bad = [], mime = [];
  for (const u of list) {
    try {
      const r = await fetch(BASE + u, { redirect: 'follow', signal: AbortSignal.timeout(20000) });
      const clean = u.split('?')[0];
      if (r.status >= 400) { bad.push(`${r.status} ${clean}`); continue; }
      const ct = r.headers.get('content-type') || '';
      // ES module 与 JSON fetch 对 MIME 敏感，错了会静默失败，比 404 更难查
      if (/\.js(\?|$)/.test(u) && !/javascript/.test(ct)) mime.push(`${clean} → ${ct}`);
      if (/\.json(\?|$)/.test(u) && !/json/.test(ct)) mime.push(`${clean} → ${ct}`);
    } catch (e) { bad.push(`ERR ${u.split('?')[0]}`); }
  }
  console.log(`线上非 2xx: ${bad.length ? bad.slice(0, 6).join(', ') : '无'}`);
  console.log(`线上 MIME 异常: ${mime.length ? mime.slice(0, 4).join(', ') : '无'}`);
}

if (missing.length) process.exit(1);
if (CHECK && mismatch.length) process.exit(1);
