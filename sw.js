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
const CACHE = 'starcore-pwa-v1';
const ASSET_V = 10; // 与 webxr/index.html 的 ASSET_V 保持一致
const V = (p) => `${p}?v=${ASSET_V}`;

const PRECACHE = [
  '/webxr/',
  '/webxr/index.html',
  '/webxr/manifest.json',
  '/webxr/icons/icon-192.png',
  '/webxr/icons/icon-512.png',
  '/webxr/icons/maskable-512.png',
  '/design/starcore.shared.json',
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
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting())
  );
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
    e.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put('/webxr/index.html', copy));
          return res;
        })
        .catch(() => caches.match('/webxr/index.html'))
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
