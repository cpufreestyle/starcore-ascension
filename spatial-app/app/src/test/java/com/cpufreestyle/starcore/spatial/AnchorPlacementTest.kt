package com.cpufreestyle.starcore.spatial

import com.cpufreestyle.starcore.spatial.game.AnchorPlacement
import com.cpufreestyle.starcore.spatial.game.Offset
import com.cpufreestyle.starcore.spatial.game.PlaneAnchorSelection
import com.cpufreestyle.starcore.spatial.game.PlaneCandidate
import com.cpufreestyle.starcore.spatial.game.Pose
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sin

/**
 * 锚点复合与平面选择的纯逻辑测试。
 *
 * 为什么要单独测这块：Kotlin 侧运行时结果目前无法在本机验证（模拟器 Vulkan 崩溃、无真机），
 * 但「锚点位姿 ∘ 本地偏移」的数学必须与已跑通的 WebXR 参照实现同构，否则接上真机后
 * 会同时有两个未知量。把纯计算隔离出来，至少能锁住其中一半。
 */
class AnchorPlacementTest {

    private fun close(expected: Double, actual: Float, msg: String = "", tol: Double = 1e-5) {
        assertTrue("$msg 期望 $expected 实际 $actual", abs(expected - actual.toDouble()) < tol)
    }

    @Test
    fun `零偏移时完全等于基座位姿`() {
        val p = AnchorPlacement.compose(Pose(0.4f, 0.75f, -1.2f), Offset())
        close(0.4, p.x, "x"); close(0.75, p.y, "y"); close(-1.2, p.z, "z")
        close(1.0, p.qw, "qw"); close(0.0, p.qy, "qy"); close(1.0, p.scale, "scale")
    }

    @Test
    fun `平移是世界轴直加不随基座朝向旋转`() {
        // 刻意与 webxr/index.html 的 applyBoardTransform 对齐：
        // 往哪拖就往世界坐标的那个方向走，而不是沿锚点自身轴向。
        val base = Pose(x = 1f, qy = sin(PI / 4).toFloat(), qw = cos(PI / 4).toFloat())
        val p = AnchorPlacement.compose(base, Offset(dx = 0.5f, dz = -0.25f))
        close(1.5, p.x, "x 不应被基座旋转二次变换")
        close(-0.25, p.z, "z")
    }

    @Test
    fun `同轴偏转角可叠加`() {
        val base = Pose(qy = sin(PI / 12).toFloat(), qw = cos(PI / 12).toFloat())  // 30°
        val p = AnchorPlacement.compose(base, Offset(yawDeg = 60f))                // ⊗ 60° = 90°
        close(sin(PI / 4).toDouble(), p.qy, "qy")
        close(cos(PI / 4).toDouble(), p.qw, "qw")
    }

    @Test
    fun `连续合成后四元数保持单位长度`() {
        var pose = Pose()
        repeat(50) { i ->
            val p = AnchorPlacement.compose(pose, Offset(yawDeg = (i * 37f) % 360f))
            pose = Pose(p.x, p.y, p.z, p.qx, p.qy, p.qz, p.qw)
        }
        close(1.0, AnchorPlacement.norm(floatArrayOf(pose.qx, pose.qy, pose.qz, pose.qw)), "单位性")
    }

    @Test
    fun `缩放与基准尺度相乘`() {
        // AR 语义：base scale = arWorldScale（约 0.16），玩家缩放叠在其上
        val p = AnchorPlacement.compose(Pose(), Offset(scale = 1.25f), baseScale = 0.16f)
        close(0.2, p.scale, "0.16 × 1.25")
    }

    @Test
    fun `水平面优先于面积更大的竖直面`() {
        val picked = PlaneAnchorSelection.pick(
            listOf(
                PlaneCandidate("wall", area = 9f, horizontal = false, height = 1.2f),
                PlaneCandidate("desk", area = 0.5f, horizontal = true, height = 0.74f),
            )
        )
        assertNotNull(picked)
        assertEquals("desk", picked!!.id)
    }

    @Test
    fun `桌面高度带内的水平面优先`() {
        val picked = PlaneAnchorSelection.pick(
            listOf(
                PlaneCandidate("floor", area = 30f, horizontal = true, height = 0f),
                PlaneCandidate("table", area = 1.2f, horizontal = true, height = 0.75f),
                PlaneCandidate("shelf", area = 2f, horizontal = true, height = 1.9f),
            )
        )
        assertEquals("table", picked!!.id)
    }

    @Test
    fun `没有带内平面时退回面积最大的水平面`() {
        val picked = PlaneAnchorSelection.pick(
            listOf(
                PlaneCandidate("floor", area = 30f, horizontal = true, height = 0f),
                PlaneCandidate("ceiling", area = 5f, horizontal = true, height = 2.4f),
            )
        )
        assertEquals("floor", picked!!.id)
    }

    @Test
    fun `全是竖直面时仍给出一个而不是空`() {
        val picked = PlaneAnchorSelection.pick(
            listOf(
                PlaneCandidate("a", area = 2f, horizontal = false, height = 1f),
                PlaneCandidate("b", area = 4f, horizontal = false, height = 1f),
            )
        )
        assertEquals("b", picked!!.id)
    }

    @Test
    fun `空列表返回空且并列时按 id 保证可复现`() {
        assertNull(PlaneAnchorSelection.pick(emptyList()))
        val tie = listOf(
            PlaneCandidate("zzz", 1f, true, 0.7f),
            PlaneCandidate("aaa", 1f, true, 0.7f),
            PlaneCandidate("mmm", 1f, true, 0.7f),
        )
        repeat(20) { assertEquals("aaa", PlaneAnchorSelection.pick(tie)!!.id) }
    }

    @Test
    fun `排序结果与选择一致`() {
        val c = listOf(
            PlaneCandidate("floor", area = 30f, horizontal = true, height = 0f),
            PlaneCandidate("table", area = 1.2f, horizontal = true, height = 0.75f),
        )
        assertEquals(PlaneAnchorSelection.pick(c)!!.id, PlaneAnchorSelection.ranking(c).first().id)
    }
}
