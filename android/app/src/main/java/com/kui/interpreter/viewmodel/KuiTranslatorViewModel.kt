package com.kui.interpreter.viewmodel

import android.app.Application
import android.content.Context
import android.content.Intent
import androidx.camera.view.PreviewView
import androidx.core.content.FileProvider
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.viewModelScope
import com.kui.interpreter.audio.FullDuplexAudioEngine
import com.kui.interpreter.data.EncryptedSessionStore
import com.kui.interpreter.domain.CaptionState
import com.kui.interpreter.domain.InterpreterContextConfig
import com.kui.interpreter.domain.InterpreterMode
import com.kui.interpreter.domain.InterpreterModels
import com.kui.interpreter.domain.KeyPointCategory
import com.kui.interpreter.domain.KeyPointItem
import com.kui.interpreter.domain.LanguageDetector
import com.kui.interpreter.domain.MeetingSummaryData
import com.kui.interpreter.domain.PrivacyExportMeta
import com.kui.interpreter.domain.PrivacyPolicy
import com.kui.interpreter.domain.PrivacySettings
import com.kui.interpreter.domain.SessionExportPayload
import com.kui.interpreter.domain.SessionStatus
import com.kui.interpreter.domain.SessionUsageStats
import com.kui.interpreter.domain.SpokenLanguage
import com.kui.interpreter.domain.TranscriptHistoryItem
import com.kui.interpreter.network.KuiBackendClient
import com.kui.interpreter.network.LiveServerEvent
import com.kui.interpreter.network.LiveSocketHandle
import com.kui.interpreter.vision.CameraVisionAnalyzer
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

data class KuiUiState(
    val mode: InterpreterMode = InterpreterMode.VOICE,
    val status: SessionStatus = SessionStatus.IDLE,
    val micMuted: Boolean = false,
    val isTranslatorSpeaking: Boolean = false,
    val activeLang: SpokenLanguage? = null,
    val speakingLang: SpokenLanguage? = null,
    val inputEnergy: Float = 0f,
    val outputEnergy: Float = 0f,
    val captions: CaptionState = CaptionState(),
    val contextConfig: InterpreterContextConfig = InterpreterContextConfig(),
    val contextSynced: Boolean = false,
    val keyPoints: List<KeyPointItem> = emptyList(),
    val history: List<TranscriptHistoryItem> = emptyList(),
    val meetingSummary: MeetingSummaryData? = null,
    val summaryLoading: Boolean = false,
    val privacySettings: PrivacySettings = PrivacySettings(),
    val encryptionActive: Boolean = false,
    val consentDialogOpen: Boolean = false,
    val privacySheetOpen: Boolean = false,
    val meetingSheetOpen: Boolean = false,
    val cameraActive: Boolean = false,
    val cameraPaused: Boolean = false,
    val cameraError: String? = null,
    val visionScanning: Boolean = false,
    val framesSent: Int = 0,
    val reconnectAttempt: Int = 0,
    val sessionUsage: SessionUsageStats = SessionUsageStats(),
    val errorMessage: String? = null,
    val warningMessage: String? = null,
    val storageNotice: String? = null,
    val hasMicPermission: Boolean = false,
    val hasCameraPermission: Boolean = false,
)

class KuiTranslatorViewModel(application: Application) : AndroidViewModel(application) {
    private val store = EncryptedSessionStore(application)
    private val backend = KuiBackendClient()

    private val _uiState = MutableStateFlow(KuiUiState())
    val uiState: StateFlow<KuiUiState> = _uiState.asStateFlow()

    private var liveSocket: LiveSocketHandle? = null
    private var reconnectJob: Job? = null
    private var retentionTimerJob: Job? = null
    private var elapsedTickerJob: Job? = null

    private var pendingModeAfterConsent: InterpreterMode? = null
    private var pendingStartAfterConsent = false
    private var manualDisconnect = false
    private var reconnectAttemptCount = 0
    private var sessionConnectedAtMs = 0L

