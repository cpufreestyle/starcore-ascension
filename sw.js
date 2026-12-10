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
const CACHE = 'starcore-pwa-v2';   // v2：加入糖果 MR 预缓存 + 导航按路径各自缓存
const ASSET_V = 10; // 与 webxr/index.html 的 ASSET_V 保持一致
const V = (p) => `${p}?v=${ASSET_V}`;
const CANDY_ASSET_V = 1;          // 与 webxr/candy.html 的 ASSET_V 保持一致（改了 GLB 两边同时 +1）
const CV = (p) => `${p}?v=${CANDY_ASSET_V}`;

const PRECACHE = [
  '/webxr/',
  '/webxr/index.html',
  '/webxr/manifest.json',
  '/webxr/icons/icon-192.png',
  '/webxr/icons/icon-512.png',
  '/webxr/icons/maskable-512.png',
  // 必须与页面实际请求的 URL 完全一致：index.html 取的是 ?v=1，清单里漏了版本，离线首开就会 miss
  '/design/starcore.shared.json?v=1',
  '/webxr/vendor/three/build/three.module.js',
  '/webxr/vendor/three/examples/jsm/loaders/GLTFLoader.js',
  '/webxr/vendor/three/examples/jsm/utils/BufferGeometryUtils.js',
  '/webxr/vendor/three/examples/jsm/environments/RoomEnvironment.js',
  '/webxr/vendor/three/examples/jsm/webxr/XRControllerModelFactory.js',
  '/webxr/vendor/three/examples/jsm/libs/motion-controllers.module.js',
  '/webxr/vendor/three/examples/jsm/postprocessing/EffectComposer.js',
  '/webxr/vendor/three/examples/jsm/postprocessing/RenderPass.js',
  '/webxr/vendor/three/examples/jsm/postprocessing/ShaderPass.js',
  '/webxr/vendor/three/examples/jsm/postprocessing/MaskPass.js',
  '/webxr/vendor/three/examples/jsm/postprocessing/UnrealBloomPass.js',
  '/webxr/vendor/three/examples/jsm/postprocessing/OutputPass.js',
  '/webxr/vendor/three/examples/jsm/postprocessing/Pass.js',
  '/webxr/vendor/three/examples/jsm/shaders/CopyShader.js',
  '/webxr/vendor/three/examples/jsm/shaders/LuminosityHighPassShader.js',
  '/webxr/vendor/three/examples/jsm/shaders/OutputShader.js',
  ...[1, 2, 3, 4, 5, 6, 7].map((i) => V(`/assets/models/starcore/core-lv${i}/final.glb`)),
  V('/assets/models/starcore/core-lv8-rainbow/final.glb'),

  // ---- 糖果 MR（webxr/candy.html）：独立页面，共用这一个 worker（scope 只能是站点根，
  //      否则接管不到 /design 与 /assets 下的请求）----
  '/webxr/candy.html',
  '/webxr/candy.manifest.json',
  '/webxr/icons/candy-192.png',
  '/webxr/icons/candy-512.png',
  '/webxr/icons/candy-maskable-512.png',
  '/webxr/candy-engine.js',
  '/webxr/candy-fx.js',
  '/webxr/candy-hand.js',
  CV('/design/candy.shared.json'),   // 同上：candy.html 用 ?v=ASSET_V 请求
  ...['candy-red', 'candy-blue', 'candy-green', 'candy-yellow', 'candy-purple', 'candy-orange',
      'candy-special-striped-h', 'candy-special-striped-v', 'candy-special-wrapped',
      'candy-special-cross', 'candy-special-color-bomb'].map((n) => CV(`/assets/web/${n}.glb`)),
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
  if (!/^\/(webxr|design|assets)\//.test(url.pathname)) return;

  if (req.mode === 'navigate') {
    const navKey = url.pathname;   // 按页面自身路径缓存：写死 index.html 会让糖果页覆盖星核页
    e.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(navKey, copy));
          return res;
        })
        .catch(() => caches.match(navKey).then((hit) => hit || caches.match('/webxr/index.html')))
    );
    return;
  }
  e.respondWith(
    caches.match(req).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
    )
  );
});
