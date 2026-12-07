# 星核升维 · MR 空间应用规格（引擎无关）

> 数值真源是 `design/starcore.shared.json`（WebXR 原型已实际加载它运行；改数值改那个文件，不要改本文档）。
> 本文档只写**结构与约束**：三端（WebXR / Unity Spatial / Kotlin Spatial）共同的移植要点与已踩过的坑。

## 1. 一句话定位

把已上线的 2D 合成游戏《合成星核》在赛期内**重大空间化升级**为 MR 空间应用：星核棋盘锚定在真实桌面上，用手柄/手势抓取相邻同级星核撞在一起合成，8 级进化链全部由 **Tripo API 生成**。

这条定位同时满足两个赛事的要求：

| 赛事 | 要求 | 本作如何满足 |
|---|---|---|
| Tripothon S1.5 | 强制项：浏览器可玩的 HTML/Web 链接 | WebXR 版即网页，且能进 Global Arcade 拿玩家投票 |
| PICO Space Program 2026 | 赛道需 Spatial SDK / Unity Spatial SDK；评分"多窗口是基本要求" | 空间版为多窗口结构（见 §3） |

## 2. 玩法核心规则（不可简化的部分）

- 5×5 棋盘；点选一颗 → 点相邻（上下左右）同级 → 在目标格生成 `lv+1`
- 计分：`lv × 10`
- 补子：合成净减 1 颗 → 常规补 1 颗（维持稳定），**每 4 次合成多补 1 颗**（递增压力）
- **反挫败硬规则**：空格少于 3 时不再压新核
  - 依据：实测无此规则时，30 次合成就把 25 格填满、最高只到 lv5，玩家看不到 lv6–lv8 与彩虹爆发
- 彩虹爆发：合成出 lv8 时清场所有 `lv ≤ 4` 的核，每颗得 `lv × 8`，并按清场数量补子
- 点空格 = 仅取消选中，**不**生成新核（对齐已上线 2D 版 `game.js:750`；MR 版曾额外允许放置，属玩法漂移，已收回）
- 防死局改由 `guaranteeMove()` 承担，且必须**无条件**执行：它原先写在反挫败门控的 `return` 之后，
  导致空格不足时连兜底一起被跳过，出现「有空格、无对可合、又不判负」的软锁（实测 28 次合成后 free=2 复现）
- 可合成对的判定必须排除 lv8：8 级之间虽同级但不可互合，把它们算作「有解」会让兜底误判
- 结束条件：无空格且无任何相邻同级对

## 3. 空间窗口布局（PICO 评分硬要求）

```
┌─ Stage（空间窗口，锚定真实桌面）────────────┐
│  5×5 棋盘 + 星核 3D 内容 + 选中高亮环        │
└──────────────────────────────────────────┘
┌─ ScorePanel（跟随棋盘上方，3D 面板）────────┐
│  分数 / 最高 / 最高等级 / 合成次数           │
└──────────────────────────────────────────┘
┌─ Guide（独立 2D 窗口，可被用户移走）────────┐
│  玩法说明 + 8 级进化链图鉴                   │
└──────────────────────────────────────────┘
┌─ Result（独立 2D 窗口，结算时弹出）─────────┐
│  本局得分 + 下一步目标                       │
└──────────────────────────────────────────┘
```

**为什么 HUD 必须是 3D 面板而不是 HTML**：PICO 浏览器**未实现 DOM Overlay**（PICO 文档 WebXR limitations），HTML 层进入 XR 会话后不可见。这条在 Unity/Kotlin 里天然不是问题（原生窗口），但移植玩法时别把 HUD 又做回屏幕叠加。

## 4. MR 交互流程

1. 进入 MR 会话（`immersive-ar` / PICO 透视）→ 背景必须透明
2. **hit-test** 找真实平面 → reticle 跟随
3. 扣扳机 → 把棋盘**放置并创建 anchor**（PICO 已实现 WebXR Anchors Module；Unity 侧用 AR Foundation Plane Prefab/Anchor）
4. 放置后棋盘世界缩放 `0.16`（6.5 单位 → 约 1.04 m，适配桌面）
5. 射线/手势指向格子 → 选中 → 指向相邻同级 → 合成
6. 退出 MR 时恢复桌面摆位（不能把 XR 的偏移写死到全局——踩过这个坑，见 §6）

