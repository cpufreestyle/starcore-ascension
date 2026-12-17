package com.cpufreestyle.starcore.spatial

import com.cpufreestyle.starcore.spatial.game.GameConfig
import com.cpufreestyle.starcore.spatial.game.StarCoreGame
import com.cpufreestyle.starcore.spatial.game.StarCoreSession
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class StarCoreSessionTest {

    private fun sessionWithTwoLevelTwoCores(initialBest: Int = 0): Pair<StarCoreSession, MutableList<Int>> {
        val config = GameConfig(maxLevel = 3, burstClearsUpTo = 2)
        val game = StarCoreGame(config) { 0f }
        game.reset()
        for (i in game.board().indices) game.debugPlace(i, 0)
        game.debugPlace(0, 2)
        game.debugPlace(1, 2)
        val saved = mutableListOf<Int>()
        return StarCoreSession(game, initialBest = initialBest, onBestChanged = saved::add) to saved
    }

    @Test
    fun `同步发布分数合成次数最高等级与终局并保存新最高分`() {
        val (session, saved) = sessionWithTwoLevelTwoCores(initialBest = 5)
        val result = session.game.tap(1, 0)
        assertTrue(result is StarCoreGame.TapResult.Merged)

        session.syncFromGame()
        val state = session.state.value
        assertEquals(30, state.score)
        assertEquals(30, state.best)
        assertEquals(3, state.maxLevel)
        assertEquals(1, state.merges)
        assertTrue("最高级核占满且无空格时应进入终局", state.gameOver)
        assertEquals(listOf(30), saved)
    }

    @Test
    fun `重开清空本局统计并保留最高分`() {
        val (session, _) = sessionWithTwoLevelTwoCores(initialBest = 5)
        session.game.tap(1, 0)
        session.syncFromGame()

        session.reset()
        val state = session.state.value
        assertEquals(0, state.score)
        assertEquals(30, state.best)
        assertEquals(1, state.maxLevel)
        assertEquals(0, state.merges)
        assertEquals(false, state.gameOver)
        assertEquals(1, state.roundId)
    }
}
