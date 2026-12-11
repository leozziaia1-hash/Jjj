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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.DeleteForever
import androidx.compose.material.icons.rounded.Download
import androidx.compose.material.icons.rounded.Lock
import androidx.compose.material.icons.rounded.Send
import androidx.compose.material.icons.rounded.Shield
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.kui.interpreter.domain.BargeInSensitivity
import com.kui.interpreter.domain.PrivacySettings
import com.kui.interpreter.domain.RetentionOption
import com.kui.interpreter.domain.SessionUsageStats
import com.kui.interpreter.ui.theme.AmberGold
import com.kui.interpreter.ui.theme.EmeraldLive
import com.kui.interpreter.ui.theme.GlassSurface
import com.kui.interpreter.ui.theme.RoseAlert
import com.kui.interpreter.ui.theme.SkyCyan
import com.kui.interpreter.ui.theme.TextMuted
import com.kui.interpreter.ui.theme.TextPrimary
import com.kui.interpreter.ui.theme.TextSecondary
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PrivacyTrustSheet(
    open: Boolean,
    onDismiss: () -> Unit,
    privacySettings: PrivacySettings,
    encryptionActive: Boolean,
    sessionUsage: SessionUsageStats,
    keyPointsCount: Int,
    historyCount: Int,
    onUpdatePrivacy: ((PrivacySettings) -> PrivacySettings) -> Unit,
    onPurgeAllData: () -> Unit,
    onExport: (String) -> Unit,
    onTranslateQuickText: suspend (String) -> Result<Unit>,
) {
    if (!open) return

    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val scope = rememberCoroutineScope()
    var selectedTab by remember { mutableIntStateOf(0) }
    var confirmPurge by remember { mutableStateOf(false) }
    var quickText by remember { mutableStateOf("") }
    var quickSending by remember { mutableStateOf(false) }
    var quickFeedback by remember { mutableStateOf<String?>(null) }

    ModalBottomSheet(
        onDismissRequest = {
            confirmPurge = false
            onDismiss()
        },
        sheetState = sheetState,
        containerColor = GlassSurface,
        contentColor = TextPrimary,
    ) {
        Column(
            verticalArrangement = Arrangement.spacedBy(12.dp),
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 18.dp)
                .padding(bottom = 28.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Box(
                    contentAlignment = Alignment.Center,
                    modifier = Modifier
                        .size(36.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(SkyCyan.copy(alpha = 0.16f)),
                ) {
                    Icon(Icons.Rounded.Shield, contentDescription = null, tint = SkyCyan, modifier = Modifier.size(19.dp))
                }
                Column {
                    Text(
                        text = "Privacidad y Centro de Sesión",
                        color = TextPrimary,
                        fontSize = 16.sp,
                        fontWeight = FontWeight.Bold,
                    )
                    Text(
                        text = when {
                            privacySettings.ephemeralMode -> "Modo Efímero · Cero almacenamiento local"
                            encryptionActive -> "Keystore AES-256 · Retención ${privacySettings.retention.wireValue}"
                            else -> "Retención automática · ${privacySettings.retention.wireValue}"
                        },
                        color = TextSecondary,
                        fontSize = 11.5.sp,
                    )
                }
            }

            Row(
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(Color.White.copy(alpha = 0.04f))
                    .padding(4.dp),
            ) {
                listOf("Privacidad y Datos", "Exportar y Sesión").forEachIndexed { idx, label ->
                    val active = selectedTab == idx
                    Box(
                        contentAlignment = Alignment.Center,
                        modifier = Modifier
                            .weight(1f)
                            .clip(RoundedCornerShape(9.dp))
                            .background(if (active) Color.White.copy(alpha = 0.14f) else Color.Transparent)
                            .clickable { selectedTab = idx }
                            .padding(vertical = 8.dp),
                    ) {
                        Text(
                            text = label,
                            color = if (active) TextPrimary else TextSecondary,
                            fontSize = 12.sp,
                            fontWeight = if (active) FontWeight.SemiBold else FontWeight.Medium,
                        )
                    }
                }
            }

            if (selectedTab == 0) {
                Surface(
                    shape = RoundedCornerShape(12.dp),
                    color = EmeraldLive.copy(alpha = 0.10f),
                    border = BorderStroke(1.dp, EmeraldLive.copy(alpha = 0.25f)),
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        modifier = Modifier.padding(10.dp),
                    ) {
                        Icon(Icons.Rounded.CheckCircle, contentDescription = null, tint = EmeraldLive, modifier = Modifier.size(16.dp))
                        Text(
                            text = "Procesamiento en tiempo real con Google Gemini: tu voz y cámara se transmiten cifradas para interpretar y nunca se guardan en nuestros servidores.",
                            color = Color(0xFFD1FAE5),
                            fontSize = 11.5.sp,
                            lineHeight = 15.sp,
                        )
                    }
                }

                PrivacyToggleRow(
                    title = "Modo Efímero (cero guardado local)",
                    description = "No almacena actas, contexto ni historial en el dispositivo.",
                    checked = privacySettings.ephemeralMode,
                    onCheckedChange = { checked ->
                        onUpdatePrivacy { it.copy(ephemeralMode = checked) }
                    },
                )

                PrivacyToggleRow(
                    title = "Cifrado local AES-256 (Android Keystore)",
                    description = "Cifra los datos guardados con una clave protegida por hardware.",
                    checked = privacySettings.encryptAtRest && !privacySettings.ephemeralMode,
                    enabled = !privacySettings.ephemeralMode,
                    onCheckedChange = { checked ->
                        onUpdatePrivacy { it.copy(encryptAtRest = checked) }
                    },
                )

                PrivacyToggleRow(
                    title = "Enmascarar datos sensibles (PII)",
                    description = "Oculta emails, teléfonos, DNI, IBAN y tarjetas en actas y exportaciones.",
                    checked = privacySettings.redactSensitiveData,
                    onCheckedChange = { checked ->
                        onUpdatePrivacy { it.copy(redactSensitiveData = checked) }
                    },
                )

                PrivacyToggleRow(
                    title = "Voz interrumpible natural",
                    description = "Permite hablar mientras Kui traduce para corregir o tomar la palabra.",
                    checked = privacySettings.interruptibleVoice,
                    onCheckedChange = { checked ->
                        onUpdatePrivacy { it.copy(interruptibleVoice = checked) }
                    },
                )

                if (privacySettings.interruptibleVoice) {
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(text = "Sensibilidad de interrupción", color = TextSecondary, fontSize = 11.5.sp)
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxWidth()) {
                            BargeInSensitivity.entries.forEach { sens ->
                                val selected = privacySettings.bargeInSensitivity == sens
                                Surface(
                                    shape = RoundedCornerShape(9.dp),
                                    color = if (selected) SkyCyan.copy(alpha = 0.22f) else Color.White.copy(alpha = 0.04f),
                                    border = BorderStroke(1.dp, if (selected) SkyCyan.copy(alpha = 0.45f) else Color.White.copy(alpha = 0.08f)),
                                    modifier = Modifier
                                        .weight(1f)
                                        .clip(RoundedCornerShape(9.dp))
                                        .clickable {
                                            onUpdatePrivacy { it.copy(bargeInSensitivity = sens) }
                                        },
                                ) {
                                    Box(contentAlignment = Alignment.Center, modifier = Modifier.padding(vertical = 8.dp)) {
                                        Text(
                                            text = sens.label,
                                            color = if (selected) TextPrimary else TextSecondary,
                                            fontSize = 10.5.sp,
                                            fontWeight = FontWeight.Medium,
                                        )
                                    }
                                }
                            }
                        }
                    }
                }

                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(text = "Eliminación automática de datos locales", color = TextSecondary, fontSize = 11.5.sp)
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxWidth()) {
                        RetentionOption.entries.forEach { opt ->
                            val selected = privacySettings.retention == opt
                            Surface(
                                shape = RoundedCornerShape(9.dp),
                                color = if (selected) SkyCyan.copy(alpha = 0.22f) else Color.White.copy(alpha = 0.04f),
                                border = BorderStroke(1.dp, if (selected) SkyCyan.copy(alpha = 0.45f) else Color.White.copy(alpha = 0.08f)),
                                modifier = Modifier
                                    .weight(1f)
                                    .clip(RoundedCornerShape(9.dp))
                                    .clickable(enabled = !privacySettings.ephemeralMode) {
                                        onUpdatePrivacy { it.copy(retention = opt) }
                                    },
                            ) {
                                Box(contentAlignment = Alignment.Center, modifier = Modifier.padding(vertical = 8.dp)) {
                                    Text(
                                        text = opt.label,
                                        color = if (selected) TextPrimary else TextSecondary,
                                        fontSize = 11.5.sp,
                                        fontWeight = FontWeight.Medium,
                                    )
                                }
                            }
                        }
                    }
                }

                if (confirmPurge) {
                    Surface(
                        shape = RoundedCornerShape(12.dp),
                        color = RoseAlert.copy(alpha = 0.14f),
                        border = BorderStroke(1.dp, RoseAlert.copy(alpha = 0.4f)),
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(10.dp),
                        ) {
                            Text(
                                text = "¿Borrar actas, historial y claves ahora?",
                                color = TextPrimary,
                                fontSize = 12.sp,
                                modifier = Modifier.weight(1f),
                            )
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Text(
                                    text = "Cancelar",
                                    color = TextSecondary,
                                    fontSize = 12.sp,
                                    modifier = Modifier
                                        .clickable { confirmPurge = false }
                                        .padding(6.dp),
                                )
                                Surface(
                                    shape = RoundedCornerShape(8.dp),
                                    color = RoseAlert.copy(alpha = 0.35f),
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(8.dp))
                                        .clickable {
                                            onPurgeAllData()
                                            confirmPurge = false
                                        },
                                ) {
                                    Text(
                                        text = "Sí, borrar",
                                        color = Color.White,
                                        fontSize = 12.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                                    )
                                }
                            }
                        }
                    }
                } else {
                    Surface(
                        shape = RoundedCornerShape(12.dp),
                        color = RoseAlert.copy(alpha = 0.10f),
                        border = BorderStroke(1.dp, RoseAlert.copy(alpha = 0.30f)),
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(12.dp))
                            .clickable { confirmPurge = true },
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.Center,
                            modifier = Modifier.padding(vertical = 10.dp),
                        ) {
                            Icon(Icons.Rounded.DeleteForever, contentDescription = null, tint = RoseAlert, modifier = Modifier.size(16.dp))
                            Text(
                                text = " Eliminar todos mis datos locales",
                                color = RoseAlert,
                                fontSize = 12.5.sp,
                                fontWeight = FontWeight.Medium,
                            )
                        }
                    }
                }
            } else {
                Text(text = "Exportar acta bilingüe y transcripción", color = TextSecondary, fontSize = 12.sp)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    Surface(
                        shape = RoundedCornerShape(12.dp),
                        color = SkyCyan.copy(alpha = 0.14f),
                        border = BorderStroke(1.dp, SkyCyan.copy(alpha = 0.35f)),
                        modifier = Modifier
                            .weight(1f)
                            .clip(RoundedCornerShape(12.dp))
                            .clickable { onExport("markdown") },
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                            modifier = Modifier.padding(12.dp),
                        ) {
                            Column {
                                Text("Acta Markdown", color = TextPrimary, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold)
                                Text("Formato .md", color = TextSecondary, fontSize = 10.5.sp)
                            }
                            Icon(Icons.Rounded.Download, contentDescription = null, tint = SkyCyan, modifier = Modifier.size(16.dp))
                        }
                    }

                    Surface(
                        shape = RoundedCornerShape(12.dp),
                        color = AmberGold.copy(alpha = 0.14f),
                        border = BorderStroke(1.dp, AmberGold.copy(alpha = 0.35f)),
                        modifier = Modifier
                            .weight(1f)
                            .clip(RoundedCornerShape(12.dp))
                            .clickable { onExport("json") },
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                            modifier = Modifier.padding(12.dp),
                        ) {
                            Column {
                                Text("Archivo JSON", color = TextPrimary, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold)
                                Text("Datos .json", color = TextSecondary, fontSize = 10.5.sp)
                            }
                            Icon(Icons.Rounded.Download, contentDescription = null, tint = AmberGold, modifier = Modifier.size(16.dp))
                        }
                    }
                }

                Text(text = "Traducción rápida por texto (modo silencioso)", color = TextSecondary, fontSize = 12.sp)
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = quickText,
                        onValueChange = { if (it.length <= 600) quickText = it },
                        placeholder = { Text("Escribe en español o inglés…", fontSize = 12.sp, color = TextMuted) },
                        singleLine = true,
                        colors = OutlinedTextFieldDefaults.colors(
                            focusedBorderColor = SkyCyan,
                            unfocusedBorderColor = Color.White.copy(alpha = 0.14f),
                            focusedTextColor = TextPrimary,
                            unfocusedTextColor = TextPrimary,
                        ),
                        modifier = Modifier.weight(1f),
                    )
                    Surface(
                        shape = RoundedCornerShape(12.dp),
                        color = SkyCyan.copy(alpha = 0.20f),
                        border = BorderStroke(1.dp, SkyCyan.copy(alpha = 0.42f)),
                        modifier = Modifier
                            .size(48.dp)
                            .clip(RoundedCornerShape(12.dp))
                            .clickable(enabled = !quickSending && quickText.isNotBlank()) {
                                val textToSend = quickText
                                quickSending = true
                                quickFeedback = null
                                scope.launch {
                                    val res = onTranslateQuickText(textToSend)
                                    quickSending = false
                                    res.onSuccess {
                                        quickText = ""
                                        quickFeedback = "Traducido y añadido al historial."
                                    }.onFailure { err ->
                                        quickFeedback = err.message ?: "Error al traducir"
                                    }
                                }
                            },
                    ) {
                        Box(contentAlignment = Alignment.Center) {
                            Icon(Icons.Rounded.Send, contentDescription = "Traducir", tint = SkyCyan, modifier = Modifier.size(17.dp))
                        }
                    }
                }
                if (quickFeedback != null) {
                    Text(text = quickFeedback!!, color = SkyCyan, fontSize = 11.5.sp)
                }

                Text(text = "Capacidad y uso de sesión actual", color = TextSecondary, fontSize = 12.sp)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    StatBox(
                        title = "Duración de llamada",
                        value = "${formatDuration(sessionUsage.elapsedMs)} / ${formatDuration(sessionUsage.maxSessionDurationMs)}",
                        modifier = Modifier.weight(1f),
                    )
                    StatBox(
                        title = "Fotogramas visión",
                        value = "${sessionUsage.videoFramesUsed} / ${sessionUsage.maxVideoFrames}",
                        sub = if (sessionUsage.framesSaved > 0) "${sessionUsage.framesSaved} estáticos omitidos" else null,
                        modifier = Modifier.weight(1f),
                    )
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    StatBox(
                        title = "Registros en memoria",
                        value = "$historyCount frases · $keyPointsCount puntos",
                        modifier = Modifier.weight(1f),
                    )
                    StatBox(
                        title = "Protección local",
                        value = when {
                            privacySettings.ephemeralMode -> "Efímero"
                            encryptionActive -> "AES-256 Keystore"
                            else -> "Estándar"
                        },
                        icon = Icons.Rounded.Lock,
                        modifier = Modifier.weight(1f),
                    )
                }
            }
        }
    }
}

