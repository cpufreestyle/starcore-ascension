# 构建与验证（已实测）

## 环境要求

| 项 | 值 | 说明 |
|---|---|---|
| JDK | **17**（`/opt/homebrew/opt/openjdk@17`） | ⚠️ 本机默认 `java` 是 **27**，Gradle 8.13 直接报 `What went wrong: 27.0.1.1` 且无有用提示 |
| Gradle | 8.13（wrapper 自带，无需系统 gradle） | `./gradlew` |
| PICO SDK | 6.3.4，`PICO_HOME=$HOME/Library/PICO/sdk` | `pico-cli project compat` 全绿 |
| 代理 | `http://127.0.0.1:1082` | 首次拉依赖需要 |

## 跑规则引擎单元测试

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home
export PICO_HOME="$HOME/Library/PICO/sdk"
./gradlew :app:testDebugUnitTest --tests "*StarCoreGameTest" --console=plain
```

当前结果：**9 个用例全部通过**（`BUILD SUCCESSFUL`）。
测试覆盖：开局无死局、相邻同级合成、不相邻拒绝、异级拒绝、空格放置、
合成净 -1 + 补位 +1 的占位守恒、反挫败门禁、爆发清场、等级半径/配色表单调递增。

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

## 尚未验证

平面锚定 / `openStage` 的运行时行为无法在本机模拟器验证，需要朋友手上的 PICO 真机
—— 见 `migration/verification-plan.json` 的真机项。

本机 PICO 模拟器 6.3.0 **起不来**，实测证据：

```
ERROR | Failed to unbox VkImage 0x...
ERROR | Failed to unbox VkDeviceMemory 0x...
FATAL | FATAL in validateRequiredHandle, err code: 4300000000: performBindImageMemory:memory
```

`hw.gpu.mode` 从 `auto` 改 `swiftshader_indirect` 后崩溃点完全相同，
说明不是渲染后端选择问题，而是该模拟器版本在当前 macOS（27.3 / arm64）上的 Vulkan 路径不可用。
`pico-cli emulator start` 不暴露 GPU 参数，只能改 AVD `config.ini`（已试并还原）。

因此目前的本地验证边界是：

| 层 | 验证手段 | 状态 |
|---|---|---|
| 规则引擎 | `:app:testDebugUnitTest` | 10 通过 0 失败 |
| SDK 用法事实 | `check_spatial_code.py` | 零发现 |
| 可编译/可打包 | `:app:compileDebugKotlin` / `:app:assembleDebug` | 通过，APK 49.0MB |
| 运行时画面 | 模拟器 / 真机 | **受阻**：模拟器崩溃，待真机 |

