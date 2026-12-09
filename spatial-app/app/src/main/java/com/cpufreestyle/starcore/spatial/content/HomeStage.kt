package com.cpufreestyle.starcore.spatial.content

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.cpufreestyle.starcore.spatial.R
import com.cpufreestyle.starcore.spatial.game.GameConfig
import com.cpufreestyle.starcore.spatial.game.GameConfigJson
import com.cpufreestyle.starcore.spatial.game.StarCoreGame
import com.pico.spatial.ui.design.PicoTheme
import com.pico.spatial.ui.design.Text

/**
 * 首页：2D 控制面板（分数 / 提示 / 重开）叠加 3D 棋盘场景。
 *
 * 舞台入口沿用模板的 DefaultStage（见 Main.kt），不在这里自行 openStage。
 * 面板用标准 Compose 控件，符合「2D 控件走 Android 无障碍路径」的要求。
 */
@Composable
fun HomeStage() {
    val context = LocalContext.current
    val prefs = remember(context) {
        context.getSharedPreferences("starcore", android.content.Context.MODE_PRIVATE)
    }

    var configKey by remember { mutableIntStateOf(0) }
    // 数值从随包的 design/starcore.shared.json 读，与 WebXR / 2D 同一真源；
    // 读不到时退回内置默认并明确提示，避免悄悄跑着一套不一致的数值
    val sharedOk = remember { mutableStateOf(true) }
    val cfg = remember {
        runCatching {
            context.assets.open("design/starcore.shared.json")
                .bufferedReader().use { GameConfigJson.parse(it.readText()) }
        }.getOrElse {
            sharedOk.value = false
            GameConfig()
        }
    }
    val game = remember(configKey) { StarCoreGame(cfg).also { it.reset() } }
    // 提示文案在组合期取出，clickable/remember 里不能再调用 @Composable 函数

    var score by remember { mutableIntStateOf(0) }
    var best by remember { mutableIntStateOf(prefs.getInt("best", 0)) }
    val initialHint = stringResource(R.string.panel_hint_initial, game.config.maxLevel)
    val newRoundHint = stringResource(R.string.panel_hint_new_round)
    var message by remember { mutableStateOf(initialHint) }

    androidx.compose.foundation.layout.Box(
        modifier = Modifier
            .fillMaxSize()
            .padding(20.dp),
    ) {
        // 3D 棋盘铺满，面板浮在上方
        StarCoreScene(
            game = game,
            onMessage = { text ->
                message = text
                if (game.score > best) {
                    best = game.score
                    prefs.edit().putInt("best", best).apply()
                }
            },
            onScoreChanged = { score = it },
        )

        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
                stringResource(R.string.app_name),
                style = PicoTheme.typography.titleMedium,
            )
            Text(
                stringResource(R.string.panel_score, score, best),
                style = PicoTheme.typography.titleMedium,
            )
            Text(message, style = PicoTheme.typography.bodyMedium)
            Text(
                if (sharedOk.value) "数值源：shared.json ✓" else "数值源：内置默认（未能读取 shared.json）",
                style = PicoTheme.typography.bodySmall,
            )
            Text(
                stringResource(R.string.panel_restart),
                style = PicoTheme.typography.bodyMedium,
                modifier = Modifier.clickable {
                    configKey++
                    score = 0
                    message = newRoundHint
                },
            )
        }
    }
}