@Composable
private fun PrivacyToggleRow(
    title: String,
    description: String,
    checked: Boolean,
    enabled: Boolean = true,
    onCheckedChange: (Boolean) -> Unit,
) {
    Surface(
        shape = RoundedCornerShape(12.dp),
        color = Color.White.copy(alpha = 0.04f),
        border = BorderStroke(1.dp, Color.White.copy(alpha = 0.08f)),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp, vertical = 10.dp),
        ) {
            Column(modifier = Modifier.weight(1f).padding(end = 10.dp)) {
                Text(text = title, color = if (enabled) TextPrimary else TextMuted, fontSize = 12.5.sp, fontWeight = FontWeight.Medium)
                Text(text = description, color = TextSecondary, fontSize = 11.sp, lineHeight = 14.sp)
            }
            Switch(
                checked = checked,
                onCheckedChange = onCheckedChange,
                enabled = enabled,
                colors = SwitchDefaults.colors(
                    checkedThumbColor = Color.White,
                    checkedTrackColor = SkyCyan.copy(alpha = 0.55f),
                ),
            )
        }
    }
}

@Composable
private fun StatBox(
    title: String,
    value: String,
    modifier: Modifier = Modifier,
    sub: String? = null,
    icon: androidx.compose.ui.graphics.vector.ImageVector? = null,
) {
    Surface(
        shape = RoundedCornerShape(12.dp),
        color = Color.White.copy(alpha = 0.04f),
        border = BorderStroke(1.dp, Color.White.copy(alpha = 0.08f)),
        modifier = modifier,
    ) {
        Column(modifier = Modifier.padding(10.dp)) {
            Text(text = title, color = TextSecondary, fontSize = 10.5.sp)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                if (icon != null) {
                    Icon(imageVector = icon, contentDescription = null, tint = SkyCyan, modifier = Modifier.size(13.dp))
                }
                Text(text = value, color = TextPrimary, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
            }
            if (sub != null) {
                Text(text = sub, color = EmeraldLive, fontSize = 10.sp)
            }
        }
    }
}

private fun formatDuration(ms: Long): String {
    val totalSec = (ms / 1000L).coerceAtLeast(0L)
    val min = totalSec / 60L
    val sec = totalSec % 60L
    return "%02d:%02d".format(min, sec)
}
