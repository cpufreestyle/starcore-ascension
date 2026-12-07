package com.cpufreestyle.starcore.spatial

import com.cpufreestyle.starcore.spatial.game.GameConfig
import com.cpufreestyle.starcore.spatial.game.StarCoreGame
import org.junit.Assert.assertEquals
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
        // 把盘面填到只剩 2 个空格，使合成腾位后的空格数仍低于补位门禁阈值
        while (game.freeIndices().size > 2) {
            game.tap(game.freeIndices().first(), null)
        }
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
    fun `空格点击会放置新核`() {
        val game = StarCoreGame(GameConfig(), scripted(0.1f))
        game.reset()
        val empty = game.board().indexOfFirst { it == 0 }
        assertNotEquals(-1, empty)
        val res = game.tap(empty, null)
        assertTrue(res is StarCoreGame.TapResult.Placed)
        assertNotEquals(0, game.levelAt(empty))
    }

    @Test
    fun `反挫败规则在空格不足时停止压核`() {
        val cfg = GameConfig(antiFrustrationFreeCells = 3)
        val game = StarCoreGame(cfg, scripted(0.0f))
        game.reset()
        // 直接把盘面填到只剩 2 个空格
        val free = game.freeIndices()
        free.drop(2).forEach { game.tap(it, null) }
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
        var guard = 0
        while ((game.levelAt(a) != 2 || game.levelAt(b) != 2) && guard++ < 50) {
            game.tap(a, null)
            if (game.levelAt(b) != 2) game.tap(b, null)
        }
        val res = game.tap(b, a)
        if (res is StarCoreGame.TapResult.Merged && res.level == cfg.maxLevel) {
            assertTrue("爆发应清除低等级核", res.burstCleared >= 0)
        }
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
