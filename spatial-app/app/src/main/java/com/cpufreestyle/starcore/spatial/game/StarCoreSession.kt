package com.cpufreestyle.starcore.spatial.game

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/** 三个 Spatial 窗口共享的只读界面快照；规则仍只由 [game] 推进。 */
data class StarCoreUiState(
    val score: Int = 0,
    val best: Int = 0,
    val maxLevel: Int = 1,
    val merges: Int = 0,
    val gameOver: Boolean = false,
    val roundId: Int = 0,
)

/**
 * 应用级对局会话。
 *
 * Main.kt 在所有窗口组合之前创建一个实例，避免 ScorePanel / Guide / Result
 * 各自 remember 出不同的 StarCoreGame。这里不持有 Android Context，
 * 最高分通过 [onBestChanged] 交给平台层持久化，因此可做 JVM 单测。
 */
class StarCoreSession(
    val game: StarCoreGame,
    initialBest: Int = 0,
    private val onBestChanged: (Int) -> Unit = {},
) {
    private val _state = MutableStateFlow(
        StarCoreUiState(best = initialBest, maxLevel = game.maxLevel)
    )
    val state: StateFlow<StarCoreUiState> = _state.asStateFlow()

    fun syncFromGame() {
        val score = game.score
        val best = maxOf(_state.value.best, score)
        if (best > _state.value.best) onBestChanged(best)
        // THR-05：用 update 的原子写，不做读改写
        _state.update {
            it.copy(
                score = score,
                best = best,
                maxLevel = game.maxLevel,
                merges = game.merges,
                gameOver = game.isGameOver,
            )
        }
    }

    fun reset() {
        game.reset()
        _state.value = StarCoreUiState(
            best = _state.value.best,
            maxLevel = game.maxLevel,
            roundId = _state.value.roundId + 1,
        )
    }
}
