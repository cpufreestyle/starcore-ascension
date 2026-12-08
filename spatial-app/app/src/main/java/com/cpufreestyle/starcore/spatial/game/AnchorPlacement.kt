package com.cpufreestyle.starcore.spatial.game

import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.sin

/**
 * 锚点 → 最终摆放的纯计算部分。刻意不引用任何 Spatial SDK 类型：
 * 这样「锚点位姿 ∘ 本地偏移」这套数学可以脱离头显做单元测试，
 * 并与 WebXR 参照实现（webxr/index.html 的 applyBoardTransform）逐条对齐。
 */

/** 位姿。四元数顺序与 SDK 的 Vector4(x, y, z, w) 一致。 */
data class Pose(
    val x: Float = 0f,
    val y: Float = 0f,
    val z: Float = 0f,
    val qx: Float = 0f,
    val qy: Float = 0f,
    val qz: Float = 0f,
    val qw: Float = 1f,
)

/** 玩家微调量。平移是世界轴直加（与 WebXR 侧一致，不随基座朝向旋转）。 */
data class Offset(
    val dx: Float = 0f,
    val dy: Float = 0f,
    val dz: Float = 0f,
    val yawDeg: Float = 0f,
    val scale: Float = 1f,
)

data class Placement(
    val x: Float, val y: Float, val z: Float,
    val qx: Float, val qy: Float, val qz: Float, val qw: Float,
    val scale: Float,
)

object AnchorPlacement {

    /** 绕世界 Y 轴转 yawDeg 的四元数。 */
    fun yawQuaternion(yawDeg: Float): FloatArray {
        val r = Math.toRadians(yawDeg.toDouble()) * 0.5
        return floatArrayOf(0f, sin(r).toFloat(), 0f, cos(r).toFloat())
    }

    /** Hamilton 积 a ⊗ b，顺序与 three.js Quaternion.multiply 一致。 */
    fun multiply(a: FloatArray, b: FloatArray): FloatArray = floatArrayOf(
        a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
        a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
        a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
        a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
    )

    /**
     * base ∘ offset。
     *
     * WebXR 参照实现是 `xrGroup.position = base.position + offset.xyz`、
     * `quaternion = base.quaternion * yawQuaternion(yaw)`、`scale = base.scale * offset.scale`，
     * 这里保持同一约定：平移不受基座朝向影响（玩家拖屏幕就往哪走，最直观）。
     */
    fun compose(base: Pose, offset: Offset, baseScale: Float = 1f): Placement {
        val yaw = yawQuaternion(offset.yawDeg)
        val q = multiply(floatArrayOf(base.qx, base.qy, base.qz, base.qw), yaw)
        return Placement(
            x = base.x + offset.dx,
            y = base.y + offset.dy,
            z = base.z + offset.dz,
            qx = q[0], qy = q[1], qz = q[2], qw = q[3],
            scale = baseScale * offset.scale,
        )
    }

    /** 单位性检查：合成两次旋转后四元数仍应接近单位长度。 */
    fun norm(q: FloatArray): Float = hypot(hypot(q[0].toDouble(), q[1].toDouble()), hypot(q[2].toDouble(), q[3].toDouble())).toFloat()
}

/** 候选平面。由 SDK 侧的 anchor 数据折算而来，本身不依赖 SDK 类型。 */
data class PlaneCandidate(
    val id: String,
    val area: Float,
    val horizontal: Boolean,
    val height: Float,
    val pose: Pose = Pose(),
)

/**
 * 选哪个平面放棋盘。
 *
 * 规则按优先级：水平面优先 → 其中"桌面高度带"内取最大 → 否则水平面里取最大 →
 * 再否则任意面里取最大（宁肯贴墙也不让场景没有锚点，但会通过返回值让调用方提示用户）。
 * 面积并列时取 id 字典序最小，保证可复现。
 */
object PlaneAnchorSelection {

    const val DESK_MIN = 0.20f
    const val DESK_MAX = 1.20f

    fun pick(candidates: List<PlaneCandidate>, deskBand: ClosedFloatingPointRange<Float> = DESK_MIN..DESK_MAX): PlaneCandidate? {
        if (candidates.isEmpty()) return null
        val flat = candidates.filter { !it.horizontal }
        val hor = candidates.filter { it.horizontal }
        val pool = hor.ifEmpty { flat }
        val inBand = pool.filter { it.height in deskBand }
        val preferred = inBand.ifEmpty { pool }
        return preferred.sortedWith(
            compareByDescending<PlaneCandidate> { it.area }.thenBy { it.id }
        ).first()
    }

    /** 同面积下的确定性选择（供测试与日志复核）。 */
    fun ranking(candidates: List<PlaneCandidate>, deskBand: ClosedFloatingPointRange<Float> = DESK_MIN..DESK_MAX): List<PlaneCandidate> {
        val hor = candidates.filter { it.horizontal }
        val pool = hor.ifEmpty { candidates }
        val inBand = pool.filter { it.height in deskBand }
        return (inBand.ifEmpty { pool }).sortedWith(compareByDescending<PlaneCandidate> { it.area }.thenBy { it.id })
    }
}
