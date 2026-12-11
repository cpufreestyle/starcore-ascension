# Quest 3 部署与 MR/AR 验收

## 先说结论：Spatial APK 装不到 Quest，WebXR 版可以

| | 能否跑在 Quest 3 | 原因 |
|---|---|---|
| `spatial-app/`（Kotlin Spatial APK） | **不能** | `minSdk = 35`（Android 15），Quest 地平线系统基于 Android 10；且 Spatial 运行时类由 PICO OS 框架提供（实测非 PICO 设备起即 `NoClassDefFoundError: com.spatial.app.SpatialContainerInfo`） |
| `webxr/`（Three.js WebXR 版） | **能** | Quest Browser 支持 `immersive-vr` 与 `immersive-ar` 透视，含 hit-test / anchors / plane-detection / 手跟踪 |

画面质量上 `webxr/` 也是浏览器端最好的那一版：8 级 Tripo GLB + PBR 贴图，
无屏幕后期 bloom，发光靠自发光壳层，在头显里能保持 90Hz 预算。

## 路线 1（推荐，完全不依赖外网）：adb reverse + localhost

WebXR 要求安全上下文：HTTPS 或 **经 adb reverse 的 localhost**。后者不需要证书、不需要 DNS、
不受本机海外路由影响，是网络受限环境下最稳的一条。

```bash
export PATH="/opt/homebrew/bin:$PATH"
cd "/Users/a1-6/AI Shared/repo/gamejam-2027"

# 1) 起静态服务（站点根必须是仓库根，页面里用的是 ../design、../assets 相对路径）
python3 -m http.server 8080 --bind 127.0.0.1 &

# 2) Quest 开 USB 调试并连线后，把端口反向映射到头显自身
adb devices                       # 确认 Quest 序列号在列
adb reverse tcp:8080 tcp:8080

# 3) 在 Quest Browser 打开：
#    http://localhost:8080/webxr/index.html
```

进页面后右下角应出现「进入 VR」和「进入 MR（透视）」两个按钮（都已 ≥56px，注视可点）。
按钮变灰表示 `isSessionSupported` 返回 false——先确认地址是 `localhost` 而不是局域网 IP。

## 路线 2：QW Pages 已发布站点

`https://3yjvevrl.qwenwork.host/`（根路径自动跳转 `webxr/index.html`）

注意：本机所在网络目前**海外路由不通**（`github.com` 经代理回 503/000，
`cdn.jsdelivr.net` 同样连不上），所以我无法从这台机器回取验证该域名可达性。
请在 Quest 上直接打开确认。

## 路线 3：GitHub Pages

`https://cpufreestyle.github.io/starcore-ascension/webxr/`
国内网络下经常连不上，仅作备用。

## MR / AR 已实现到什么程度

| 能力 | 状态 | 说明 |
|---|---|---|
| `immersive-ar` 透视 | 已实现 | 会话设 `scene.background = null`，棋盘待放置 |
| hit-test 放棋盘 | 已实现 | 视空间射线 + reticle，扣扳机/捏合落到真实平面 |
| 锚点持久化 | 已实现（本轮修通） | 命中后建锚点锁定；原判定 `pos.constructor.fromMatrix` 恒为 false，此前锚点从未建立 |
| plane-detection | 已申请 + 已修 | **本轮补上 `session.initiateRoomCapture()`**——Meta 不先调它，`detectedPlanes` 恒空 |
| 放置后微调 | 已实现 | 点 HUD「调整」进入：**双手捏住=Grab & Twist**（平移=移动含升降 / 拧=旋转 / 张开=缩放）；单指拖拽（±1.2m 限幅）；面板按钮 ⟲⟳↑↓－＋重置完成 |
| 手柄 / 手跟踪 | 已实现 | 射线自绘 + `getController(i)` 的 `select`；Quest 捏合同样触发 select（MDN：裸手 pinch 即 primary action）。手位置统一走 `handPositions()`：裸手取 **wrist 关节 pose**（`XRInputSource.hand`）、手柄退 grip 空间；两手按 `handedness` 分固定左右槽——`inputSources` 数组顺序不保证 0=左，错位会让旋转方向反号 |

### 手势验收项（真机待补）

