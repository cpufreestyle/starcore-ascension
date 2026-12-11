# 星核升维 · StarCore Ascension

> 合成游戏《合成星核》的 **MR 空间化新作**：星核棋盘锚定在真实桌面上，点击它即进入沉浸游玩。
> 全部 3D 资产由 **Tripo API** 生成（25,000 API Credits，TRIPOTHON S1.5 发放）。

参赛：PICO Space Program 2026（赛道 Spatial 空间应用创作，报名凭证 `PICO-76CF58CA9D`，提交截止 **2026-12-19 09:00**）
　　　TRIPOTHON S1.5 Game Jam: Chapter Zero（TeamSpark，提交期 2027-01-01 → 01-31）

仓库：`https://github.com/cpufreestyle/starcore-ascension`
在线可玩：<https://3yjvevrl.qwenwork.host/>（QW Pages，**V17**，8 级星核高清重贴 + Grab & Twist 双手/裸手 + PWA 桌面图标 + 设备画像）
　　　　　`https://cpufreestyle.github.io/starcore-ascension/webxr/`（GitHub Pages，国内网络常不通）

## 目录

```
spatial-app/         PICO Spatial SDK (Kotlin/Compose) 工程  ← PICO 参赛主体
  ├─ BUILD.md        构建环境、SDK 已核实符号、受阻路径与验证边界（先读这个）
  ├─ DEVICE_TEST.md  PICO 真机验收清单 A1–A8 + 已知缺口
  ├─ migration/      迁移工件 8 份（含 conversion-contract / verification-plan / admission-report）
  └─ measurements/   源侧性能原始件（含 APK sha256）
webxr/               Three.js / WebXR 原型（Tripo 参赛主体，浏览器即点即玩）
  └─ vendor/three/   three 0.170 及其 loaders/postprocessing 的本地副本（无 CDN 依赖）
design/              starcore.shared.json —— 星核数值真源；candy.shared.json —— 糖果 MR 预研真源（带行号出处）
assets/              Tripo 生成的 8 级星核 GLB（export/ 为稳定命名导出包，均为高清重贴版）
scripts/tripo/       Tripo API 资产管线（熔断、断点续跑、积分台账）
manifests/           资产生成配方（v1 失败版与 v2 定稿版都保留，作迭代证据）
docs/                mr-interaction-spec.md、quest3-deploy.md、pico-compat.md（多头显兼容）、candy-vr-plan.md（糖果 MR 预研，含 Jolly Match 3 MR 对标拆解）
reference/           源侧视觉基线截图 6 张（加载/就绪/选中/合成特效/窄屏/结束）
preview/             资产链式验收与 A/B 截图
```

## 三态设计

| 态 | 空间 | WebXR 实现 | Kotlin 实现状态 |
|---|---|---|---|
| ① 窗口态 | Shared Space | 2D 面板 + 3D HUD 面板 | ⚠️ 仅单面板叠放，多窗口待做 |
| ② 桌面锚定态 | MR 透视 | `hit-test` + `XRSpace.createAnchor` ✅ | ⚠️ **SDK 接线已完成**（`PlaneAnchoring.kt`：订阅/选面/线框/位姿复合），**真机未验** |
| ③ 游玩态 | Full Space | `immersive-vr` 会话 ✅ | ⚠️ 舞台入口沿用模板 `DefaultStage`，未自行 `openStage` |

WebXR 侧是**可跑的参照实现**；Kotlin 侧的 ② 已接线但运行时未验，③ 多窗口是剩余功能缺口。

## 快速开始

**本地跑 WebXR / MR**

```bash
python3 -m http.server 8080 --bind 127.0.0.1
# http://localhost:8080/webxr/index.html
# ?debug=1 暴露自动化钩子；?probe=1 开设备遥测回报；?bloom= ?glow= ?emis= 调画面
```

**Quest 3 上验（不依赖外网，推荐）**

```bash
adb reverse tcp:8080 tcp:8080
# 头显浏览器打开 http://localhost:8080/webxr/index.html?probe=1
```
WebXR 需要安全上下文：HTTPS 或经 `adb reverse` 的 localhost。详见 `docs/quest3-deploy.md`。

**Spatial 工程**

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home   # 必须 17
export PICO_HOME="$HOME/Library/PICO/sdk"
./gradlew :app:assembleDebug :app:testDebugUnitTest
python3 .agents/skills/threejs-to-spatial/scripts/score_admission.py \
  --inventory migration/capability-inventory.json --mapping migration/mapping-report.json \
  --decision migration/degradation-decision.json --output migration/admission-report.json
