package com.cpufreestyle.starcore.spatial.game

import org.json.JSONArray
import org.json.JSONObject

/**
 * 从 `design/starcore.shared.json` 读取数值，让 Kotlin 端真正共用同一份真源。
 *
 * 之前 GameConfig 是把数值手抄一遍——那样改了 shared.json 也不会生效，
 * "三端同源"这个说法虽然结果暂时一致，机制却是假的。
 *
 * 结构上分成两层是刻意的：
 *  - [GameConfigSource.fromMap]：纯映射，可在 JVM 上单元测试
 *  - [parse]：唯一接触 org.json 的地方。org.json 属于 Android framework，
 *    纯 JVM 单测类路径里没有它（实测 ClassNotFoundException），
 *    把边界收到最小面，测试就不必依赖 Android 运行时的桩类。
 */
object GameConfigJson {

    /** 生产入口：读资产里的 shared.json。 */
    fun parse(text: String): GameConfig = GameConfigSource.fromMap(toMap(JSONObject(text)))

    fun parseHex(value: String): Int = GameConfigSource.parseHex(value)

    // ---- org.json → Kotlin 结构（只此一处依赖框架 JSON） ----

    private fun toMap(o: JSONObject): Map<String, Any?> =
        o.keys().asSequence().associateWith { rawTo(o.get(it)) }

    private fun toList(a: JSONArray): List<Any?> = (0 until a.length()).map { rawTo(a.get(it)) }

    private fun rawTo(v: Any?): Any? = when (v) {
        is JSONObject -> toMap(v)
        is JSONArray -> toList(v)
        JSONObject.NULL -> null
        else -> v
    }
}

object GameConfigSource {

    fun parseHex(value: String): Int {
        val s = value.removePrefix("#")
        require(s.length == 6 || s.length == 8) { "非法颜色: $value" }
        return s.toLong(16).toInt()
    }

    @Suppress("UNCHECKED_CAST")
    fun fromMap(root: Map<String, Any?>): GameConfig {
        val board = root["board"] as? Map<String, Any?> ?: error("shared.json 缺 board 段")
        val rules = root["rules"] as? Map<String, Any?> ?: error("shared.json 缺 rules 段")
        val merge = rules["merge"] as? Map<String, Any?> ?: error("缺 rules.merge")
        val spawn = rules["spawn"] as? Map<String, Any?> ?: error("缺 rules.spawn")
        val burst = rules["rainbowBurst"] as? Map<String, Any?> ?: error("缺 rules.rainbowBurst")
        val tiers = root["tiers"] as? List<Map<String, Any?>> ?: error("缺 tiers 数组")

        val maxLevel = (board["maxLevel"] as? Number)?.toInt() ?: error("board.maxLevel 缺失")
        if (tiers.size != maxLevel) error("tiers 数量 ${tiers.size} 与 maxLevel $maxLevel 不符")

        val radius = FloatArray(maxLevel + 1)
        val colors = IntArray(maxLevel + 1)
        val emissive = FloatArray(maxLevel + 1) { 1f }
        val silhouette = Array(maxLevel + 1) { "" }
        for (t in tiers) {
            // 按 lv 落位而不是按下标：JSON 顺序被打乱时按下标会整体错位
            val lv = (t["lv"] as? Number)?.toInt() ?: error("tier 缺 lv")
            require(lv in 1..maxLevel) { "tier lv 越界: $lv（应在 1..$maxLevel）" }
            radius[lv] = (t["radius"] as? Number)?.toFloat() ?: error("tier lv$lv 缺 radius")
            colors[lv] = parseHex(t["color"] as? String ?: error("tier lv$lv 缺 color"))
            emissive[lv] = (t["emissiveIntensity"] as? Number)?.toFloat() ?: 1f
            // 旧版 fixture 可能没有该字段；正式 shared.json 全量提供，缺省只让图鉴少一行描述。
            silhouette[lv] = t["silhouette"] as? String ?: ""
        }

        val initialCores = (board["initialCores"] as? Number)?.toInt() ?: error("board.initialCores 缺失")
        require(initialCores % 2 == 0) { "initialCores 需为偶数（开局按成对发牌），实际 $initialCores" }

        return GameConfig(
            grid = (board["grid"] as? Number)?.toInt() ?: error("board.grid 缺失"),
            cellSize = (board["cellSize"] as? Number)?.toFloat() ?: error("board.cellSize 缺失"),
            maxLevel = maxLevel,
            initialPairs = initialCores / 2,
            worldScale = (board["arWorldScale"] as? Number)?.toFloat() ?: error("board.arWorldScale 缺失"),
            pickPlaneHeight = (board["pickPlaneHeight"] as? Number)?.toFloat() ?: 0.42f,
            scorePerMerge = (merge["scorePerMerge"] as? Number)?.toInt() ?: error("merge.scorePerMerge 缺失"),
            spawnCadence = (spawn["everyNBurstCadence"] as? Number)?.toInt() ?: error("spawn.everyNBurstCadence 缺失"),
            spawnExtra = (spawn["everyNBurstExtra"] as? Number)?.toInt() ?: error("spawn.everyNBurstExtra 缺失"),
            spawnBase = (spawn["afterMergeBase"] as? Number)?.toInt() ?: error("spawn.afterMergeBase 缺失"),
            antiFrustrationFreeCells = (spawn["antiFrustrationFreeCells"] as? Number)?.toInt()
                ?: error("spawn.antiFrustrationFreeCells 缺失"),
            burstClearsUpTo = (burst["clearsLevelsUpTo"] as? Number)?.toInt() ?: error("rainbowBurst.clearsLevelsUpTo 缺失"),
            scorePerCleared = (burst["scorePerCleared"] as? Number)?.toInt() ?: error("rainbowBurst.scorePerCleared 缺失"),
            tierRadius = radius,
            tierColorHex = colors,
            tierEmissive = emissive,
            tierSilhouette = silhouette,
        )
    }
}