- **A9 双手捏合抓握**：不拿手柄，双手同时 pinch 按住 → 平移/拧/张开应直接挪动、旋转、缩放棋盘；任一松手即退出
- **A10 单手食指捏合点核**：食指指向星核 + 捏合 = 选中/合成（与扳机同一条 select 路径）
- 已知风险：Quest 系统可能把手指捏合同时当作系统级事件（transient pointer），若观察到"抓棋盘时弹出系统菜单"即为竞争，需要加 `inputSource.hand` 与 controller 的优先级判断
- 桌面已验**接线**（`__sc.handSim` 喂两手坐标）：平移 (+0.3,−0.2) 精确落到棋盘 (0.3, 1.05, −1.55)、张开钳到上限 2.5、GW 数学 7 项断言全绿；**未验** wrist 在真机的帧率与抖动

### MR 调整的坐标约定

WebXR 的 anchor 是**不可变**的——没有"移动锚点"这种操作。所以调整走
「锚点位姿 ∘ 本地偏移」的复合：锚点继续负责把棋盘钉在现实世界，
偏移只影响最终变换。这样玩家微调过的位置在头显走动、参考空间重定位后
依然稳定，不会每次都被拽回锚点原点。

调整面板挂在 `scene` 而不是 `xrGroup`：AR 下 `xrGroup` 被缩到 `AR_SCALE≈0.16`，
挂在里面的按钮会变成 4cm 见方、射线几乎瞄不到；scene 空间保持真实尺寸。
| 会话内文字提示 | 已修 | Quest/PICO 无 DOM Overlay，提示改为画进 3D HUD（已像素级验证） |
| `dom-overlay` | optional 申请 | 支持则用，不支持不影响 |

## PICO Space Pro 兼容（2026-12-02 发布，已查证）

| 维度 | Space Pro 实况 | 对本作的影响 |
|---|---|---|
| 系统 | **PICO OS 6** | Kotlin Spatial SDK 6.3.4 正是 OS 6 线（`project compat` Target series 6.3 ✓）；`minSdk 35` 能否装上取决于其 Android API level（官方未公布数字），**待真机确认** |
| 应用形态 | 官方六类入口含 **Web / WebXR / OpenXR / Android** | 网页版与 Spatial APK **双路线都成立** |
| GPU/内存 | 骁龙至尊空间计算处理器（**Adreno 840**）+ 16GB LPDDR5X | 性能远高于 Quest 3——已加**设备画像** `XR_DEVICE`：判定 `pico-space-pro` 时阴影 2048、粒子 1.4×、foveation −0.2、自动降档收紧到 1 档（不做"关阴影"极端降载） |
| 显示 | 单眼 3840×3552 Micro-OLED（40 PPD） | 4K 级/眼。当前 HD 重贴 baseColor 为 2K（按 Quest 显存降采样过）；**预留 4K 纹理变体**，真机确认收益后再重下载，不先花 160 积分赌收益 |
| 感知 | 自研 PICO Luna：VST 10ms、空间锚点持久化、动态网格、裸手/眼动 | MR 锚定与手势有芯片级支撑；wrist 关节位姿的浏览器暴露情况待真机验（A9/A10） |
| 生态 | 官方接入 **Tripo3D** 3D 生成；PICO CLI + Spatial Vibe Coding | 本作管线（Tripo API 出资产 + pico-cli 建工程）**与官方推荐路线同构**，报名/路演叙事可直接引用 |

设备画像判定优先级：GPU 串（Adreno 840 / SM8850 为该 SoC 独有）> UA 关键词；PICO 4 Ultra 与 Quest 3 同为 Adreno 740，基线一致无需区分。`?probe=1` 探针回报含 `dev` + `devGpu` 原文，真机可核对判定是否准确。桌面回归：M5 正确判为 `desktop`（不误触高配档），两个页面加载 0 异常。

## Quest 3 性能档（已实现）

移动 GPU 的瓶颈顺序是 **填充率 > 阴影 pass > 顶点**，降档按这个顺序砍。

