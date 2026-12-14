# PICO 兼容说明（Quest / PICO 4 Ultra / PICO Space Pro 同一份代码）

> **注**：文中 `../candy-match3-mr/scripts/...` 形式的命令指向糖果仓（相对本仓目录可直接跑）。
> 脚本随糖果 MR 一起迁至 `cpufreestyle/candy-match3-mr`；星核侧对应工具是
> `scripts/serve-with-probes.mjs`（起服务 + 探针汇聚）与 `scripts/sync-pages.mjs`（发布一致性核对）。


结论：**已经同时兼容**，靠的是运行时能力谈判 + 兜底路径，而不是认机型字符串。
Space Pro 已于 **2026-12-02 正式发布**并在中国区开售（首发即 PICO OS 6），所以本文区分「已确认」与「仍未实测」。

## 一、已确认的机型事实（发布报道，多家独立信源一致）

| 项 | PICO Space Pro | 对我们意味着 |
|---|---|---|
| 系统 | PICO OS 6 | 官方把 `hit-test` / `anchors` / `plane-detection` 文档化在 OS 6 → 这台**很可能给**；而 PICO 4 Ultra（OS 5）不一定 → 两条路径都得活着 |
| 显示 | 双 1.35″ Micro-OLED，单眼 **3840×3552**，90 Hz，FOV 水平 105° | 每眼 13.6M 像素，是 Quest 3（2048×2208≈4.5M）的 **约 3 倍** |
| 算力 | 骁龙「至尊」空间计算平台（3nm）+ 自研 PICO Luna，官方称 CPU/GPU > XR2 Gen 2 的两倍 | 像素涨 3×、GPU 涨 2× → **填充率是瓶颈**，不是面数 |
| 默认交互 | **眼动 + 捏合**，6DoF 手柄为**选配** | 不能假设存在 `tracked-pointer`；`select` 得能吃下 transient-pointer |
| 透视延迟 | 官方口径 10–12 ms（信源之间略有出入） | 我们的 `boardRoot` 锚定与 hit-test 判定不引入额外管线，够用 |
| 应用形态 | 原生支持 Android / Web / WebXR / OpenXR / PCVR 串流 | WebXR 是官方覆盖路径，不是靠边 |

PICO 4 Ultra 与 Quest 3 同为 Adreno 740 一档，基线一致，无需特判。

## 二、公开资料互相矛盾、必须由运行时裁决的三项

| 能力 | 矛盾点 | 页面处理 |
|---|---|---|
| `hand-tracking` | 2025 年实测记为「浏览器不给手」；2026 年文档记为支持 | 只作 optional 谈判；**是否真给关节**看 `hands_status.handSources / joints`，不给就退回点选 |
| `hit-test` | OS 6 文档化，OS 5 未文档化 | 会话梯 + 拿不到就自动「视线前方」放置 |
| `dom-overlay` | 星核页注释已写「PICO 浏览器未实现 DOM Overlay」 | HUD 有 3D 镜像副本兜底；会话梯里带/不带各试一档 |

## 三、实现分层

- （下列 candy 实现分层与脚本已迁至 `cpufreestyle/candy-match3-mr`，本节保留是为了说明**分层思路**，星核侧同构）
- **`webxr/candy-device.js`** — 纯逻辑（无 three / 无 DOM）：平台标签、会话特性梯、放置策略、输入策略、性能档。
  单测 `node ../candy-match3-mr/scripts/verify-candy-device.mjs`：**52 条断言**，含三种假运行时（Quest 全特性 / PICO 型无 hit-test / 老设备连 `local-floor` 都不给）与 transient-pointer 输入。
- **`webxr/candy.html`** — 接线层：`enterXR()` 沿梯逐级 `requestSession`，首个成功即用；把实际 `enabledFeatures`、退档深度、放置方式写进 `session_start` probe。
- **`webxr/index.html`（星核）** — 同一处隐患一并修：原先 `await session.requestHitTestSource(...)` 没有防护，一旦运行时不给 hit-test，**`end` 监听与 room capture 都不会注册**，会话停在「棋盘已隐藏、无退出回调」的死状态。现在两处 await 均可失败，并在没有 hit-test 时把棋盘摆到面前一张桌子的高度。
- 无头显验证：`node ../candy-match3-mr/scripts/verify-candy-fallback.mjs`（真实 Chrome + 假视线姿态驱动真渲染循环，**16 条断言**）。手动复现：`?nohit=1` 强制走兜底放置。

