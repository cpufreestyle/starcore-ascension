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
    val spawnBase: Int = 1,
    val antiFrustrationFreeCells: Int = 3,
    val burstClearsUpTo: Int = 4,
    val scorePerCleared: Int = 8,
    /** 棋盘整体缩放到真实桌面尺度：6.5 单位 × 0.16 ≈ 1.04 m（不缩放会摆出一张 6 m 的棋盘） */
    val worldScale: Float = 0.16f,
    /** 拾取平面高度（与 WebXR 侧 pickPlaneHeight 同源） */
    val pickPlaneHeight: Float = 0.42f,
    val tierRadius: FloatArray = floatArrayOf(0f, 0.30f, 0.34f, 0.38f, 0.43f, 0.48f, 0.53f, 0.58f, 0.64f),
    val tierColorHex: IntArray = intArrayOf(
        0, 0x5B8DEF, 0x4FD1C5, 0x68D391, 0xF6E05E, 0xF6AD55, 0xFC8181, 0xB794F4, 0xF687B3
    ),
    val tierEmissive: FloatArray = FloatArray(9) { 1f },
    val tierSilhouette: Array<String> = Array(9) { "" },
) {
    init {
        require(grid > 1) { "grid 必须大于 1" }
        require(worldScale > 0f) { "worldScale 必须为正" }
        require(tierRadius.size >= maxLevel + 1) { "tierRadius 至少要有 maxLevel+1 项，实际 ${tierRadius.size}" }
        require(tierColorHex.size >= maxLevel + 1) { "tierColorHex 至少要有 maxLevel+1 项" }
        require(tierEmissive.size >= maxLevel + 1) { "tierEmissive 至少要有 maxLevel+1 项" }
    }
}

/**
 * 合成星核规则引擎（纯 Kotlin，不依赖 Spatial SDK，可单元测试）。
 *
 * 规则来源：docs/mr-interaction-spec.md §2
 *  - 相邻（上下左右）同级可合成，目标格生成 lv+1
 *  - 合成净 -1 颗，常规补 1 颗；每 spawnCadence 次多补 spawnExtra 颗
 *  - 空格少于 antiFrustrationFreeCells 时不再压新核（反挫败）
 *  - 合成出 maxLevel 触发爆发：清掉 <= burstClearsUpTo 的核并按 lv*scorePerCleared 计分
 *  - 点空格仅取消选中，不生成新核（对齐已上线 2D 版 game.js:750）
 *  - 防死局由 spawn 之外无条件执行的 ensurePlayable 兜底；可合对判定排除满级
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
    /** 无任何可合成对且兜底也无法造对时为 true；点选输入锁定，直到 reset。 */
    var isGameOver = false; private set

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
        cells.fill(0); score = 0; merges = 0; maxLevel = 1; lastBurstCleared = 0; isGameOver = false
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

    /** 仅供测试：走一次常规补位路径（内部无条件调用 ensurePlayable）。 */
    fun spawnProbe() = spawn(1)

    /** 仅供测试：直接布置盘面。去掉手动放置后，构造边界场景不能再靠"点空位生成"。 */
    fun debugPlace(index: Int, level: Int) {
        cells[index] = level
        if (level > maxLevel) maxLevel = level
    }

    fun hasPlayablePair(): Boolean =
        cells.indices.any { i -> cells[i] != 0 && cells[i] < config.maxLevel &&
            neighbors(i).any { cells[it] == cells[i] } }

    /**
     * 点一颗核：无选中则选中；同格则取消；相邻同级则合成。
     * @return 本次操作结果，供场景层决定动画与音效
     */
    fun tap(index: Int, selected: Int?): TapResult {
        if (isGameOver || index !in cells.indices) return TapResult.Ignored
        if (cells[index] == 0) {
            // 与已上线 2D 版对齐（arcade/games/starcore/js/game.js:750）：
            // 点空位只取消选中，不生成新核。防死局由 spawn 之外无条件执行的
            // ensurePlayable() 负责。selected 是入参，由调用方维护。
            return TapResult.Cleared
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
            val cleared = burst(index)
            finishIfStuck()
            return TapResult.Merged(index, lv, burstCleared = cleared)
        }
        val extra = if (merges % config.spawnCadence == 0) config.spawnBase + config.spawnExtra else config.spawnBase
        spawn(extra)
        return TapResult.Merged(index, lv)
    }

    private fun burst(mergeIndex: Int): Int {
        var gain = 0
        var cleared = 0
        for (i in cells.indices) {
            // 只保留本次合成出的最高级核；此前固定跳过最后一格是索引残留错误。
            if (i == mergeIndex) continue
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
        // 反挫败门控只压制「压新核」，不能连带跳过兜底：
        // 原写法直接 return，导致空格不足时 ensurePlayable 也不执行，
        // 出现「有空格、无可合对、又不判负」的软锁（WebXR 侧实测 free=2 复现）。
        if (freeIndices().size >= config.antiFrustrationFreeCells) {
            spawnInner(n)
        }
        ensurePlayable()
        finishIfStuck()
    }

    /** 有空格本身不算有解：必须存在可合成对，且兜底已经尝试过。 */
    private fun finishIfStuck() {
        if (!hasPlayablePair()) isGameOver = true
    }

    private fun spawnInner(n: Int) {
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
        data class Reject(val reason: String) : TapResult()
        data class Merged(val index: Int, val level: Int, val burstCleared: Int = 0) : TapResult()
    }
}
