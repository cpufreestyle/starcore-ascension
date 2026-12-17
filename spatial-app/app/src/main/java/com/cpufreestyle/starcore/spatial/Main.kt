package com.cpufreestyle.starcore.spatial

import android.content.Context
import androidx.compose.ui.unit.dp
import com.cpufreestyle.starcore.spatial.content.GUIDE_WINDOW_ID
import com.cpufreestyle.starcore.spatial.content.GUIDE_WINDOW_TAG
import com.cpufreestyle.starcore.spatial.content.GuidePanel
import com.cpufreestyle.starcore.spatial.content.HomeStage
import com.cpufreestyle.starcore.spatial.content.RESULT_WINDOW_ID
import com.cpufreestyle.starcore.spatial.content.RESULT_WINDOW_TAG
import com.cpufreestyle.starcore.spatial.content.ResultPanel
import com.cpufreestyle.starcore.spatial.game.GameConfig
import com.cpufreestyle.starcore.spatial.game.GameConfigJson
import com.cpufreestyle.starcore.spatial.game.StarCoreGame
import com.cpufreestyle.starcore.spatial.game.StarCoreSession
import com.pico.spatial.ui.design.PicoTheme
import com.pico.spatial.ui.foundation.dsl.DefaultStage
import com.pico.spatial.ui.foundation.dsl.Form
import com.pico.spatial.ui.foundation.dsl.SpatialAppScope
import com.pico.spatial.ui.foundation.dsl.WindowContainer
import com.pico.spatial.ui.foundation.dsl.WindowContainerSize
import com.pico.spatial.ui.platform.containers.LocalSpatialNavigator

/**
 * 应用入口：只注册容器，不在这里跑对局逻辑。
 *
 * - 数值真源是随包 design/starcore.shared.json（与 WebXR / 2D 同一份），
 *   读不到时退回内置默认，并把 sharedOk=false 传到首页明确提示。
 * - 棋盘 Stage、图鉴、结算三个窗口共享同一个 [StarCoreSession]，
 *   避免各自 remember 出不同的 StarCoreGame；最高分经会话的
 *   onBestChanged 持久化到 SharedPreferences。
 */
fun mainApp(scope: SpatialAppScope) = with(scope) {
    val appContext = scope.context
    val prefs = appContext.getSharedPreferences("starcore", Context.MODE_PRIVATE)

    val configResult = runCatching {
        appContext.assets.open("design/starcore.shared.json")
            .bufferedReader().use { GameConfigJson.parse(it.readText()) }
    }
    val config = configResult.getOrDefault(GameConfig())

    val session = StarCoreSession(
        game = StarCoreGame(config).also { it.reset() },
        initialBest = prefs.getInt("best", 0),
        onBestChanged = { best -> prefs.edit().putInt("best", best).apply() },
    )

    DefaultStage {
        PicoTheme {
            HomeStage(
                session = session,
                config = config,
                sharedOk = configResult.isSuccess,
            )
        }
    }

    // 图鉴窗口：规则、爆发参数与 8 级定稿结构参考图
    WindowContainer(
        id = GUIDE_WINDOW_ID,
        form = Form.Planar,
        defaultSize = WindowContainerSize(width = 620.dp, height = 760.dp),
    ) {
        val navigator = LocalSpatialNavigator.current
        PicoTheme {
            GuidePanel(
                config = config,
                onClose = { navigator.closeWindowContainer(GUIDE_WINDOW_ID, GUIDE_WINDOW_TAG) },
            )
        }
    }

    // 结算窗口：终局时由首页自动打开，只读会话快照，重开动作由 Stage 统一执行
    WindowContainer(
        id = RESULT_WINDOW_ID,
        form = Form.Planar,
        defaultSize = WindowContainerSize(width = 480.dp, height = 360.dp),
    ) {
        val navigator = LocalSpatialNavigator.current
        PicoTheme {
            ResultPanel(
                session = session,
                onRestart = {
                    session.reset()
                    navigator.closeWindowContainer(RESULT_WINDOW_ID, RESULT_WINDOW_TAG)
                },
                onClose = { navigator.closeWindowContainer(RESULT_WINDOW_ID, RESULT_WINDOW_TAG) },
            )
        }
    }
}
