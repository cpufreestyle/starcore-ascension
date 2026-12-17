package com.cpufreestyle.starcore.spatial

import com.cpufreestyle.starcore.spatial.game.GameConfigSource
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

/**
 * shared.json → GameConfig 的纯映射测试。
 *
 * 为什么只测 fromMap 而不测 parse：`org.json` 属于 Android framework，
 * 纯 JVM 单测类路径里没有（实测 ClassNotFoundException），
 * 所以框架 JSON 那一层留在设备上跑，映射逻辑在这里全覆盖。
 *
 * 这组断言撑着"三端共用一份真源"这句话——在此之前 Kotlin 端是手抄数值，
 * 改了 shared.json 不会生效。
 */
class GameConfigJsonTest {

    private fun tiers(vararg rows: Triple<Float, String, Float>) = rows.mapIndexed { i, (r, c, e) ->
        mapOf("lv" to i + 1, "radius" to r, "color" to c, "emissiveIntensity" to e)
    }

    private fun fixture(
        grid: Int = 5,
        cellSize: Double = 1.2,
        maxLevel: Int = 8,
        initialCores: Int = 8,
        tierList: List<Map<String, Any?>> = tiers(
            Triple(0.30f, "#5b8def", 0.28f), Triple(0.34f, "#4fd1c5", 0.38f),
            Triple(0.38f, "#68d391", 0.48f), Triple(0.43f, "#f6e05e", 0.58f),
            Triple(0.48f, "#f6ad55", 0.68f), Triple(0.53f, "#fc8181", 0.78f),
            Triple(0.58f, "#b794f4", 0.88f), Triple(0.64f, "#f687b3", 0.98f),
        ),
    ) = mapOf(
        "board" to mapOf(
            "grid" to grid, "cellSize" to cellSize, "maxLevel" to maxLevel,
            "initialCores" to initialCores, "pickPlaneHeight" to 0.42, "arWorldScale" to 0.16,
        ),
        "rules" to mapOf(
            "merge" to mapOf("scorePerMerge" to 10),
            "spawn" to mapOf(
                "afterMergeBase" to 1, "everyNBurstCadence" to 4,
                "everyNBurstExtra" to 1, "antiFrustrationFreeCells" to 3,
            ),
            "rainbowBurst" to mapOf("clearsLevelsUpTo" to 4, "scorePerCleared" to 8),
        ),
        "tiers" to tierList,
    )

    @Test
    fun `board 字段映射正确`() {
        val c = GameConfigSource.fromMap(fixture())
        assertEquals(5, c.grid)
        assertEquals(1.2f, c.cellSize, 1e-6f)
        assertEquals(8, c.maxLevel)
        assertEquals(0.16f, c.worldScale, 1e-6f)
        assertEquals(0.42f, c.pickPlaneHeight, 1e-6f)
    }

    @Test
    fun `initialCores 按成对发牌折算为 pairs`() {
        assertEquals(4, GameConfigSource.fromMap(fixture()).initialPairs)
    }

    @Test
    fun `rules 三段的键都读到了`() {
        val c = GameConfigSource.fromMap(fixture())
        assertEquals(10, c.scorePerMerge)
        assertEquals(1, c.spawnBase)
        assertEquals(4, c.spawnCadence)
        assertEquals(1, c.spawnExtra)
        assertEquals(3, c.antiFrustrationFreeCells)
        assertEquals(4, c.burstClearsUpTo)
        assertEquals(8, c.scorePerCleared)
    }

    @Test
    fun `tier 表按 lv 落位且长度覆盖 maxLevel+1`() {
        val c = GameConfigSource.fromMap(fixture())
        assertEquals(9, c.tierRadius.size)
        assertEquals(0.30f, c.tierRadius[1], 1e-6f)
        assertEquals(0.64f, c.tierRadius[8], 1e-6f)
        assertEquals(0x5B8DEF, c.tierColorHex[1])
        assertEquals(0xF687B3, c.tierColorHex[8])
        assertEquals(0.28f, c.tierEmissive[1], 1e-6f)
        assertEquals(0.98f, c.tierEmissive[8], 1e-6f)
    }