| 设置 | 默认 | 覆盖 | 备注 |
|---|---|---|---|
| Fixed foveation | 0.55 | `?ffr=0.8` | 仅在直接渲染到眼缓冲时生效；XR 路径不过 composer，故有效 |
| Framebuffer scale | 1.0 | `?fsf=0.9` | 必须在 `requestSession` **之前**设 |
| 目标帧率 | `supportedFrameRates` 中 ≥72 的最低档 | — | Meta：默认 72/90，勿假设 |
| 阴影图 | 1024 | `?xrs=256` | 开销见下 |

会话内每 1 秒测平均帧，连续两窗口超过「目标帧率 ×1.15」就自动降一档（只降不升，防抖）。

### 阴影 pass 的真实开销（本地实测）

`three` r170 中 `shadowMap.render()`（30081 行）先执行、`info.reset()`（30087 行）后执行，
所以默认的 `renderer.info.render.calls` **不含阴影 pass**。用 `info.autoReset=false` 逐帧手测：

| 档 | draw call/帧 | 峰值三角面 | 桌面 avg |
|---|---|---|---|
| 0 阴影 1024 | 93.0 | 97,955 | 13.91ms |
| 1 阴影 512 | 85.3 | 63,222 | 13.90ms |
| 2 关阴影 | 64.9 | 32,653 | 13.91ms |

阴影每帧多 28 次调用、约 6.5 万面（25 颗星核重画一遍，几何负载约 3×）。
桌面三档 wall-clock 无差别，**因此不宣称已测得设备收益**，只确认负载可降；
原始数据在 `spatial-app/measurements/xr-performance-levels.json`。
真机上请用 OVR Metrics Tool 或 `session.frameRate` 实测确认，并记录是否触发自动降档
（触发说明预算估低或另有瓶颈）。

## 真机验收要点

1. **A 透视与放置**：进入 MR 后是否看到真实房间；reticle 是否贴在地面/桌面；点一下棋盘是否钉在该处。
2. **B 抗漂移**：放置后绕着走一圈，棋盘应留在原地（anchors）。若跟着头显走 = 锚定没生效。
3. **C 合成链**：连合成到 lv8，检查 8 级外形是否**彼此可辨**（这是 Tripo 资产定稿时的核心结论）。
4. **D 帧率**：Quest 3 上应稳 72/90Hz。用 OVR Metrics Tool 或 `session.frameRate` 看；
   掉帧优先查 `RoomEnvironment` 的 PMREM 与阴影贴图尺寸。
5. **E 提示可见性**：合成/拒绝原因要能在头显里看到（这条专验 3D HUD 镜像）。
6. **F 平面检测**：`initiateRoomCapture()` 生效的话，Meta 会先请求空间标定授权。

## 已知限制

- 握持模型（controller mesh）需要联网取 `@webxr-input-profiles` 资源，外网不通时静默降级，
  只影响手柄外观，不影响射线与选择。
- `spatial-app/` 的 Kotlin 版仍是参赛主路径（PICO Space 赛道），Quest 只是提前验证
  交互与 MR 表现——两版共用 `design/starcore.shared.json` 的同一套数值。
## 糖果 MR（webxr/candy.html）部署到 Quest

```bash
cd "/Users/a1-6/AI Shared/repo/gamejam-2027"
node scripts/compress-candy-assets.mjs      # 生成 assets/web/（一次性，产物已入库）
node scripts/deploy-quest.mjs               # 起服务 + adb reverse + 拉起头显浏览器
# 等价手工步骤：
#   node scripts/serve-with-probes.mjs 8080
#   adb reverse tcp:8080 tcp:8080
#   头显浏览器打开 http://localhost:8080/webxr/candy.html?probe=1
```

`deploy-quest.mjs` 在无设备时会直接打印退路（同 WiFi + `chrome://flags` 把
`http://<本机IP>:8080/` 设成 *Insecure origins treated as secure*），不会静默失败。

### 实测优化（2026-12-11）

瓶颈不是面数（每颗 ≤900 面，64 格峰值 54,614 面，在 6 万预算内），是**贴图**：
12.98 MB GLB 里 12.62 MB 是贴图（每颗糖 baseColor 2048 JPEG + normal 1024 JPEG + metallicRoughness 1024 PNG）。

