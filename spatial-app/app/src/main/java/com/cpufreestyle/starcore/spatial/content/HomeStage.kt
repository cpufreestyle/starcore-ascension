package com.cpufreestyle.starcore.spatial.content

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.cpufreestyle.starcore.spatial.R
import com.cpufreestyle.starcore.spatial.game.GameConfig
import com.cpufreestyle.starcore.spatial.game.StarCoreSession
import com.pico.spatial.ui.design.Button
import com.pico.spatial.ui.design.ButtonDefaults
import com.pico.spatial.ui.design.PicoTheme
import com.pico.spatial.ui.design.Text
import com.pico.spatial.ui.platform.containers.LocalSpatialNavigator

/**
 * 舞台首页：2D 控制面板（分数 / 统计 / 重开 / 图鉴入口）叠加 3D 棋盘。
 * 图鉴与结算使用独立 WindowContainer，读取同一个 [session]。
 */
@Composable
fun HomeStage(
    session: StarCoreSession,
    config: GameConfig,
    sharedOk: Boolean,
) {
    val navigator = LocalSpatialNavigator.current
    val state by session.state.collectAsState()
    val initialHint = stringResource(R.string.panel_hint_initial, config.maxLevel)
    val newRoundHint = stringResource(R.string.panel_hint_new_round)
    val gameOverHint = stringResource(R.string.game_over_hint)
    var message by remember(session) { mutableStateOf(initialHint) }

    fun restart() {
        session.reset()
        message = newRoundHint
        navigator.closeWindowContainer(RESULT_WINDOW_ID, RESULT_WINDOW_TAG)
    }

    LaunchedEffect(state.gameOver) {
        if (state.gameOver) {
            message = gameOverHint
            navigator.openWindowContainer(RESULT_WINDOW_ID, RESULT_WINDOW_TAG)
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .padding(20.dp),
    ) {
        // roundId 变化时销毁旧棋盘实体并重建，避免上一局的选中/池化状态残留。
        androidx.compose.runtime.key(state.roundId) {
            StarCoreScene(
                game = session.game,
                onMessage = { text -> if (text.isNotBlank()) message = text },
                onBoardChanged = { session.syncFromGame() },
            )
        }

        Column(
            modifier = Modifier.width(480.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Text(
                stringResource(R.string.app_name),
                style = PicoTheme.typography.titleMedium,
            )
            Text(
                stringResource(R.string.panel_score, state.score, state.best),
                style = PicoTheme.typography.titleMedium,
            )
            Text(
                stringResource(R.string.panel_stats, state.maxLevel, state.merges),
                style = PicoTheme.typography.bodyMedium,
            )
            Text(message, style = PicoTheme.typography.bodyMedium)
            Text(
                if (sharedOk) "数值源：shared.json ✓" else "数值源：内置默认（未能读取 shared.json）",
                style = PicoTheme.typography.bodySmall,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Button(onClick = ::restart, size = ButtonDefaults.Regular) {
                    Text(stringResource(R.string.panel_restart))
                }
                Button(
                    onClick = { navigator.openWindowContainer(GUIDE_WINDOW_ID, GUIDE_WINDOW_TAG) },
                    size = ButtonDefaults.Regular,
                ) {
                    Text(stringResource(R.string.panel_guide))
                }
            }
        }
    }
}
