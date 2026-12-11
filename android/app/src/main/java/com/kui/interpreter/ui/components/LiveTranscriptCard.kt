package com.kui.interpreter.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.kui.interpreter.domain.CaptionState
import com.kui.interpreter.domain.SpokenLanguage
import com.kui.interpreter.ui.theme.AmberGold
import com.kui.interpreter.ui.theme.GlassSurface
import com.kui.interpreter.ui.theme.SkyCyan
import com.kui.interpreter.ui.theme.TextPrimary
import com.kui.interpreter.ui.theme.TextSecondary

@Composable
fun LiveTranscriptCard(
    captions: CaptionState,
    isTranslatorSpeaking: Boolean,
    modifier: Modifier = Modifier,
) {
    if (captions.heardText.isBlank() && captions.translatedText.isBlank()) return

    val borderBrush = Brush.linearGradient(
        listOf(
            AmberGold.copy(alpha = 0.42f),
            Color.White.copy(alpha = 0.22f),
            SkyCyan.copy(alpha = 0.48f),
        ),
    )

    Surface(
        shape = RoundedCornerShape(20.dp),
        color = GlassSurface,
        border = BorderStroke(1.dp, borderBrush),
        shadowElevation = 16.dp,
        modifier = modifier.fillMaxWidth(),
    ) {
        Column(
            verticalArrangement = Arrangement.spacedBy(6.dp),
            modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
                modifier = Modifier.fillMaxWidth(),
            ) {
                val pairLabel = if (captions.sourceLang != null && captions.targetLang != null) {
                    "${captions.sourceLang.code.uppercase()} → ${captions.targetLang.code.uppercase()}"
                } else {
                    "ES ↔ EN"
                }
                Text(
                    text = pairLabel,
                    color = if (captions.targetLang == SpokenLanguage.ES) AmberGold else SkyCyan,
                    fontSize = 10.5.sp,
                    fontWeight = FontWeight.SemiBold,
                )
                if (isTranslatorSpeaking) {
                    Text(
                        text = "Hablando Kui",
                        color = SkyCyan,
                        fontSize = 10.5.sp,
                        fontWeight = FontWeight.Medium,
                    )
                }
            }

            if (captions.heardText.isNotBlank()) {
                Text(
                    text = captions.heardText,
                    color = TextSecondary,
                    fontSize = 12.5.sp,
                    lineHeight = 17.sp,
                )
            }

            if (captions.translatedText.isNotBlank()) {
                Text(
                    text = captions.translatedText,
                    color = TextPrimary,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.Medium,
                    lineHeight = 20.sp,
                )
            }
        }
    }
}
