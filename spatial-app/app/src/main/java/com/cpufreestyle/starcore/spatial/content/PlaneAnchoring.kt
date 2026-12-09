package com.cpufreestyle.starcore.spatial.content

import com.pico.spatial.core.ecs.Entity
import com.pico.spatial.core.ecs.ModelComponent
import com.pico.spatial.core.ecs.TransformComponent
import com.pico.spatial.core.ecs.resource.MeshResource
import com.pico.spatial.core.ecs.resource.PolygonFillMode
import com.pico.spatial.core.ecs.resource.UnlitMaterial
import com.pico.spatial.core.lifecycle.Cancellable
import com.pico.spatial.core.math.Color4
import com.pico.spatial.core.math.Quat
import com.pico.spatial.core.math.Vector3
import com.pico.spatial.sense.base.AnchorUpdate
import com.pico.spatial.sense.base.TrackingState
import com.pico.spatial.sense.plane.PlaneAnchor
import com.pico.spatial.sense.plane.PlaneOrientation
import com.pico.spatial.sense.plane.PlaneTrackingManager
import com.cpufreestyle.starcore.spatial.game.AnchorPlacement
import com.cpufreestyle.starcore.spatial.game.Offset
import com.cpufreestyle.starcore.spatial.game.PlaneAnchorSelection
import com.cpufreestyle.starcore.spatial.game.PlaneCandidate
import com.cpufreestyle.starcore.spatial.game.Placement
import com.cpufreestyle.starcore.spatial.game.Pose
import java.util.UUID

/**
 * 平面锚定接线层（MR 桌面放置）。
 *
 * 刻意写成"薄壳"：所有能脱离头显验证的判断（选哪个平面、锚点位姿如何与
 * 玩家微调复合）都在 [PlaneAnchorSelection] / [AnchorPlacement] 里，有单元测试。
 * 这里只做 SDK 事件 → 纯数据的转换与实体增删，因此真机上出问题时容易归因。
 *
 * 已核实的 SDK 事实（来自 sense-6.3.4 与官方示例 Plane.kt，非推测）：
 *  - PlaneTrackingManager 是 object：start() / stop() / state: TrackingState
 *  - subscribeAnchorUpdate(AnchorUpdateSubscriber<PlaneAnchor>): Cancellable —— 必须持有并在 teardown 取消
 *  - PlaneAnchor：anchorUUID / transform / boundingBoxSize(Vector2) / planeOrientation / vertices / indices / semantics
 *  - PlaneOrientation 取值：UNKNOWN_ORIENTATION / HORIZONTAL_UPWARD / HORIZONTAL_DOWNWARD / VERTICAL / ARBITRARY
 *    桌面/台面用 HORIZONTAL_UPWARD（法线朝上），HORIZONTAL_DOWNWARD 是天花板，不适合放棋盘
 *  - 线框可视化：MeshResource.loadFromPlaneAnchor(uuid) + UnlitMaterial + PolygonFillMode.LINE
 */
