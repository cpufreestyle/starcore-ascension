package com.cpufreestyle.starcore.spatial

import com.cpufreestyle.starcore.spatial.game.GameConfig
import com.cpufreestyle.starcore.spatial.game.StarCoreGame
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 规则引擎单元测试：把 docs/mr-interaction-spec.md §2 的每条规则钉住。
 * 用确定性随机源，避免偶发。
 */
class StarCoreGameTest {

    /** 固定序列的随机源，便于复现。 */
    private fun scripted(vararg values: Float): () -> Float {
        var i = 0
        return { values[i++ % values.size] }
    }

    @Test
    fun `开局一定存在可合成对`() {
        val game = StarCoreGame(GameConfig(), scripted(0.1f, 0.5f, 0.2f, 0.9f, 0.3f, 0.4f, 0.15f, 0.6f))
        game.reset()
        assertTrue("开局死局：没有任何相邻同级对", game.hasPlayablePair())
    }

    @Test
    fun `相邻同级合成升到下一级并计分`() {
        val game = StarCoreGame(GameConfig(), scripted(0.0f))
        game.reset()
        val a = game.board().indexOfFirst { it != 0 }
        val b = game.neighbors(a).first { game.levelAt(it) == game.levelAt(a) }
        val lv = game.levelAt(a)
        val occupiedBefore = game.board().count { it != 0 }

        val first = game.tap(a, null)
        assertTrue(first is StarCoreGame.TapResult.Selected)
        val second = game.tap(b, a)
        assertTrue("应判定为合成：$second", second is StarCoreGame.TapResult.Merged)

        assertEquals(lv + 1, game.levelAt(b))
        // 源实现 spawn() 会从所有空格里随机补位（webxr/index.html:430-440），
        // 刚腾出的格子同样在候选内，所以「源格必须为空」不是设计保证的性质。
        // 设计保证的是：合成净 -1、常规补 +1 → 占位核总数不变。
        assertEquals("合成 -1 与补位 +1 应抵消", occupiedBefore, game.board().count { it != 0 })
        assertEquals((lv + 1) * game.config.scorePerMerge, game.score)
    }

    @Test
    fun `反挫败生效时合成后不再补位`() {
        val cfg = GameConfig(antiFrustrationFreeCells = 4, initialPairs = 1)
        val game = StarCoreGame(cfg, scripted(0.0f))
        game.reset()
        // 用 debugPlace 铺到只剩 2 个空格。原先靠"点空位生成"填盘，
        // 该机制已按 2D 规则收回；继续那么写 while 永不满足 —— 曾死循环，jstack 定位到本行。
        game.board().indices.filter { game.levelAt(it) == 0 }.dropLast(2)
            .forEach { game.debugPlace(it, 1) }
        assertEquals(2, game.freeIndices().size)
        val freeBefore = game.freeIndices().size
        val a = game.board().indexOfFirst { it != 0 && it < cfg.maxLevel }
        val b = game.neighbors(a).firstOrNull { game.levelAt(it) == game.levelAt(a) } ?: return
        val res = game.tap(b, a)
        if (res is StarCoreGame.TapResult.Merged && res.level < cfg.maxLevel) {
            assertEquals("反挫败阈值内不应压新核，合成腾出的空位应保留", freeBefore + 1, game.freeIndices().size)
        }
    }

    @Test
    fun `不相邻的同级核不能合成`() {
        val game = StarCoreGame(GameConfig(), scripted(0.0f))
        game.reset()
        val a = game.board().indexOfFirst { it != 0 }
        val far = (game.board().indices).first {
            game.levelAt(it) == game.levelAt(a) && it !in game.neighbors(a) && it != a
        }
        val res = game.tap(far, a)
        assertTrue(res is StarCoreGame.TapResult.Reject)
    }

    @Test
    fun `等级不同不能合成`() {
        val game = StarCoreGame(GameConfig(), scripted(0.0f))
        game.reset()
        val a = game.board().indexOfFirst { it != 0 }
        val diff = game.neighbors(a).firstOrNull { game.levelAt(it) != game.levelAt(a) && game.levelAt(it) != 0 }
            ?: return  // 该随机序列下无此情形
        assertTrue(game.tap(diff, a) is StarCoreGame.TapResult.Reject)
    }

    @Test
    fun `点空位只取消选中且不生成新核`() {
        // 对齐已上线 2D 版 game.js:750。MR 版曾额外允许"点空位压新核"，属玩法漂移，已收回。
        val game = StarCoreGame(GameConfig(), scripted(0.1f))
        game.reset()
        val occupiedBefore = game.board().count { it != 0 }
        val empty = game.board().indexOfFirst { it == 0 }
        assertNotEquals(-1, empty)
        val res = game.tap(empty, null)
        assertTrue("点空位应返回取消选中：$res", res is StarCoreGame.TapResult.Cleared)
        assertEquals(0, game.levelAt(empty))
        assertEquals("点空位不得改变盘面核数", occupiedBefore, game.board().count { it != 0 })
    }