## 5. 资产与性能预算

- 8 级星核 GLB：单模型 **1,098 → 3,508 三角面**，UV + PBR（baseColor / metallicRoughness / normal），已减面可直接用
- 满屏 25 颗最坏 **≈ 6.1 万三角面** → PICO（XR2 Gen2，单眼 2160²，72–120 Hz）与移动端 Web 都安全
- 棋盘凹槽/装饰**必须实例化**（`InstancedMesh` / GPU instancing）：预览页曾用 25 个 `TorusGeometry` 吃掉 28,800 面，比全部星核还多
- 贴图 **1K**（不要 8K；VR 显存毒药）
- 泛光保守值：`strength 0.42 / radius 0.45 / threshold 0.92`。曾用 0.85/0.80 → 高等级核过曝成白团并糊掉剪影
- PBR 必须有环境反射（WebXR 用 `RoomEnvironment`；Unity 用默认 skybox reflection / Planar Reflector），否则金属与清漆一律发灰

## 6. 已踩过的坑（移植时别再踩）

| 坑 | 现象 | 结论 |
|---|---|---|
| 每格独立高拾取盒 | 射线恒偏向**近一排**（idx 8→13→18→22） | 高盒子的顶面在屏幕上盖住远处格子中心。改用**单一平面 + 坐标归格** |
| XR 偏移写死全局 | 桌面模式下棋盘被挤到屏幕顶端 | 偏移只在 `sessionstart` 应用、`sessionend` 还原 |
| 合成后固定补 2 颗 | 30 次合成填满 25 格，最高只到 lv5 | 见 §2 反挫败规则 |
| 只改"形容词" | 8 级看起来是同一物体换色放大 | 必须换**结构类别**（晶块/凹杯/双壳/托座/笼/环叉/尖晶/棱镜） |
| 资产更新后页面仍读旧版 | 面数显示不变 | `python http.server` 无缓存头，浏览器启发式缓存连 HTML 一起缓存；加版本号参数 |

## 7. 资产来源证明（两个比赛都要交）

- 配方：`text_to_image(seedream_v5, 5 积分)` → `image_to_model(H3.1 标准贴图, 30)` → `mesh/decimate(v3.0 + smart_uv, 35)`
- 台账：`assets/models/starcore/tripo.lock.json`（每个 task_id + 积分消耗 + 候选/成品映射）
- 累计消耗 **1,725 积分（$17.25）**，余额 23,235
- Tripo 侧要求："If you use the API, the number of API calls must be verified" → 台账即证据；PICO 侧要求关联 GitHub 仓库（私有需给 Deploy Key）

## 8. 移植清单

**Unity Spatial**（项目已建：`unity-spatial/`，模板 `picospatial`，含 `com.bytedance.pico.spatialadapter` + XR + XRI 3.3.2 + glTF exporter）
1. 装 Unity 6000.3.25f1 + Android Build Support（**当前缺口**，本机只有 2022.3.62f3c1）
2. `Assets/export/*.glb` 直接导入（模板自带 glTF exporter 包）
3. 把 §2 规则实现为 C#（逻辑可从 WebXR 原型逐行对照移植）
4. 多窗口：ScorePanel / Guide / Result 用 SpatialAdapter 的窗口 API
5. MR：AR Foundation 或 PICO Spatial 的场景理解做平面放置 + anchor

**Kotlin Spatial**（项目已建：`spatial-app/`，SDK 6.3.4，stage 模板，工具链本地已完整）
1. `pico-cli project configure --platform spatial` → `compat` → 构建
2. 3D 内容用 Spatial SDK 的场景/模型 API 载入同一批 GLB
3. 多窗口是 Spatial SDK 的原生能力，§3 布局可直接映射
4. `pico-cli emulator start` → `app install` → `app launch` → `capture screenshot` 本地闭环验证