```

## 数值与规则

- 玩法规则、8 级半径/配色/发光曲线全部读 `design/starcore.shared.json`，三端共源
- **规则已与已上线 2D 版对齐**（这是本轮的一次重要收回）：
  - 点空位**仅取消选中**，不生成新核 —— 对齐 `arcade/games/starcore/js/game.js:750`
  - 判负条件为「场上无任何可合成对」，且**满级不计入可合成对**（此前 lv8+lv8 被误算作有解）
  - 反挫败门控只压制「补新核」，防死局兜底 `guaranteeMove()` 无条件执行
    （原实现写在门控的 `return` 之后，导致「有空格、无对可合、又不判负」的软锁）
  - 修前自动对局 28 次合成即软锁、最高 lv6；修后 **174–287 次合成、稳定到 lv8、0 软锁、正常判负**

## 当前状态（诚实标注）

| 项 | 状态 | 证据 |
|---|---|---|
| 8 级资产链 | ✅ 定稿 + **全 8 级高清重贴**（detailed 纹理降采样回原显存预算，纹理细节 +56%，相邻 7 对可区分） | `preview/chain-hd.png`、`tripo.lock.json` hdTexture 记录 |
| WebXR 玩法 | ✅ 规则与 2D 对齐，自动对局到 lv8（HD 资产后回归 40 次合成 / 0 报错） | `spatial-app/measurements/source-scene-cost.json` |
| WebXR 画面 | ✅ 双层 Sprite 光晕 + 分级自发光 + 粒子/冲击波/星空/飘分 + **各向异性过滤**（20 张纹理 @设备上限 16） | 高光像素 4.17%→13.31% |
| WebXR MR 放置 | ✅ hit-test + 锚点 + 放置后拖拽/旋转/升降/缩放 | `docs/quest3-deploy.md` |
| Quest 3 WebXR 支持 | ✅ 设备自检回报 `vr:true, ar:true, gpu:Adreno 740` | 本机 http.server 访问日志 |
| Spatial 迁移 Phase 1–3 | ✅ 全部通过官方校验器 | 见下「迁移工件」 |
| admission 打分 | ✅ **97.89 / degraded_approved / admitted / 0 硬阻断** | `spatial-app/migration/admission-report.json` |
| Kotlin 规则引擎 | ✅ **32 个单元测试全过**（规则 10 + 锚点数学 11 + JSON 解析 11） | `:app:testDebugUnitTest` |
| Kotlin 场景与面板 | ⚠️ 已实现并能编译打包，**从未运行过** | `app-debug.apk` 49.0 MB，sha256 见 measurements |
| Kotlin 数值真源 | ✅ 真正读取 `assets/design/starcore.shared.json`（GameConfigJson），不再手抄 | `GameConfigJsonTest` 11 用例 |
| Kotlin 平面锚定 | ⚠️ SDK 接线完成（含微调缩放复合、线框尺寸补偿），真机未验 | `PlaneAnchoring.kt` + `AnchorPlacementTest` |
| 多窗口（Kotlin） | ❌ 未实现，仅 `DefaultStage` 单舞台 | — |
| XR 端 select 实测 | ❓ **无数据**：头显 `?probe=1` 尚未跑过 | 事件回报累计 0 次 |
| TapTap 更新上线 | ⏸ 包体已传（ID 740236，`V-20261207` 待提审），**最后「提交审核」需本人点** | `arcade/dist/taptap/` |
| Tripo 余额 | **22,795 积分**（熔断线 9,000 从未触碰；HD 重贴共耗 440） | `tripo.lock.json` 台账 |
### 糖果 MR 交换 bug 修复记录（2026-12-10）

用户报「交换格子有 bug」，实测复现并定位为**视觉层与引擎脱钩**，共四处：

1. `candyMesh[r][c]` 从不随交换换位 → 引擎已换、mesh 索引未换，`doVisualSync` 又把糖果拽回原位（看起来「交换没生效/弹回去」）
2. 只同步**最后一波**的消除格，连锁前几波的移除从未落到 mesh
3. 重力补位没有位移信息，补上来的新糖沿用旧 mesh 的外观（颜色/造型与引擎不符）
4. 文件里有**两个 `tapCell` 定义**，函数提升让旧的（无 busy/终局守卫）覆盖新的 → 连点重复扣步

修复：引擎每波事件补 `settle{moves,spawns(key)}` 与 `creates`；页面改为「移除 → 生成特殊糖 → 下落 → 补位」按序播放并绑定 mesh 身份，加 `busy` 锁。
取证：`node scripts/verify-candy-engine.mjs`、`verify-candy-scenarios.mjs`、`verify-candy-visual.mjs`（真实 Chrome 点击 121 步 / 19 次重开，最大错位 0，mesh 峰值 64 无泄漏）。
修复前同一测试最大错位 15~16 格；过程图 `docs/candy-swap-1..4.png`。

| 糖果 MR | 🟢 已拆独立仓库 `cpufreestyle/candy-match3-mr`（public，Pages 已上线并实测可玩），本仓保留同源副本 | 线上 `https://cpufreestyle.github.io/candy-match3-mr/webxr/candy.html` · `webxr/candy.html`、`assets/export/candy.manifest.json` |

## 迁移工件（8 份，四个校验器全绿）

```
environment.json  source-project.json  capability-inventory.json   ← validate_inventory ✓
experience-inventory.json  mapping-report.json  degradation-decision.json
conversion-contract.json   ← validate_conversion_contract ✓（27 能力处置 / 16 资产 / web_experience 全映射）
verification-plan.json     ← validate_experience(contract + plan) ✓
admission-report.json      ← score_admission ✓ 97.89
```