    private var currentTurnInputText = ""
    private var currentTurnOutputText = ""
    private var currentTurnSourceLang: SpokenLanguage? = null
    private var currentTurnTargetLang: SpokenLanguage? = null

    private val audioEngine = FullDuplexAudioEngine(
        scope = viewModelScope,
        onMicChunkBase64 = { base64, _ ->
            liveSocket?.sendAudioPcmBase64(base64)
        },
        onInputEnergy = { energy ->
            _uiState.update { it.copy(inputEnergy = energy) }
        },
        onOutputEnergy = { energy ->
            _uiState.update { it.copy(outputEnergy = energy) }
        },
        onSpeakingStateChanged = { speaking ->
            cameraAnalyzer.isTranslatorSpeaking = speaking
            _uiState.update {
                it.copy(
                    isTranslatorSpeaking = speaking,
                    speakingLang = if (speaking) it.speakingLang else null,
                )
            }
        },
        onBargeInTriggered = {
            currentTurnOutputText = ""
        },
    )

    val cameraAnalyzer = CameraVisionAnalyzer(
        context = application,
        onFrameForStream = { base64 ->
            if (liveSocket?.sendVideoFrameBase64(base64) == true) {
                _uiState.update { it.copy(framesSent = it.framesSent + 1) }
            }
        },
        onAutoScanFrame = { base64 ->
            if (liveSocket?.sendVisionScan("autoScan", base64) == true) {
                _uiState.update { it.copy(visionScanning = true) }
            }
        },
        onFrameSkippedByBudget = {
            _uiState.update {
                it.copy(
                    sessionUsage = it.sessionUsage.copy(
                        framesSaved = it.sessionUsage.framesSaved + 1,
                    ),
                )
            }
        },
        onError = { err ->
            _uiState.update { it.copy(cameraError = err, cameraActive = false) }
        },
    )

    init {
        val loadedPrivacy = store.loadPrivacySettings()
        val loadedSession = store.loadSessionSnapshot(loadedPrivacy)

        audioEngine.setInterruptibleVoice(loadedPrivacy.interruptibleVoice)
        audioEngine.bargeInSensitivity = loadedPrivacy.bargeInSensitivity

        _uiState.update {
            it.copy(
                privacySettings = loadedPrivacy,
                encryptionActive = store.encryptionActive,
                contextConfig = loadedSession.snapshot?.contextConfig ?: InterpreterContextConfig(),
                keyPoints = loadedSession.snapshot?.keyPoints ?: emptyList(),
                history = loadedSession.snapshot?.history ?: emptyList(),
                storageNotice = if (loadedSession.expiredAndPurged) {
                    "Los datos locales caducados fueron eliminados automáticamente."
                } else null,
            )
        }

        if (loadedSession.snapshot != null) {
            scheduleRetentionExpiry(loadedSession.snapshot.expiresAtMs)
        }
    }

    fun updatePermissionFlags(hasMic: Boolean, hasCamera: Boolean) {
        _uiState.update {
            it.copy(hasMicPermission = hasMic, hasCameraPermission = hasCamera)
        }
    }

    fun setMode(newMode: InterpreterMode) {
        val current = _uiState.value
        if (current.mode == newMode) return

        // Enforce privacy consent BEFORE camera activation in vision modes
        if (newMode.usesVision && !PrivacyPolicy.hasValidConsent(current.privacySettings)) {
            pendingModeAfterConsent = newMode
            _uiState.update { it.copy(consentDialogOpen = true) }
            return
        }

        applyModeChange(newMode)
    }

    private fun applyModeChange(newMode: InterpreterMode) {
        val wasListening = _uiState.value.status != SessionStatus.IDLE
        _uiState.update {
            it.copy(
                mode = newMode,
                cameraPaused = if (!newMode.usesVision) false else it.cameraPaused,
                cameraError = if (!newMode.usesVision) null else it.cameraError,
            )
        }
        if (!newMode.usesVision) {
            cameraAnalyzer.stopCamera()
            _uiState.update { it.copy(cameraActive = false) }
        }
        if (wasListening) {
            stopSession(isManual = true)
            startSession()
        }
    }

