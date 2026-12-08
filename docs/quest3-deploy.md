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
| 放置后微调 | 已实现 | 点 HUD「调整」进入：按住扳机拖拽平移；面板按钮 ⟲⟳↑↓－＋重置完成 |
| 手柄 / 手跟踪 | 已实现 | 射线自绘 + `getController(i)` 的 `select`；Quest 捏合同样触发 select |

### MR 调整的坐标约定

WebXR 的 anchor 是**不可变**的——没有"移动锚点"这种操作。所以调整走
「锚点位姿 ∘ 本地偏移」的复合：锚点继续负责把棋盘钉在现实世界，
偏移只影响最终变换。这样玩家微调过的位置在头显走动、参考空间重定位后
依然稳定，不会每次都被拽回锚点原点。

调整面板挂在 `scene` 而不是 `xrGroup`：AR 下 `xrGroup` 被缩到 `AR_SCALE≈0.16`，
挂在里面的按钮会变成 4cm 见方、射线几乎瞄不到；scene 空间保持真实尺寸。
| 会话内文字提示 | 已修 | Quest/PICO 无 DOM Overlay，提示改为画进 3D HUD（已像素级验证） |
| `dom-overlay` | optional 申请 | 支持则用，不支持不影响 |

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