| 项 | 优化前 | 优化后 | 怎么保证没劣化 |
|---|---|---|---|
| GLB 总量 | 12.98 MB | **4.63 MB**（−64%） | `scripts/compare-candy-assets.mjs` 报下载量 13,297KB→4,741KB |
| baseColor | 2048 JPEG | 1024 JPEG q82 4:4:4 | 同棋盘像素差分：**每通道平均绝对差 0.276/255**，可见差异像素 0.43% |
| normal | 1024 JPEG | 1024（不动尺寸，只重编码） | 同上 |
| metallicRoughness | 1024 PNG | 512 JPEG 4:4:4 | 4:4:4 防止通道被色度二次采样污染 |
| 三角面/顶点/图元/材质 | — | **逐颗完全一致** | 压缩脚本回读比对，不一致直接 exit 2 |
| 阴影 pass | 开着但无人投影 | 关掉 | 全场没有一颗糖设 `castShadow`，等于每帧白跑一个 pass + 1024² 深度图 |
| draw call / 纹理数 | 54 / 39 | 54 / 39 | A/B 两边一致 |

运行时另加：XR 各向异性 4×（掠射角下糖面细节）、`cellWorld/burstDir` 改复用 scratch 向量
（90 Hz 下省 GC）、性能档 `?ffr=`（默认固定注视点 0.55）/ `?fsf=`（帧缓冲缩放，`requestSession` 前生效）。

Quest 性能档沿用星核口径：目标帧率取 `supportedFrameRates` 中 ≥72 的最低档；
连续两个 1 s 墙钟窗口超「目标帧率 ×1.15」就把粒子预算降到 0.6（再超到 0.35）并把 foveation 加 0.2，只降不升。

### 取证通道

`?probe=1` 时页面把事件以图片请求打到 `/__xrev`，`serve-with-probes.mjs` 解码成一行行日志：

| 事件 | 内容 |
|---|---|
| `device_info` | UA、dpr、GPU 字符串、maxTextureSize、各向异性上限、ar/vr 是否支持、**GLB 实际下载 MB**、资产来源（web/export）、加载耗时 |
| `perf`（每 2 s） | fps、最坏帧 ms、XR 模式、会话帧率、draw call、三角面、纹理数、粒子档位与档位级别 |
| `perf_level` / `perf_setup` / `session_start` / `session_fail` | 降档动作与会话结果 |
| `hands_status` / `pinch_grab` / `pinch_swap` / `pinch_lost` | 手势是否真的拿到关节、捏合意图 |

桌面 Chrome 自检已确认通道与数字可用：`device_info {glbMB:4.63, assetSrc:"web"}`、`perf {fps, calls:66, tris:54614, tex:39}`。

### 尚未验证

**Quest 真机上的帧率与手跟踪**。本机 `adb devices` 目前为空（设备中途从 USB 掉线，`system_profiler` 已看不到），
所以以上都是「桌面 Chrome + 同一页面」的证据，不等于头显达标。设备回连后跑 `node scripts/deploy-quest.mjs`，
盯日志里的 `device_info` 与 `perf` 两条即可判定；若 `fps` 低于目标档，先试 `?fsf=0.85`，再看 `perf_level` 是否自动降档。
## Quest 桌面入口：两条路线

| | 怎么做 | 优点 | 代价 |
|---|---|---|---|
| **PWA「添加到库」**（推荐日常/演示） | 头显浏览器打开页面 → 菜单 → 添加到库/主屏幕 | 不 sideload、图标走 Meta 正规入口、离线可进（sw 预缓存 4.6MB 资产） | 要在头显里点几下；Pages 域名下才能装 |
| **最小启动器 APK**（可自动化/兜底） | `node scripts/deploy-quest.mjs --shortcuts=install` | 我能全程命令行完成；两个 applicationId = 两个真图标 | 需要开发者模式 + 允许未知来源；拔线后 localhost 那个失效 |

两条路的包标识故意错开（APK `com.cpufreestyle.candy.mr` / manifest `ovr_package_name: com.cpufreestyle.candy.mr.pwa`），
免得装了 APK 又「添加到库」时互相顶掉。

### PWA 侧接线（糖果页）