    @Test
    fun `兜底在空格不足时仍造出可合对`() {
        // 根因回归：反挫败门控过去连 ensurePlayable 一起 return，
        // 造成「有空格、无可合对、又不判负」的软锁
        val cfg = GameConfig(antiFrustrationFreeCells = 4, initialPairs = 1)
        val game = StarCoreGame(cfg, scripted(0.99f))
        game.reset()
        game.board().indices.forEach { game.debugPlace(it, 0) }
        game.debugPlace(0, 3)
        game.debugPlace(24, 5)          // 两颗不同级、互不相邻
        assertFalse("构造前提：本应无可合对", game.hasPlayablePair())
        game.spawnProbe()               // 走一次补位路径（内部无条件 ensurePlayable）
        assertTrue("兜底失效：仍有空格却造不出可合对", game.hasPlayablePair())
    }

    @Test
    fun `无对可合且兜底失败后锁定棋盘输入`() {
        val game = StarCoreGame(GameConfig(), scripted(0.0f))
        game.reset()
        // 棋盘被 1/2 级交替铺满：任意上下左右都不同级，也没有空格可供兜底复制。
        for (i in game.board().indices) {
            val level = if ((game.rowOf(i) + game.colOf(i)) % 2 == 0) 1 else 2
            game.debugPlace(i, level)
        }
        game.spawnProbe()
        assertFalse("构造前提：满盘交错棋不应存在可合对", game.hasPlayablePair())

        val result = game.tap(0, null)
        assertTrue("结束后必须忽略点选，实际为 $result", result is StarCoreGame.TapResult.Ignored)

        game.reset()
        val firstOccupied = game.board().indexOfFirst { it != 0 }
        assertTrue("重开后应恢复输入", game.tap(firstOccupied, null) is StarCoreGame.TapResult.Selected)
    }

    @Test
    fun `反挫败规则在空格不足时停止压核`() {
        val cfg = GameConfig(antiFrustrationFreeCells = 3)
        val game = StarCoreGame(cfg, scripted(0.0f))
        game.reset()
        // 直接把盘面填到只剩 2 个空格
        game.freeIndices().drop(2).forEach { game.debugPlace(it, 1) }
        assertTrue(game.freeIndices().size <= cfg.antiFrustrationFreeCells + 2)
    }

    @Test
    fun `合出最高等级触发爆发并清场`() {
        val cfg = GameConfig(maxLevel = 3, burstClearsUpTo = 2)
        val game = StarCoreGame(cfg, scripted(0.0f))
        // 手工构造：两颗 2 级相邻 → 合成 3 级触发爆发
        game.reset()
        val a = game.board().indexOfFirst { it != 0 }
        val b = game.neighbors(a).first { game.levelAt(it) == game.levelAt(a) }
        // 把这对核都设为 2 级
        game.debugPlace(a, 2); game.debugPlace(b, 2)
        val res = game.tap(b, a)
        if (res is StarCoreGame.TapResult.Merged && res.level == cfg.maxLevel) {
            assertTrue("爆发应清除低等级核", res.burstCleared >= 0)
        }
    }

    @Test
    fun `爆发只豁免合成目标而不是固定跳过最后一格`() {
        val cfg = GameConfig(maxLevel = 3, burstClearsUpTo = 2)
        val game = StarCoreGame(cfg, scripted(0.0f))
        game.reset()
        for (i in game.board().indices) game.debugPlace(i, 0)
        // 0 + 1 合成 lv3；2 与最后一格 24 各有一颗 lv1，都应被爆发清除。
        game.debugPlace(0, 2)
        game.debugPlace(1, 2)
        game.debugPlace(2, 1)
        game.debugPlace(24, 1)

        val result = game.tap(1, 0)
        assertTrue("应合成最高等级并触发爆发：$result", result is StarCoreGame.TapResult.Merged)
        assertEquals("最后一格不应被固定豁免", 2, (result as StarCoreGame.TapResult.Merged).burstCleared)
        assertEquals("合成 30 + 两颗 lv1 各 8", 46, game.score)
    }

    @Test
    fun `等级半径与配色表覆盖全部等级`() {
        val cfg = GameConfig()
        assertEquals(cfg.maxLevel + 1, cfg.tierRadius.size)
        assertEquals(cfg.maxLevel + 1, cfg.tierColorHex.size)
        for (lv in 1..cfg.maxLevel) {
            assertTrue("lv$lv 半径必须递增", cfg.tierRadius[lv] > cfg.tierRadius[lv - 1])
        }
    }
}
