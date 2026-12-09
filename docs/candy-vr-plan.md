# 糖果消消乐 MR 化预研（零积分完成）

日期：2026-12-09 · 结论：**可行性高，基建复用 ~60%，资产预算 1,425 积分（余额的 6.3%）**

## 一、源码事实（逐条带行号，非印象）

| 项 | 值 | 出处 |
|---|---|---|
| 棋盘 | 8×8，6 种颜色糖果 | game.js:8-10 |
| 基础计分 | 每颗 30 分 ×combo | :1281 |
| 4 连 | 120 分，生成条纹糖 | :1282, :819 |
| 5+ 连 | 500 分，生成彩色炸弹 | :1283-835 |
| 特殊糖清除 | 条纹横=整行 / 纵=整列 / 十字=行列 / 扭角=3×3 | :898-912 |
| 链式扩散 | 被波及的特殊糖继续爆 | :916-920 |
| 组合技 | 双彩弹=全屏（double-bomb） | :941-942 |
| 特殊消除计分 | 40/格 ×combo | :1087,1111 |
| 关卡 | 30 步 / 目标 1000 分起 | :54-55 |
| combo 上限 | 50 | :751 |
| 无解处理 | 洗牌 | :1969 |

## 二、为什么它比 2048 更值得 VR 化

1. swap/drag 交互天然映射为**捏合抓取糖果拖过去**——星核已验证的"物理对撞"手感
2. 糖果是"结构类别差异"的理想题材（条纹方向/拧角/网格/糖粒球），直接吃星核 A/B 胜出的 route B 配方
3. combo/特殊糖爆发是现成特效素材：行光束、冲击波环、全屏连爆——星核的粒子池/冲击波池/飘字池全部复用

## 三、基建复用清单（星核已建成，直接搬）

- 数值真源模式：`design/candy.shared.json`（已写，含行号出处）
- 平面锚定 + 调整系统（webxr `xrState` / Kotlin `PlaneAnchoring`）
- HUD 3D 化 + 飘字纹理池（纹理数恒定防尖峰）
- 单 Points 粒子池 + RingGeometry 冲击波池
- Quest 3 自适应降载档 + 纹理预热（initTexture + 模板预遍历）
- Tripo 管线（manifest 驱动 + 熔断 + 台账）与 Kotlin 规则引擎模板（StarCoreGame.kt）
- Kotlin 端 shared.json 读取（GameConfigJson）

## 三·五、对标参考：Jolly Match 3 MR（用户亲玩，公开资料拆解）

确认用户玩过的是 JollyCo《Jolly Match 3 MR》（2025-06-19 上架 Meta Horizon，免费，4.6★，
QLD XR Festival 2025 最佳 AR/MR 奖，1000+ 关卡）。**未反编译**——以下全部来自公开商店页与评测，
机制不受版权保护，资产与代码零接触。

用户最看重的是它的**特效演出**。评测原文印证：
- "the effects and gameplay are so good and addictive"（store 评测 stew.659980）
- "It doesn't just stay on the board, **stuff's literally flying around your space**"（JohnSmith91）
- "some effects so vibrant they almost seem real"（zonathegamers 评测）

**四条特效演出铁律（吸收进本方案）：**
1. **特效越出棋盘**：特殊糖爆炸的粒子朝玩家空间飞 0.5–1m 再衰减；彩弹清除时碎片四散到桌面外。
   星核粒子池加"溢出半径"参数即可。
2. **道具实体化**：Hammer 是真的抓起来敲糖果（Unicorn/Space Kitty 同理是实体道具）。
   本方案新增「锤子」：捏合抓起 → 物理敲击 → 消除被敲糖果。UI 按钮 → 肢体动作。
3. **艳而不糊**：高自发光 + 加法混合（星核已就位），糖果爆裂加 emissive 闪烁峰值。
4. **短局节奏**：30 步一局对齐 2D 版，适合头显"随手进出"。

**它的差评即我们的机会**：Quest 3 上被抱怨"分辨率低、需要更好的抗锯齿"（miike_mm 评测）。
我们的 PBR 贴图 + 各向异性 + foveation 调优正打在这个缺口上——清晰度是可以打过它的点。

**记下不抄**（留存向，非 jam 作品该背的）：1000+ 关卡、周赛/队伍/排行榜、小岛建造装饰层、每日任务。



| 决策 | 理由 |
|---|---|
| 每色独立造型（不只变色） | 3D 里剪影冗余帮助识别与抓取手感；对色弱玩家友好 |
| 特殊糖靠剪影区分 | 条纹方向/拧角/网格在 3D 里比色带更可读——星核"换结构类别"教训 |
| candyFaceBudget 900/颗 | 64 格最坏 5.8 万面，守住星核验证的 <6 万面 |
| 双输入路径 | 捏合拖拽（手势）+ 射线点选（手柄），对齐星核已验证方案 |
| combo 横幅 3D 化 | 2D 版 DOM toast 在头显里不可见（DOM Overlay 不支持，星核已踩） |

## 五、资产配方（route B，共 11 个资产）

基础糖 6 个（×2 候选，text_to_model 20/个）：
`gummy-bear 红 / jelly-drop 蓝 / lime-wedge 绿 / star-lolly 黄 / grape-jelly 紫 / orange-slice 橙`

特殊糖 5 个（×2 候选，35/个 含参考图）：
条纹横胶囊 / 立式糖柱 / 扭角包装糖 / 十字网格糖 / 彩虹糖粒球

prompt 公式沿用星核胜出配方（perfectly symmetrical / sharp clean silhouette / orthographic front view / solid dark background）。

## 六、预估成本与工期

| 项 | 量 |
|---|---|
| 资产（生成+减面） | 1,425 积分（余额 22,795 的 6.3%） |
| WebXR 原型 | 规则引擎移植（3323 行中核心约 800 行）+ 场景层，复用基建后约 2-3 天 |
| Kotlin Spatial 版 | 规则引擎单元测试 + 场景层，复用模板约 1-2 天 |
| 时机 | **12/19 PICO 截止后开工**，可作为 Tripo jam 的第二产出或赛后 TapTap 更新 |

## 七、开工顺序（资产先行，一天内管线可跑）

1. `manifests/candy.json` 落盘 → `--stage=plan` 核对成本
2. 先跑 1 基础糖 + 1 特殊糖试点（~110 积分）验链感（对齐星核"先验递进再放量"教训）
3. 验收门沿用星核：色相相关 / 顶点数非对称门 / 槽位齐全 / 减面预算
4. 放量 9 个资产 → 导出 `assets/export/candy_*.glb`
5. WebXR 原型接 shared.json → 自动对局验证无死局（洗牌规则要移植）
