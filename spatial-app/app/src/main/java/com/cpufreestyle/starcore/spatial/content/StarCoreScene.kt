package com.cpufreestyle.starcore.spatial.content

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.pico.spatial.core.ecs.AccessibilityComponent
import com.pico.spatial.core.ecs.CollisionComponent
import com.pico.spatial.core.ecs.Entity
import com.pico.spatial.core.ecs.InteractableComponent
import com.pico.spatial.core.ecs.ModelComponent
import com.pico.spatial.core.ecs.TransformComponent
import com.pico.spatial.core.ecs.resource.MeshResource
import com.pico.spatial.core.ecs.resource.PhysicsMaterialResource
import com.pico.spatial.core.ecs.resource.ShapeResource
import com.pico.spatial.core.ecs.resource.UnlitMaterial
import com.pico.spatial.core.math.Color4
import com.pico.spatial.core.math.Vector3
import com.pico.spatial.ui.foundation.content.SpatialView
import com.pico.spatial.ui.foundation.content.setAccessibilityActions
import com.pico.spatial.ui.foundation.gesture.TargetEntity
import com.pico.spatial.ui.foundation.gesture.detectSpatialTapGesture
import com.cpufreestyle.starcore.spatial.R
import com.cpufreestyle.starcore.spatial.game.Offset
import com.cpufreestyle.starcore.spatial.game.StarCoreGame
import java.util.IdentityHashMap
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

/**
 * 棋盘场景：把 [StarCoreGame] 的格子数据投射成 Spatial ECS 实体树。
 *
 * 之所以写成普通类而不是 Composable 里的局部函数：sync 与按等级加载互为递归，
 * Kotlin 局部函数不能前向引用；提成类后成员可互相调用，也便于后续加无 UI 的冒烟测试。
 *
 * 只用本地 SDK 文档/样例中确认存在的调用形式：
 *  - Entity.loadSuspend("asset://...") 返回模型根实体（resources-loading.md:148）
 *  - 可交互实体必须同时挂 CollisionComponent 与 InteractableComponent（SDK 规则 INT-01）
 *  - 一个 pointerInput 只放一个 detectSpatial* 识别器（interaction-hit-testing.md:100-110）
 *  - 谁创建谁销毁：本类拥有的实体在 dispose 里 destroy（SDK 规则 ECS-01）
 *
 * 等级配色来自 GLB 自带 PBR 贴图，不做运行时 tint：本地文档只证实 Color4.BLACK/WHITE
 * 两个常量，没有自定义色构造器。
 */
