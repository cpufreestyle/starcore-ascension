package com.cpufreestyle.starcore.spatial.game

/**
 * 数值真源：与 design/starcore.shared.json 一一对应。
 * 改数值先改那个文件，再同步这里（三端共用同一份规则）。
 */
data class GameConfig(
    val grid: Int = 5,
    val cellSize: Float = 1.2f,
    val maxLevel: Int = 8,
    val initialPairs: Int = 4,
    val scorePerMerge: Int = 10,
    val spawnCadence: Int = 4,
    val spawnExtra: Int = 1,
    val antiFrustrationFreeCells: Int = 3,
    val burstClearsUpTo: Int = 4,
    val scorePerCleared: Int = 8,
    val tierRadius: FloatArray = floatArrayOf(0f, 0.30f, 0.34f, 0.38f, 0.43f, 0.48f, 0.53f, 0.58f, 0.64f),
    val tierColorHex: IntArray = intArrayOf(
        0, 0x5B8DEF, 0x4FD1C5, 0x68D391, 0xF6E05E, 0xF6AD55, 0xFC8181, 0xB794F4, 0xF687B3
    ),
)

/**
 * 合成星核规则引擎（纯 Kotlin，不依赖 Spatial SDK，可单元测试）。
 *
 * 规则来源：docs/mr-interaction-spec.md §2
 *  - 相邻（上下左右）同级可合成，目标格生成 lv+1
 *  - 合成净 -1 颗，常规补 1 颗；每 spawnCadence 次多补 spawnExtra 颗
 *  - 空格少于 antiFrustrationFreeCells 时不再压新核（反挫败）
 *  - 合成出 maxLevel 触发爆发：清掉 <= burstClearsUpTo 的核并按 lv*scorePerCleared 计分
 *  - 点空格放一颗新核，保证永远有解
 */
class StarCoreGame(
    val config: GameConfig = GameConfig(),
    private val random: () -> Float = { Math.random().toFloat() },
) {
    private val cells = IntArray(config.grid * config.grid)
    var score = 0; private set
    var merges = 0; private set
    var maxLevel = 1; private set
    var lastBurstCleared = 0; private set

    fun board(): IntArray = cells.copyOf()
    fun levelAt(index: Int): Int = cells[index]
    fun isFull(): Int = cells.count { it == 0 }

    fun indexOf(row: Int, col: Int): Int = row * config.grid + col
    fun rowOf(index: Int): Int = index / config.grid
    fun colOf(index: Int): Int = index % config.grid

    fun neighbors(index: Int): List<Int> {
        val r = rowOf(index); val c = colOf(index)
        val out = ArrayList<Int>(4)
        if (r > 0) out += index - config.grid
        if (r < config.grid - 1) out += index + config.grid
        if (c > 0) out += index - 1
        if (c < config.grid - 1) out += index + 1
        return out
    }

    /** 开局按「对」发牌：每对占两个相邻格且等级相同，杜绝开局死局。 */
    fun reset() {
        cells.fill(0); score = 0; merges = 0; maxLevel = 1; lastBurstCleared = 0
        var placed = 0
        var guard = 0
        while (placed < config.initialPairs && guard < 200) {
            guard++
            val free = freeIndices()
            if (free.isEmpty()) break
            val a = free[(random() * free.size).toInt()]
            val spot = neighbors(a).firstOrNull { cells[it] == 0 } ?: continue
            val lv = 1 + (random() * 3f).toInt()
            cells[a] = lv; cells[spot] = lv
            if (lv > maxLevel) maxLevel = lv
            placed++
        }
        ensurePlayable()
    }

    fun freeIndices(): List<Int> = (cells.indices).filter { cells[it] == 0 }

    fun hasPlayablePair(): Boolean =
        cells.indices.any { i -> cells[i] != 0 && cells[i] < config.maxLevel &&
            neighbors(i).any { cells[it] == cells[i] } }

    /**
     * 点一颗核：无选中则选中；同格则取消；相邻同级则合成。
     * @return 本次操作结果，供场景层决定动画与音效
     */
    fun tap(index: Int, selected: Int?): TapResult {
        if (index !in cells.indices) return TapResult.Ignored
        if (cells[index] == 0) {
            val lv = randomLevel()
            cells[index] = lv
            if (lv > maxLevel) maxLevel = lv
            return TapResult.Placed(index, lv)
        }
        if (selected == null) return TapResult.Selected(index)
        if (selected == index) return TapResult.Cleared
        val sameLevel = cells[selected] == cells[index]
        val adjacent = neighbors(selected).contains(index)
        if (cells[selected] >= config.maxLevel) return TapResult.Reject("已是最高等级")
        if (!sameLevel) return TapResult.Reject("等级不同，无法合成")
        if (!adjacent) return TapResult.Reject("要相邻才能合成")

        val lv = cells[selected] + 1
        cells[selected] = 0
        cells[index] = lv
        merges++
        score += lv * config.scorePerMerge
        if (lv > maxLevel) maxLevel = lv

        if (lv == config.maxLevel) {
            val cleared = burst()
            return TapResult.Merged(index, lv, burstCleared = cleared)
        }
        val extra = if (merges % config.spawnCadence == 0) 1 + config.spawnExtra else 1
        spawn(extra)
        return TapResult.Merged(index, lv)
    }

    private fun burst(): Int {
        var gain = 0
        var cleared = 0
        for (i in cells.indices) {
            if (i == cells.lastIndex) continue
            val lv = cells[i]
            if (lv != 0 && lv <= config.burstClearsUpTo) {
                gain += lv * config.scorePerCleared
                cells[i] = 0
                cleared++
            }
        }
        score += gain
        lastBurstCleared = cleared
        spawn(minOf(config.spawnExtra + 2, cleared))
        return cleared
    }

    private fun randomLevel(): Int {
        val roll = random()
        return when {
            roll < 0.62f -> 1
            roll < 0.88f -> 2
            else -> minOf(3 + maxLevel / 4, 4)
        }
    }

    private fun spawn(n: Int) {
        if (freeIndices().size < config.antiFrustrationFreeCells) return
        var left = n
        while (left > 0) {
            val free = freeIndices()
            if (free.isEmpty()) break
            val idx = free[(random() * free.size).toInt()]
            val lv = randomLevel()
            cells[idx] = lv
            if (lv > maxLevel) maxLevel = lv
            left--
        }
        ensurePlayable()
    }

    /** 死局保险：场上没有任何相邻同级对时，复制一颗核到它的邻格。 */
    private fun ensurePlayable(): Boolean {
        if (hasPlayablePair()) return true
        for (i in cells.indices) {
            val lv = cells[i]
            if (lv == 0 || lv >= config.maxLevel) continue
            val spot = neighbors(i).firstOrNull { cells[it] == 0 } ?: continue
            cells[spot] = lv
            return true
        }
        return false
    }

    sealed class TapResult {
        object Ignored : TapResult()
        object Cleared : TapResult()
        data class Selected(val index: Int) : TapResult()
        data class Placed(val index: Int, val level: Int) : TapResult()
        data class Reject(val reason: String) : TapResult()
        data class Merged(val index: Int, val level: Int, val burstCleared: Int = 0) : TapResult()
    }
}
