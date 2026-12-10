// Quest 部署用的静态服务器 + probe 汇聚点。
//
// 页面里 probeEvt() 会把事件以图片请求打到 `/__xrev?n=<事件>&d=<json>`（见 webxr/candy.html）。
// 用 python3 -m http.server 也能拿到（会混在访问日志里、并返回 404），但真机上要长时间盯帧率，
// 所以这里做两件事：把 probe 事件解码成一行行可读日志 + 回 1x1 GIF 让页面干净。
//
// 用法：node scripts/serve-with-probes.mjs [port]      # 站点根 = 仓库根（页面用 ../design、../assets 相对路径）
//       配合 adb reverse tcp:<port> tcp:<port>，Quest 浏览器打开 http://localhost:<port>/webxr/candy.html?probe=1
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.argv[2] || 8080);
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.glb': 'model/gltf-binary', '.png': 'image/png', '.jpg': 'image/jpeg', '.css': 'text/css' };
const GIF1x1 = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

const started = Date.now();
http.createServer((req, res) => {
  const u = new URL(req.url, 'http://localhost');

  // ---- probe 上报通道 ----
  if (u.pathname === '/__xrev') {
    const name = u.searchParams.get('n') || '?';
    let data = u.searchParams.get('d') || '';
    try { data = JSON.stringify(JSON.parse(data)); } catch (e) { /* 原样打印 */ }
    console.log(`[probe +${((Date.now() - started) / 1000).toFixed(1)}s] ${name} ${data}`);
    res.writeHead(200, { 'content-type': 'image/gif', 'cache-control': 'no-store', 'access-control-allow-origin': '*' });
    res.end(GIF1x1);
    return;
  }

  // ---- 静态文件（限制在仓库根内，拒绝越界）----
  const rel = decodeURIComponent(u.pathname).replace(/^\/+/, '') || 'index.html';
  const file = path.resolve(ROOT, rel);
  if (!file.startsWith(ROOT + path.sep) && file !== ROOT) { res.writeHead(403).end('forbidden'); return; }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { 'content-type': 'text/plain' }).end('not found'); return; }
    res.writeHead(200, {
      'content-type': MIME[path.extname(file)] || 'application/octet-stream',
      'content-length': st.size,
      // Quest 浏览器会缓存 GLB，改动资产后不想手动清缓存就带上 mtime 作 query；这里干脆不缓存
      'cache-control': 'no-cache',
    });
    fs.createReadStream(file).pipe(res);
  });
}).listen(PORT, '127.0.0.1', () => {
  console.log(`serve ${ROOT} on http://localhost:${PORT}  (probe 事件会打印在这里)`);
  console.log(`Quest: adb reverse tcp:${PORT} tcp:${PORT} → http://localhost:${PORT}/webxr/candy.html?probe=1`);
});
