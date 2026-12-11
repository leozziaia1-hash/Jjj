package com.kui.interpreter

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.ErrorOutline
import androidx.compose.material.icons.rounded.Info
import androidx.compose.material.icons.rounded.Shield
import androidx.compose.material.icons.rounded.Tune
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.kui.interpreter.domain.SessionStatus
import com.kui.interpreter.domain.SpokenLanguage
import com.kui.interpreter.ui.components.CameraVisionOverlayCard
import com.kui.interpreter.ui.components.KuiStage3DView
import com.kui.interpreter.ui.components.LiveTranscriptCard
import com.kui.interpreter.ui.components.MeetingWorkspaceSheet
import com.kui.interpreter.ui.components.ModeSelectorBar
import com.kui.interpreter.ui.components.PrivacyConsentDialog
import com.kui.interpreter.ui.components.PrivacyTrustSheet
import com.kui.interpreter.ui.components.TranslationDock
import com.kui.interpreter.ui.theme.AmberGold
import com.kui.interpreter.ui.theme.EmeraldLive
import com.kui.interpreter.ui.theme.GlassSurface
import com.kui.interpreter.ui.theme.RoseAlert
import com.kui.interpreter.ui.theme.SkyCyan
import com.kui.interpreter.ui.theme.TextPrimary
import com.kui.interpreter.ui.theme.TextSecondary
import com.kui.interpreter.ui.theme.KuiInterpreterTheme
import com.kui.interpreter.viewmodel.KuiTranslatorViewModel
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    private val viewModel: KuiTranslatorViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()

        setContent {
            KuiInterpreterTheme {
                KuiInterpreterScreen(viewModel = viewModel)
            }
        }
    }
}

