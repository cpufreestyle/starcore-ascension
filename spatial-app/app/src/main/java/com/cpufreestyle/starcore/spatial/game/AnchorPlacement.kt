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

/**
 * 玩家微调量。平移是世界轴直加（与 WebXR 侧一致，不随基座朝向旋转）。
 *
 * [rotX..rotW] 是直接操纵得到的**三轴朝向增量**（对应 WebXR 侧的 xrState.off.rot）。
 * 之所以不再只用 yawDeg：MR 里要求"所有角度"旋转盘子，而轴分解（heading/elevation）
 * 天生只有两个自由度，且朝下指桌面时会退化。quat 默认单位元，旧调用点无需改动。
 */
data class Offset(
    val dx: Float = 0f,
    val dy: Float = 0f,
    val dz: Float = 0f,
    val yawDeg: Float = 0f,
    val rotX: Float = 0f,
    val rotY: Float = 0f,
    val rotZ: Float = 0f,
    val rotW: Float = 1f,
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
        /* 与 WebXR 侧同序：base · yawQuaternion · off.rot。
           右乘 = 绕盘子自身的轴转，所以盘子转向后倾斜方向也跟着转。 */
        val q = multiply(
            multiply(floatArrayOf(base.qx, base.qy, base.qz, base.qw), yaw),
            floatArrayOf(offset.rotX, offset.rotY, offset.rotZ, offset.rotW),
        )
        return Placement(
            x = base.x + offset.dx,
            y = base.y + offset.dy,
            z = base.z + offset.dz,
            qx = q[0], qy = q[1], qz = q[2], qw = q[3],
            scale = baseScale * offset.scale,
        )
    }

    /** 共轭（单位四元数时即逆）。 */
    fun conj(q: FloatArray): FloatArray = floatArrayOf(-q[0], -q[1], -q[2], q[3])

    /** 相对旋转增量 delta = q0⁻¹ · q1，与 WebXR 的 rotDelta 同式。 */
    fun rotDelta(q0: FloatArray, q1: FloatArray): FloatArray = multiply(conj(q0), q1)

    /** new = rot0 · delta（每帧从快照算绝对增量，不逐帧累加，故不漂移）。 */
    fun applyRotDelta(rot0: FloatArray, delta: FloatArray): FloatArray = multiply(rot0, delta)

    fun dot(a: FloatArray, b: FloatArray): Float = a[0]*b[0] + a[1]*b[1] + a[2]*b[2] + a[3]*b[3]

    /**
     * 两手增量融合：q 与 -q 表示同一旋转，先对齐半球再球面插值。
     * 注意必须先算出对齐副本再插值 —— 直接往目标写会把源数据毁掉（WebXR 侧踩过）。
     */
    fun blendRot(a: FloatArray, b: FloatArray): FloatArray {
        val bb = if (dot(a, b) < 0f) floatArrayOf(-b[0], -b[1], -b[2], -b[3]) else b
        // 等权（t=0.5）球面插值：先归一化再线性混合，数值稳定且与 slerp(0.5) 同向
        val sx = a[0] + bb[0]; val sy = a[1] + bb[1]; val sz = a[2] + bb[2]; val sw = a[3] + bb[3]
        val n = hypot(hypot(sx.toDouble(), sy.toDouble()), hypot(sz.toDouble(), sw.toDouble())).toFloat()
        if (n < 1e-6f) return a.clone()
        return floatArrayOf(sx / n, sy / n, sz / n, sw / n)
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
