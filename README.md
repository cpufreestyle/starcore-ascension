# 星核升维 · StarCore Ascension

> 合成游戏《合成星核》的 **MR 空间化新作**：星核棋盘锚定在真实桌面上，点击它即进入沉浸游玩。
> 全部 3D 资产由 **Tripo API** 生成（25,000 API Credits，TRIPOTHON S1.5 发放）。

参赛：PICO Space Program 2026（赛道 Spatial 空间应用创作，报名凭证 `PICO-76CF58CA9D`，提交截止 **2026-12-19 09:00**）
　　　TRIPOTHON S1.5 Game Jam: Chapter Zero（TeamSpark，提交期 2027-01-01 → 01-31）

仓库：`https://github.com/cpufreestyle/starcore-ascension`
本地目录：`repo/starcore-ascension`（真实目录）。`repo/gamejam-2027` 已改为**指向它的软链**，
　　　　　只为兼容另一条会话里 54 处跨仓引用与历史命令，不是第二个副本。
在线可玩：<https://3yjvevrl.qwenwork.host/>（QW Pages：**8 级高清重贴 + 各向异性 + 三轴旋转 + 音效 + PWA 离线；糖果 MR 已迁出，本站点只提供星核**）
　　　　　线上一致性以 `node scripts/sync-pages.mjs --check --live` 为准（**2026-12-15 09:30 退出码 0**：
　　　　　31 条预缓存全 2xx、MIME 无异常、部署集与仓库逐字节一致）。
　　　　　⚠️ 此处原先写的站点序号「V30」**我没有留存发布回执可证**（上一轮成功回执是 V29，其后为修
　　　　　`sw.js` 盲点又重发一次但未记序号）。缓存名 `starcore-pwa-v8` 与发布序号之间**没有对应关系**，
　　　　　不要试图用前者反推后者；需要准确值请查 QW Pages 控制台。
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
design/              starcore.shared.json —— 星核数值真源（糖果真源已随页面迁出）
assets/              Tripo 生成的 8 级星核 GLB（export/ 为稳定命名导出包，均为高清重贴版）
scripts/tripo/       Tripo API 资产管线（熔断、断点续跑、积分台账）
scripts/sync-pages.mjs  发布目录同步 + 一致性核对（`--check` 只读、`--live` 打线上）
                     仓库改了但 pages/ 没同步 → 线上跑旧版，本项目已因此误判三次
manifests/           资产生成配方（v1 失败版与 v2 定稿版都保留，作迭代证据）
docs/                mr-interaction-spec.md、quest3-deploy.md、pico-compat.md（多头显兼容）（candy 相关文档已随页面迁出）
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
| Kotlin 规则引擎 | ✅ **39 个单元测试全过**（规则 10 + 锚点数学 11 + JSON 解析 11 + 三轴旋转 7；另有模板自带 1 个不计入） | `spatial-app/scripts/verify-emulator-ui.mjs` 同源，JVM 直跑 |
| Kotlin 场景与面板 | ⚠️ 已实现并能编译打包，**从未运行过** | `app-debug.apk` 49.0 MB，sha256 见 measurements |
| Kotlin 数值真源 | ✅ 真正读取 `spatial-app/app/src/main/assets/design/starcore.shared.json`（GameConfigJson），不再手抄 | `GameConfigJsonTest` 11 用例 |
| Kotlin 平面锚定 | ⚠️ SDK 接线完成（含微调缩放复合、线框尺寸补偿），真机未验 | `PlaneAnchoring.kt` + `AnchorPlacementTest` |
| 多窗口（Kotlin） | ❌ 未实现，仅 `DefaultStage` 单舞台 | — |
| Quest 真机遥测 | ✅ 已拿到：`vr:true / ar:true / gpu:Adreno 740 / dev:"xr-mobile"`、MR 稳 **72/72 fps**、`assets {ok:8,total:8}` | 本机 http 访问日志的 `?probe=1` 回报 |
| XR 端 select / 拖拽实测 | ❓ **仍无数据**：事件回报累计 0 条 → 「按住扳机拖动」「点星核」只有桌面钩子证据 | `__xrev` 日志计数 |
| 部署一致性 | ✅ `scripts/sync-pages.mjs`：31 条预缓存清单逐条命中磁盘，线上 `--live` 全 200 且 MIME 正确 | `node scripts/sync-pages.mjs --check --live` |
| 死代码清理 | ✅ 扫 71 函数 + 138 顶层声明，摘掉唯一真死的 `wrapPi`（三轴改写残留）；双页浏览器回归 10/10 | 本仓 `sw.js` v8、`webxr/index.html` |
| 糖果 MR | ✅ **已整体移出本仓**（103 个跟踪文件移除，`git ls-files` 里 candy = 0），唯一权威源 = `cpufreestyle/candy-match3-mr` | 见下「仓库边界」 |
| TapTap 更新上线 | ⏸ 包体已传（ID 740236，`V-20261207` 待提审），**最后「提交审核」需本人点** | `arcade/dist/taptap/` |
| Tripo 余额 | **21,120 积分**（`GET /v3/account/balance` 实测，2026-12-15 09:30；熔断线 9,000 从未触碰） | ⚠️ 与上一条交接写的 22,795 **差 1,675**，见下方「余额对账」 |

