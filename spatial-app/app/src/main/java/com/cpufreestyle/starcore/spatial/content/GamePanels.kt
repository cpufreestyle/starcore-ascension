package com.cpufreestyle.starcore.spatial.content

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.cpufreestyle.starcore.spatial.R
import com.cpufreestyle.starcore.spatial.game.GameConfig
import com.cpufreestyle.starcore.spatial.game.StarCoreSession
import com.pico.spatial.ui.design.Button
import com.pico.spatial.ui.design.ButtonDefaults
import com.pico.spatial.ui.design.PicoTheme
import com.pico.spatial.ui.design.Text

const val GUIDE_WINDOW_ID = "starcore-guide"
const val RESULT_WINDOW_ID = "starcore-result"
// CON-08：open/closeWindowContainer 必须带 tag 实例标识
const val GUIDE_WINDOW_TAG = "starcore-guide"
const val RESULT_WINDOW_TAG = "starcore-result"

/** 独立图鉴窗口：规则、爆发参数与 8 级定稿结构参考图。 */
@Composable
fun GuidePanel(
    config: GameConfig,
    onClose: () -> Unit,
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(28.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Text(stringResource(R.string.guide_title), style = PicoTheme.typography.titleLarge)
        Text(stringResource(R.string.guide_rule_1), style = PicoTheme.typography.bodyLarge)
        Text(
            stringResource(R.string.guide_rule_2, config.antiFrustrationFreeCells),
            style = PicoTheme.typography.bodyMedium,
        )
        Text(
            stringResource(
                R.string.guide_rule_3,
                config.maxLevel,
                config.burstClearsUpTo,
                config.scorePerCleared,
            ),
            style = PicoTheme.typography.bodyMedium,
        )
        Text(
            stringResource(R.string.guide_rule_4, config.grid),
            style = PicoTheme.typography.bodyMedium,
        )

        for (level in 1..config.maxLevel) {
            val imageRes = when (level) {
                1 -> R.drawable.core_lv1_preview
                2 -> R.drawable.core_lv2_preview
                3 -> R.drawable.core_lv3_preview
                4 -> R.drawable.core_lv4_preview
                5 -> R.drawable.core_lv5_preview
                6 -> R.drawable.core_lv6_preview
                7 -> R.drawable.core_lv7_preview
                8 -> R.drawable.core_lv8_preview
                else -> 0
            }
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(18.dp),
            ) {
                if (imageRes != 0) {
                    Image(
                        painter = painterResource(imageRes),
                        contentDescription = stringResource(R.string.guide_preview_desc, level),
                        modifier = Modifier.size(112.dp),
                        contentScale = ContentScale.Fit,
                    )
                }
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(
                        stringResource(R.string.guide_tier_title, level, config.tierRadius[level]),
                        style = PicoTheme.typography.titleMedium,
                    )
                    if (config.tierSilhouette[level].isNotBlank()) {
                        Text(config.tierSilhouette[level], style = PicoTheme.typography.bodyMedium)
                    }
                }
            }
        }

        Button(onClick = onClose, size = ButtonDefaults.Regular) {
            Text(stringResource(R.string.guide_close))
        }
    }
}

/** 独立结算窗口：只读会话快照，重开动作由 Stage 统一执行。 */
@Composable
fun ResultPanel(
    session: StarCoreSession,
    onRestart: () -> Unit,
    onClose: () -> Unit,
) {
    val state by session.state.collectAsStateWithLifecycle()
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(32.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        Text(stringResource(R.string.result_title), style = PicoTheme.typography.titleLarge)
        Text(
            stringResource(R.string.result_score, state.score),
            style = PicoTheme.typography.titleMedium,
        )
        Text(
            stringResource(R.string.result_best, state.best),
            style = PicoTheme.typography.bodyLarge,
        )
        Text(
            stringResource(R.string.result_stats, state.maxLevel, state.merges),
            style = PicoTheme.typography.bodyMedium,
        )
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Button(onClick = onRestart, size = ButtonDefaults.Regular) {
                Text(stringResource(R.string.result_restart))
            }
            Button(onClick = onClose, size = ButtonDefaults.Regular) {
                Text(stringResource(R.string.result_close))
            }
        }
    }
}
