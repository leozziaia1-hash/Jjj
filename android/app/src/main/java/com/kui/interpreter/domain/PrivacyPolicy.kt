package com.kui.interpreter.domain

import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.time.Instant

@Serializable
enum class RetentionOption(val wireValue: String, val label: String, val durationMs: Long) {
    ONE_HOUR("1h", "1 hora", 60L * 60L * 1000L),
    TWENTY_FOUR_HOURS("24h", "24 horas", 24L * 60L * 60L * 1000L),
    SEVEN_DAYS("7d", "7 días", 7L * 24L * 60L * 60L * 1000L);

    companion object {
        fun fromWire(raw: String?): RetentionOption =
            entries.firstOrNull { it.wireValue == raw } ?: TWENTY_FOUR_HOURS
    }
}

@Serializable
data class PrivacySettings(
    val ephemeralMode: Boolean = false,
    val retention: RetentionOption = RetentionOption.TWENTY_FOUR_HOURS,
    val encryptAtRest: Boolean = true,
    val redactSensitiveData: Boolean = false,
    val interruptibleVoice: Boolean = true,
    val bargeInSensitivity: BargeInSensitivity = BargeInSensitivity.MEDIUM,
    val consentAcceptedAt: Long? = null,
    val consentVersion: String = PrivacyPolicy.CURRENT_CONSENT_VERSION,
)

@Serializable
data class SessionExportPayload(
    val mode: InterpreterMode,
    val contextConfig: InterpreterContextConfig,
    val keyPoints: List<KeyPointItem>,
    val history: List<TranscriptHistoryItem>,
    val privacy: PrivacyExportMeta,
    val exportedAtIso: String? = null,
)

@Serializable
data class PrivacyExportMeta(
    val ephemeralMode: Boolean,
    val retention: String,
    val encryptAtRest: Boolean,
    val redactSensitiveData: Boolean,
)

@Serializable
private data class JsonExportDocument(
    val schemaVersion: String,
    val app: String,
    val exportedAt: String,
    val privacy: PrivacyExportMeta,
    val session: JsonExportSession,
    val keyPoints: List<KeyPointItem>,
    val transcript: List<TranscriptHistoryItem>,
)

@Serializable
private data class JsonExportSession(
    val mode: String,
    val context: InterpreterContextConfig,
)

object PrivacyPolicy {
    const val CURRENT_CONSENT_VERSION = "2026.2"

    private val emailRegex = Regex("\\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}\\b")
    private val credentialRegex = Regex("\\b(?:sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|ghp_[A-Za-z0-9]{20,})\\b")
    private val ibanRegex = Regex("\\b[A-Z]{2}\\d{2}(?:[\\s-]?[A-Z0-9]{4}){2,7}(?:[\\s-]?[A-Z0-9]{1,4})?\\b")
    private val ssnRegex = Regex("\\b\\d{3}-\\d{2}-\\d{4}\\b")
    private val dniNieRegex = Regex("\\b(?:[XYZ]\\d{7}[A-Z]|\\d{8}[A-Z])\\b", RegexOption.IGNORE_CASE)
    private val cardRegex = Regex("(?<!\\d)(?:\\d[ -]?){12,18}\\d(?!\\d)")
    private val e164PhoneRegex = Regex("(?<!\\w)\\+\\d{9,15}(?!\\w)")
    private val phoneRegex = Regex("(?<!\\w)(?:\\+\\d{1,3}[\\s.-]?)?(?:\\(?\\d{2,4}\\)?[\\s.-]){2,4}\\d{2,4}(?!\\w)")
    private val isoDateRegex = Regex("^\\d{4}[-/]\\d{2}[-/]\\d{2}$")
    private val nonDigitRegex = Regex("\\D")

    private val prettyJson = Json {
        prettyPrint = true
        encodeDefaults = true
    }

    fun hasValidConsent(settings: PrivacySettings): Boolean {
        val acceptedAt = settings.consentAcceptedAt
        return acceptedAt != null && acceptedAt > 0L && settings.consentVersion == CURRENT_CONSENT_VERSION
    }