@Composable
private fun KuiInterpreterScreen(viewModel: KuiTranslatorViewModel) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    val syncPermissions = {
        val mic = ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) ==
            PackageManager.PERMISSION_GRANTED
        val cam = ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) ==
            PackageManager.PERMISSION_GRANTED
        viewModel.updatePermissionFlags(hasMic = mic, hasCamera = cam)
    }

    val micLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { granted ->
        syncPermissions()
        if (granted) {
            viewModel.toggleSession()
        }
    }

    val cameraLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) {
        syncPermissions()
    }

    LaunchedEffect(Unit) {
        syncPermissions()
    }

    LaunchedEffect(state.mode, state.privacySettings.consentAcceptedAt) {
        if (state.mode.usesVision &&
            com.kui.interpreter.domain.PrivacyPolicy.hasValidConsent(state.privacySettings) &&
            !state.hasCameraPermission
        ) {
            cameraLauncher.launch(Manifest.permission.CAMERA)
        }
    }

    val isListening = state.status == SessionStatus.LISTENING
    val isConnecting = state.status == SessionStatus.CONNECTING

    val statusLabel = when {
        isConnecting && state.reconnectAttempt > 0 ->
            "Reconectando (${state.reconnectAttempt}/${KuiTranslatorViewModel.MAX_RECONNECT_ATTEMPTS})…"
        isConnecting -> "Conectando…"
        isListening && state.micMuted -> "En silencio"
        isListening && state.isTranslatorSpeaking -> "Traduciendo"
        isListening -> "Escuchando"
        else -> "Iniciar traducción"
    }

    val esActive = state.activeLang == SpokenLanguage.ES ||
        (state.isTranslatorSpeaking && state.speakingLang == SpokenLanguage.ES)
    val enActive = state.activeLang == SpokenLanguage.EN ||
        (state.isTranslatorSpeaking && state.speakingLang == SpokenLanguage.EN)

    val triggerExport: (String) -> Unit = { format ->
        scope.launch {
            val intent = viewModel.buildShareIntent(context, format)
            if (intent != null) {
                context.startActivity(Intent.createChooser(intent, "Exportar acta Kui"))
            }
        }
    }

    Box(modifier = Modifier.fillMaxSize()) {
        // 1. Full-bleed Native 3D GLB Avatar + 60fps Lateral Soundwaves
        KuiStage3DView(
            isActiveSession = isListening,
            isTranslatorSpeaking = state.isTranslatorSpeaking,
            activeLang = state.activeLang,
            speakingLang = state.speakingLang,
            inputEnergy = state.inputEnergy,
            outputEnergy = state.outputEnergy,
        )

        // 2. Main Safe-Area HUD Overlay
        Box(
            modifier = Modifier
                .fillMaxSize()
                .safeDrawingPadding()
                .padding(horizontal = 14.dp, vertical = 10.dp),
        ) {
            // Top Bar: Branding Left + Privacy Shield Right
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
                modifier = Modifier
                    .fillMaxWidth()
                    .align(Alignment.TopCenter),
            ) {
                Column {
                    Text(
                        text = "Intérprete IA - Kui",
                        color = TextPrimary,
                        fontSize = 18.sp,
                        fontWeight = FontWeight.Bold,
                    )
                    Text(
                        text = "Español · English",
                        color = TextSecondary,
                        fontSize = 11.sp,
                    )
                }

                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (state.mode.usesMeetingTools) {
                        Surface(
                            shape = RoundedCornerShape(12.dp),
                            color = GlassSurface,
                            border = BorderStroke(1.dp, SkyCyan.copy(alpha = 0.35f)),
                            modifier = Modifier
                                .clip(RoundedCornerShape(12.dp))
                                .clickable { viewModel.openMeetingSheet(true) },
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(5.dp),
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp),
                            ) {
                                Icon(Icons.Rounded.Tune, contentDescription = "Acta", tint = SkyCyan, modifier = Modifier.size(15.dp))
                                Text(
                                    text = "Acta (${state.keyPoints.size})",
                                    color = TextPrimary,
                                    fontSize = 11.5.sp,
                                    fontWeight = FontWeight.Medium,
                                )
                            }
                        }
                    }

                    Surface(
                        shape = RoundedCornerShape(12.dp),
                        color = Color.White.copy(alpha = 0.06f),
                        border = BorderStroke(1.dp, Color.White.copy(alpha = 0.14f)),
                        modifier = Modifier
                            .clip(RoundedCornerShape(12.dp))
                            .clickable { viewModel.openPrivacySheet(true) },
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp),
                        ) {
                            Icon(Icons.Rounded.Shield, contentDescription = "Privacidad", tint = TextPrimary, modifier = Modifier.size(15.dp))
                            Text(
                                text = if (state.privacySettings.ephemeralMode) "Efímero" else "Privacidad",
                                color = TextPrimary,
                                fontSize = 11.5.sp,
                                fontWeight = FontWeight.Medium,
                            )
                            Box(
                                modifier = Modifier
                                    .size(7.dp)
                                    .background(
                                        when {
                                            state.privacySettings.ephemeralMode -> EmeraldLive
                                            state.encryptionActive -> SkyCyan
                                            else -> AmberGold
                                        },
                                        CircleShape,
                                    ),
                            )
                        }
                    }
                }
            }

            // Mode Selector Pill below Top Bar
            ModeSelectorBar(
                selectedMode = state.mode,
                onSelectMode = { mode -> viewModel.setMode(mode) },
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .padding(top = 52.dp),
            )

            // Live CameraX Vision PiP Overlay (top-right when Vision or All mode is active)
            if (state.mode.usesVision) {
                CameraVisionOverlayCard(
                    hasCameraPermission = state.hasCameraPermission,
                    cameraActive = state.cameraActive,
                    cameraPaused = state.cameraPaused,
                    cameraError = state.cameraError,
                    framesSent = state.framesSent,
                    framesSaved = state.sessionUsage.framesSaved,
                    isLiveSession = isListening,
                    visionScanning = state.visionScanning,
                    onRequestCameraPermission = { cameraLauncher.launch(Manifest.permission.CAMERA) },
                    onBindPreview = { owner, pv -> viewModel.bindCameraPreview(owner, pv) },
                    onTogglePause = { viewModel.toggleCameraPause() },
                    onFlipCamera = { owner, pv -> viewModel.flipCamera(owner, pv) },
                    onScanVision = { viewModel.scanVisionManual() },
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(top = 106.dp),
                )
            }

            // Bottom HUD Stack: Channel labels -> Captions -> Notices -> Voice Dock
            Column(
                verticalArrangement = Arrangement.spacedBy(10.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                modifier = Modifier
                    .fillMaxWidth()
                    .align(Alignment.BottomCenter)
                    .padding(bottom = 8.dp),
            ) {
                // Lateral Channel Status Labels
                Row(
                    horizontalArrangement = Arrangement.SpaceBetween,
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 6.dp),
                ) {
                    Column(horizontalAlignment = Alignment.Start) {
                        Text(
                            text = "Español",
                            color = if (esActive) AmberGold else TextPrimary,
                            fontSize = 14.sp,
                            fontWeight = FontWeight.SemiBold,
                        )
                        Text(
                            text = when {
                                esActive && state.isTranslatorSpeaking && state.speakingLang == SpokenLanguage.ES -> "Traduciendo"
                                esActive -> "Hablando"
                                else -> "Canal izquierdo"
                            },
                            color = TextSecondary,
                            fontSize = 11.sp,
                        )
                    }

                    Column(horizontalAlignment = Alignment.End) {
                        Text(
                            text = "English",
                            color = if (enActive) SkyCyan else TextPrimary,
                            fontSize = 14.sp,
                            fontWeight = FontWeight.SemiBold,
                        )
                        Text(
                            text = when {
                                enActive && state.isTranslatorSpeaking && state.speakingLang == SpokenLanguage.EN -> "Translating"
                                enActive -> "Speaking"
                                else -> "Right channel"
                            },
                            color = TextSecondary,
                            fontSize = 11.sp,
                        )
                    }
                }

                LiveTranscriptCard(
                    captions = state.captions,
                    isTranslatorSpeaking = state.isTranslatorSpeaking,
                )

                val notice = state.warningMessage ?: state.storageNotice
                if (state.errorMessage == null && notice != null) {
                    Surface(
                        shape = RoundedCornerShape(14.dp),
                        color = Color(0xEB121622),
                        border = BorderStroke(1.dp, AmberGold.copy(alpha = 0.35f)),
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 12.dp, vertical = 9.dp),
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                modifier = Modifier.weight(1f),
                            ) {
                                Icon(Icons.Rounded.Info, contentDescription = null, tint = AmberGold, modifier = Modifier.size(16.dp))
                                Text(text = notice, color = Color(0xFFFEF3C7), fontSize = 12.sp)
                            }
                            Text(
                                text = "Ok",
                                color = AmberGold,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.SemiBold,
                                modifier = Modifier
                                    .clickable { viewModel.clearWarning() }
                                    .padding(horizontal = 8.dp, vertical = 4.dp),
                            )
                        }
                    }
                }

                if (state.errorMessage != null) {
                    Surface(
                        shape = RoundedCornerShape(14.dp),
                        color = Color(0xEB1A0F16),
                        border = BorderStroke(1.dp, RoseAlert.copy(alpha = 0.42f)),
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 12.dp, vertical = 10.dp),
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                modifier = Modifier.weight(1f),
                            ) {
                                Icon(Icons.Rounded.ErrorOutline, contentDescription = null, tint = RoseAlert, modifier = Modifier.size(16.dp))
                                Text(text = state.errorMessage!!, color = Color(0xFFFECDD3), fontSize = 12.sp)
                            }
                            Text(
                                text = "Cerrar",
                                color = RoseAlert,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.SemiBold,
                                modifier = Modifier
                                    .clickable { viewModel.clearError() }
                                    .padding(horizontal = 8.dp, vertical = 4.dp),
                            )
                        }
                    }
                }

                TranslationDock(
                    isListening = isListening,
                    isConnecting = isConnecting,
                    isTranslatorSpeaking = state.isTranslatorSpeaking,
                    micMuted = state.micMuted,
                    statusLabel = statusLabel,
                    onToggleSession = {
                        if (!com.kui.interpreter.domain.PrivacyPolicy.hasValidConsent(state.privacySettings)) {
                            viewModel.toggleSession()
                        } else if (!state.hasMicPermission) {
                            micLauncher.launch(Manifest.permission.RECORD_AUDIO)
                        } else {
                            viewModel.toggleSession()
                        }
                    },
                    onToggleMicMute = { viewModel.toggleMicMute() },
                )
            }
        }

        // 3. Modals & Sheets
        PrivacyConsentDialog(
            open = state.consentDialogOpen,
            onAccept = { ephemeral ->
                viewModel.acceptPrivacyConsent(ephemeral)
                if (!state.hasMicPermission && !state.mode.usesVision) {
                    micLauncher.launch(Manifest.permission.RECORD_AUDIO)
                }
            },
            onDismiss = { viewModel.dismissConsentDialog() },
        )

        PrivacyTrustSheet(
            open = state.privacySheetOpen,
            onDismiss = { viewModel.openPrivacySheet(false) },
            privacySettings = state.privacySettings,
            encryptionActive = state.encryptionActive,
            sessionUsage = state.sessionUsage,
            keyPointsCount = state.keyPoints.size,
            historyCount = state.history.size,
            onUpdatePrivacy = viewModel::updatePrivacySettings,
            onPurgeAllData = viewModel::purgeAllData,
            onExport = triggerExport,
            onTranslateQuickText = viewModel::translateQuickText,
        )

        MeetingWorkspaceSheet(
            open = state.meetingSheetOpen,
            onDismiss = { viewModel.openMeetingSheet(false) },
            contextConfig = state.contextConfig,
            contextSynced = state.contextSynced,
            isLiveSession = isListening,
            keyPoints = state.keyPoints,
            history = state.history,
            ephemeralMode = state.privacySettings.ephemeralMode,
            meetingSummary = state.meetingSummary,
            summaryLoading = state.summaryLoading,
            onUpdateTone = { tone -> viewModel.updateContextConfig { it.copy(tone = tone) } },
            onUpdateDomain = { domain -> viewModel.updateContextConfig { it.copy(domain = domain) } },
            onAddGlossaryTerm = { term ->
                viewModel.updateContextConfig { it.copy(glossary = it.glossary + term) }
            },
            onRemoveGlossaryTerm = { term ->
                viewModel.updateContextConfig { it.copy(glossary = it.glossary.filterNot { g -> g == term }) }
            },
            onAddManualKeyPoint = viewModel::addManualKeyPoint,
            onRemoveKeyPoint = viewModel::removeKeyPoint,
            onClearKeyPoints = viewModel::clearKeyPoints,
            onClearHistory = viewModel::clearHistory,
            onGenerateSummary = viewModel::generateMeetingSummary,
            onClearSummary = viewModel::clearMeetingSummary,
            onExport = triggerExport,
        )
    }
}