class StarCoreBoard(
    private val game: StarCoreGame,
    private val onMessage: (String) -> Unit = {},
    /** 池里有新模型可用时回调（Composable 侧用它触发重组以注册可访问性动作）。 */
    private val onLoaded: () -> Unit = {},
    /** 由组合域提供的作用域：谁拥有谁取消，本类不自建也不越权取消它（检查器 GEN-CO-2）。 */
    private val scope: CoroutineScope,
    private val strings: BoardStrings,
) {
    private val cfg = game.config
    private val size = cfg.grid * cfg.grid

    val root = Entity()
    private val boardRoot = Entity()

    private val slotEntities = arrayOfNulls<Entity>(size)
    private val slotLevels = IntArray(size)
    /** 实体 -> 格子索引。必须用引用相等比较实体，故用 IdentityHashMap。 */
    private val entityToIndex = IdentityHashMap<Entity, Int>()
    private val pools = HashMap<Int, MutableList<Entity>>()
    private val loading = HashSet<Int>()

    /** 平面锚定：把棋盘挂到检测到的桌面上。选面与位姿复合的逻辑在纯函数层，有单元测试。 */
    private val anchoring = PlaneAnchoring(
        host = root,
        onStatus = onMessage,
        vizParent = boardRoot,
        showWireframe = true,
        hostScale = cfg.worldScale,
    )
    /** 等待注册可访问性动作的实体 -> 格子索引（注册需要 SpatialViewContent，只能在 content 回调里做）。 */
    private val pendingA11y = IdentityHashMap<Entity, Int>()

    var selected = -1
        private set

    private var started = false
    private var selectionDirty = true
    private val a11yLabels = Array(cfg.maxLevel + 1) { strings.coreLabel.formatArg(it) }
    private val a11ySelected = Array(cfg.maxLevel + 1) { strings.selectedValue.formatArg(it) }
    private val a11yUnselected = Array(cfg.maxLevel + 1) { strings.unselectedValue.formatArg(it) }

    private val tileMesh by lazy {
        // createBox 收 full extents + 圆角半径（样例：MeshResource.createBox(Vector3(0.08f), 0.02f)）
        MeshResource.createBox(Vector3(cfg.cellSize * 0.92f, 0.04f, cfg.cellSize * 0.92f), 0.02f)
    }
    private val tileMaterial by lazy {
        UnlitMaterial.create().apply { setBaseColor(Color4.BLACK) }
    }

    /** 主线程调用：搭棋盘底片并开始预载 8 个等级的模型。 */
    fun start() {
        if (started) return
        started = true
        buildSockets()
        root.addChild(boardRoot)
        // 不缩放会摆出一张 6 米宽的棋盘：5×1.2=6 单位，需按 shared.json 的
        // arWorldScale(0.16) 缩到约 1 米，才符合"放在真实桌面上"的设计
        root.components[TransformComponent::class.java]?.setScaleVector(
            Vector3(cfg.worldScale, cfg.worldScale, cfg.worldScale)
        )
        for (lv in 1..cfg.maxLevel) loadTier(lv)
        anchoring.start()
    }

    private fun buildSockets() {
        for (i in 0 until size) {
            val socket = Entity().apply {
                components.set(ModelComponent(tileMesh, tileMaterial))
            }
            applyGridTransform(socket, i)
            boardRoot.addChild(socket)
        }
    }

    /** 同等级常常多颗同屏，一个实例不够用；按等级上限池化，避免无限加载。 */
    private fun loadTier(level: Int, reason: LoadReason = LoadReason.Preload) {
        if (level in loading) return
        val existing = pools[level]?.size ?: 0
        val cap = if (level <= 2) 8 else 4
        if (reason == LoadReason.Preload && existing > 0) return
        if (existing >= cap) return
        loading += level
        scope.launch {
            try {
                val model = Entity.loadSuspend("asset://models/starcore_lv$level.glb")
                val radius = cfg.tierRadius.getOrElse(level) { cfg.cellSize * 0.35f }
                model.components.set(
                    CollisionComponent(
                        listOf(ShapeResource.createSphere(radius)),
                        PhysicsMaterialResource(),
                    )
                )
                model.components.set(InteractableComponent())
                // 可访问性：label 命名对象，value 描述当前状态（检查器 A11Y-01）
                model.components.set(
                    AccessibilityComponent(
                        label = a11yLabels[level],
                        value = a11yUnselected[level],
                    ).apply { isAccessibilityElement = true }
                )
                model.enabled = false
                boardRoot.addChild(model)
                pools.getOrPut(level) { mutableListOf() }.add(model)
                pendingA11y[model] = -1
                onLoaded()
            } catch (e: Exception) {
                // 不吞 Error（OOM / 链接错误应照常崩溃）
                onMessage(strings.loadFailed.formatArg(level, e.message.orEmpty()))
            } finally {
                loading -= level
            }
        }
    }

    private enum class LoadReason { Preload, OnDemand }

    /** 每帧由 SpatialView 回调，但只在盘面或选中态变化时写 Transform / Accessibility。 */
    fun sync() {
        val board = game.board()
        var boardChanged = false
        for (i in board.indices) {
            val want = board[i]
            if (want == 0) {
                if (slotEntities[i] != null) {
                    release(i)
                    boardChanged = true
                }
                continue
            }
            if (slotLevels[i] == want && slotEntities[i] != null) continue
            if (slotEntities[i] != null) release(i)
            val e = borrow(want, i)
            if (e == null) {
                // 该等级暂无空闲实例：按上限增补一份，下一帧再绑定
                loadTier(want, LoadReason.OnDemand)
            } else {
                slotEntities[i] = e
                slotLevels[i] = want
                applyGridTransform(e, i)
                e.enabled = true
                boardChanged = true
            }
        }
        if (boardChanged || selectionDirty) {
            syncSelection()
            selectionDirty = false
        }
    }

    private fun borrow(level: Int, index: Int): Entity? {
        val e = pools[level]?.firstOrNull { !entityToIndex.containsKey(it) } ?: return null
        entityToIndex[e] = index
        return e
    }

    private fun release(index: Int) {
        val e = slotEntities[index] ?: return
        slotEntities[index] = null
        slotLevels[index] = 0
        entityToIndex.remove(e)
        e.enabled = false
    }

    private fun applyGridTransform(e: Entity, index: Int) {
        val row = index / cfg.grid
        val col = index % cfg.grid
        val half = (cfg.grid - 1) / 2f
        e.components[TransformComponent::class.java]?.apply {
            setPosition(Vector3((col - half) * cfg.cellSize, 0f, (row - half) * cfg.cellSize))
        }
    }

    /** 选中的那颗抬起来一点，作为「已选中」的空间反馈（不依赖后期特效）。 */
    private fun syncSelection() {
        for (i in slotEntities.indices) {
            val e = slotEntities[i] ?: continue
            val lift = if (i == selected) 0.18f else 0f
            e.components[TransformComponent::class.java]?.apply {
                setPosition(Vector3(position.x, lift, position.z))
            }
            // 状态变化后要更新 value（可访问性要求 5）
            val level = slotLevels[i]
            e.components[AccessibilityComponent::class.java]?.value =
                if (i == selected) a11ySelected[level] else a11yUnselected[level]
        }
    }

    /**
     * 注册可访问性动作需要 SpatialViewContent，只能在 content 回调里做，
     * 因此加载完先排队，这里一次性取干。回调内只暴露应用真正支持的动作。
     */
    fun drainPendingA11y(register: (Entity, Int) -> Unit) {
        if (pendingA11y.isEmpty()) return
        val snapshot = IdentityHashMap(pendingA11y)
        pendingA11y.clear()
        for ((entity, _) in snapshot) {
            val index = entityToIndex[entity]
            if (index == null) {
                // 还没落到格子上，等下一次有索引时再注册
                pendingA11y[entity] = -1
                continue
            }
            register(entity, index)
        }
    }

    /**
     * 点击命中实体 → 反查格子 → 交给规则引擎。
     * @return 需要提示给用户的文案，null 表示无变化
     */
    fun tap(entity: Entity?): String? {
        val index = entity?.let { entityToIndex[it] } ?: return null
        val before = game.score
        val result = game.tap(index, selected.takeIf { it >= 0 })
        return when (result) {
            is StarCoreGame.TapResult.Selected -> {
                selected = index
                strings.selected.formatArg(game.levelAt(index))
            }
            is StarCoreGame.TapResult.Cleared -> {
                selected = -1
                null
            }
            is StarCoreGame.TapResult.Merged -> {
                selected = -1
                if (result.burstCleared > 0) {
                    strings.burst.formatArg(result.burstCleared, game.score)
                } else {
                    strings.merged.formatArg(result.level, game.score - before)
                }
            }
            is StarCoreGame.TapResult.Reject -> result.reason
            is StarCoreGame.TapResult.Ignored -> null
        }.also {
            selectionDirty = true
            sync()
        }
    }

    /** 放置后的微调：只改本地偏移，锚点位姿保持不变。 */
    fun adjustPlacement(dx: Float = 0f, dy: Float = 0f, dz: Float = 0f, yawDeg: Float = 0f, scale: Float = 1f) {
        anchoring.setOffset(Offset(dx = dx, dy = dy, dz = dz, yawDeg = yawDeg, scale = scale))
    }

    fun resetPlacement() = anchoring.resetOffset()

    fun clearSelection() {
        selected = -1
        selectionDirty = true
        sync()
    }

    /** 只销毁本对象创建的实体与资源（SDK 规则 ECS-01：不要销毁外部拥有的实体）。 */
    fun dispose() {
        anchoring.stop()
        for (list in pools.values) list.forEach { it.destroy() }
        pools.clear()
        entityToIndex.clear()
        pendingA11y.clear()
        slotEntities.fill(null)
        slotLevels.fill(0)
        boardRoot.destroy()
        root.destroy()
        started = false
    }
}

