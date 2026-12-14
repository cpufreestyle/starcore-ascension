# 头显侧的更新链路（Quest / PICO）

> **注**：文中 `../candy-match3-mr/scripts/...` 形式的命令指向糖果仓（相对本仓目录可直接跑）。
> 脚本随糖果 MR 一起迁至 `cpufreestyle/candy-match3-mr`；星核侧对应工具是
> `scripts/serve-with-probes.mjs`（起服务 + 探针汇聚）与 `scripts/sync-pages.mjs`（发布一致性核对）。


页面本体走 GitHub Pages，桌面上是 PWA 图标（启动器 APK 方案已随糖果迁至 `cpufreestyle/candy-match3-mr`）。
**推 `candy-match3-mr` 的 `main` = 更新头显上那个图标打开的内容**，不需要重新装机、不需要重新构建 APK。

## 为什么「推上去」不等于「设备立刻是新的」

设备上装着的旧版带着**旧的 Service Worker**。它可能在两种情况下把新版挡住：

1. **旧缓存条目本身读取挂死**——实测过：PICO 浏览器被 `force-stop` 后，旧 worker 的缓存条目读取永不返回，
   页面停在近乎纯黑的底色上（这就是「模拟器黑屏」的第一半成因）。
2. **旧 worker 用旧缓存键命中过期文件**——它会拿自己缓存里的**旧页面**回给你，新代码根本到不了设备。

## 现在页内有三层兜底（都有测试）

| 层 | 做法 | 挡住哪种 |
|---|---|---|
| 请求限时 | 真源取三次，每次 6s（`default → reload → 打散缓存键`） | 条目读取挂死 |
| 自愈重载 | 三次全挂 → 卸载所有 worker + 清所有 Cache → **重载一次**（`sessionStorage` 记时间戳，10 分钟内只自愈一次，不会循环） | 旧 worker 顶住新版 |
| 可读的失败 | 自愈也没救回来时，画面上显示原因与下一步（不再只是黑屏） | 归因困难 |

`sw.js` 侧另有：缓存命中 2.5s / 回填 12s 限时，激活时 `caches.delete` 掉旧版本缓存，`skipWaiting + clients.claim`。

## 发版要同时改的两处

```
webxr/index.html   const ASSET_V = N        // 资源版本
sw.js              const CANDY_ASSET_V = N  // 必须一致
sw.js              const CACHE = '...-vM'   // 改了预缓存清单就要 bump
```

**bump `ASSET_V` 不只是刷新缓存，它是「绕开设备上旧 worker 缓存键」的机制**：
URL 从 `?v=1` 变成 `?v=2`，旧 worker 的缓存命中不到，只能回落到网络，于是新版必然落地。
代价是一次资产重下载（星核 8 级 HD GLB 合计约 14 MB）。sw 侧回归（原 `verify-candy-sw-heal.mjs`，现居 `cpufreestyle/candy-match3-mr`）会断言这两个数字一致。

## 验证命令

```bash
node scripts/sync-pages.mjs --check                         # 只读核对，不改盘
node scripts/sync-pages.mjs --check --live              # 星核：清单/发布目录/线上三处一致性
```

它自建一个可在「legacy 挂死 worker」与「仓库真 worker」之间切换的服务，用真浏览器走四步：

1. 版本一致性断言；
2. **复现**：装 legacy worker → 9 秒起不来（确认测的是真故障，不是空跑）；
3. **自愈**：把 `/sw.js` 切成新版，页面自己恢复（实测：3 次 `shared_retry` → 1 次 `sw_heal` → 就绪）；
4. 恢复后必须**真的能玩**：真实点击换糖生效、`desync()=0`、只剩新版缓存、worker 注册数 1。

两个仓库各 10 条断言全过（独立仓库那份现存缓存名 `candy-pwa-v4`，主仓 `starcore-pwa-v5`）。

## 超时预算要容得下真实延迟（本轮线上踩到）

发布后线上首开报 `shared.json: 6000ms 无响应`。**不是挂死，是纯延迟**：GitHub Pages 冷 CDN 对该文件
首字节实测 `2.8s / 5.0s / 7.0s` 三次递增，而上一版给每次重试都设了 6s——正好卡在阈值上，
把「慢」误判成「挂死」，进而触发自愈重载。现改为 **8s（首试，走缓存/worker）+ 20s + 20s（两次走网络）**。

判断依据是「缓存命中本该毫秒级」：首试只给 8s，是因为真挂死时要尽快进自愈；
后两次给 20s，是因为它们已经明确在打网络。

原 `verify-candy-sw-heal.mjs`（现居 `cpufreestyle/candy-match3-mr`）第一步就是**慢网络用例**（服务端故意延迟 7s）：
断言页面照常起来 **且 `sw_heal` 必须为 0**，专门守这条回归。

## 头显上如果还是旧版

按代价从小到大：

1. 完全退出应用再点图标（让 worker 有一次检查更新的机会）；
2. 浏览器里打开同一地址，硬刷新；
3. 浏览器 → 应用/网站数据 → 清除，然后重新「添加到库」。

`?probe=1` 时 `device_info` 里的 `glbMB` 与 `assetSrc` 能立刻告诉你设备实际加载的是哪套资产。

## Quest 3 真机首轮（本轮）

设备 `2G0YC1ZF990FRH`（Quest 3 / Android 14 / `com.oculus.browser` = OculusBrowser 156 / Chromium 156）。
`adb reverse` + CDP（`localabstract:chrome_devtools_remote`）直接驱动真浏览器：

**已证明的（真机，非模拟）**
- 安全上下文 + `navigator.xr` 在位，`isSessionSupported`：**immersive-ar = true、immersive-vr = true**
- 线上 Pages 版在真机加载：**11 个 GLB / 4485 KB / 64 mesh / 视觉与引擎错位 0**、HUD 正常
- `sw.js` 服务工作者在真机注册成功（target 列表里能看到）

**被环境挡住、没测到的**
- AR 会话**建立过程本身**：请求返回 `There is already an active, immersive XRSession`——
  上一次点击进了沉浸式把 CDP target 切走、会话没随页面重载释放。这说明**能进**（否则不会有「已有活动会话」），
  但 `environmentBlendMode` / `enabledFeatures` / XR 内帧率 / 手关节 这几项**没拿到数**，不能当作已达标。
- 反复的 `mWakefulness=Asleep` + `mProximityPositive=false`：头显摘下约 1 分钟即睡，睡着时浏览器**根本不加载页面**
  （服务一次请求都收不到）。前两轮各空跑 150s 就是这个原因。

**据此给脚本加的前置守卫**：跑之前先 `KEYCODE_WAKEUP` + 读 `dumpsys power`，
佩戴未确认时直接打印「请戴上头显」，不再空等。
判分用的 `/__hits` 也修了假阳性：原先把自己的诊断请求算进 hits，把「设备零访问」报成「收到 1 次请求」。

**要拿到那几项缺失数据，需要一次「戴着头显」的连续采集**：
```bash
node ../candy-match3-mr/scripts/quest-acceptance.mjs --seconds=120
```

## 还没被证明的

**Quest 真机上没有跑过。** 本轮设备侧只有 PICO SpaceOS 模拟器（`emulator-5554 / model:swan`），
`adb` 里没有 Quest，mDNS 也没发现。上面所有结论来自真 Chromium + 真 PICO 浏览器的行为，
但「Quest 上旧 worker 会不会以别的方式表现」仍未验证。设备接上后：

```bash
node ../candy-match3-mr/scripts/quest-acceptance.mjs --install
```