证据条目已逐条自检：**37/37** 的 `file + line + symbol` 与当前源码对得上。

## 已排除的自救路径（别重复尝试，结论有实测支撑）

1. **本机 PICO 模拟器起不来**：`performBindImageMemory` Vulkan FATAL。宿主后端是 MoltenVK(Vulkan 1.1)，
   崩在 `com.pico.xr.openxr_runtime` / `com.pico.mrservice` 导入宿主图像处。
   改 `hw.gpu.mode` 无效——`pico-cli` 在命令行硬传 `-gpu angle_indirect -feature ...,VulkanNativeSwapchain`，
   命令行优先于 AVD ini；绕过 CLI 直接起则因缺注入环境而静默退出。
2. **无更新版模拟器可装**：6.3.1 / 6.4 ~ 6.10 在源上均无 artifact，6.3.0 是唯一版本。
3. **非 PICO 安卓机代跑不行**：SM-S9380 上安装与起窗成功，但 SpatialApp 初始化即
   `NoClassDefFoundError: com.spatial.app.SpatialContainerInfo` —— 该类由 PICO OS 框架提供，无回退路径。
4. **three 走 CDN 会白屏**：`cdn.jsdelivr.net` 本机直连与走代理均 000；已 vendoring，验证 CDN 请求 0 次。
5. **本机 overseas 路由不稳定**：github 一度经代理 503（已恢复）。

→ 运行时画面只剩两条路：**PICO 真机**，或 **Windows + NVIDIA**。

## 交接给下一步的待办

1. **PICO 真机验收**（截止 12-19 前）：按 `spatial-app/DEVICE_TEST.md` 的 A1–A8 跑，回传 logcat + 录屏
2. **Kotlin 平面锚定真机验证**：SDK 接线已完成（`PlaneAnchoring.kt`），等真机确认锚定、线框尺寸、微调缩放复合三项
3. **Kotlin 多窗口**：评分硬要求，当前只有 `DefaultStage`
4. **设备侧 optimization-report.json**：需要 `pico-cli perf` 原始件才能写，
   刻意未用浏览器数据冒充（该报告禁止混用不同设备的测量）
5. ~~**残余性能风险**：最差帧 63.9ms~~ —— **已定位并修复**：three 是首次渲染某纹理时才上传 GPU，
   而 8 个星核模板在第一次 `place()` 前不在场景里，于是每个等级「首次出现」都踩一次上传卡顿
   （实测最差 12 帧中 7 帧伴随纹理上传，且集中在开局 4.3–8.0 秒）。
   进场前统一 `renderer.initTexture` 预热 45 张（含未入场的模板材质）后：对局中纹理上传 0 次，
   最差帧 63.9ms → **15.9ms**，p95 14.9ms，峰值 96 draw call / ~74k 面（**仅主 pass**；含阴影 pass 的真实口径见下）。
   仍需在真机复测：桌面 Chrome 的上传代价与 Adreno 740 不可比
6. **数字口径更正（重要）**：three r170 里 `shadowMap.render()`（30081 行）先执行、
   `info.reset()`（30087 行）后执行，所以 `renderer.info.render.calls` **不含阴影 pass**。
   此前交接里 73~96 的 draw call 都只是主 pass。用 `info.autoReset=false` 逐帧手测后的真实值：
   档 0 = 93 call / 97,955 面，档 2（关阴影）= 64.9 call / 32,653 面
   —— 阴影 pass 每帧多 28 次调用、约 6.5 万面（几何负载放大约 3 倍）。
   桌面三档 wall-clock 无差异（13.9ms），因此**不宣称已测得设备收益**，
   只确认负载指标可降；`spatial-app/measurements/xr-performance-levels.json`
6. 若确认要走三端一致，需回头把 2D 上线版也加上「移动位置/调整」类交互，或明确记录 MR 独有

## 需要人类本人做的事

- **TapTap 后台点「提交审核」**（按你自己定的规矩，最后一步不由我代点）
- **借到 PICO 真机**并开 USB 调试；戴上头显跑一次 `?probe=1`，我才能定性「点星核点不动」到底是 select 没触发还是射线打偏
- Discord 账号手机验证（非参赛必需，已暂缓）

## Quest / PICO 优化（糖果 MR）

`assets/web/` 是压缩后的糖果 GLB（13.0 MB → 4.63 MB，几何与面数逐颗未动），页面优先加载它、拿不到回落 `assets/export/`。
部署与实测口径见 `docs/quest3-deploy.md`；一条命令：`node scripts/deploy-quest.mjs`。

同一份页面**同时兼容 Quest 与 PICO**（含 2026-12-02 发布的 PICO Space Pro / PICO OS 6）：能力靠运行时谈判而非认机型，
拿不到 hit-test 会自动把棋盘摆到视线前方，没手柄时眼动+捏合也能点选换糖。
依据与验证见 `docs/pico-compat.md`；回归：`node scripts/verify-candy-device.mjs`（52 断言）、`node scripts/verify-candy-fallback.mjs`（16 断言）。
