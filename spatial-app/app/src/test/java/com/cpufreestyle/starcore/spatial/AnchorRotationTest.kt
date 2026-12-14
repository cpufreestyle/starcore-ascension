package com.cpufreestyle.starcore.spatial

import com.cpufreestyle.starcore.spatial.game.AnchorPlacement
import com.cpufreestyle.starcore.spatial.game.Offset
import com.cpufreestyle.starcore.spatial.game.Pose
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.sin
import kotlin.math.cos
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 三轴直接旋转的纯数学对等测试：每个断言都能在 WebXR 侧
 * （webxr/index.html 的 rotDelta / applyRotDelta / blendRot / simRot）找到同构版本，
 * 用来保证 Kotlin 端不会与网页端悄悄漂移。
 */
class AnchorRotationTest {

    /** 绕单位轴转 angle 弧度的四元数 [x,y,z,w] */
    private fun axisAngle(x: Float, y: Float, z: Float, deg: Float): FloatArray {
        val n = hypot(hypot(x.toDouble(), y.toDouble()), z.toDouble()).toFloat()
        val r = Math.toRadians(deg.toDouble()) * 0.5
        val s = (sin(r) / n).toFloat()
        return floatArrayOf(s * x, s * y, s * z, cos(r).toFloat())
    }

    private fun yawOf(q: FloatArray): Double {
        // 与 three 的 Euler('YXZ').y 等价：先取偏航分量
        val (qx, qy, qz, qw) = q
        val sinp = 2.0 * (qw * qy - qz * qx)
        val yaw = if (abs(sinp) >= 1.0) Math.copySign(Math.PI / 2, sinp) else Math.asin(sinp)
        return Math.toDegrees(yaw)
    }

    @Test
    fun `绕 Y 的相对增量只产生偏航`() {
        val d = AnchorPlacement.rotDelta(floatArrayOf(0f, 0f, 0f, 1f), axisAngle(0f, 1f, 0f, 35f))
        val r = AnchorPlacement.applyRotDelta(floatArrayOf(0f, 0f, 0f, 1f), d)
        assertEquals(35.0, yawOf(r), 0.6)
        assertEquals(0f, r[0], 1e-4f)   // 无 pitch 分量
        assertEquals(0f, r[2], 1e-4f)   // 无 roll 分量
    }

    /** 四元数夹角（度）—— 之前误把分量 sin(θ/2) 当角度比，导致假失败 */
    private fun angleDeg(q: FloatArray): Double {
        val vec = hypot(hypot(q[0].toDouble(), q[1].toDouble()), q[2].toDouble())
        return Math.toDegrees(2.0 * Math.atan2(vec, abs(q[3].toDouble())))
    }

    @Test
    fun `绕 X 与绕 Z 分别只产生俯仰与翻滚`() {
        val px = AnchorPlacement.applyRotDelta(
            floatArrayOf(0f, 0f, 0f, 1f),
            AnchorPlacement.rotDelta(floatArrayOf(0f, 0f, 0f, 1f), axisAngle(1f, 0f, 0f, 25f)),
        )
        assertEquals(0f, px[1], 1e-4f)          // 不该混入偏航分量
        assertEquals(25.0, angleDeg(px), 0.6)   // 纯绕 X 的 25°
        assertEquals(0f, px[2], 1e-4f)          // 不该混入翻滚分量

        val rz = AnchorPlacement.applyRotDelta(
            floatArrayOf(0f, 0f, 0f, 1f),
            AnchorPlacement.rotDelta(floatArrayOf(0f, 0f, 0f, 1f), axisAngle(0f, 0f, 1f, 30f)),
        )
        assertEquals(0f, rz[1], 1e-4f)          // 第三轴独立于偏航
        assertEquals(30.0, angleDeg(rz), 0.6)
    }

    @Test
    fun `两手同向融合不改变角度`() {
        val a = axisAngle(0f, 1f, 0f, 30f)
        val b = axisAngle(0f, 1f, 0f, 30f)
        val m = AnchorPlacement.blendRot(a, b)
        assertEquals(30.0, yawOf(m), 1.0)
        assertEquals(1.0, AnchorPlacement.norm(m).toDouble(), 1e-3)
    }

    @Test
    fun `两手反向融合趋于抵消`() {
        val a = axisAngle(0f, 1f, 0f, 30f)
        val b = axisAngle(0f, 1f, 0f, -30f)
        val m = AnchorPlacement.blendRot(a, b)
        assertEquals(0.0, yawOf(m), 3.0)
    }

    @Test
    fun `blendRot 不会因半球符号不同而互相抵消`() {
        // q 与 -q 是同一旋转；对齐失败时融合结果会退化成单位元（角度 0）
        val a = axisAngle(0f, 1f, 0f, 30f)
        val bNeg = axisAngle(0f, 1f, 0f, 30f).map { -it }.toFloatArray()
        val m = AnchorPlacement.blendRot(a, bNeg)
        assertEquals(30.0, yawOf(m), 1.0)
    }

    @Test
    fun `compose 把 rot 增量叠在面板微调之后`() {
        val p = AnchorPlacement.compose(
            Pose(x = 0f, y = 1.05f, z = -1.35f),
            Offset(yawDeg = 10f, rotY = sin((20.0 * Math.PI / 180) / 2).toFloat(), rotW = cos((20.0 * Math.PI / 180) / 2).toFloat()),
        )
        // 面板 10° + 直接操纵 20° = 30°，且顺序可交换（同为绕 Y）
        assertEquals(30.0, yawOf(floatArrayOf(p.qx, p.qy, p.qz, p.qw)), 0.6)
    }

    @Test
    fun `位移仍与世界轴对齐_不受盘子朝向影响`() {
        val p = AnchorPlacement.compose(Pose(x = 0f, y = 0f, z = 0f), Offset(dx = 0.3f, dz = -0.2f, yawDeg = 90f))
        assertEquals(0.3f, p.x, 1e-5f)
        assertEquals(-0.2f, p.z, 1e-5f)
        assertTrue("四元数应保持单位长度", abs(AnchorPlacement.norm(floatArrayOf(p.qx, p.qy, p.qz, p.qw)) - 1f) < 1e-3f)
    }
}