    fun bindCameraPreview(lifecycleOwner: LifecycleOwner, previewView: PreviewView) {
        val state = _uiState.value
        if (!state.mode.usesVision || !state.hasCameraPermission) return
        if (!PrivacyPolicy.hasValidConsent(state.privacySettings)) return

        cameraAnalyzer.startCamera(lifecycleOwner, previewView) {
            _uiState.update {
                it.copy(cameraActive = true, cameraPaused = false, cameraError = null)
            }
        }
    }

    fun toggleCameraPause() {
        val nextPaused = !_uiState.value.cameraPaused
        cameraAnalyzer.isPaused = nextPaused
        _uiState.update { it.copy(cameraPaused = nextPaused) }
    }

    fun flipCamera(lifecycleOwner: LifecycleOwner, previewView: PreviewView) {
        cameraAnalyzer.flipCamera(lifecycleOwner, previewView)
    }

    fun scanVisionManual() {
        if (_uiState.value.status != SessionStatus.LISTENING) return
        val frame = cameraAnalyzer.captureLatestFrameBase64()
        if (liveSocket?.sendVisionScan("scanVision", frame) == true) {
            _uiState.update { it.copy(visionScanning = true) }
        }
    }

    fun toggleSession() {
        val state = _uiState.value
        if (state.status == SessionStatus.IDLE) {
            if (!PrivacyPolicy.hasValidConsent(state.privacySettings)) {
                pendingStartAfterConsent = true
                _uiState.update { it.copy(consentDialogOpen = true) }
                return
            }
            startSession()
        } else {
            stopSession(isManual = true)
        }
    }

    fun acceptPrivacyConsent(ephemeral: Boolean) {
        val updated = _uiState.value.privacySettings.copy(
            ephemeralMode = ephemeral,
            consentAcceptedAt = System.currentTimeMillis(),
            consentVersion = PrivacyPolicy.CURRENT_CONSENT_VERSION,
        )
        store.savePrivacySettings(updated)
        if (ephemeral) {
            store.clearSessionSnapshotOnly()
            retentionTimerJob?.cancel()
        }
        _uiState.update {
            it.copy(
                privacySettings = updated,
                consentDialogOpen = false,
                storageNotice = if (ephemeral) {
                    "Modo Efímero activo: sin guardado local."
                } else {
                    "Consentimiento guardado · Cifrado AES-256 activo."
                },
            )
        }

        val targetMode = pendingModeAfterConsent
        val shouldStart = pendingStartAfterConsent
        pendingModeAfterConsent = null
        pendingStartAfterConsent = false

        if (targetMode != null) {
            applyModeChange(targetMode)
        } else if (shouldStart) {
            startSession()
        }
    }

    fun dismissConsentDialog() {
        pendingModeAfterConsent = null
        pendingStartAfterConsent = false
        _uiState.update { it.copy(consentDialogOpen = false) }
    }

    fun openPrivacySheet(open: Boolean) {
        _uiState.update { it.copy(privacySheetOpen = open) }
    }

    fun openMeetingSheet(open: Boolean) {
        _uiState.update { it.copy(meetingSheetOpen = open) }
    }

    fun updatePrivacySettings(patch: (PrivacySettings) -> PrivacySettings) {
        val updated = patch(_uiState.value.privacySettings)
        store.savePrivacySettings(updated)
        audioEngine.setInterruptibleVoice(updated.interruptibleVoice)
        audioEngine.bargeInSensitivity = updated.bargeInSensitivity

        _uiState.update { it.copy(privacySettings = updated) }
        if (updated.ephemeralMode) {
            store.clearSessionSnapshotOnly()
            retentionTimerJob?.cancel()
        } else {
            persistCurrentSession()
        }
    }

    fun toggleMicMute() {
        val nextMuted = !_uiState.value.micMuted
        audioEngine.setMicMuted(nextMuted)
        _uiState.update { it.copy(micMuted = nextMuted) }
    }

