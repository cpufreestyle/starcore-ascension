# PICO 真机验收清单（合成星核 · 升维）

模拟器在本机 macOS 上因 MoltenVK 的 Metal↔Vulkan 句柄导入失败起不来（详见 `BUILD.md`），
6.3.0 已是该系列最新，无法通过更新解决。运行时验证必须走真机。

APK 产物：`app/build/outputs/apk/debug/app-debug.apk`（约 49 MB，含 14 MB GLB 资产）

## 0. 连线

头显：设置 → 开发者选项 → 打开 USB 调试（先登录 PICO 开发者账号）

```bash
export PATH="/opt/homebrew/bin:$PATH"
adb devices                      # 应出现头显序列号
# 无线（更舒服，头显不用插线）：
adb pair <头显IP:端口> <配对码>   # 头显开发者选项里显示
adb connect <头显IP:端口>
```

## 1. 安装与启动

```bash
cd "/Users/a1-6/AI Shared/repo/gamejam-2027/spatial-app"
adb install -r app/build/outputs/apk/debug/app-debug.apk

# 另开一个终端全程抓日志（回传给我用）
adb logcat -v time > /tmp/starcore-device.log &

adb shell am start -n com.cpufreestyle.starcore.spatial/.platform.LaunchActivity
```

## 2. 验收项 A — 当前实现（容器空间）

| # | 看什么 | 通过标准 | 失败时我要什么 |
|---|---|---|---|
| A1 | 启动后面板与棋盘都出现 | 标题/分数/提示可见，25 格凹槽成网格 | logcat 前 200 行 |
| A2 | 8 级模型是否都加载出来 | 点空位生成的核有**不同外形**（lv1 裸晶块 → lv8 棱镜多面体），不是全白块 | 搜 `模型加载失败` |
| A3 | 点击交互 | 点一颗核会抬起（选中反馈），再点相邻同级 → 合成、分数 +、提示「合成 lvN」 | 是否完全无响应 / 是否点不中 |
| A4 | 拒绝路径 | 点不相邻的同级 → 「要相邻才能合成」；点异级 → 「等级不同」 | 实际提示文案 |
| A5 | 反挫败 | 盘面快满时不再压新核 | 满盘死局截图 |
| A6 | 最高分持久化 | 杀掉进程重开，`最高` 数值保留 | 重开后的显示 |
| A7 | 帧率 | 头部转动时不掉帧、不卡顿 | `adb shell dumpsys gfxinfo com.cpufreestyle.starcore.spatial` |
| A8 | 透视混合 | 现实环境 + 虚拟内容同时可见（`stage.style=1` Mixed） | 若纯黑/纯虚拟，说明透视没起来 |

## 3. 验收项 B — 三态可调（需要改一行配置）

当前 `AndroidManifest.xml` 是 `pico.spatial.stage.style = 1`（Mixed，虚实各 100%，固定）。
**这个模式下 `immersion` / `immersion_min` / `immersion_max` 三个值不生效**（官方文档：only works when Progressive）。

要验「VR ↔ MR 可滑动」的三态设计，把它改成 Progressive：

```xml
<meta-data android:name="pico.spatial.stage.style" android:value="2" />
<meta-data android:name="pico.spatial.stage.immersion" android:value="80" />
<meta-data android:name="pico.spatial.stage.immersion_min" android:value="20" />
<meta-data android:name="pico.spatial.stage.immersion_max" android:value="100" />
```

重打包：

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home
export PICO_HOME="$HOME/Library/PICO/sdk"
./gradlew :app:assembleDebug
```

然后确认：系统是否提供 immersion 调节入口、0/50/100 三档下棋盘与面板是否都可读。

## 4. 已知缺口（这些不是 bug，是还没写）

1. **平面锚定未实现**。棋盘现在挂在容器空间原点，不是贴在真实桌面上。
   头显移动时内容会跟着「粘」在视野坐标系，而不是稳定钉在房间里。
   `PlaneTrackingManager.subscribeAnchorUpdate` + `MeshResource.loadFromPlaneAnchor`
   的用法已从官方样例核实（见 `BUILD.md`），是下一个 increment。
2. **光晕是降级项**。`migration/admission-report.json` 里唯一批准的降级
   `effect.points-sprite`，3D 版暂未做发光，靠模型自带 PBR 贴图。
3. **面板与场景叠放**。`HomeStage` 用 Box 叠加，2D 面板在头显里的空间位置
   可能不理想，需要按真机反馈改成 WindowContainer 多窗口。
4. **爆发特效**只有逻辑与计分，没有粒子/光效表现层。

## 5. 回传给我

- `/tmp/starcore-device.log`（整份）
- 头显录屏（系统录屏或手机拍）至少覆盖 A2、A3、B 三态
- `adb shell dumpsys meminfo com.cpufreestyle.starcore.spatial | head -30`
- A1–A8 每条一句「过 / 不过 + 现象」