- `webxr/candy.manifest.json`：`display: standalone`（Quest 上 fullscreen 会破坏可安装性）、`orientation: landscape`、含 maskable 图标
- `start_url` 带 `?launch=pwa&autoxr=mr`：`candy.html` 从桌面冷启动会直接试 `immersive-ar`（摆桌面是这作的主场景），失败退回 `immersive-vr`，再不行留手动按钮——不会出现「图标点了没反应」的死路
- 站点根按页面路径推导（`location.pathname.replace(/webxr\/.*/, '')`），所以仓库站点是 `/`、GitHub 项目页是 `/candy-match3-mr/`，同一份代码两边都能装
- 资产 URL 统一带 `?v=ASSET_V`，且必须与 `sw.js` 预缓存清单**逐字一致**——这里踩过坑：清单里写 `/design/candy.shared.json` 而页面请求 `?v=1`，离线首开直接 `Failed to fetch`（星核的 `starcore.shared.json` 同样漏了版本，一并修了）
- `sw.js` 预缓存改成 `Promise.allSettled` + 缺项告警：原来的 `addAll` 是全有全无，一个文件 404 会让整个 worker 装不上，进而两页都不能离线
- 验证：`node scripts/verify-candy-pwa.mjs [url]`，脚本会自适应站点前缀（仓库站点 `/` 与项目页 `/candy-match3-mr/` 是两套路径规则，写死绝对路径会只在其中一种下好使）

| 验证对象 | 结果 |
|---|---|
| 本地仓库站点 `http://localhost:8080`（站点根） | ALL PASS：manifest/3 图标/SW 接管/预缓存无缺项/**断网冷启动进游戏**/星核离线未被我改坏 |
| 本地项目页前缀（软链模拟 `/candy-match3-mr/`） | ALL PASS，含断网冷启动 |
| **线上 Pages** `https://cpufreestyle.github.io/candy-match3-mr` | ALL PASS：SW scope 正确落在 `/candy-match3-mr/`、20 项预缓存（11 GLB + 6 代码 + 3 图标）无缺项、**断网冷启动真进游戏**、`Page.getAppId → com.cpufreestyle.candy.mr` |

「可安装」这条用的是 CDP `Page.getAppId`（它会按清单算出 app id 与 start_url），不是 `beforeinstallprompt`——
受控 Chrome 会话里后者不触发，拿它当判据会误判成不可装。
**仍未验证**：头显里点「添加到库」后图标是否真出现在桌面、以及从图标冷启动能否自动进透视（Horizon 是否把库启动计作用户手势）。这两条只能在 Quest 上看，本机 adb 目前无设备。

## Quest 桌面快捷图标（quest-launcher/）

点图标 = 一个只干一件事的最小 APK：发 `ACTION_VIEW + BROWSABLE` 把 URL 交给 Quest Browser。

```bash
node quest-launcher/build.mjs                     # 产出 dist/ 两个 APK（不需要 Gradle，只用 SDK 的 aapt2/d8/apksigner）
node scripts/deploy-quest.mjs --shortcuts=install # 连装带端口映射一起做
node scripts/deploy-quest.mjs --shortcuts=uninstall
```

| 图标 | applicationId | 打开 | 依赖 |
|---|---|---|---|
| 糖果 MR | `com.cpufreestyle.candy.mr` | `https://cpufreestyle.github.io/candy-match3-mr/webxr/candy.html?probe=1` | 头显自己的网络 |
| 糖果 MR·本地（图标带 DEV 角标） | `com.cpufreestyle.candy.mr.dev` | `http://localhost:8080/webxr/candy.html?probe=1` | Mac 在跑 `serve-with-probes.mjs` + `adb reverse`，拔线即失效 |

**为什么是两个 APK 而不是一个 APK 两个入口**：universal launcher 基本按应用主入口出一个图标，
两个不同 applicationId 才是「两个真图标」的确定做法。
**为什么不走 Gradle**：本机到 Google Maven 不一定通，而这活儿只需要 `aapt2 / d8 / zipalign / apksigner`，链路越短越可控。
图标由 `quest-launcher/make-icon.py`（PIL）画，六色糖 + 特殊糖剪影，改样式改那个文件。

### 验证到哪一步