class PlaneAnchoring(
    /** 承载棋盘的实体；本类把选中的平面位姿连同微调偏移写到它的 TransformComponent 上 */
    private val host: Entity,
    private val onStatus: (String) -> Unit = {},
    /** 可视化的线框挂在它下面；传 null 则不画调试线框 */
    private val vizParent: Entity? = null,
    /** 是否显示平面线框（真机排查用） */
    private val showWireframe: Boolean = true,
    /**
     * host（挂棋盘的世界根）的世界缩放（shared.json 的 arWorldScale）。
     * 两处用途：① compose 的 baseScale——微调缩放从真实尺度起算；
     * ② 线框补偿——loadFromPlaneAnchor 的平面几何是真实米数，
     *    而 vizParent 所在子树被缩放了 hostScale，本地放大 1/hostScale 才能保持原尺寸。
     */
    private val hostScale: Float = 1f,
) {
    private val candidates = HashMap<UUID, PlaneCandidate>()
    private val wireframes = HashMap<UUID, Entity>()
    private var subscription: Cancellable? = null
    private var chosenId: UUID? = null
    private var lastPose: Pose? = null

    /** 玩家微调量。调整面板改动它，然后 refresh() 重新复合。 */
    var offset: Offset = Offset()
        private set

    var placement: Placement? = null
        private set

    val planeCount: Int get() = candidates.size

    fun start() {
        if (subscription != null) return
        PlaneTrackingManager.start()
        subscription = PlaneTrackingManager.subscribeAnchorUpdate { update ->
            if (PlaneTrackingManager.state != TrackingState.RUNNING) return@subscribeAnchorUpdate
            handle(update)
        }
        onStatus("正在搜索平面…")
    }

    fun stop() {
        subscription?.cancel()
        subscription = null
        PlaneTrackingManager.stop()
        // 线框是本类创建的，因此由本类销毁；棋盘 host 归调用方拥有，不动它
        wireframes.values.forEach { it.destroy() }
        wireframes.clear()
        candidates.clear()
        chosenId = null
        lastPose = null
        placement = null
    }

    private fun handle(update: AnchorUpdate<PlaneAnchor>) {
        val anchor = update.anchor
        val id = anchor.anchorUUID
        when (update.event) {
            AnchorUpdate.Event.ADDED -> {
                candidates[id] = toCandidate(anchor)
                if (showWireframe) addWireframe(anchor)
            }
            AnchorUpdate.Event.UPDATED -> {
                candidates[id] = toCandidate(anchor)
                refreshWireframe(anchor)
            }
            AnchorUpdate.Event.REMOVED -> {
                candidates.remove(id)
                wireframes.remove(id)?.destroy()
                if (chosenId == id) chosenId = null
            }
            else -> Unit
        }
        reselect()
    }

    /** 把 SDK 的 anchor 折算成纯数据候选，供单元测试过的选择逻辑使用。 */
    private fun toCandidate(anchor: PlaneAnchor): PlaneCandidate {
        val t = anchor.transform
        val p = t.position
        val q: Quat = t.rotation.toQuat()
        val size = anchor.boundingBoxSize          // Vector2：平面的宽与长
        val horizontal = when (anchor.planeOrientation) {
            PlaneOrientation.HORIZONTAL_UPWARD -> true
            PlaneOrientation.HORIZONTAL_DOWNWARD -> false   // 天花板：不选
            PlaneOrientation.VERTICAL -> false
            PlaneOrientation.ARBITRARY -> false
            else -> false
        }
        return PlaneCandidate(
            id = anchor.anchorUUID.toString(),
            // 面积用 x*y；缺省保护避免 0 面积平面被当成有效桌面
            area = (size.x * size.y).let { if (it.isFinite() && it > 0f) it else 0f },
            horizontal = horizontal,
            height = p.y,
            pose = Pose(p.x, p.y, p.z, q.x, q.y, q.z, q.w),
        )
    }

    private fun reselect() {
        val pick = PlaneAnchorSelection.pick(candidates.values.toList()) ?: return
        val pose = Pose(
            pick.pose.x, pick.pose.y, pick.pose.z,
            pick.pose.qx, pick.pose.qy, pick.pose.qz, pick.pose.qw,
        )
        val changed = pick.id != chosenId.toString()
        chosenId = runCatching { UUID.fromString(pick.id) }.getOrNull()
        lastPose = pose
        refresh()
        if (changed) onStatus("已锚定桌面（候选 ${candidates.size} 个平面）")
    }

    /** 重新复合「锚点位姿 ∘ 微调偏移」并写回实体。锚点本身不可变，改的只是偏移。 */
    fun refresh() {
        val base = lastPose ?: return
        // baseScale = hostScale：微调缩放是世界尺度上的因子（scale=1.1 → 棋盘放大 10%），
        // 不是从 1 起算——否则一次「＋」就会把 0.16 的棋盘顶回 6 米宽
        val composed = AnchorPlacement.compose(base, offset, baseScale = hostScale)
        placement = composed
        host.components[TransformComponent::class.java]?.apply {
            setPosition(Vector3(composed.x, composed.y, composed.z))
            setQuaternion(Quat(composed.qx, composed.qy, composed.qz, composed.qw))
            setScaleVector(Vector3(composed.scale, composed.scale, composed.scale))
        }
    }

    fun setOffset(next: Offset) {
        offset = next
        refresh()
    }

    fun resetOffset() = setOffset(Offset())

    private fun addWireframe(anchor: PlaneAnchor) {
        val parent = vizParent ?: return
        val id = anchor.anchorUUID
        if (wireframes.containsKey(id)) return
        val mesh = runCatching { MeshResource.loadFromPlaneAnchor(id) }.getOrNull() ?: return
        val material = UnlitMaterial.create().apply {
            setBaseColor(Color4.BLACK)
            setPolygonFillMode(PolygonFillMode.LINE)
        }
        val entity = Entity().apply { components.set(ModelComponent(mesh, material)) }
        // anchor 位姿在容器空间，挂到 parent 下时需按 parent 的朝向换算（官方示例即如此）
        val position = parent.convertPositionFrom(anchor.transform.position, null)
        val rotation = parent.convertRotationFrom(anchor.transform.rotation.toQuat(), null)
        entity.components[TransformComponent::class.java]?.apply {
            setPosition(position)
            setQuaternion(rotation)
            // 平面几何以真实米数加载，而 vizParent 子树被缩放 hostScale；
            // 本地放大 1/hostScale 抵消，线框保持真实桌面尺寸（否则只剩 ~16%）
            val s = 1f / hostScale
            setScaleVector(Vector3(s, s, s))
        }
        parent.addChild(entity)
        wireframes[id] = entity
    }

    private fun refreshWireframe(anchor: PlaneAnchor) {
        val entity = wireframes[anchor.anchorUUID] ?: run { addWireframe(anchor); return }
        val mesh = runCatching { MeshResource.loadFromPlaneAnchor(anchor.anchorUUID) }.getOrNull() ?: return
        entity.components[ModelComponent::class.java]?.mesh = mesh
        val parent = vizParent ?: return
        val position = parent.convertPositionFrom(anchor.transform.position, null)
        val rotation = parent.convertRotationFrom(anchor.transform.rotation.toQuat(), null)
        entity.components[TransformComponent::class.java]?.apply {
            setPosition(position)
            setQuaternion(rotation)
            // 平面几何以真实米数加载，而 vizParent 子树被缩放 hostScale；
            // 本地放大 1/hostScale 抵消，线框保持真实桌面尺寸（否则只剩 ~16%）
            val s = 1f / hostScale
            setScaleVector(Vector3(s, s, s))
        }
    }
}