### 余额对账（下一个人别再试图逐条推导）

`tripo.lock.json` 记星核累计 `spent=1575`，但权威接口给出 21,120 而非 22,795。差额 **1,675 无法精确归因**，原因有两个硬限制：

1. `GET /v3/account/usage` **只返回最近 50 条**，实测全部落在 2026-12-09 的 1 小时内（合计 1,235 积分），更早的消耗取不到
2. 这 50 条按类型分是 `image_to_model 600 / highpoly_to_lowpoly 560 / text_to_image 75` —— **与本仓星核台账的时间点无法对齐**

最可能是**糖果 MR 那条并行会话在同一账号上的消耗**（candy 侧有独立的 `pipeline/candy` 台账）。
需要精确对账时**不要靠 `usage` 接口倒推**，改看 Tripo 控制台的账单页，或在每次批量任务后立即落盘 `spent` 快照。
## 仓库边界（合成星核 vs 糖果，2026-12-14 已完成拆分）

本仓不再保存 candy 的任何代码、资产或验收脚本。迁移前的逐文件审计（94 个跟踪文件）：

| 结论 | 数量 | 说明 |
|---|---|---|
| 与糖果仓逐字节相同 | 75 | 直接删，无信息损失 |
| 内容不同，但**糖果仓更新** | 6 | 本仓 12-11~12-14 09:48 / 糖果仓 12-14 14:50，删的是旧版 |
| 本仓独有 `final.glb` | 11 | 已证与糖果仓 `assets/export/candy-*.glb` **逐字节相同**，非唯一副本 |
| 本仓独有且零引用 | 2 | `webxr/candy-desktop.png`、`docs/candy-fx-burst.png`，孤儿截图。**已验证**可从此仓 git 历史取回，例如 `git show 7182ade:docs/candy-fx-burst.png > out.png`（239,100 字节）|

> 上一条交接写「需先转移 89 MB 才能删」——**该前提经实测不成立**：那 89 MB 里 71.7 MB 是
> 被 gitignore 的落选候选 GLB（不属仓库内容），13 MB 的 `final.glb` 在糖果仓有等价物。
> 审计做在前面，所以没有做任何无谓转移。

糖果侧的交换 bug 修复记录、52 条引擎断言、PWA/验收脚本，全部见
`cpufreestyle/candy-match3-mr`（那边 `docs/candy-reposition.md` 等文档同步在册）。

迁出动作带来的三处连带修正（不做就是留隐患）：

- **线上 candy 此前一直是旧版**：本仓 `webxr/candy.html` 比糖果仓旧约 5 小时，而 QW Pages 部署的正是本仓这份
  → 头显上跑的 candy 不是对方最新代码。迁出后 candy 只从它自己的 Pages 更新，双源问题消失。
- **`sw.js` 摘掉 22 条 candy 预缓存项、`CACHE` 由 v7 bump 到 v8**（不 bump，老客户端会继续用含 candy 的旧清单，
  离线首开就可能去取已不存在的文件）。