| 层 | 怎么验的 | 结果 |
|---|---|---|
| 结构 | `aapt dump badging` + `apksigner verify` | 包名/标签/入口活动/图标齐全，签名有效；APK 77KB 与 81KB；`minSdk 29`（Quest 是 Android 10）、纯 Java 无 native 依赖 |
| URL 是否真编进去了 | `unzip -p … classes.dex \| strings` | 两条 URL 原样在 dex 里，不是只在源码里 |
| 装机与入口解析 | Android 14 模拟器（`system-images;android-34;google_apis;arm64-v8a`） | `adb install -r` 两个都 Success；`cmd package resolve-activity -c LAUNCHER` 都能解析到各自入口 |
| 点击后的行为 | 同上，`am start -n …OpenURLActivity` + logcat | 各自发出 `act=VIEW cat=[BROWSABLE] dat=https://cpufreestyle.github.io/…` / `dat=http://localhost:8080/…`，`AndroidRuntime:E` 里 FATAL 计数 0 |
| **Quest 上图标是否真出现在桌面** | **未验证** | 头显本轮从 USB 掉线（`adb devices` 空、USB 树里也看不到），装不了 |

装机后还有一处只能在头显上看：Meta launcher 对第三方启动器的归类——图标可能出现在主页，也可能落在「未知来源」分区，
取决于「设置 → 开发者选项」里是否允许未知来源应用。若没出现，先确认该开关，再看 `adb shell pm list packages | grep candy` 是否真装上了。
## 插上头显后的自动验收

```bash
node scripts/quest-acceptance.mjs                 # 默认 45s、端口 8080
node scripts/quest-acceptance.mjs --install       # 顺带装两个桌面图标
node scripts/quest-acceptance.mjs --seconds=90 --params="probe=1"   # 不想自动进 MR 时手点按钮
```

它做四件事：起带 probe 汇聚的站点 → `adb reverse` →（可选装 APK）→ 拉起页面并收集事件，最后按判据打分：

| 判据 | 依据事件 | 失败意味着 |
|---|---|---|
| MR 会话可用 | `device_info.ar` / `session_start` | 浏览器没给 immersive-ar（先查地址是不是 localhost） |
| 加载的是压缩资产 | `device_info.glbMB / assetSrc` | 回落到了 `assets/export`（`assets/web` 没部署上去） |
| XR 内帧率达标 | 每 2s 的 `perf.fps` | 真机填充率不够 → 试 `?fsf=0.85`，或看 `level` 是否已自动降档 |
| 面数/批次在预算内 | `perf.tris / calls` | 特效或棋盘超了 6 万面预算 |
| 手势关节真的给到了 | `hands_status.handSources / joints` | 该运行时没把 `XRHand` 交给 WebXR → 退回射线点选，不是代码 bug |
| 捏合换糖走通 | `pinch_swap` | 需要你亲手捏一次；有 grab 无 swap 通常是落点非相邻 |
| hit-test 放置锚定 | `board_placed` | 没命中蓝环 / 没扣扳机（或透视权限没给） |

结论表 + 原始事件写入 `docs/quest-acceptance.json`。判据函数 `judge()` 与采集链路各自有自测：

```bash
node scripts/quest-acceptance.mjs --simulate            # 判分：正常样本 0 失败 / 异常样本 5 项全被抓到
node scripts/quest-acceptance.mjs --selftest-capture    # 采集：真起服务、真发 probe、真解析
```

没有 USB 线也行：头显「设置 → 开发者选项 → 无线调试」打开后 `adb pair <ip>:<配对端口>` 再 `adb connect <ip>:<端口>`，
本脚本一样能跑（它只依赖 adb 序列号）。
## PICO / PICO Space Pro

同一套页面按能力谈判适配 PICO，详见 `docs/pico-compat.md`。要点：

- `deploy-quest.mjs` / `quest-acceptance.mjs` 已改为多头显：按 `getprop` 认机型、按 `pm list packages` 挑浏览器包名
  （PICO 是 `com.pvr.browser`），也可 `--browser=` 指定。
- PICO 型运行时若不给 `hit-test`，MR 棋盘会自动摆在视线前方（`session_start` 里 `placement=viewer-offset`），
  不再是旧版的「会话起来了但棋盘隐藏」死状态。
- 桌面快捷方式 APK 用 `ACTION_VIEW` 交给系统默认浏览器，Quest / PICO 共用同一份。