    fun updateContextConfig(patch: (InterpreterContextConfig) -> InterpreterContextConfig) {
        val next = InterpreterModels.sanitizeContextConfig(patch(_uiState.value.contextConfig))
        _uiState.update { it.copy(contextConfig = next, contextSynced = false) }
        persistCurrentSession()
        if (_uiState.value.status == SessionStatus.LISTENING) {
            liveSocket?.sendContextUpdate(next)
        }
    }

    fun addManualKeyPoint(category: KeyPointCategory, rawText: String) {
        val clean = rawText.trim()
        if (clean.isEmpty()) return
        val item = KeyPointItem(
            id = "manual-${System.currentTimeMillis()}",
            category = category,
            esText = clean,
            enText = clean,
            timestamp = nowHHmm(),
        )
        _uiState.update {
            it.copy(keyPoints = InterpreterModels.dedupeOrAppendKeyPoint(it.keyPoints, item))
        }
        persistCurrentSession()
    }

    fun removeKeyPoint(id: String) {
        _uiState.update {
            it.copy(keyPoints = InterpreterModels.removeKeyPointById(it.keyPoints, id))
        }
        persistCurrentSession()
    }

    fun clearKeyPoints() {
        _uiState.update { it.copy(keyPoints = emptyList(), meetingSummary = null) }
        persistCurrentSession()
    }

    fun clearHistory() {
        _uiState.update { it.copy(history = emptyList()) }
        persistCurrentSession()
    }

    fun clearMeetingSummary() {
        _uiState.update { it.copy(meetingSummary = null) }
    }

    fun generateMeetingSummary() {
        val state = _uiState.value
        if (state.summaryLoading) return
        if (state.keyPoints.isEmpty() && state.history.isEmpty()) return

        _uiState.update { it.copy(summaryLoading = true) }
        viewModelScope.launch {
            runCatching {
                backend.generateMeetingSummary(
                    domain = state.contextConfig.domain.wireValue,
                    keyPoints = state.keyPoints,
                    history = state.history,
                )
            }.onSuccess { summary ->
                _uiState.update { it.copy(meetingSummary = summary, summaryLoading = false) }
            }.onFailure { err ->
                _uiState.update {
                    it.copy(
                        summaryLoading = false,
                        warningMessage = err.message ?: "No se pudo generar el resumen.",
                    )
                }
            }
        }
    }

    suspend fun translateQuickText(text: String): Result<Unit> {
        val clean = text.trim()
        if (clean.isEmpty()) return Result.failure(IllegalArgumentException("Texto vacío"))
        return runCatching {
            val res = backend.translateQuickText(clean)
            if (res.translatedText.isNotBlank()) {
                val src = SpokenLanguage.fromCode(res.sourceLang)
                val tgt = SpokenLanguage.fromCode(res.targetLang)
                val item = TranscriptHistoryItem(
                    id = "quick-${System.currentTimeMillis()}",
                    heardText = res.sourceText.ifBlank { clean },
                    translatedText = res.translatedText,
                    sourceLang = src?.code,
                    targetLang = tgt?.code,
                    timestamp = nowHHmm(),
                )
                _uiState.update {
                    it.copy(
                        captions = CaptionState(
                            heardText = item.heardText,
                            translatedText = item.translatedText,
                            sourceLang = src,
                            targetLang = tgt,
                        ),
                        history = (it.history + item).takeLast(60),
                    )
                }
                persistCurrentSession()
            }
        }
    }

    fun purgeAllData() {
        stopSession(isManual = true)
        retentionTimerJob?.cancel()
        store.purgeAllData()
        backend.resetSessionAuth()
        _uiState.update {
            it.copy(
                keyPoints = emptyList(),
                history = emptyList(),
                meetingSummary = null,
                captions = CaptionState(),
                contextConfig = InterpreterContextConfig(),
                privacySettings = PrivacySettings(),
                storageNotice = "Todos los datos locales y claves cifradas han sido eliminados.",
            )
        }
    }

