# 构建与验证（已实测）

## 环境要求

| 项 | 值 | 说明 |
|---|---|---|
| JDK | **17**（`/opt/homebrew/opt/openjdk@17`） | ⚠️ 本机默认 `java` 是 **27**，Gradle 8.13 直接报 `What went wrong: 27.0.1.1` 且无有用提示 |
| Gradle | 8.13（wrapper 自带，无需系统 gradle） | `./gradlew` |
| PICO SDK | 6.3.4，`PICO_HOME=$HOME/Library/PICO/sdk` | `pico-cli project compat` 全绿 |
| 代理 | `http://127.0.0.1:1082` | 首次拉依赖需要 |
| 依赖仓库 | 阿里云镜像前置（`~/.gradle/init.d/aliyun-mirror.init.gradle`，机器本地） | 本机 JVM 直连 mavenCentral 会被 TLS 重置（curl 通、Gradle 握手被断）；镜像不进仓库 |

## 跑单元测试

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home
export PICO_HOME="$HOME/Library/PICO/sdk"
./gradlew :app:testDebugUnitTest --console=plain
```

当前结果：**45 个用例全部通过**（`BUILD SUCCESSFUL`，2026-12-17 实测）。
- StarCoreGameTest 12：开局无死局、相邻同级合成、不相邻拒绝、异级拒绝、空格放置、
  合成净 -1 + 补位 +1 的占位守恒、反挫败门禁、爆发清场、等级半径/配色表单调递增、
  终局锁定输入、爆发只豁免合成目标格
- StarCoreSessionTest 2：syncFromGame 发布分数/最高等级/合成次数/终局并保存新最高分；
  重开清空本局统计并保留最高分
- GameConfigJsonTest 12：含 tier 结构描述（silhouette）按 lv 映射供图鉴使用
- AnchorPlacementTest 11 / AnchorRotationTest 7 / ExampleUnitTest 1

## 写 Spatial SDK 代码前的两道校验

1. **符号核实**：模板目录只有资源没有 Kotlin 场景源码，可靠参照是
   `~/Library/PICO/sdk/6.3/templates/spatial/*/` 与
   `.agents/skills/spatial-sdk-guideline/reference/*.md`。未在其中出现的 API 一律不写。
2. **官方静态检查**（regex 前筛，无副作用，秒级）：

```bash
python3 .agents/skills/spatial-quality-review/scripts/check_spatial_code.py \
  --project . --files app/src/main/java/com/cpufreestyle/starcore/spatial/game/StarCoreGame.kt
```

已核实的 SDK 事实（写在代码里必须遵守）：

- `Entity.loadSuspend("asset://models/x.glb")` 返回模型根 Entity；可在主线程调用，加载完的实体操作回主线程。
- `scene.rayCast(origin=, dir=, maxDistance=, queryType=, group=, referenceEntity=)`：目标只需 `CollisionComponent` 即可命中，`dir` 必须归一化；射线起点在碰撞体内部时不会命中该碰撞体。
- `CollisionComponent(List<ShapeResource>, PhysicsMaterialResource, ...)` 必填前两项；
  `ShapeResource.createBox(Vector3)` 收的是**全长**不是半长；`createSphere(radius)`；`createCapsule(height, radius)` 的 height 含两端球帽。
- `InteractableComponent()` 是**无参标记组件**，且要求同实体有 `CollisionComponent`；禁用交互靠增删该组件，`Entity.enabled` 只是隐藏。
- 透明排序：`DrawOrderGroup.create()` + `entity.components.set(DrawOrderGroupComponent(g, order = n))`。
- 重复几何用 `MeshInstancesResource`，不要每格建实体。
- `openWindowContainer(...)` 必须带 `tag`（规则 CON-08）。
- `registerSystem<T>()` 必须有配对的 `unregisterSystem<T>()`（规则 ECS-06）。
- GLB 等资源要在 Gradle 里配 `noCompress`（规则 RES-09），否则加载失败。
- `mainApp(scope: SpatialAppScope)` 是**普通函数**（非 @Composable）：`DefaultStage` / `WindowContainer`
  是注册函数、收取 @Composable 的 content lambda；`scope.context` 可直接取 Context
  （加载 assets / SharedPreferences 用）。
- `WindowContainer(id, form = Form.Planar/Volumetric/Automatic, defaultSize = WindowContainerSize(width, height[, depth]))`
  与 `DefaultStage` 并列注册在 `with(scope) {}` 里；`SpatialNavigator` 实测签名
  `openWindowContainer(id, tag, bundle)` / `closeWindowContainer(id, tag)`（6.3.4 javap 确认；
  tag/bundle 有默认值但按 CON-08 必须显式传）。
- 2D 面板窗口用 `Form.Planar`；`WindowContainerSize` 的尺寸参数收 Compose `Dp`
  （value class，字节码里是 float）。

## 模拟器实测状态（2026-12-11 晚，推翻本文此前结论）

**模拟器能起来，而且应用能跑**——此前"启动即 Vulkan FATAL、运行时画面只能等真机"
的结论**不再成立**。本次实测（`pico-cli emulator start --avd BreathPlanet_AVD`）：

| 项 | 结果 | 取证 |
|---|---|---|
| guest 启动 | ✅ `sys.boot_completed=1` | `adb shell getprop` |
| 设备身份 | **`model:swan_arm64 / device:pico_spaceos_emulator_arm64`** —— 即 **PICO Space Pro（Project Swan）模拟器** | `adb devices -l` |
| 真实进程 | `.../6.3/emulator/qemu/darwin-aarch64/PICO Emulator.app/Contents/MacOS/qemu-system-aarch64`（不在 `emulator/emulator`，早期轮询因此抓错对象） | `ps -axww` |
| Spatial 容器 | ✅ `name=StarCoreStage, v=true, f=true, life=foreground, spatialApp=true, size(2560,1440,1280)` | logcat `ContainerManager_STATE` |
| 应用存活 | ✅ 无 ANR、crash buffer 空、45 线程含 `RenderThread`/`hwuiTask0/1` | `dumpsys`/`/proc` |
| Compose UI + 无障碍 | ✅ `pico-cli interact query` 读到 4 个语义控件：`重新开始`(Button) / `合成星核 · 升维` / `分数 0 · 最高 0` / 提示语 | `spatial-app/verification/emulator-interact-query.json` |
| 交互动作 | ✅ `interact act --action-id 16` → `SUCCESS, execution:direct`；点完 UI 文本更新为"分数 0 / 新的一局…" | 同上 |
| **空间画面** | ❌ `dumpsys gfxinfo` → **`Total frames rendered: 0`**（reset 后 4s 仍 0）；`capture screenshot --spatial` → `status -2` | 本机 |
| `adb screencap` | 全黑 23KB（正常：Spatial 层不在 2D 屏；工具自身也提示 "regular screenshots can omit spatial app layers"） | 本机 |

**结论修正**：卡点不是"模拟器跑不起来"，而是**空间合成器在本机 MoltenVK 上不出帧**
（与本文下方 `performBindImageMemory` 句柄导入失败同源）。所以：

- **可以现在本机验收的**：生命周期、容器/舞台创建、Compose UI、无障碍语义与动作、
  引擎逻辑（分数/提示随交互变化）——这些正是 `verification-plan.json` 的一大半
- **仍然必须真机的**：3D 场景画面、GLB 材质观感、平面锚定、`openStage` 切换

另记一条版本差告警（不影响 UI/逻辑，但可能影响控制器动作回传）：

```
E/SPPackGlue: type check failed: ControllerActionResult has different sizeof p:[32] :e:[96]
```
来自 SDK 6.3.4（工程）× 模拟器 6.3.0 的 ABI 尺寸不一致，与 `project compat`
"Target series 6.3 ✓" 判定并存 —— 说明 compat 只校系列号，不保证插件/运行时逐 ABI 匹配。

## 模拟器 UI 验收脚本（可重跑）

```bash
export PATH="/opt/homebrew/bin:$PATH"
node spatial-app/scripts/verify-emulator-ui.mjs          # 幂等，可反复跑
# 产物：spatial-app/verification/runs/emulator-ui-run.json
```

断言链（8 项）：模拟器在线 → 启动 → 进程存活 → 容器 foreground → 无崩溃 →
语义控件齐备 → 动作经官方通道执行 → 动作后 UI 完整且进程未崩。
另有两项**如实标注、不算通过**：`SKIP 分数复位`（需 3D 交互得分）、
`BLOCKED 空间画面帧产出`（`gfxinfo` 恒 0 帧）。

实测中挖到的三条硬知识（都会让后来人白折腾）：

1. **必须用 `pico-cli app launch`，不能用 `adb shell am start`**。
   后者起来的实例容器/生命周期都正常，但 `interact query` 报
   `TARGET_ROOT_TIMEOUT … windowId=-1` —— 无障碍根节点不可达，UI 验收整条链断掉。
2. **重复 launch 会销毁既有容器**（`life=background → destroyed`），导致随后
   query 拿空。脚本因此先探测语义树、已就绪就跳过 launch，保持幂等。
3. **`act` 之后 query 会短暂失去 a11y root**（工具自身提示 "then retry"）。
   首轮脚本据此误报"UI 消失"；正解是带退避重试（`queryRetry`，最多 5 次 / 4s）。

两次连续运行结果一致：`8/10 通过`，pid 未变（容器没被打碎），
第二遍提示语为上一轮点击后的「新的一局…」——顺带证明动作真实生效。

## 模拟器能验什么（官方文档更正）

此前假设「模拟器没有真实场景理解，平面锚定必须真机验证」是**错误的**。
按 PICO 官方文档（`developer-cn.picoxr.com/document/pico-unity-quickstart/pico-emulator/`
与 PICO OS 6 FAQ），PICO Emulator 运行完整 PICO OS 6 镜像，支持：

- 平面检测、空间锚点、场景标定、空间网格、视频透视（MR 模拟）
- 眼手交互 / 手柄交互模拟，键盘映射为手柄按键
- UI 调试可视化：性能数据、包围盒、碰撞体、坐标轴模式

`pico-cli emulator config set background livingroom_day` 是切 MR 虚拟环境的入口
（需模拟器在跑，它连的是 127.0.0.1:20178 的测试服务）。

所以只要模拟器起来，`migration/verification-plan.json` 里的平面锚定与交互项
可在本机验收，不必全压给朋友真机。当前被上面的 Vulkan 崩溃挡住。

## 已排除的自救路径（均实测）

### 1. 升级模拟器 / SDK 系列 —— 无包可升

`pico-cli` 按地区自动选源（本机解析为 `cn`），逐个版本号探测（解析失败即返回，不触发下载）：

```
6.3.1  -> Failed to find artifact information
6.4    -> Failed to find artifact information
6.5 ~ 6.10 -> Failed to find artifact information
```

即 **6.3.0 是当前源上唯一发布的模拟器 bundle**，也正是 `project compat` 判定的
`Target series: 6.3 / runtime/emulator 6.3.0 COMPATIBLE` 所对应的那个版本。
去掉代理环境变量重试，区域仍解析为 cn，结果相同。
所以「升 SDK 换模拟器修 Vulkan」这条路不存在。

### 2. 拿非 PICO 安卓设备代跑 —— 硬绑定 PICO OS

在实体机 SM-S9380（Android 17）上 `adb install` 成功，`am start` 也起了窗口，但随即：

```
E/SpatialPack: Failed to register spatial containers during SpatialApp initialization.
  java.lang.NoClassDefFoundError: Lcom/spatial/app/SpatialContainerInfo;
  java.lang.NoClassDefFoundError: Lcom/pico/spatial/foundation/extensions/applog/StatisticsReporter;
E/AndroidRuntime: FATAL EXCEPTION: main
```

这两个类由 PICO OS 框架侧提供，不在 APK 的 dex 路径里 —— Spatial 应用没有任何
非 PICO 回退路径。测试包已从该设备卸载。

### 3. 改 AVD 渲染配置 —— 空转

`pico-cli` 在命令行硬传 `-gpu angle_indirect -feature GuestAngle,GuestUsesAngle,VulkanNativeSwapchain`，
命令行优先级高于 AVD `config.ini`，因此改 `hw.gpu.mode` 无效；
绕过 CLI 直接起模拟器则因缺少其注入的运行时环境而静默退出。

## 结论：运行时画面只有两条路

1. 朋友的 PICO 真机（清单见 `DEVICE_TEST.md`）；
2. Windows + NVIDIA（原生 Vulkan，不经 MoltenVK 的 Metal 互操作，官方支持该平台）。

## 尚未验证

平面锚定 / `openStage` 的运行时行为无法在本机模拟器验证，需要朋友手上的 PICO 真机
—— 见 `migration/verification-plan.json` 的真机项。

本机 PICO 模拟器 6.3.0 **起不来**，实测证据：

```
ERROR | Failed to unbox VkImage 0x...
ERROR | Failed to unbox VkDeviceMemory 0x...
FATAL | FATAL in validateRequiredHandle, err code: 4300000000: performBindImageMemory:memory
```

`hw.gpu.mode` 从 `auto` 改 `swiftshader_indirect` 后崩溃点完全相同。
**已定位原因**：pico-cli 在命令行上硬传参数，优先级高于 AVD ini，所以改 ini 是空转：

```
Emulator arguments: [.../emulator] [-avd] [Pico] [-gpu] [angle_indirect]
  [-allow-host-audio] [-writable-system]
  [-feature] [GuestAngle,GuestUsesAngle,VulkanNativeSwapchain]
```

崩溃上下文（`pico-cli emulator dump-logs` 取到）：

```
Graphics Adapter Vendor MoltenVK
Graphics API Version  Vulkan 1.1.0 MoltenVK (Vendor 0x106b) Apple M5
useVulkanComposition: true / useVulkanNativeSwapchain: true / guestVulkanOnly: true
Created VkInstance/VkDevice for com.pico.xr.openxr_runtime
Created VkInstance/VkDevice for com.pico.mrservice
ERROR Failed to unbox VkImage / VkDeviceMemory
FATAL validateRequiredHandle: performBindImageMemory:memory
```

即 VkDevice 建好之后、MR 服务/OpenXR 运行时导入宿主图像时，
Metal ↔ Vulkan 外部内存句柄失败——这是 MoltenVK 在 Apple Silicon 上的薄弱互操作路径，
不是硬件不达标（本机 Apple M5 / 24GB / macOS 27.3，官方要求为 macOS 14+ / 16GB / M1 Pro+，全部超出）。

结论：换渲染后端需要绕开 pico-cli 直接起模拟器；直接起会缺 CLI 注入的运行时环境，
实测启动后静默退出。因此本机短期无解，需以下之一：

> **2026-12-11 晚更新**：本段"无解"仅指**空间合成画面**这一层。实际复测中模拟器已能
> boot 完成并跑起应用（生命周期 / Compose UI / 无障碍语义与动作 / 引擎逻辑全部可本机验收），
> 详见文首「模拟器实测状态」。当时的失败是启动竞态与抓错进程所致，不是稳定不可用。
1. 真机（APK 是标准安卓包，`adb install` 即可）；
2. Windows + NVIDIA（走原生 Vulkan，不经 Metal 互操作，官方支持该平台）；
3. PICO 修复该互操作路径的模拟器版本。


因此目前的本地验证边界是：

| 层 | 验证手段 | 状态 |
|---|---|---|
| 规则引擎 + 会话 + 配置解析 | `:app:testDebugUnitTest` | 45 通过 0 失败（2026-12-17） |
| SDK 用法事实 | `check_spatial_code.py` | 1 条既有 minor 候选（StarCoreScene 单文件混 Compose/ECS，文件头注释已说明原因），其余零发现 |
| 可编译/可打包 | `:app:compileDebugKotlin` / `:app:assembleDebug` | 通过，APK 50.1MB（含 8 张图鉴 WebP） |
| 多窗口容器注册 | `pico-cli project compat` | 6.3 系列全绿（compile / runtime compatible） |
| 运行时画面 | 模拟器 / 真机 | **受阻**：模拟器 Vulkan 崩溃且无更新包；非 PICO 设备硬缺系统类，见上 |

