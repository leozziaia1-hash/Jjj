package com.kui.interpreter

import com.kui.interpreter.domain.AudioWaveMath
import com.kui.interpreter.domain.AutoVisionInput
import com.kui.interpreter.domain.AutoVisionState
import com.kui.interpreter.domain.BargeInSensitivity
import com.kui.interpreter.domain.DomainContext
import com.kui.interpreter.domain.InterpreterContextConfig
import com.kui.interpreter.domain.InterpreterMode
import com.kui.interpreter.domain.InterpreterModels
import com.kui.interpreter.domain.KeyPointCategory
import com.kui.interpreter.domain.KeyPointItem
import com.kui.interpreter.domain.LanguageDetector
import com.kui.interpreter.domain.MicGateInput
import com.kui.interpreter.domain.PrivacyExportMeta
import com.kui.interpreter.domain.PrivacyPolicy
import com.kui.interpreter.domain.PrivacySettings
import com.kui.interpreter.domain.SessionExportPayload
import com.kui.interpreter.domain.SmartVideoBudgetState
import com.kui.interpreter.domain.SpokenLanguage
import com.kui.interpreter.domain.ToneStyle
import com.kui.interpreter.domain.TranscriptHistoryItem
import com.kui.interpreter.domain.VisionSceneMath
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class KuiDomainTests {
    @Test
    fun languageDetectorDetectsSpanishAndEnglish() {
        assertEquals(
            SpokenLanguage.ES,
            LanguageDetector.detectSpokenLanguage("Hola, ¿cómo estás hoy?"),
        )
        assertEquals(
            SpokenLanguage.EN,
            LanguageDetector.detectSpokenLanguage("I'm looking for the meeting room, thank you."),
        )
    }

    @Test
    fun bargeInRespectsConfigurableSensitivityProfiles() {
        val softVoice = AudioWaveMath.evaluateMicTransmitGate(
            MicGateInput(
                micMuted = false,
                isTranslatorSpeaking = true,
                nowMs = 1000L,
                echoCooldownUntilMs = 0L,
                interruptibleVoice = true,
                bargeInSensitivity = BargeInSensitivity.HIGH,
                rms = 0.095f,
                bargeInStreak = 0,
            ),
        )
        assertTrue(softVoice.triggeredBargeIn)
        assertTrue(softVoice.canTransmit)

        val noisyLowBlocked = AudioWaveMath.evaluateMicTransmitGate(
            MicGateInput(
                micMuted = false,
                isTranslatorSpeaking = true,
                nowMs = 1000L,
                echoCooldownUntilMs = 0L,
                interruptibleVoice = true,
                bargeInSensitivity = BargeInSensitivity.LOW,
                rms = 0.16f,
                bargeInStreak = 1,
            ),
        )
        assertFalse(noisyLowBlocked.triggeredBargeIn)
        assertFalse(noisyLowBlocked.canTransmit)
    }

    @Test
    fun smartVideoBudgetSkipsRedundantFramesAndTriggersKeepalive() {
        val lumaA = ByteArray(24 * 18) { 90 }
        val step1 = VisionSceneMath.stepSmartVideoBudget(SmartVideoBudgetState(), lumaA, 1000L)
        assertTrue(step1.shouldSendVideo)

        val step2 = VisionSceneMath.stepSmartVideoBudget(step1.nextState, lumaA, 2500L)
        assertFalse(step2.shouldSendVideo)

        val step3 = VisionSceneMath.stepSmartVideoBudget(step2.nextState, lumaA, 9500L)
        assertTrue(step3.shouldSendVideo)
    }

    @Test
    fun autoVisionWaitsForSettledSceneAndRespectsCooldown() {
        val scene = ByteArray(24 * 18) { 120 }
        val step1 = VisionSceneMath.stepAutoVisionState(
            AutoVisionState(),
            scene,
            AutoVisionInput(nowMs = 1000L, isTranslatorSpeaking = false, lastModelOutputAtMs = 0L),
        )
        assertFalse(step1.shouldAutoScan)

        val step2 = VisionSceneMath.stepAutoVisionState(
            step1.nextState,
            scene,
            AutoVisionInput(nowMs = 2000L, isTranslatorSpeaking = false, lastModelOutputAtMs = 0L),
        )
        assertTrue(step2.shouldAutoScan)
    }

    @Test
    fun privacyRedactionMasksPiiWhilePreservingBusinessNumbers() {
        val raw = "Contacto: ana@empresa.es, +34612345678, DNI 12345678Z, IBAN ES9121000418450200051332. Presupuesto: 2.400 EUR."
        val masked = PrivacyPolicy.maskSensitiveText(raw)
        assertTrue(masked.contains("[email protegido]"))
        assertTrue(masked.contains("[teléfono protegido]"))
        assertTrue(masked.contains("[documento protegido]"))
        assertTrue(masked.contains("[IBAN protegido]"))
        assertTrue(masked.contains("2.400 EUR"))
    }

    @Test
    fun consentVersionRequiresCurrentVersion() {
        val old = PrivacySettings(consentAcceptedAt = 1700000000L, consentVersion = "2026.1")
        val current = PrivacySettings(consentAcceptedAt = 1700000000L, consentVersion = PrivacyPolicy.CURRENT_CONSENT_VERSION)
        assertFalse(PrivacyPolicy.hasValidConsent(old))
        assertTrue(PrivacyPolicy.hasValidConsent(current))
    }

    @Test
    fun markdownAndJsonExportApplyRedaction() {
        val payload = SessionExportPayload(
            mode = InterpreterMode.ALL,
            contextConfig = InterpreterContextConfig(
                tone = ToneStyle.FORMAL,
                domain = DomainContext.BUSINESS,
                glossary = listOf("Kui"),
            ),
            keyPoints = listOf(
                KeyPointItem(
                    id = "kp-1",
                    category = KeyPointCategory.ACUERDO,
                    esText = "Enviar contrato a legal@empresa.com",
                    enText = "Send contract to legal@empresa.com",
                    timestamp = "10:15",
                ),
            ),
            history = listOf(
                TranscriptHistoryItem(
                    id = "h-1",
                    heardText = "Mi teléfono es +34612345678",
                    translatedText = "My phone is +34612345678",
                    sourceLang = "es",
                    targetLang = "en",
                    timestamp = "10:16",
                ),
            ),
            privacy = PrivacyExportMeta(
                ephemeralMode = false,
                retention = "24h",
                encryptAtRest = true,
                redactSensitiveData = true,
            ),
            exportedAtIso = "2026-12-11T10:00:00Z",
        )

        val md = PrivacyPolicy.buildSessionMarkdownExport(payload)
        val json = PrivacyPolicy.buildSessionJsonExport(payload)
        assertTrue(md.contains("[email protegido]"))
        assertTrue(md.contains("[teléfono protegido]"))
        assertFalse(md.contains("legal@empresa.com"))
        assertTrue(json.contains("\"schemaVersion\": \"1.0\""))
        assertFalse(json.contains("612345678"))
    }

    @Test
    fun keyPointsDedupePreventsDuplicates() {
        val item = KeyPointItem("1", KeyPointCategory.CIFRA, "2.400 EUR", "EUR 2,400", "12:00")
        val afterFirst = InterpreterModels.dedupeOrAppendKeyPoint(emptyList(), item)
        val afterDup = InterpreterModels.dedupeOrAppendKeyPoint(afterFirst, item.copy(id = "2"))
        assertEquals(1, afterDup.size)
    }
}