    suspend fun buildShareIntent(context: Context, format: String): Intent? = withContext(Dispatchers.IO) {
        val state = _uiState.value
        val payload = SessionExportPayload(
            mode = state.mode,
            contextConfig = state.contextConfig,
            keyPoints = state.keyPoints,
            history = state.history,
            privacy = PrivacyExportMeta(
                ephemeralMode = state.privacySettings.ephemeralMode,
                retention = state.privacySettings.retention.wireValue,
                encryptAtRest = state.privacySettings.encryptAtRest,
                redactSensitiveData = state.privacySettings.redactSensitiveData,
            ),
        )
        val ext = if (format == "json") "json" else "md"
        val mime = if (format == "json") "application/json" else "text/markdown"
        val content = if (format == "json") {
            PrivacyPolicy.buildSessionJsonExport(payload)
        } else {
            PrivacyPolicy.buildSessionMarkdownExport(payload)
        }

        val dir = File(context.cacheDir, "exports").apply { mkdirs() }
        val file = File(dir, "kui-acta-${System.currentTimeMillis()}.$ext")
        file.writeText(content)

        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
        Intent(Intent.ACTION_SEND).apply {
            type = mime
            putExtra(Intent.EXTRA_STREAM, uri)
            putExtra(Intent.EXTRA_SUBJECT, "Acta y Transcripción — Intérprete IA Kui")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
    }

    fun clearError() {
        _uiState.update { it.copy(errorMessage = null) }
    }

    fun clearWarning() {
        _uiState.update { it.copy(warningMessage = null, storageNotice = null) }
    }

    private fun startSession() {
        val state = _uiState.value
        if (!state.hasMicPermission) {
            _uiState.update {
                it.copy(errorMessage = "Activa el permiso de micrófono para iniciar la traducción en vivo.")
            }
            return
        }

        manualDisconnect = false
        reconnectAttemptCount = 0
        reconnectJob?.cancel()
        currentTurnInputText = ""
        currentTurnOutputText = ""
        currentTurnSourceLang = null
        currentTurnTargetLang = null

        _uiState.update {
            it.copy(
                status = SessionStatus.CONNECTING,
                errorMessage = null,
                reconnectAttempt = 0,
                framesSent = 0,
            )
        }

        val audioStart = audioEngine.start()
        if (audioStart.isFailure) {
            _uiState.update {
                it.copy(
                    status = SessionStatus.IDLE,
                    errorMessage = audioStart.exceptionOrNull()?.message
                        ?: "No se pudo abrir el audio del dispositivo.",
                )
            }
            return
        }

        connectLiveSocket(isRollover = false)
    }

    private fun connectLiveSocket(isRollover: Boolean) {
        val state = _uiState.value
        viewModelScope.launch {
            try {
                val tokenResp = backend.ensureSessionToken(forceRefresh = isRollover)
                if (manualDisconnect) return@launch

                liveSocket?.close(1000, "Replacing connection")
                liveSocket = backend.openLiveSocket(
                    token = tokenResp.token,
                    mode = state.mode,
                    contextConfig = state.contextConfig,
                    onEvent = ::handleLiveServerEvent,
                )
            } catch (t: Throwable) {
                if (manualDisconnect) return@launch
                scheduleReconnectOrFail(t.message ?: "No se pudo conectar con el servidor Kui.")
            }
        }
    }

    private fun handleLiveServerEvent(event: LiveServerEvent) {
        when (event) {
            is LiveServerEvent.Ready -> {
                reconnectAttemptCount = 0
                sessionConnectedAtMs = System.currentTimeMillis()
                cameraAnalyzer.isLiveSessionActive = true
                startElapsedTicker()
                _uiState.update {
                    it.copy(
                        status = SessionStatus.LISTENING,
                        reconnectAttempt = 0,
                        errorMessage = null,
                        sessionUsage = it.sessionUsage.copy(
                            maxSessionDurationMs = event.maxSessionDurationMs,
                            maxVideoFrames = event.maxVideoFramesPerSession,
                        ),
                    )
                }
            }

            is LiveServerEvent.InputTranscript -> {
                currentTurnInputText = event.fullText.ifBlank { currentTurnInputText + event.delta }
                val lang = event.detectedLang
                    ?: LanguageDetector.detectSpokenLanguage(currentTurnInputText, currentTurnSourceLang)
                currentTurnSourceLang = lang
                _uiState.update {
                    it.copy(
                        activeLang = lang,
                        captions = it.captions.copy(
                            heardText = currentTurnInputText,
                            sourceLang = lang,
                        ),
                    )
                }
            }

            is LiveServerEvent.OutputTranscript -> {
                currentTurnOutputText += event.delta
                val targetLang = event.targetLang
                    ?: LanguageDetector.detectSpokenLanguage(currentTurnOutputText)
                val sourceLang = event.sourceLang ?: targetLang?.opposite() ?: currentTurnSourceLang
                currentTurnSourceLang = sourceLang
                currentTurnTargetLang = targetLang
                if (event.isVisionOutput) {
                    cameraAnalyzer.lastModelOutputAtMs = System.currentTimeMillis()
                }
                _uiState.update {
                    it.copy(
                        speakingLang = targetLang,
                        visionScanning = false,
                        captions = it.captions.copy(
                            translatedText = currentTurnOutputText.trim(),
                            sourceLang = sourceLang,
                            targetLang = targetLang,
                        ),
                    )
                }
            }

            is LiveServerEvent.AudioChunk -> {
                if (event.isVisionOutput) {
                    cameraAnalyzer.lastModelOutputAtMs = System.currentTimeMillis()
                }
                audioEngine.enqueuePcm24kBase64(event.base64Pcm24k)
            }

            is LiveServerEvent.KeyPointReceived -> {
                _uiState.update {
                    it.copy(
                        keyPoints = InterpreterModels.dedupeOrAppendKeyPoint(it.keyPoints, event.item),
                    )
                }
                persistCurrentSession()
            }

            is LiveServerEvent.UsageUpdate -> {
                _uiState.update {
                    it.copy(
                        sessionUsage = it.sessionUsage.copy(
                            videoFramesUsed = event.videoFramesUsed,
                            maxVideoFrames = event.maxVideoFrames,
                            turnsCompleted = event.turnsCompleted,
                            elapsedMs = event.elapsedMs,
                            maxSessionDurationMs = event.maxSessionDurationMs,
                        ),
                    )
                }
            }

            LiveServerEvent.TurnComplete -> {
                finalizeCurrentTurn()
            }

            LiveServerEvent.Interrupted -> {
                audioEngine.interruptPlayback()
                currentTurnOutputText = ""
                _uiState.update { it.copy(visionScanning = false) }
            }

            LiveServerEvent.ContextUpdated -> {
                _uiState.update { it.copy(contextSynced = true) }
            }

            is LiveServerEvent.Warning -> {
                _uiState.update { it.copy(warningMessage = event.message) }
            }

            is LiveServerEvent.Error -> {
                if (event.code == "QUOTA_DURATION") {
                    manualDisconnect = true
                    stopSession(isManual = true)
                }
                _uiState.update { it.copy(errorMessage = event.message) }
            }

            is LiveServerEvent.Rollover -> {
                _uiState.update { it.copy(warningMessage = event.message) }
                connectLiveSocket(isRollover = true)
            }

            is LiveServerEvent.Closed -> {
                cameraAnalyzer.isLiveSessionActive = false
                if (!manualDisconnect && event.code != 4009) {
                    scheduleReconnectOrFail("Conexión interrumpida (${event.code}).")
                }
            }
        }
    }

    private fun finalizeCurrentTurn() {
        val heard = currentTurnInputText.trim()
        val translated = currentTurnOutputText.trim()
        if (heard.isNotEmpty() || translated.isNotEmpty()) {
            val item = TranscriptHistoryItem(
                id = "turn-${System.currentTimeMillis()}",
                heardText = heard,
                translatedText = translated,
                sourceLang = currentTurnSourceLang?.code,
                targetLang = currentTurnTargetLang?.code,
                timestamp = nowHHmm(),
            )
            _uiState.update {
                it.copy(
                    history = (it.history + item).takeLast(60),
                    activeLang = null,
                    visionScanning = false,
                )
            }
            persistCurrentSession()
        } else {
            _uiState.update { it.copy(activeLang = null, visionScanning = false) }
        }
        currentTurnInputText = ""
        currentTurnOutputText = ""
        currentTurnSourceLang = null
        currentTurnTargetLang = null
    }

    private fun scheduleReconnectOrFail(reason: String) {
        if (manualDisconnect) return
        if (reconnectAttemptCount >= MAX_RECONNECT_ATTEMPTS) {
            stopSession(isManual = false)
            _uiState.update {
                it.copy(errorMessage = "$reason Toca el micrófono para reintentar.")
            }
            return
        }
        reconnectAttemptCount += 1
        val attempt = reconnectAttemptCount
        val delayMs = BACKOFF_STEPS_MS[(attempt - 1).coerceIn(0, BACKOFF_STEPS_MS.lastIndex)]
        _uiState.update {
            it.copy(
                status = SessionStatus.CONNECTING,
                reconnectAttempt = attempt,
            )
        }
        reconnectJob?.cancel()
        reconnectJob = viewModelScope.launch {
            delay(delayMs)
            if (!manualDisconnect) {
                connectLiveSocket(isRollover = attempt > 2)
            }
        }
    }

    private fun stopSession(isManual: Boolean) {
        if (isManual) {
            manualDisconnect = true
        }
        reconnectJob?.cancel()
        elapsedTickerJob?.cancel()
        cameraAnalyzer.isLiveSessionActive = false
        liveSocket?.close(1000, "Stopped")
        liveSocket = null
        audioEngine.stop()
        finalizeCurrentTurn()
        _uiState.update {
            it.copy(
                status = SessionStatus.IDLE,
                micMuted = false,
                isTranslatorSpeaking = false,
                activeLang = null,
                speakingLang = null,
                inputEnergy = 0f,
                outputEnergy = 0f,
                reconnectAttempt = 0,
                visionScanning = false,
            )
        }
    }

    private fun startElapsedTicker() {
        elapsedTickerJob?.cancel()
        elapsedTickerJob = viewModelScope.launch {
            while (true) {
                delay(1000L)
                if (_uiState.value.status == SessionStatus.LISTENING && sessionConnectedAtMs > 0L) {
                    val elapsed = System.currentTimeMillis() - sessionConnectedAtMs
                    _uiState.update {
                        it.copy(sessionUsage = it.sessionUsage.copy(elapsedMs = elapsed))
                    }
                }
            }
        }
    }

    private fun persistCurrentSession() {
        val state = _uiState.value
        store.saveSessionSnapshot(
            privacy = state.privacySettings,
            contextConfig = state.contextConfig,
            keyPoints = state.keyPoints,
            history = state.history,
        )
        if (!state.privacySettings.ephemeralMode) {
            val expiresAt = System.currentTimeMillis() + state.privacySettings.retention.durationMs
            scheduleRetentionExpiry(expiresAt)
        }
    }

    private fun scheduleRetentionExpiry(expiresAtMs: Long) {
        retentionTimerJob?.cancel()
        val waitMs = (expiresAtMs - System.currentTimeMillis()).coerceAtLeast(1000L)
        retentionTimerJob = viewModelScope.launch {
            delay(waitMs)
            val state = _uiState.value
            if (!state.privacySettings.ephemeralMode) {
                store.clearSessionSnapshotOnly()
                _uiState.update {
                    it.copy(
                        keyPoints = emptyList(),
                        history = emptyList(),
                        meetingSummary = null,
                        storageNotice = "Los datos locales caducaron según tu política de retención y fueron eliminados.",
                    )
                }
            }
        }
    }

    private fun nowHHmm(): String =
        SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date())

    override fun onCleared() {
        super.onCleared()
        stopSession(isManual = true)
        cameraAnalyzer.shutdown()
    }

    companion object {
        const val MAX_RECONNECT_ATTEMPTS = 6
        private val BACKOFF_STEPS_MS = longArrayOf(800L, 1600L, 3200L, 6400L, 12000L, 20000L)
    }
}