- **保留工具与文档去悬空引用**：`docs/quest3-deploy.md` 三段糖果专属内容改成指针；`pico-compat.md`、
  `quest-update-path.md` 里指向已删脚本的命令改为星核可用等价物；`serve-with-probes.mjs` 的默认提示页
  从 `webxr/candy.html` 改成 `webxr/index.html`（`--page=` 可覆盖）——否则它会把人指挥去开一个不存在的页面。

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

1. ~~**本机 PICO 模拟器起不来**~~ —— **本条已被实测推翻，别照它放弃**：
   模拟器能起（`adb devices` 出 `emulator-5554`，`model:swan_arm64` = **PICO Space Pro 代号 Project Swan**，
   `sys.boot_completed=1`，Android API 36）。之前误判"起不来"有两个原因：
   ① 失败是**启动竞态**，不是必然；② 我轮询抓错了进程——真实二进制在
   `qemu/darwin-arm64/PICO Emulator.app/Contents/MacOS/` 下，不在 `emulator/emulator`。
   **仍然成立的只剩空间画面这一层**：`gfxinfo` 恒 `Total frames rendered: 0`、`capture --spatial` 返回 `status -2`，
   根因是 MoltenVK 的 Metal↔Vulkan 外部内存句柄导入失败（`performBindImageMemory`），
   且 `pico-cli` 在命令行硬传 `-gpu angle_indirect -feature ...,VulkanNativeSwapchain`，优先级高于 AVD ini，
   改 `hw.gpu.mode` 是空转（绕过 CLI 直接起又会因缺注入环境静默退出）。
   **本机可验的范围因此变大**：容器生命周期、Compose 语义树、交互动作都能验——
   `node spatial-app/scripts/verify-emulator-ui.mjs` 8/10 通过（两条分别是「需 3D 交互」和「帧产出受阻」的如实标注）。
   注意两个坑：必须用 `pico-cli app launch`（`adb am start` 会让 `interact query` 报 `TARGET_ROOT_TIMEOUT`）；
   重复 launch 会销毁已有容器。
2. **无更新版模拟器可装**：6.3.1 / 6.4 ~ 6.10 在源上均无 artifact，6.3.0 是唯一版本。
3. **非 PICO 安卓机代跑不行**：SM-S9380 上安装与起窗成功，但 SpatialApp 初始化即
   `NoClassDefFoundError: com.spatial.app.SpatialContainerInfo` —— 该类由 PICO OS 框架提供，无回退路径。
   顺带实测：Space Pro 模拟器是 **Android API 36**，所以 `minSdk 35` 在 Space Pro 上不存在版本门槛
   （**模拟器申报值**，实体机固件可能不同，装机仍需真机确认）。
4. **three 走 CDN 会白屏**：`cdn.jsdelivr.net` 本机直连与走代理均 000；已 vendoring，验证 CDN 请求 0 次。
5. **本机 overseas 路由不稳定**：github 一度经代理 503（已恢复），`v2fun.ai` 直连与代理均 000（故画面优化改用已在手的 Tripo 积分）。
6. **Tripo key 的正确取法**（2026-12-15 我自己踩的坑，别再踩）：key 存在
   `~/.tripo/config.json` 的 **`profiles.default.api_key`**（0600）。若用 `list(d.values())[0]` 这类"猜字段顺序"的写法取，
   会拿到的其实是 `active_profile` 的字符串值 → 请求返回 **HTTP 401**，而 `data` 为空。
   此时**绝不能**把 `undefined` 参与比较后当结论输出（我一度打印出"熔断线已越线"，纯属垃圾结论）；
   正确做法是显式判空并在失败时说"查不到"。硬编码会话里见过的旧 key 字面量同样会得到 401。

→ **空间画面**这一层只剩两条路：**PICO 真机**，或 **Windows + NVIDIA**；
   但 UI/逻辑/容器/交互已可在本机模拟器上验（见上 1）。

## 交接给下一步的待办