### 会话梯（AR，从富到裸）

1. `required: local-floor` + `optional: hit-test, anchors, plane-detection, hand-tracking, light-estimation` + dom-overlay
2. `required: local-floor` + `optional: hit-test, hand-tracking` + dom-overlay
3. `required: local-floor` + `optional: hand-tracking`
4. `required: local-floor`
5. `optional: local-floor, local`（参考空间退到 `local`）

### 放置优先级

`hit-test` 命中环 → `plane-detection` → **视线前方投影到地面**（自动放置并按视线转板面）。
兜底水平距离夹在 0.42–1.15 m：仰头不会挂到天花板，垂直低头不会贴脸。

## 四、输入：Space Pro 没手柄也能玩

页面点选走 `select` 事件 + `inputSource.targetRaySpace`。眼手交互产生的 **transient-pointer** 同样带 `targetRaySpace` 并触发 `select`，所以「看一格、捏一下、再看邻格、捏一下」这条路径**不需要手柄、也不需要 hand-tracking 谈判成功**。
`hand-tracking` 只用来解锁更顺的**捏合拖拽**（连续关节流）；拿不到关节时 `inputPlan` 会老实报「眼动+捏合点选」或「射线点选」，而不是假装手势可用。

## 五、性能档的一处收紧（附理由）

原先 `candy.html` 用 `/Adreno 840|SM8850|Space Pro/` 匹配到就把粒子密度提到 **1.5×** 并把自动降档上限压到 L1。两个问题：

1. 匹配串过宽，未来别的机型会误撞；
2. 方向不对——Space Pro 每眼像素是 Quest 3 的约 3 倍，**瓶颈在填充率**，加粒子只会更糟；该动的旋钮是注视点渲染与帧缓冲倍率。

现在：默认保守基线（粒子 1.0、降档留到 L2），机型只写进 `device_info` 当日志；确要高配机上加密，用 **`?particles=1.4`** 自己声明并肉眼验收（夹在 0.25–2）。
建议先在 Space Pro 上试 `?ffr=0.7&fs=0.85`（它有眼动，注视点渲染收益比省特效更直接）。

## 六、PICO 侧部署

```bash
cd "/Users/a1-6/AI Shared/repo/gamejam-2027"
node scripts/serve-with-probes.mjs                  # 星核侧：起服务 + 探针汇聚
# candy 侧 deploy-quest 已迁 `cpufreestyle/candy-match3-mr`
# 一键验收脚本随 candy 迁至 `cpufreestyle/candy-match3-mr`
```

- 浏览器包名：PICO OS 6 实测是 **`com.picoxr.browser`**（OS 5 时代为 `com.pvr.browser`，保留兜底；Quest 是 `com.oculus.browser`）；脚本按 `getprop` + `pm list packages` 自动挑，也可 `--browser=` 指定。
- `adb reverse` + `http://localhost` 在 Quest / PICO 上都是安全上下文，**不需要自签证书**。
- 桌面图标：星核走 QW Pages 的「添加到库」（PWA）；启动器 APK 方案随 candy 迁至 `cpufreestyle/candy-match3-mr`（用 `ACTION_VIEW + CATEGORY_BROWSABLE`，不写死包名）同一份。
- candy 线上地址见其仓库 README；**星核线上地址**：`https://3yjvevrl.qwenwork.host/webxr/`
- PWA「添加到库」在 PICO OS 6 浏览器上是否可用**未验证** → PICO 上优先走 APK 那条路。

## 七、仍未验证（别当结论）

1. Space Pro 真机上 `immersive-ar` 是否真给透视、`hit-test` 是否真给（页面两种都能活，但要确认真走了哪条）。
2. PICO 浏览器是否给 `XRHand` 关节（`?probe=1` 的 `hands_status` 一看便知）。
3. 4K/眼下的真机帧率，以及 `?ffr` / `?fs` 该定在多少。
4. PICO OS 6 浏览器的 PWA 安装能力。
## 八、PICO SpaceOS 模拟器实测（2026-12-12，swan_arm64 / PICO OS 6.3.0 / Chromium 138）

