package com.kui.interpreter.ui.components

import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Mic
import androidx.compose.material.icons.rounded.MicOff
import androidx.compose.material.icons.rounded.Stop
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.kui.interpreter.ui.theme.AmberGold
import com.kui.interpreter.ui.theme.SkyCyan
import com.kui.interpreter.ui.theme.SkyCyanDeep
import com.kui.interpreter.ui.theme.TextPrimary

@Composable
fun TranslationDock(
    isListening: Boolean,
    isConnecting: Boolean,
    isTranslatorSpeaking: Boolean,
    micMuted: Boolean,
    statusLabel: String,
    onToggleSession: () -> Unit,
    onToggleMicMute: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val borderBrush = if (isListening) {
        Brush.linearGradient(
            listOf(SkyCyan.copy(alpha = 0.85f), Color.White.copy(alpha = 0.55f), SkyCyanDeep),
        )
    } else {
        Brush.linearGradient(
            listOf(AmberGold.copy(alpha = 0.55f), Color.White.copy(alpha = 0.30f), SkyCyan.copy(alpha = 0.58f)),
        )
    }

    val containerBg = if (isListening) Color(0xEB071525) else Color(0xEB070B15)

    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        modifier = modifier,
    ) {
        Surface(
            shape = RoundedCornerShape(999.dp),
            color = containerBg,
            border = BorderStroke(1.5.dp, borderBrush),
            shadowElevation = 18.dp,
            modifier = Modifier
                .clip(RoundedCornerShape(999.dp))
                .clickable(enabled = !isConnecting) { onToggleSession() },
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                modifier = Modifier.padding(
                    start = 8.dp,
                    end = if (isListening) 16.dp else 22.dp,
                    top = 8.dp,
                    bottom = 8.dp,
                ),
            ) {
                Box(
                    contentAlignment = Alignment.Center,
                    modifier = Modifier
                        .size(38.dp)
                        .clip(CircleShape)
                        .background(
                            when {
                                isListening && micMuted -> Brush.radialGradient(
                                    listOf(AmberGold.copy(alpha = 0.30f), AmberGold.copy(alpha = 0.12f)),
                                )
                                isListening -> Brush.radialGradient(
                                    listOf(Color.White.copy(alpha = 0.36f), SkyCyan.copy(alpha = 0.32f)),
                                )
                                else -> Brush.radialGradient(
                                    listOf(Color.White.copy(alpha = 0.25f), AmberGold.copy(alpha = 0.18f), SkyCyan.copy(alpha = 0.20f)),
                                )
                            },
                        ),
                ) {
                    when {
                        isConnecting -> {
                            CircularProgressIndicator(
                                color = SkyCyan,
                                strokeWidth = 2.dp,
                                modifier = Modifier.size(18.dp),
                            )
                        }
                        isListening && micMuted -> {
                            Icon(
                                imageVector = Icons.Rounded.MicOff,
                                contentDescription = "Micrófono silenciado",
                                tint = AmberGold,
                                modifier = Modifier.size(18.dp),
                            )
                        }
                        isListening -> {
                            VoiceEqualizerIcon(fast = isTranslatorSpeaking)
                        }
                        else -> {
                            Icon(
                                imageVector = Icons.Rounded.Mic,
                                contentDescription = "Iniciar traducción",
                                tint = Color.White,
                                modifier = Modifier.size(18.dp),
                            )
                        }
                    }
                }

                Text(
                    text = statusLabel,
                    color = TextPrimary,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.Medium,
                )

                if (isListening) {
                    Box(
                        contentAlignment = Alignment.Center,
                        modifier = Modifier
                            .size(24.dp)
                            .clip(CircleShape)
                            .background(Color.White.copy(alpha = 0.10f)),
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.Stop,
                            contentDescription = "Detener",
                            tint = Color(0xFFBAE6FD),
                            modifier = Modifier.size(14.dp),
                        )
                    }
                }
            }
        }

        if (isListening) {
            Surface(
                shape = CircleShape,
                color = if (micMuted) AmberGold.copy(alpha = 0.22f) else Color(0xE0070B15),
                border = BorderStroke(
                    1.dp,
                    if (micMuted) AmberGold.copy(alpha = 0.55f) else Color.White.copy(alpha = 0.16f),
                ),
                shadowElevation = 14.dp,
                modifier = Modifier
                    .size(54.dp)
                    .clip(CircleShape)
                    .clickable { onToggleMicMute() },
            ) {
                Box(contentAlignment = Alignment.Center) {
                    Icon(
                        imageVector = if (micMuted) Icons.Rounded.MicOff else Icons.Rounded.Mic,
                        contentDescription = if (micMuted) "Reactivar micrófono" else "Silenciar micrófono",
                        tint = if (micMuted) AmberGold else TextPrimary,
                        modifier = Modifier.size(20.dp),
                    )
                }
            }
        }
    }
}

@Composable
private fun VoiceEqualizerIcon(fast: Boolean) {
    val transition = rememberInfiniteTransition(label = "eq")
    val duration = if (fast) 420 else 760
    val p1 by transition.animateFloat(
        initialValue = 0.35f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(tween(duration), RepeatMode.Reverse),
        label = "b1",
    )
    val p2 by transition.animateFloat(
        initialValue = 1f,
        targetValue = 0.4f,
        animationSpec = infiniteRepeatable(tween(duration + 110), RepeatMode.Reverse),
        label = "b2",
    )
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(2.5.dp),
    ) {
        listOf(p1, p2, p1 * 0.85f, p2 * 0.75f).forEach { level ->
            Box(
                modifier = Modifier
                    .width(2.5.dp)
                    .height((16f * level).dp)
                    .clip(RoundedCornerShape(999.dp))
                    .background(Color.White),
            )
        }
    }
}