1. **PICO 真机验收**（截止 **12-19 09:00**，2026-12-15 实测剩 **≈4 天**）：按 `spatial-app/DEVICE_TEST.md` 的 A1–A8 跑，回传 logcat + 录屏
   ⚠️ 真机是**当前唯一的硬阻塞**：Kotlin 端能编译、能出包（APK 50.1MB）、45 个 JVM 测试全过、
   `pico-cli project compat` 全绿，静态检查仅剩 1 条既有 minor 候选（StarCoreScene 单文件混 Compose/ECS，
   文件头注释已说明原因），但**从未渲染出一帧**
   （本机模拟器 `swan_arm64` 能起、UI 语义树与交互动作可验 8/10，卡的是 MoltenVK 空间合成层）
2. **Kotlin 平面锚定真机验证**：SDK 接线已完成（`PlaneAnchoring.kt`），等真机确认锚定、线框尺寸、微调缩放复合三项
3. **Kotlin 多窗口**：评分硬要求。**源码已接通（2026-12-17）**：`Main.kt` 在 `DefaultStage` 旁注册
   图鉴 / 结算两个 Planar `WindowContainer`，`StarCoreSession` 跨窗口共享同一局游戏与最高分
   （持久化走 SharedPreferences），终局自动弹结算窗口；**待真机验证**：窗口打开/关闭、
   跨窗口状态一致、结算重开后棋盘重建（roundId keyed 重建实体）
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
 7. 若确认要走三端一致，需回头把 2D 上线版也加上「移动位置/调整」类交互，或明确记录 MR 独有
 8. ~~**糖果副本处置**~~ —— **已完成（2026-12-14）**：103 个跟踪文件移除、`sw.js` 摘 22 条清单、
    `CACHE v8`、文档与保留脚本去悬空引用。给以后拆分的通用教训：**先逐文件审计再动手**。
    我上一轮写「必须先转 89 MB 才能删」，md5 审计后发现 11 个 `final.glb` 与糖果仓
    `assets/export/` 逐字节相同、71.7 MB 是被 gitignore 的落选候选，真正唯一的只有 2 张零引用截图
    —— 按原计划先转移就是白做功。顺序仍要保持：改 sw.js 清单 → bump CACHE → 同步发布目录 → 发布
 9. **`webxr/index.html` 单体 2313 行未拆**（糖果那边已拆成 4 个模块）。刻意留到**真机确认旋转方向之后**：
    现在拆等于在没有回归网的情况下改正在参赛的线上代码。6 个 `verify-*.mjs` 各自复制了一遍
    `chromium.launch` + 计数骨架，拆分时应一并抽成 `scripts/lib/`

## 需要人类本人做的事

- **TapTap 后台点「提交审核」**（按你自己定的规矩，最后一步不由我代点）
- **确认 12-26 北京线下决赛路演能否到场**（2026-12-15 距其 ≈11 天）。这条会**反过来影响是否值得为 PICO 冲刺**：
  路演占评分 10 分，缺席可能影响评奖；若确认去不了，建议把精力收回到 Tripo（1-01 才开放提交，时间更宽裕）
- **戴上 Quest 跑一次 `?probe=1`**：本仓页面已就绪，但 `select` / `drag_begin` 事件回报累计仍为 **0 条**，
  「按住扳机拖动搬棋盘」「拧手腕转角度」「点星核合成」三条至今没有真机证据，只有桌面钩子断言
- **借/约一台 PICO 真机**（待办 1 的前提；你朋友有 PICO，但 Space Pro 模拟器实测已是 API 36，
  实体机能否装 `minSdk 35` 的包仍需确认）
- Discord 账号手机验证（非参赛必需，已暂缓）
- ⚠️ 安全（与本仓无关但属实）：`repo/match3-game` 的 git remote URL 里明文存着 GitHub PAT，建议撤销轮换

## Quest / PICO 优化（星核侧）

星核侧的部署与实测口径见 `docs/quest3-deploy.md`（已按糖果迁出改写：命令统一指向
`scripts/serve-with-probes.mjs`，默认页 `webxr/index.html`，可用 `--page=` 覆盖）。
同一份页面**同时兼容 Quest 与 PICO**（含 2026-12-02 发布的 PICO Space Pro / PICO OS 6）：
能力靠运行时谈判而非认机型，拿不到 hit-test 会自动把棋盘摆到视线前方，没手柄时眼动+捏合也能选核。
依据与验证见 `docs/pico-compat.md`。
