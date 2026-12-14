/* 星核升维 · PWA service worker
 *
 * 目标：Quest「添加到库」后从桌面冷启动可离线进游戏（约 15MB 资产预缓存）。
 * 策略：
 *   - 导航请求（HTML）：network-first —— 保证站点更新后首次打开就拿到新版，
 *     离线时回落缓存的 index.html。
 *   - 其它同源 GET：cache-first + 回填。GLB 的 URL 带页面拼的 ?v=ASSET_V，
 *     清单必须与页面一致：升级资产时同时改 PRECACHE 的 ?v 并 bump CACHE。
 *   - 跨版本：activate 删除非当前版本的缓存，避免存储翻倍。
 */
const CACHE = 'starcore-pwa-v7';   // v7：补 xr-orient.js 进离线清单（candy 侧文档写明的待办，动态 import 自此可离线命中）。
//                                 改清单必须同时 bump，否则离线装不到新文件。
const ASSET_V = 11; // 与 webxr/index.html 的 ASSET_V 保持一致
/* 站点根从 worker 自身位置推导：仓库站点是 '/'，GitHub 项目页是 '/candy-match3-mr/'。
   写死绝对路径会在项目页下整份预缓存错位——离线首开时表现为「断网进不去」，很难归因。 */
const ROOT = new URL('./', self.location).href;
const U = (p) => ROOT + p.replace(/^\//, '');
const V = (p) => `${U(p)}?v=${ASSET_V}`;
const CANDY_ASSET_V = 2;          // 与 webxr/candy.html 的 ASSET_V 保持一致（改了 GLB 两边同时 +1）
const CV = (p) => `${U(p)}?v=${CANDY_ASSET_V}`;

const PRECACHE = [
  U('/webxr/'),
  U('/webxr/index.html'),
  U('/webxr/manifest.json'),
  U('/webxr/icons/icon-192.png'),
  U('/webxr/icons/icon-512.png'),
  U('/webxr/icons/maskable-512.png'),
  // 必须与页面实际请求的 URL 完全一致：index.html 取的是 ?v=1，清单里漏了版本，离线首开就会 miss
  U('/design/starcore.shared.json?v=1'),
  U('/webxr/vendor/three/build/three.module.js'),
  U('/webxr/vendor/three/examples/jsm/loaders/GLTFLoader.js'),
  U('/webxr/vendor/three/examples/jsm/utils/BufferGeometryUtils.js'),
  U('/webxr/vendor/three/examples/jsm/environments/RoomEnvironment.js'),
  U('/webxr/vendor/three/examples/jsm/webxr/XRControllerModelFactory.js'),
  U('/webxr/vendor/three/examples/jsm/libs/motion-controllers.module.js'),
  U('/webxr/vendor/three/examples/jsm/postprocessing/EffectComposer.js'),
  U('/webxr/vendor/three/examples/jsm/postprocessing/RenderPass.js'),
  U('/webxr/vendor/three/examples/jsm/postprocessing/ShaderPass.js'),
  U('/webxr/vendor/three/examples/jsm/postprocessing/MaskPass.js'),
  U('/webxr/vendor/three/examples/jsm/postprocessing/UnrealBloomPass.js'),
  U('/webxr/vendor/three/examples/jsm/postprocessing/OutputPass.js'),
  U('/webxr/vendor/three/examples/jsm/postprocessing/Pass.js'),
  U('/webxr/vendor/three/examples/jsm/shaders/CopyShader.js'),
  U('/webxr/vendor/three/examples/jsm/shaders/LuminosityHighPassShader.js'),
  U('/webxr/vendor/three/examples/jsm/shaders/OutputShader.js'),
  ...[1, 2, 3, 4, 5, 6, 7].map((i) => V(`/assets/models/starcore/core-lv${i}/final.glb`)),
  V('/assets/models/starcore/core-lv8-rainbow/final.glb'),

  // ---- 糖果 MR（webxr/candy.html）：独立页面，共用这一个 worker（scope 只能是站点根，
  //      否则接管不到 /design 与 /assets 下的请求）----
  U('/webxr/candy.html'),
  U('/webxr/candy.manifest.json'),
  U('/webxr/icons/candy-192.png'),
  U('/webxr/icons/candy-512.png'),
  U('/webxr/icons/candy-maskable-512.png'),
  U('/webxr/candy-engine.js'),
  U('/webxr/candy-fx.js'),
  U('/webxr/candy-hand.js'),
  U('/webxr/candy-device.js'),
  U('/webxr/xr-orient.js'),   // candy.html 动态 import 它做姿态操控；缺文件时页面会降级成「只换糖不转盘子」
  CV('design/candy.shared.json'),   // 同上：candy.html 用 ?v=ASSET_V 请求
  ...['candy-red', 'candy-blue', 'candy-green', 'candy-yellow', 'candy-purple', 'candy-orange',
      'candy-special-striped-h', 'candy-special-striped-v', 'candy-special-wrapped',
      'candy-special-cross', 'candy-special-color-bomb'].map((n) => CV(`assets/web/${n}.glb`)),
];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    const results = await Promise.allSettled(PRECACHE.map(async (u) => c.add(new Request(u, { cache: 'reload' }))));
    const failed = PRECACHE.filter((_, i) => results[i].status === 'rejected');
    // 缺文件要能被发现——离线清单悄悄漏项是最难查的一类问题
    if (failed.length) console.warn('[sw] 预缓存缺失：', failed.join(', '));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || !req.url.startsWith(self.location.origin)) return;
  const url = new URL(req.url);
  // 只接管游戏相关路径，站点其它内容不受影响
  if (!/(^|\/)(webxr|design|assets)\//.test(url.pathname)) return;   // 项目页站点根带前缀，不能要求行首 /

  if (req.mode === 'navigate') {
    const navKey = url.pathname;   // 按页面自身路径缓存：写死 index.html 会让糖果页覆盖星核页
    e.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(navKey, copy));
          return res;
        })
        .catch(() => race(caches.match(navKey), 2500).then((hit) => hit || race(caches.match(U('webxr/index.html')), 2500)))
    );
    return;
  }
  // PICO 浏览器（Chromium 138 / WebLayer）实测：force-stop 之后旧进程写入的缓存条目，
  // 读体可能永不 resolve——命中一旦挂住整页就卡死。所以命中必须限时，超时即退回网络。
  e.respondWith(
    race(caches.match(req), 2500).then(
      (hit) =>
        hit ||
        race(fetch(req), 12000).then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy).catch(() => {}));
          }
          return res;
        })
    )
  );
});

/** 给 Cache/Network 操作套一个上限：宁可多走一次网络，也不要永远不返回 */
function race(p, ms) {
  return Promise.race([
    Promise.resolve(p).catch(() => null),
    new Promise((res) => setTimeout(() => res(null), ms)),
  ]);
}
