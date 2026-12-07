# 星核升维 · StarCore Ascension

> 合成游戏《合成星核》的 **MR 空间化新作**：星核棋盘锚定在真实桌面上，点击它即进入沉浸游玩。
> 全部 3D 资产由 **Tripo API** 生成（25,000 API Credits，TRIPOTHON S1.5 发放）。

参赛：PICO Space Program 2026（赛道 Spatial 空间应用创作，报名凭证 `PICO-76CF58CA9D`）
　　　TRIPOTHON S1.5 Game Jam: Chapter Zero（TeamSpark，提交期 2027-01-01 → 01-31）

## 目录

```
spatial-app/   PICO Spatial SDK (Kotlin/Compose) 工程  ← PICO 参赛主体
webxr/         Three.js / WebXR 原型（Tripo 参赛主体，浏览器即点即玩）
design/        starcore.shared.json —— 引擎无关的数值与资产真源
assets/        Tripo 生成的 8 级星核 GLB（export/ 为稳定命名导出包）
scripts/tripo/ Tripo API 资产管线（熔断、断点续跑、积分台账）
manifests/     资产生成配方（v1 失败版与 v2 定稿版都保留，作迭代证据）
docs/          MR 交互规格
preview/       资产与链式验收截图
```

## 三态设计

| 态 | 空间 | 内容 |
|---|---|---|
| ① 窗口态 | Shared Space | 主窗口（棋盘缩略 + 分数）+ 副窗口（8 级图鉴 / 排行）→ 满足「多窗口是基本要求」 |
| ② 桌面锚定态 | MR 透视 | `PlaneTrackingManager.start()` + `subscribeAnchorUpdate { … AnchorUpdate.Event.ADDED }` 把 5×5 棋盘挂到真实桌面锚点，头显移动不漂 |
| ③ 游玩态 | Full Space | 手柄射线点击棋盘（`InteractableComponent`）→ `context.openStage("GameStage")` 展开为沉浸舞台；`closeStage()` 返回 |

用到的 SDK 符号均来自本地官方示例 `spatial-sdk-guideline/examples/Plane.kt`（SDK 6.3.4），未使用推测 API。

## 快速开始

**WebXR 原型**（零门槛，浏览器直接玩）

```bash
python3 -m http.server 8791
# 打开 http://localhost:8791/webxr/index.html
# 加 ?debug=1 暴露自动化测试钩子（screenPos / pickAt / stats）
```

**Spatial 工程**

```bash
npm install -g @picoxr/pico-cli
pico-cli project configure --platform spatial --yes   # 重新生成 .agents/（已在 .gitignore）
pico-cli project compat                                # SDK 6.3.4 ↔ 模拟器 6.3.0：兼容
./gradlew :app:assembleDebug
```

**真机部署**（朋友有 PICO 的话，走这条）

```bash
adb devices
pico-cli app install --apk app/build/outputs/apk/debug/app-debug.apk
pico-cli app launch && pico-cli capture screenshot
```

## 数值与资产

- 玩法规则、8 级半径/配色/发光曲线、性能预算全部读 `design/starcore.shared.json`；WebXR 原型已实际加载该文件运行（改数值只改这里）
- 8 级星核单模型 1,098 → 3,508 三角面，满屏 25 颗最坏 ≈ 6.1 万面，适配移动端与 PICO
- 生成配方：`text_to_image(seedream_v5)` → `image_to_model(H3.1)` → `mesh/decimate(v3.0 + smart_uv)`
- Tripo 用量证明：`assets/models/starcore/tripo.lock.json`（逐条 task_id + 积分消耗）

## 当前状态（诚实标注）

| 项 | 状态 |
|---|---|
| 8 级资产链 | ✅ 定稿，相邻 7 对经评审确认可区分 |
| WebXR 玩法 | ✅ 自动对局实测：31–39 次合成、最高 lv6、无死局、0 JS 报错 |
| Spatial 迁移 Phase 1–2 | ✅ 通过官方 `validate_inventory.py` / `validate_experience.py`（25 条能力、3 流程、4 输入） |
| Spatial Phase 3（映射 + admission 打分） | ⬜ 未完成 |
| Kotlin 业务代码 | ⬜ 未开始（脚手架已就绪） |
| 平面锚定 / openStage 切换 | ⬜ **需真机验证**（模拟器无真实场景理解） |