/**
 * 场景入口：3D 棋盘 + 空间点击输入。
 * 2D 控制面板（分数/说明/结果）由 HomeStage 以多窗口承载，不画在这里。
 */
/** 运行时提示文案模板，由 Composable 侧从 string 资源注入（检查器 HC-01）。 */
class BoardStrings(
    val selected: String,
    val merged: String,
    val burst: String,
    val placed: String,
    val loadFailed: String,
    val coreLabel: String,
    val selectedValue: String,
    val unselectedValue: String,
    val coreAction: String,
)

/** 用 string 资源里的位置占位符（%1$d 等）格式化运行时文案。 */
private fun String.formatArg(vararg args: Any?): String = String.format(this, *args)

@Composable
fun StarCoreScene(
    game: StarCoreGame,
    onMessage: (String) -> Unit = {},
    onBoardChanged: () -> Unit = {},
) {
    val context = LocalContext.current
    // 模型异步加载完成后自增，触发 content 回调重跑以注册可访问性动作
    var loadedTick by remember { mutableIntStateOf(0) }
    val loadScope = rememberCoroutineScope()
    val strings = BoardStrings(
        selected = stringResource(R.string.msg_selected),
        merged = stringResource(R.string.msg_merged),
        burst = stringResource(R.string.msg_burst),
        placed = stringResource(R.string.msg_placed),
        loadFailed = stringResource(R.string.msg_load_failed),
        coreLabel = stringResource(R.string.a11y_core_label),
        selectedValue = stringResource(R.string.a11y_selected_value),
        unselectedValue = stringResource(R.string.a11y_unselected_value),
        coreAction = stringResource(R.string.a11y_core_action),
    )
    val board = remember(game) {
        StarCoreBoard(game, onMessage, onLoaded = { loadedTick++ }, scope = loadScope, strings = strings)
    }

    DisposableEffect(board) {
        board.start()
        onDispose { board.dispose() }
    }

    Box(modifier = Modifier.fillMaxSize()) {
        SpatialView(
            modifier = Modifier.size(1.dp),
            update = { _, _ -> board.sync() },
        ) { content, _ ->
            content.addEntity(board.root)
            val tick = loadedTick
            if (tick >= 0) {
                board.drainPendingA11y { entity, index ->
                    content.setAccessibilityActions(
                        entity = entity,
                        semanticId = "scene.core.$index",
                    ) {
                        onClick(label = strings.coreAction) {
                            onMessage(board.tap(entity) ?: "")
                            true
                        }
                    }
                }
            }
        }

        Box(
            modifier = Modifier
                .size(1.dp)
                .pointerInput(context, game) {
                    detectSpatialTapGesture(context, targetedToEntity = TargetEntity.any()) { event ->
                        val scoreBefore = game.score
                        val message = board.tap(event.targetEntity)
                        if (message != null) onMessage(message)
                        if (game.score != scoreBefore) onBoardChanged()
                    }
                },
        )
    }
}