    @Test
    fun `tier 结构描述按 lv 映射供图鉴使用`() {
        val source = fixture()
        val tiers = (source["tiers"] as List<Map<String, Any?>>).mapIndexed { i, tier ->
            tier.toMutableMap().apply { this["silhouette"] = "结构 $i" }
        }
        val withSilhouettes = source.toMutableMap().apply { this["tiers"] = tiers }
        val c = GameConfigSource.fromMap(withSilhouettes)
        assertEquals("结构 0", c.tierSilhouette[1])
        assertEquals("结构 7", c.tierSilhouette[8])
    }

    @Test
    fun `乱序 lv 不影响落位`() {
        // 按数组下标写会让等级整体错位，这条锁死它
        val shuffled = mapOf(
            "board" to mapOf("grid" to 4, "cellSize" to 1.0, "maxLevel" to 3, "initialCores" to 4,
                             "pickPlaneHeight" to 0.4, "arWorldScale" to 0.2),
            "rules" to mapOf(
                "merge" to mapOf("scorePerMerge" to 10),
                "spawn" to mapOf("afterMergeBase" to 1, "everyNBurstCadence" to 4,
                                 "everyNBurstExtra" to 1, "antiFrustrationFreeCells" to 3),
                "rainbowBurst" to mapOf("clearsLevelsUpTo" to 2, "scorePerCleared" to 8),
            ),
            "tiers" to listOf(
                mapOf("lv" to 3, "radius" to 0.6, "color" to "#ff0000", "emissiveIntensity" to 0.9),
                mapOf("lv" to 1, "radius" to 0.3, "color" to "#0000ff", "emissiveIntensity" to 0.3),
                mapOf("lv" to 2, "radius" to 0.45, "color" to "#00ff00", "emissiveIntensity" to 0.6),
            ),
        )
        val c = GameConfigSource.fromMap(shuffled)
        assertEquals(0.30f, c.tierRadius[1], 1e-6f)
        assertEquals(0.45f, c.tierRadius[2], 1e-6f)
        assertEquals(0.60f, c.tierRadius[3], 1e-6f)
        assertEquals(0xFF0000, c.tierColorHex[3])
        assertEquals(0x0000FF, c.tierColorHex[1])
    }

    @Test
    fun `颜色支持井号前缀与裸十六进制`() {
        assertEquals(0x4FD1C5, GameConfigSource.parseHex("#4fd1c5"))
        assertEquals(0x4FD1C5, GameConfigSource.parseHex("4fd1c5"))
    }

    @Test
    fun `tiers 数量与 maxLevel 不符时报错而非静默`() {
        val bad = fixture(maxLevel = 8, tierList = tiers(
            Triple(0.3f, "#5b8def", 0.28f), Triple(0.34f, "#4fd1c5", 0.38f),
        ))
        assertThrows(IllegalStateException::class.java) { GameConfigSource.fromMap(bad) }
    }

    @Test
    fun `lv 越界直接报错`() {
        val bad = fixture().let {
            val t = (it["tiers"] as List<*>).mapIndexed { i, m ->
                if (i == 7) (m as Map<String, Any?>).toMutableMap().apply { this["lv"] = 99 } else m
            }
            it.toMutableMap().apply { this["tiers"] = t }
        }
        assertThrows(IllegalArgumentException::class.java) { GameConfigSource.fromMap(bad) }
    }

    @Test
    fun `initialCores 非偶数时报错`() {
        assertThrows(IllegalArgumentException::class.java) {
            GameConfigSource.fromMap(fixture(initialCores = 9))
        }
    }

    @Test
    fun `缺字段时报错而不是回退默认值`() {
        // 静默回退会让线上悄悄跑一套与真源不同的数值，必须显式失败
        val noBoard = fixture().toMutableMap().apply { remove("board") }
        assertThrows(IllegalStateException::class.java) { GameConfigSource.fromMap(noBoard) }
        val noScale = (fixture()["board"] as Map<String, Any?>).toMutableMap().apply { remove("arWorldScale") }
        assertThrows(IllegalStateException::class.java) {
            GameConfigSource.fromMap(fixture().toMutableMap().apply { this["board"] = noScale })
        }
    }

    @Test
    fun `解析结果能通过 GameConfig 自身校验`() {
        val c = GameConfigSource.fromMap(fixture())
        assertEquals(true, c.tierRadius.size >= c.maxLevel + 1)
        assertEquals(true, c.tierColorHex.size >= c.maxLevel + 1)
        assertEquals(true, c.worldScale > 0f)
    }
}