设备是并行会话起的 `emulator-5554`（`ro.product.manufacturer=Pico`、`ro.build.display.id=6.3.0`），
我用 `adb reverse` + CDP（`weblayer_devtools_remote_<pid>`）直接驱动了 PICO 浏览器（`com.picoxr.browser`）。

**测到的事实**

| 项 | 结果 |
|---|---|
| 浏览器包名 | **`com.picoxr.browser`**（不是文档里常见的 `com.pvr.browser`，后者保留为 OS 5 兜底） |
| User-Agent | `... swan OS6.3.0 **like Quest**) ... PicoBrowser/5.0.0 Chrome/138.0.7204.55 VR Safari/537.36 **OculusBrowser/7.x**` |
| `isSessionSupported` | `immersive-ar` ✅ / `immersive-vr` ✅ / `inline` ✅ |
| `requestSession('immersive-ar')` | **既不 resolve 也不 reject**：logcat 走到 `VRServiceImpl::RequestSession mode=kImmersiveAr required_features=3 optional_features=6` → `XRRuntimeManagerImpl::GetRuntimeForOptions` 之后无下文；同期 `SPR-SeeThroughRenderManager immersiveEnabled=false`（模拟器没开透视管线） |
| 后果 | 该标签页被挂死的请求冻住，模块顶层 await 停在 `0 / 11`，必须 `am force-stop com.picoxr.browser` 才恢复 |
| 二次进入 | 残留会话导致后续点击报 `There is already an active, immersive XRSession.` |
| 2D 窗口模式 | 正常：11 个 GLB / 4.63 MB / `assetSrc:web`、66 draw call、54.5k 面、`aniso 16`、`maxTex 16384`、约 5.8 fps（模拟器 ANGLE 软件栈，**不代表真机帧率**） |
| Service Worker | 能注册能激活（`starcore-pwa-v*`，51 项预缓存，含 `candy-device.js`）；但 **force-stop 之后旧缓存条目的读取会永久挂起**，页面卡在第一个 `fetch(shared.json)` —— 注销 SW + 清缓存后同一页面 6 秒加载完 |

**据此做的三处改动**

1. 会话请求加**每档 9s / 总 20s 超时**（`withTimeout`），错误按 `feature / busy / denied / timeout` 分类：
   只有特性类才继续退档，`busy`/`denied` 立即停下并给出人话提示（PICO 模拟器实测会把 5 档全试完、把页面拖死）。
2. `sw.js` 的缓存命中与网络回填**全部限时**（命中 2.5s、网络 12s），超时退回网络/默认处理——缓存读不出来时宁可多走一次网络，也不让页面永久等。
3. 页面取数值真源改为**同一 URL 三次重试**（`default → reload → 打散缓存键`），不内嵌副本、真源仍是 `design/candy.shared.json`。

**仍未被证明的**（模拟器给不了）：真实头显上 `immersive-ar` 能否建立、是否给 `hit-test`、是否给 `XRHand` 关节、真机帧率。
模拟器只证明了「页面在 PICO 浏览器里能起来、能加载压缩资产、挂死的会话请求不会再把页面拖死」这条兜底逻辑本身。
**追加结论：这台模拟器给不了浏览器沉浸式会话。**
即使 `force-stop` 掉占位的 Unity XR 应用（`com.trae.christmasxr`），`requestSession` 仍在 **4ms 内返回 busy**
（`There is already an active, immersive XRSession.`），因为系统侧 `com.pxr.scenarioprovider`（跑房间场景的常驻服务）占着唯一槽位。
所以 AR 会话链路只能等真机；本页能证明的是「被拒时不再退档空转、而是立刻用人话说明原因」。
黑屏观感的另一半也在此：`environmentBlendMode` 为 `opaque` 时把 `scene.background` 置空 = 纯黑，
已改成只有 `alpha-blend` / `additive` 才置空。
