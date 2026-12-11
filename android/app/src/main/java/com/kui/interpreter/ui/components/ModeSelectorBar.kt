package com.kui.interpreter.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.CameraAlt
import androidx.compose.material.icons.rounded.Groups
import androidx.compose.material.icons.rounded.Mic
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.kui.interpreter.domain.InterpreterMode
import com.kui.interpreter.ui.theme.AmberGold
import com.kui.interpreter.ui.theme.GlassSurfaceSubtle
import com.kui.interpreter.ui.theme.SkyCyan
import com.kui.interpreter.ui.theme.TextPrimary
import com.kui.interpreter.ui.theme.TextSecondary

@Composable
fun ModeSelectorBar(
    selectedMode: InterpreterMode,
    onSelectMode: (InterpreterMode) -> Unit,
    modifier: Modifier = Modifier,
) {
    val gradientBorder = Brush.linearGradient(
        colors = listOf(
            AmberGold.copy(alpha = 0.44f),
            Color.White.copy(alpha = 0.24f),
            SkyCyan.copy(alpha = 0.50f),
        ),
    )

    Surface(
        shape = RoundedCornerShape(999.dp),
        color = GlassSurfaceSubtle,
        border = BorderStroke(1.dp, gradientBorder),
        shadowElevation = 12.dp,
        modifier = modifier,
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(3.dp),
            modifier = Modifier.padding(4.dp),
        ) {
            InterpreterMode.entries.forEach { mode ->
                val isSelected = mode == selectedMode
                val icon: ImageVector = when (mode) {
                    InterpreterMode.VOICE -> Icons.Rounded.Mic
                    InterpreterMode.VISION -> Icons.Rounded.CameraAlt
                    InterpreterMode.MEETING -> Icons.Rounded.Groups
                    InterpreterMode.ALL -> Icons.Rounded.AutoAwesome
                }

                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(999.dp))
                        .background(
                            if (isSelected) {
                                Brush.horizontalGradient(
                                    listOf(
                                        SkyCyan.copy(alpha = 0.25f),
                                        AmberGold.copy(alpha = 0.16f),
                                    ),
                                )
                            } else {
                                Brush.horizontalGradient(listOf(Color.Transparent, Color.Transparent))
                            },
                        )
                        .clickable { onSelectMode(mode) }
                        .padding(horizontal = 11.dp, vertical = 7.dp),
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(5.dp),
                    ) {
                        Icon(
                            imageVector = icon,
                            contentDescription = mode.shortDesc,
                            tint = if (isSelected) SkyCyan else TextSecondary,
                            modifier = Modifier.size(14.dp),
                        )
                        Text(
                            text = mode.label,
                            color = if (isSelected) TextPrimary else TextSecondary,
                            fontSize = 12.sp,
                            fontWeight = if (isSelected) FontWeight.SemiBold else FontWeight.Medium,
                        )
                    }
                }
            }
        }
    }
}
