// Quest 部署用的静态服务器 + probe 汇聚点。
//
// 页面里 probeEvt() 会把事件以图片请求打到 `/__xrev?n=<事件>&d=<json>`（星核页与 candy 页都实现了）。
// 默认提示星核页；candy 已迁至 cpufreestyle/candy-match3-mr，验它时加 --page=webxr/candy.html。
// 用 python3 -m http.server 也能拿到（会混在访问日志里、并返回 404），但真机上要长时间盯帧率，
// 所以这里做两件事：把 probe 事件解码成一行行可读日志 + 回 1x1 GIF 让页面干净。
//
// 用法：node scripts/serve-with-probes.mjs [port]      # 站点根 = 仓库根（页面用 ../design、../assets 相对路径）
//       配合 adb reverse tcp:<port> tcp:<port>，Quest 浏览器打开 http://localhost:<port>/webxr/index.html?probe=1
//
//   --lan     监听 0.0.0.0，同 Wi-Fi 的头显可直连（不依赖 USB / adb reverse）
//   --https   自签证书。必要是因为 WebXR 只在安全上下文里可用：
//             http://<局域网IP> 不是安全上下文，`navigator.xr` 直接是 undefined，
//             到那时候「AR 不可用」是环境限制，不是页面问题——测出来的结论会假。
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import url from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.argv[2] || 8080);
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.glb': 'model/gltf-binary', '.png': 'image/png', '.jpg': 'image/jpeg', '.css': 'text/css' };
const GIF1x1 = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

const LAN = process.argv.includes('--lan');
const WANT_HTTPS = process.argv.includes('--https');
const started = Date.now();
let hits = 0, probes = 0;

function certPair() {
  const dir = path.join(os.tmpdir(), 'candy-probe-cert');
  const key = path.join(dir, 'key.pem'), crt = path.join(dir, 'cert.pem');
  if (fs.existsSync(key) && fs.existsSync(crt)) return { key, crt };
  fs.mkdirSync(dir, { recursive: true });
  const ips = Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address);
  const cn = ips[0] || '127.0.0.1';
  const san = ['DNS:localhost', 'IP:127.0.0.1', ...ips.map((a) => 'IP:' + a)].join(',');
  const r = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', crt,
    '-days', '365', '-subj', `/CN=${cn}`, '-addext', `subjectAltName=${san}`], { encoding: 'utf8' });
  if (r.status !== 0) { console.error('自签证书生成失败（需要 openssl）：' + (r.stderr || '').trim().split('\n').pop()); process.exit(1); }
  return { key, crt };
}

const handler = (req, res) => {
  const u = new URL(req.url, 'http://localhost');
  /* 别把诊断请求算进 hits：上一版 /__hits 自己也 +1，于是「设备一次都没访问」被报成
     「收到 1 次请求」，把一个干净的阴性结论搅成了误导性的阳性。 */
  if (u.pathname !== '/__hits') hits++;

  if (u.pathname === '/__hits') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ hits, probes, started })); return;
  }
  // ---- probe 上报通道 ----
  if (u.pathname === '/__xrev') {
    probes++;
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
  /* 真机排查：只有 probe 计数时看不到「设备到底取了什么」。上一轮 Quest 上就是
     「1 次请求、0 次 probe」——没有访问行就分不出是只拉了 html 还是模块图都没起来。 */
  if (process.env.PROBE_LOG === '1') console.log(`[req +${((Date.now() - started) / 1000).toFixed(1)}s] ${req.method} ${u.pathname}${u.search} <- ${req.socket.remoteAddress}`);
  const file = path.resolve(ROOT, rel);
  if (!file.startsWith(ROOT + path.sep) && file !== ROOT) { res.writeHead(403).end('forbidden'); return; }
  fs.stat(file, (err, st) => {
    if (process.env.PROBE_LOG === '1') console.log(`[res +${((Date.now() - started) / 1000).toFixed(1)}s] ${err || !st.isFile() ? 404 : 200} ${u.pathname}${u.search}`);
    if (err || !st.isFile()) { res.writeHead(404, { 'content-type': 'text/plain' }).end('not found'); return; }
    res.writeHead(200, {
      'content-type': MIME[path.extname(file)] || 'application/octet-stream',
      'content-length': st.size,
      // Quest 浏览器会缓存 GLB，改动资产后不想手动清缓存就带上 mtime 作 query；这里干脆不缓存
      'cache-control': 'no-cache',
    });
    fs.createReadStream(file).pipe(res);
  });
};

const PAGE = (() => { const i = process.argv.findIndex((a) => a.startsWith('--page=')); return i > 0 ? process.argv[i].slice(7) : 'webxr/index.html'; })();
const onListen = () => {
  const scheme = WANT_HTTPS ? 'https' : 'http';
  const ips = Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address);
  console.log(`serve ${ROOT} on ${scheme}://localhost:${PORT}  (probe 事件会打印在这里)`);
  if (LAN) console.log(`局域网：${ips.map((a) => `${scheme}://${a}:${PORT}/${PAGE}?probe=1`).join('\n        ')}`);
  else console.log(`Quest: adb reverse tcp:${PORT} tcp:${PORT} → ${scheme}://localhost:${PORT}/${PAGE}?probe=1`);
  if (LAN && WANT_HTTPS) console.log('        （自签证书：头显浏览器会警告，选「高级 → 继续访问」即可；WebXR 需要 https 或 localhost 才算安全上下文）');
};
const server = WANT_HTTPS
  ? https.createServer({ key: fs.readFileSync(certPair().key), cert: fs.readFileSync(certPair().crt) }, handler)
  : http.createServer(handler);
server.listen(PORT, LAN ? '0.0.0.0' : '127.0.0.1', onListen);