    fun maskSensitiveText(text: String): String {
        if (text.isEmpty()) return text
        var masked = text
        masked = emailRegex.replace(masked, "[email protegido]")
        masked = credentialRegex.replace(masked, "[credencial protegida]")
        masked = ibanRegex.replace(masked, "[IBAN protegido]")
        masked = ssnRegex.replace(masked, "[ID protegido]")
        masked = dniNieRegex.replace(masked, "[documento protegido]")
        masked = cardRegex.replace(masked) { match ->
            val digitsOnly = nonDigitRegex.replace(match.value, "")
            if (digitsOnly.length in 13..19) "[tarjeta protegida]" else match.value
        }
        masked = e164PhoneRegex.replace(masked, "[teléfono protegido]")
        masked = phoneRegex.replace(masked) { match ->
            val trimmed = match.value.trim()
            if (isoDateRegex.matches(trimmed)) {
                match.value
            } else {
                val digitsOnly = nonDigitRegex.replace(match.value, "")
                if (digitsOnly.length in 9..15) "[teléfono protegido]" else match.value
            }
        }
        return masked
    }

    fun applyOptionalRedaction(text: String, redact: Boolean): String =
        if (redact) maskSensitiveText(text) else text

    fun buildSessionMarkdownExport(payload: SessionExportPayload): String {
        val exportedAt = payload.exportedAtIso ?: Instant.now().toString()
        val redact = payload.privacy.redactSensitiveData

        val modeTitle = when (payload.mode) {
            InterpreterMode.VOICE -> "Voz en vivo"
            InterpreterMode.VISION -> "Visión multimodal"
            InterpreterMode.MEETING -> "Reunión y acta"
            InterpreterMode.ALL -> "Suite completa (Voz + Visión + Reunión)"
        }

        val privacySummary = if (payload.privacy.ephemeralMode) {
            "Modo Efímero (sin guardado local)"
        } else {
            "Cifrado AES-256 Keystore · Retención ${payload.privacy.retention}"
        } + if (redact) " · PII enmascarada" else ""

        val lines = mutableListOf(
            "# Acta y Transcripción — Intérprete IA Kui",
            "",
            "- **Fecha de exportación:** $exportedAt",
            "- **Modo:** $modeTitle",
            "- **Perfil y registro:** ${payload.contextConfig.domain.label} · ${payload.contextConfig.tone.label}",
            "- **Privacidad aplicada:** $privacySummary",
        )

        if (payload.contextConfig.glossary.isNotEmpty()) {
            lines.add("- **Glosario protegido:** ${payload.contextConfig.glossary.joinToString(", ")}")
        }

        lines.addAll(listOf("", "## Puntos clave y acuerdos (Acta bilingüe)", ""))

        if (payload.keyPoints.isEmpty()) {
            lines.add("_Sin puntos clave registrados en esta sesión._")
        } else {
            payload.keyPoints.forEachIndexed { idx, kp ->
                val es = applyOptionalRedaction(kp.esText, redact)
                val en = applyOptionalRedaction(kp.enText, redact)
                lines.add("${idx + 1}. **[${kp.category.exportLabel}]** `${kp.timestamp}`")
                lines.add("   - **ES:** $es")
                lines.add("   - **EN:** $en")
            }
        }

        lines.addAll(listOf("", "## Registro de conversación", ""))

        if (payload.history.isEmpty()) {
            lines.add("_Sin turnos de conversación registrados._")
        } else {
            payload.history.forEach { item ->
                val heard = applyOptionalRedaction(item.heardText, redact)
                val translated = applyOptionalRedaction(item.translatedText, redact)
                val pair = if (!item.sourceLang.isNullOrBlank() && !item.targetLang.isNullOrBlank()) {
                    " (${item.sourceLang.uppercase()} → ${item.targetLang.uppercase()})"
                } else {
                    ""
                }
                lines.add("- **${item.timestamp}$pair**")
                if (heard.isNotEmpty()) lines.add("  - Original: $heard")
                if (translated.isNotEmpty()) lines.add("  - Traducción: $translated")
            }
        }

        lines.add("")
        return lines.joinToString("\n")
    }

    fun buildSessionJsonExport(payload: SessionExportPayload): String {
        val redact = payload.privacy.redactSensitiveData
        val doc = JsonExportDocument(
            schemaVersion = "1.0",
            app = "Intérprete IA - Kui",
            exportedAt = payload.exportedAtIso ?: Instant.now().toString(),
            privacy = payload.privacy,
            session = JsonExportSession(
                mode = payload.mode.wireValue,
                context = payload.contextConfig,
            ),
            keyPoints = payload.keyPoints.map { kp ->
                kp.copy(
                    esText = applyOptionalRedaction(kp.esText, redact),
                    enText = applyOptionalRedaction(kp.enText, redact),
                )
            },
            transcript = payload.history.map { item ->
                item.copy(
                    heardText = applyOptionalRedaction(item.heardText, redact),
                    translatedText = applyOptionalRedaction(item.translatedText, redact),
                )
            },
        )
        return prettyJson.encodeToString(doc)
    }
}
