# PICO 兼容说明（Quest / PICO 4 Ultra / PICO Space Pro 同一份代码）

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

- **`webxr/candy-device.js`** — 纯逻辑（无 three / 无 DOM）：平台标签、会话特性梯、放置策略、输入策略、性能档。
  单测 `node scripts/verify-candy-device.mjs`：**52 条断言**，含三种假运行时（Quest 全特性 / PICO 型无 hit-test / 老设备连 `local-floor` 都不给）与 transient-pointer 输入。
- **`webxr/candy.html`** — 接线层：`enterXR()` 沿梯逐级 `requestSession`，首个成功即用；把实际 `enabledFeatures`、退档深度、放置方式写进 `session_start` probe。
- **`webxr/index.html`（星核）** — 同一处隐患一并修：原先 `await session.requestHitTestSource(...)` 没有防护，一旦运行时不给 hit-test，**`end` 监听与 room capture 都不会注册**，会话停在「棋盘已隐藏、无退出回调」的死状态。现在两处 await 均可失败，并在没有 hit-test 时把棋盘摆到面前一张桌子的高度。
- 无头显验证：`node scripts/verify-candy-fallback.mjs`（真实 Chrome + 假视线姿态驱动真渲染循环，**16 条断言**）。手动复现：`?nohit=1` 强制走兜底放置。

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
node scripts/deploy-quest.mjs                       # 自动认机型，挑对应浏览器包名
node scripts/deploy-quest.mjs --browser=com.pvr.browser
node scripts/quest-acceptance.mjs --install         # 插上后一键验收，输出判分表
```

- 浏览器包名：PICO 是 `com.pvr.browser`（Quest 是 `com.oculus.browser`）；脚本按 `getprop` + `pm list packages` 自动挑，也可 `--browser=` 指定。
- `adb reverse` + `http://localhost` 在 Quest / PICO 上都是安全上下文，**不需要自签证书**。
- 桌面图标：`quest-launcher` 的 APK 用 `ACTION_VIEW + CATEGORY_BROWSABLE`（没写死包名），两个机型共用同一份。
- 线上地址（已实测可玩）：`https://cpufreestyle.github.io/candy-match3-mr/webxr/candy.html`
- PWA「添加到库」在 PICO OS 6 浏览器上是否可用**未验证** → PICO 上优先走 APK 那条路。

## 七、仍未验证（别当结论）

1. Space Pro 真机上 `immersive-ar` 是否真给透视、`hit-test` 是否真给（页面两种都能活，但要确认真走了哪条）。
2. PICO 浏览器是否给 `XRHand` 关节（`?probe=1` 的 `hands_status` 一看便知）。
3. 4K/眼下的真机帧率，以及 `?ffr` / `?fs` 该定在多少。
4. PICO OS 6 浏览器的 PWA 安装能力。
