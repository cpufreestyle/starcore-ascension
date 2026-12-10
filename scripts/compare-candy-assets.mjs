// 糖果资产 A/B：同一块确定棋盘，分别用 assets/export（原件）与 assets/web（压缩版）渲染，
// 比对下载体积 / draw call / 三角面 / 纹理数，并输出两张同名前缀截图供像素差分。
//
// 前置：
//   node scripts/compress-candy-assets.mjs        # 生成 assets/web/
//   node scripts/serve-with-probes.mjs 8080       # 起站点（根 = 仓库根）
// 用法：
//   node scripts/compare-candy-assets.mjs [baseUrl]      默认 http://localhost:8080
// 像素差分（用 scripts/ 下已装的 sharp）：
//   cd scripts && node -e 'import("sharp").then(async({default:s})=>{const r=f=>s(f).removeAlpha().raw().toBuffer({resolveWithObject:true});const a=await r("../docs/candy-ab-export.png"),b=await r("../docs/candy-ab-web.png");let sum=0,mx=0,d=0,n=0;for(let i=0;i<a.data.length;i+=3){const x=Math.abs(a.data[i]-b.data[i])+Math.abs(a.data[i+1]-b.data[i+1])+Math.abs(a.data[i+2]-b.data[i+2]);sum+=x;if(x>mx)mx=x;n++;if(x>12)d++;}console.log("每通道平均绝对差",(sum/n/3).toFixed(3),"| 最大单像素差",mx,"| 可见差异像素",(d/n*100).toFixed(2)+"%")})'
//
// 注意 stage() 会抹掉 spawnCandyAt 的随机自转，否则测的是姿态差而不是压缩差。
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const BASE = process.argv[2] || 'http://localhost:8080';
const candidates = [
  process.env.PLAYWRIGHT_DIR,
  fileURLToPath(new URL('../node_modules/playwright', import.meta.url)),
  '/tmp/qwenwork/node_modules/playwright',
].filter(Boolean).filter(existsSync);
let chromium;
try { ({ chromium } = await import('playwright')); }
catch {
  if (!candidates.length) { console.error('需要 playwright：npm i -D playwright（或设 PLAYWRIGHT_DIR）'); process.exit(2); }
  ({ chromium } = await import('file://' + candidates[0] + '/index.mjs'));
}

const browser = await chromium.launch({ channel: 'chrome', args: ['--use-gl=angle'] });
// 必须屏蔽 SW：缓存命中时 transferSize=0，A/B 的「下载体积」会全变 0（实测踩过）
const shots = {};
for (const variant of ['export', 'web']) {
  const page = await browser.newPage({ viewport: { width: 800, height: 800 }, deviceScaleFactor: 2, serviceWorkers: 'block' });
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.goto(`${BASE}/webxr/candy.html?debug=1&probe=1&assets=${variant}`, { waitUntil: 'load', timeout: 90000 });
  await page.waitForFunction(() => !!window.__candyDebug, null, { timeout: 60000 });
  const st = await page.evaluate(() => window.__candyDebug.stage(null, { h: 0.42, d: 0.95 }));
  const file = fileURLToPath(new URL(`../docs/candy-ab-${variant}.png`, import.meta.url));   // 不能用 .pathname：目录名含空格会变成 %20 并误建目录
  await page.screenshot({ path: file, clip: { x: 90, y: 120, width: 620, height: 620 } });
  const bytes = await page.evaluate(() => performance.getEntriesByType('resource').filter((r) => r.name.includes('.glb')).reduce((a, r) => a + (r.transferSize || r.encodedBodySize || 0), 0));
  shots[variant] = { file: `docs/candy-ab-${variant}.png`, ...st, glbKB: Math.round(bytes / 1024), errs };
  await page.close();
}
await browser.close();
console.log(JSON.stringify(shots, null, 1));
console.log(shots.export.glbKB && `GLB 下载：${shots.export.glbKB}KB → ${shots.web.glbKB}KB（${(100 - shots.web.glbKB / shots.export.glbKB * 100).toFixed(0)}%↓）`);
console.log(shots.export.tris === shots.web.tris && shots.export.calls === shots.web.calls ? '几何与绘制批次一致 ✔' : '几何/批次不一致 ✘');
