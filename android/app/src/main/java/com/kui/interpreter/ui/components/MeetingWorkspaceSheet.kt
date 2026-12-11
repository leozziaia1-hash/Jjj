package com.kui.interpreter.ui.components

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Download
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.kui.interpreter.domain.DomainContext
import com.kui.interpreter.domain.InterpreterContextConfig
import com.kui.interpreter.domain.InterpreterModels
import com.kui.interpreter.domain.KeyPointCategory
import com.kui.interpreter.domain.KeyPointItem
import com.kui.interpreter.domain.MeetingSummaryData
import com.kui.interpreter.domain.ToneStyle
import com.kui.interpreter.domain.TranscriptHistoryItem
import com.kui.interpreter.ui.theme.AmberGold
import com.kui.interpreter.ui.theme.EmeraldLive
import com.kui.interpreter.ui.theme.GlassSurface
import com.kui.interpreter.ui.theme.RoseAlert
import com.kui.interpreter.ui.theme.SkyCyan
import com.kui.interpreter.ui.theme.TextMuted
import com.kui.interpreter.ui.theme.TextPrimary
import com.kui.interpreter.ui.theme.TextSecondary

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun MeetingWorkspaceSheet(
    open: Boolean,
    onDismiss: () -> Unit,
    contextConfig: InterpreterContextConfig,
    contextSynced: Boolean,
    isLiveSession: Boolean,
    keyPoints: List<KeyPointItem>,
    history: List<TranscriptHistoryItem>,
    ephemeralMode: Boolean,
    meetingSummary: MeetingSummaryData?,
    summaryLoading: Boolean,
    onUpdateTone: (ToneStyle) -> Unit,
    onUpdateDomain: (DomainContext) -> Unit,
    onAddGlossaryTerm: (String) -> Unit,
    onRemoveGlossaryTerm: (String) -> Unit,
    onAddManualKeyPoint: (KeyPointCategory, String) -> Unit,
    onRemoveKeyPoint: (String) -> Unit,
    onClearKeyPoints: () -> Unit,
    onClearHistory: () -> Unit,
    onGenerateSummary: () -> Unit,
    onClearSummary: () -> Unit,
    onExport: (String) -> Unit,
) {
    if (!open) return

    val context = LocalContext.current
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    var selectedTab by remember { mutableIntStateOf(0) }
    var termDraft by remember { mutableStateOf("") }
    var noteDraft by remember { mutableStateOf("") }
    var noteCategory by remember { mutableStateOf(KeyPointCategory.ACUERDO) }
    var copiedNotice by remember { mutableStateOf<String?>(null) }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = GlassSurface,
        contentColor = TextPrimary,
    ) {
        Column(
            verticalArrangement = Arrangement.spacedBy(12.dp),
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 18.dp)
                .padding(bottom = 26.dp),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
                modifier = Modifier.fillMaxWidth(),
            ) {
                Text(
                    text = "Reunión y Acta en Vivo",
                    color = TextPrimary,
                    fontSize = 17.sp,
                    fontWeight = FontWeight.Bold,
                )
                if (isLiveSession) {
                    Text(
                        text = if (contextSynced) "Sincronizado en vivo" else "En vivo",
                        color = if (contextSynced) SkyCyan else TextSecondary,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Medium,
                    )
                }
            }

            // Segmented Tabs
            Row(
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .background(Color.White.copy(alpha = 0.05f))
                    .padding(4.dp),
            ) {
                listOf(
                    "Contexto",
                    "Acta (${keyPoints.size})",
                    "Voz (${history.size})",
                ).forEachIndexed { idx, title ->
                    val active = selectedTab == idx
                    Box(
                        contentAlignment = Alignment.Center,
                        modifier = Modifier
                            .weight(1f)
                            .clip(RoundedCornerShape(10.dp))
                            .background(if (active) Color.White.copy(alpha = 0.14f) else Color.Transparent)
                            .clickable { selectedTab = idx }
                            .padding(vertical = 8.dp),
                    ) {
                        Text(
                            text = title,
                            color = if (active) TextPrimary else TextSecondary,
                            fontSize = 12.sp,
                            fontWeight = if (active) FontWeight.SemiBold else FontWeight.Medium,
                        )
                    }
                }
            }

            HorizontalDivider(color = Color.White.copy(alpha = 0.08f))

            when (selectedTab) {
                0 -> {
                    Text(text = "Tono del intérprete", color = TextSecondary, fontSize = 12.sp)
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxWidth()) {
                        ToneStyle.entries.forEach { tone ->
                            val selected = contextConfig.tone == tone
                            Surface(
                                shape = RoundedCornerShape(10.dp),
                                color = if (selected) SkyCyan.copy(alpha = 0.22f) else Color.White.copy(alpha = 0.04f),
                                border = BorderStroke(1.dp, if (selected) SkyCyan.copy(alpha = 0.45f) else Color.White.copy(alpha = 0.09f)),
                                modifier = Modifier
                                    .weight(1f)
                                    .clip(RoundedCornerShape(10.dp))
                                    .clickable { onUpdateTone(tone) },
                            ) {
                                Box(contentAlignment = Alignment.Center, modifier = Modifier.padding(vertical = 8.dp)) {
                                    Text(
                                        text = tone.label,
                                        color = if (selected) TextPrimary else TextSecondary,
                                        fontSize = 12.sp,
                                        fontWeight = FontWeight.Medium,
                                    )
                                }
                            }
                        }
                    }

                    Text(text = "Perfil de conversación", color = TextSecondary, fontSize = 12.sp)
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        DomainContext.entries.forEach { domain ->
                            val selected = contextConfig.domain == domain
                            Surface(
                                shape = RoundedCornerShape(10.dp),
                                color = if (selected) AmberGold.copy(alpha = 0.20f) else Color.White.copy(alpha = 0.04f),
                                border = BorderStroke(1.dp, if (selected) AmberGold.copy(alpha = 0.45f) else Color.White.copy(alpha = 0.09f)),
                                modifier = Modifier
                                    .clip(RoundedCornerShape(10.dp))
                                    .clickable { onUpdateDomain(domain) },
                            ) {
                                Text(
                                    text = domain.label,
                                    color = if (selected) TextPrimary else TextSecondary,
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.Medium,
                                    modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp),
                                )
                            }
                        }
                    }

                    Text(text = "Glosario propio protegido", color = TextSecondary, fontSize = 12.sp)
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedTextField(
                            value = termDraft,
                            onValueChange = { if (it.length <= 48) termDraft = it },
                            placeholder = { Text("Nombre, marca o término…", fontSize = 12.sp, color = TextMuted) },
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
                            color = SkyCyan.copy(alpha = 0.18f),
                            border = BorderStroke(1.dp, SkyCyan.copy(alpha = 0.4f)),
                            modifier = Modifier
                                .size(48.dp)
                                .clip(RoundedCornerShape(12.dp))
                                .clickable {
                                    if (termDraft.isNotBlank()) {
                                        onAddGlossaryTerm(termDraft.trim())
                                        termDraft = ""
                                    }
                                },
                        ) {
                            Box(contentAlignment = Alignment.Center) {
                                Icon(Icons.Rounded.Add, contentDescription = "Añadir término", tint = SkyCyan)
                            }
                        }
                    }

                    if (contextConfig.glossary.isNotEmpty()) {
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            contextConfig.glossary.forEach { term ->
                                Surface(
                                    shape = RoundedCornerShape(8.dp),
                                    color = Color.White.copy(alpha = 0.06f),
                                    border = BorderStroke(1.dp, Color.White.copy(alpha = 0.12f)),
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(8.dp))
                                        .clickable { onRemoveGlossaryTerm(term) },
                                ) {
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                                    ) {
                                        Text(text = term, color = TextPrimary, fontSize = 11.5.sp)
                                        Icon(Icons.Rounded.Close, contentDescription = "Quitar", tint = TextSecondary, modifier = Modifier.size(12.dp))
                                    }
                                }
                            }
                        }
                    }
                }

                1 -> {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(5.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                        KeyPointCategory.entries.forEach { cat ->
                            val selected = noteCategory == cat
                            Surface(
                                shape = RoundedCornerShape(8.dp),
                                color = if (selected) SkyCyan.copy(alpha = 0.24f) else Color.White.copy(alpha = 0.05f),
                                border = BorderStroke(1.dp, if (selected) SkyCyan.copy(alpha = 0.42f) else Color.Transparent),
                                modifier = Modifier
                                    .clip(RoundedCornerShape(8.dp))
                                    .clickable { noteCategory = cat },
                            ) {
                                Text(
                                    text = cat.label,
                                    color = if (selected) TextPrimary else TextSecondary,
                                    fontSize = 11.sp,
                                    modifier = Modifier.padding(horizontal = 9.dp, vertical = 4.dp),
                                )
                            }
                        }
                    }

                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedTextField(
                            value = noteDraft,
                            onValueChange = { if (it.length <= 140) noteDraft = it },
                            placeholder = { Text("Anotar punto manual…", fontSize = 12.sp, color = TextMuted) },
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
                            color = SkyCyan.copy(alpha = 0.18f),
                            border = BorderStroke(1.dp, SkyCyan.copy(alpha = 0.4f)),
                            modifier = Modifier
                                .size(48.dp)
                                .clip(RoundedCornerShape(12.dp))
                                .clickable {
                                    if (noteDraft.isNotBlank()) {
                                        onAddManualKeyPoint(noteCategory, noteDraft)
                                        noteDraft = ""
                                    }
                                },
                        ) {
                            Box(contentAlignment = Alignment.Center) {
                                Icon(Icons.Rounded.Add, contentDescription = "Añadir punto", tint = SkyCyan)
                            }
                        }
                    }

                    if (keyPoints.isEmpty()) {
                        Text(
                            text = "Los acuerdos, fechas, cifras y tareas clave mencionados durante la llamada aparecerán aquí automáticamente.",
                            color = TextSecondary,
                            fontSize = 12.sp,
                            modifier = Modifier.padding(vertical = 8.dp),
                        )
                    } else {
                        LazyColumn(
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                            modifier = Modifier.heightIn(max = 220.dp),
                        ) {
                            items(keyPoints, key = { it.id }) { kp ->
                                Column(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clip(RoundedCornerShape(12.dp))
                                        .background(Color.White.copy(alpha = 0.04f))
                                        .padding(10.dp),
                                ) {
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                        modifier = Modifier.fillMaxWidth(),
                                    ) {
                                        Text(
                                            text = "${kp.category.label} · ${kp.timestamp}",
                                            color = SkyCyan,
                                            fontSize = 11.sp,
                                            fontWeight = FontWeight.SemiBold,
                                        )
                                        Icon(
                                            imageVector = Icons.Rounded.Close,
                                            contentDescription = "Eliminar punto",
                                            tint = TextMuted,
                                            modifier = Modifier
                                                .size(16.dp)
                                                .clickable { onRemoveKeyPoint(kp.id) },
                                        )
                                    }
                                    Spacer(Modifier.height(3.dp))
                                    Text(text = kp.esText, color = TextPrimary, fontSize = 12.5.sp, fontWeight = FontWeight.Medium)
                                    if (kp.enText.isNotBlank() && kp.enText != kp.esText) {
                                        Text(text = kp.enText, color = TextSecondary, fontSize = 11.5.sp)
                                    }
                                }
                            }
                        }

                        if (meetingSummary != null) {
                            Surface(
                                shape = RoundedCornerShape(12.dp),
                                color = AmberGold.copy(alpha = 0.10f),
                                border = BorderStroke(1.dp, AmberGold.copy(alpha = 0.35f)),
                            ) {
                                Column(verticalArrangement = Arrangement.spacedBy(4.dp), modifier = Modifier.padding(10.dp)) {
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                        modifier = Modifier.fillMaxWidth(),
                                    ) {
                                        Text(
                                            text = "RESUMEN EJECUTIVO",
                                            color = AmberGold,
                                            fontSize = 10.5.sp,
                                            fontWeight = FontWeight.Bold,
                                        )
                                        Icon(
                                            Icons.Rounded.Close,
                                            contentDescription = "Cerrar resumen",
                                            tint = TextSecondary,
                                            modifier = Modifier
                                                .size(16.dp)
                                                .clickable { onClearSummary() },
                                        )
                                    }
                                    Text(text = meetingSummary.esSummary, color = TextPrimary, fontSize = 12.sp)
                                    Text(text = meetingSummary.enSummary, color = TextSecondary, fontSize = 11.5.sp)
                                }
                            }
                        }

                        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            ActionChipButton(
                                label = "Copiar",
                                icon = Icons.Rounded.ContentCopy,
                                tint = SkyCyan,
                                onClick = {
                                    val summary = InterpreterModels.formatKeyPointsSummary(keyPoints)
                                    copyToClipboard(context, "Acta Kui", summary)
                                    copiedNotice = "Acta copiada al portapapeles."
                                },
                            )
                            ActionChipButton(
                                label = if (summaryLoading) "Resumiendo…" else "Resumen",
                                icon = Icons.Rounded.AutoAwesome,
                                tint = AmberGold,
                                enabled = !summaryLoading,
                                loading = summaryLoading,
                                onClick = onGenerateSummary,
                            )
                            ActionChipButton(label = ".md", icon = Icons.Rounded.Download, tint = TextPrimary) {
                                onExport("markdown")
                            }
                            ActionChipButton(label = ".json", icon = Icons.Rounded.Download, tint = TextPrimary) {
                                onExport("json")
                            }
                            ActionChipButton(label = "Limpiar", icon = Icons.Rounded.DeleteOutline, tint = RoseAlert) {
                                onClearKeyPoints()
                            }
                        }
                    }
                }

                else -> {
                    if (history.isEmpty()) {
                        Text(
                            text = "Aquí aparecerán tus frases traducidas recientes para revisarlas o exportarlas.",
                            color = TextSecondary,
                            fontSize = 12.sp,
                            modifier = Modifier.padding(vertical = 10.dp),
                        )
                    } else {
                        LazyColumn(
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                            modifier = Modifier.heightIn(max = 250.dp),
                        ) {
                            items(history.asReversed(), key = { it.id }) { item ->
                                Column(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clip(RoundedCornerShape(12.dp))
                                        .background(Color.White.copy(alpha = 0.04f))
                                        .padding(10.dp),
                                ) {
                                    val pair = if (!item.sourceLang.isNullOrBlank() && !item.targetLang.isNullOrBlank()) {
                                        " · ${item.sourceLang.uppercase()} → ${item.targetLang.uppercase()}"
                                    } else ""
                                    Text(text = "${item.timestamp}$pair", color = TextSecondary, fontSize = 10.5.sp)
                                    if (item.heardText.isNotBlank()) {
                                        Text(text = item.heardText, color = TextSecondary, fontSize = 11.5.sp)
                                    }
                                    if (item.translatedText.isNotBlank()) {
                                        Text(text = item.translatedText, color = TextPrimary, fontSize = 12.5.sp, fontWeight = FontWeight.Medium)
                                    }
                                }
                            }
                        }

                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                ActionChipButton(label = "Copiar", icon = Icons.Rounded.ContentCopy, tint = SkyCyan) {
                                    val txt = history.joinToString("\n\n") { "[${it.timestamp}] ${it.heardText}\n-> ${it.translatedText}" }
                                    copyToClipboard(context, "Historial Kui", txt)
                                    copiedNotice = "Historial copiado."
                                }
                                ActionChipButton(label = ".md", icon = Icons.Rounded.Download, tint = TextPrimary) {
                                    onExport("markdown")
                                }
                            }
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                if (ephemeralMode) {
                                    Text(text = "Efímero", color = EmeraldLive, fontSize = 11.sp)
                                }
                                ActionChipButton(label = "Limpiar", icon = Icons.Rounded.DeleteOutline, tint = RoseAlert) {
                                    onClearHistory()
                                }
                            }
                        }
                    }
                }
            }

            if (copiedNotice != null) {
                Text(text = copiedNotice!!, color = EmeraldLive, fontSize = 11.5.sp)
            }
        }
    }
}

@Composable
private fun ActionChipButton(
    label: String,
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    tint: Color,
    enabled: Boolean = true,
    loading: Boolean = false,
    onClick: () -> Unit,
) {
    Surface(
        shape = RoundedCornerShape(10.dp),
        color = tint.copy(alpha = 0.14f),
        border = BorderStroke(1.dp, tint.copy(alpha = 0.32f)),
        modifier = Modifier
            .clip(RoundedCornerShape(10.dp))
            .clickable(enabled = enabled) { onClick() },
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp),
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp),
        ) {
            if (loading) {
                CircularProgressIndicator(color = tint, strokeWidth = 1.5.dp, modifier = Modifier.size(13.dp))
            } else {
                Icon(imageVector = icon, contentDescription = label, tint = tint, modifier = Modifier.size(14.dp))
            }
            Text(text = label, color = TextPrimary, fontSize = 11.5.sp, fontWeight = FontWeight.Medium)
        }
    }
}

private fun copyToClipboard(context: Context, label: String, text: String) {
    val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return
    cm.setPrimaryClip(ClipData.newPlainText(label, text))
}
