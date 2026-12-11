package com.kui.interpreter.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Lock
import androidx.compose.material.icons.rounded.VerifiedUser
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import com.kui.interpreter.ui.theme.AmberGold
import com.kui.interpreter.ui.theme.GlassSurface
import com.kui.interpreter.ui.theme.SkyCyan
import com.kui.interpreter.ui.theme.TextPrimary
import com.kui.interpreter.ui.theme.TextSecondary

@Composable
fun PrivacyConsentDialog(
    open: Boolean,
    onAccept: (ephemeral: Boolean) -> Unit,
    onDismiss: () -> Unit,
) {
    if (!open) return

    val borderBrush = Brush.linearGradient(
        listOf(AmberGold.copy(alpha = 0.52f), Color.White.copy(alpha = 0.28f), SkyCyan.copy(alpha = 0.58f)),
    )

    Dialog(onDismissRequest = onDismiss) {
        Surface(
            shape = RoundedCornerShape(24.dp),
            color = GlassSurface,
            border = BorderStroke(1.25.dp, borderBrush),
            shadowElevation = 24.dp,
        ) {
            Column(
                verticalArrangement = Arrangement.spacedBy(12.dp),
                modifier = Modifier.padding(20.dp),
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                        modifier = Modifier.weight(1f),
                    ) {
                        Box(
                            contentAlignment = Alignment.Center,
                            modifier = Modifier
                                .size(38.dp)
                                .clip(RoundedCornerShape(12.dp))
                                .background(SkyCyan.copy(alpha = 0.16f)),
                        ) {
                            Icon(Icons.Rounded.VerifiedUser, contentDescription = null, tint = SkyCyan, modifier = Modifier.size(20.dp))
                        }
                        Column {
                            Text(
                                text = "Privacidad en tiempo real",
                                color = TextPrimary,
                                fontSize = 16.sp,
                                fontWeight = FontWeight.Bold,
                            )
                            Text(
                                text = "Control transparente antes de activar micrófono o cámara",
                                color = TextSecondary,
                                fontSize = 11.5.sp,
                            )
                        }
                    }
                    Icon(
                        imageVector = Icons.Rounded.Close,
                        contentDescription = "Cancelar",
                        tint = TextSecondary,
                        modifier = Modifier
                            .size(22.dp)
                            .clickable { onDismiss() },
                    )
                }

                Surface(
                    shape = RoundedCornerShape(14.dp),
                    color = Color.White.copy(alpha = 0.04f),
                    border = BorderStroke(1.dp, Color.White.copy(alpha = 0.08f)),
                ) {
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                        modifier = Modifier.padding(12.dp),
                    ) {
                        Icon(Icons.Rounded.Lock, contentDescription = null, tint = SkyCyan, modifier = Modifier.size(16.dp))
                        Text(
                            text = "Tu audio de voz, fotogramas de cámara y texto se transmiten cifrados en tiempo real a Google Gemini únicamente para interpretar; no se archivan grabaciones en servidor.",
                            color = TextPrimary,
                            fontSize = 12.5.sp,
                            lineHeight = 17.sp,
                        )
                    }
                }

                Surface(
                    shape = RoundedCornerShape(14.dp),
                    color = Color.White.copy(alpha = 0.04f),
                    border = BorderStroke(1.dp, Color.White.copy(alpha = 0.08f)),
                ) {
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                        modifier = Modifier.padding(12.dp),
                    ) {
                        Icon(Icons.Rounded.AutoAwesome, contentDescription = null, tint = AmberGold, modifier = Modifier.size(16.dp))
                        Text(
                            text = "Las actas e historial locales usan Android Keystore AES-256 y borrado automático (24 h), o puedes iniciar en modo efímero sin guardar nada.",
                            color = TextSecondary,
                            fontSize = 12.5.sp,
                            lineHeight = 17.sp,
                        )
                    }
                }

                Surface(
                    shape = RoundedCornerShape(12.dp),
                    color = Color.Transparent,
                    border = BorderStroke(1.dp, SkyCyan.copy(alpha = 0.50f)),
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(12.dp))
                        .background(
                            Brush.horizontalGradient(
                                listOf(SkyCyan.copy(alpha = 0.25f), AmberGold.copy(alpha = 0.18f)),
                            ),
                        )
                        .clickable { onAccept(false) },
                ) {
                    Box(contentAlignment = Alignment.Center, modifier = Modifier.padding(vertical = 12.dp)) {
                        Text(
                            text = "Aceptar y comenzar (Cifrado 24 h)",
                            color = Color.White,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.SemiBold,
                        )
                    }
                }

                Surface(
                    shape = RoundedCornerShape(12.dp),
                    color = Color.White.copy(alpha = 0.05f),
                    border = BorderStroke(1.dp, Color.White.copy(alpha = 0.12f)),
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(12.dp))
                        .clickable { onAccept(true) },
                ) {
                    Box(contentAlignment = Alignment.Center, modifier = Modifier.padding(vertical = 10.dp)) {
                        Text(
                            text = "Comenzar en Modo Efímero (sin guardar datos)",
                            color = TextPrimary,
                            fontSize = 12.5.sp,
                            fontWeight = FontWeight.Medium,
                        )
                    }
                }
            }
        }
    }
}
