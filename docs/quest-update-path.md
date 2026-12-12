# 头显侧的更新链路（Quest / PICO）

页面本体走 GitHub Pages，桌面上是 PWA 图标（或 `quest-launcher` 的启动器 APK）。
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
webxr/candy.html   const ASSET_V = N        // 资源版本
sw.js              const CANDY_ASSET_V = N  // 必须一致
sw.js              const CACHE = '...-vM'   // 改了预缓存清单就要 bump
```

**bump `ASSET_V` 不只是刷新缓存，它是「绕开设备上旧 worker 缓存键」的机制**：
URL 从 `?v=1` 变成 `?v=2`，旧 worker 的缓存命中不到，只能回落到网络，于是新版必然落地。
代价是一次资产重下载（当前 GLB 合计 4.63 MB）。`scripts/verify-candy-sw-heal.mjs` 的第 [0] 步会断言这两个数字一致。

## 验证命令

```bash
node scripts/verify-candy-sw-heal.mjs                       # 主仓站点根
node scripts/verify-candy-sw-heal.mjs ../candy-match3-mr     # 独立仓库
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

`scripts/verify-candy-sw-heal.mjs` 现在第一步就是**慢网络用例**（服务端故意延迟 7s）：
断言页面照常起来 **且 `sw_heal` 必须为 0**，专门守这条回归。

## 头显上如果还是旧版

按代价从小到大：

1. 完全退出应用再点图标（让 worker 有一次检查更新的机会）；
2. 浏览器里打开同一地址，硬刷新；
3. 浏览器 → 应用/网站数据 → 清除，然后重新「添加到库」。

`?probe=1` 时 `device_info` 里的 `glbMB` 与 `assetSrc` 能立刻告诉你设备实际加载的是哪套资产。

## 还没被证明的

**Quest 真机上没有跑过。** 本轮设备侧只有 PICO SpaceOS 模拟器（`emulator-5554 / model:swan`），
`adb` 里没有 Quest，mDNS 也没发现。上面所有结论来自真 Chromium + 真 PICO 浏览器的行为，
但「Quest 上旧 worker 会不会以别的方式表现」仍未验证。设备接上后：

```bash
node scripts/quest-acceptance.mjs --install
```
