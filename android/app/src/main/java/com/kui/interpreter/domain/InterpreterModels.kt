package com.kui.interpreter.domain

import kotlinx.serialization.Serializable

@Serializable
enum class SpokenLanguage(val code: String) {
    ES("es"),
    EN("en");

    fun opposite(): SpokenLanguage = if (this == ES) EN else ES

    companion object {
        fun fromCode(raw: String?): SpokenLanguage? = when (raw?.lowercase()) {
            "es" -> ES
            "en" -> EN
            else -> null
        }
    }
}

@Serializable
enum class InterpreterMode(
    val wireValue: String,
    val label: String,
    val shortDesc: String,
) {
    VOICE("voice", "Voz", "Intérprete bilingüe instantáneo"),
    VISION("vision", "Visión", "Cámara en vivo y lectura proactiva"),
    MEETING("meeting", "Reunión", "Tono adaptable y acta de acuerdos"),
    ALL("all", "Todo", "Visión multimodal y acta en vivo");

    val usesVision: Boolean
        get() = this == VISION || this == ALL

    val usesMeetingTools: Boolean
        get() = this == MEETING || this == ALL

    companion object {
        fun fromWire(raw: String?): InterpreterMode =
            entries.firstOrNull { it.wireValue == raw } ?: VOICE
    }
}

@Serializable
enum class ToneStyle(val wireValue: String, val label: String) {
    NATURAL("natural", "Natural"),
    FORMAL("formal", "Formal"),
    CASUAL("casual", "Casual");

    companion object {
        fun fromWire(raw: String?): ToneStyle =
            entries.firstOrNull { it.wireValue == raw } ?: NATURAL
    }
}

@Serializable
enum class DomainContext(val wireValue: String, val label: String) {
    GENERAL("general", "General"),
    BUSINESS("business", "Negocios"),
    MEDICAL("medical", "Médico"),
    TRAVEL("travel", "Viaje");

    companion object {
        fun fromWire(raw: String?): DomainContext =
            entries.firstOrNull { it.wireValue == raw } ?: GENERAL
    }
}

@Serializable
enum class KeyPointCategory(val wireValue: String, val label: String, val exportLabel: String) {
    ACUERDO("acuerdo", "Acuerdo", "Acuerdo"),
    FECHA("fecha", "Fecha", "Fecha / Hora"),
    CIFRA("cifra", "Cifra", "Cifra"),
    TAREA("tarea", "Tarea", "Tarea"),
    DATO("dato", "Dato", "Dato clave");

    companion object {
        fun fromWire(raw: String?): KeyPointCategory =
            entries.firstOrNull { it.wireValue == raw } ?: DATO
    }
}

@Serializable
data class InterpreterContextConfig(
    val tone: ToneStyle = ToneStyle.NATURAL,
    val domain: DomainContext = DomainContext.GENERAL,
    val glossary: List<String> = emptyList(),
)

@Serializable
data class KeyPointItem(
    val id: String,
    val category: KeyPointCategory,
    val esText: String,
    val enText: String,
    val timestamp: String,
)

@Serializable
data class TranscriptHistoryItem(
    val id: String,
    val heardText: String,
    val translatedText: String,
    val sourceLang: String? = null,
    val targetLang: String? = null,
    val timestamp: String,
)

@Serializable
data class MeetingSummaryData(
    val esSummary: String,
    val enSummary: String,
)

@Serializable
data class CaptionState(
    val heardText: String = "",
    val translatedText: String = "",
    val sourceLang: SpokenLanguage? = null,
    val targetLang: SpokenLanguage? = null,
)

enum class SessionStatus {
    IDLE,
    CONNECTING,
    LISTENING,
}

data class SessionUsageStats(
    val videoFramesUsed: Int = 0,
    val maxVideoFrames: Int = 180,
    val framesSaved: Int = 0,
    val turnsCompleted: Int = 0,
    val elapsedMs: Long = 0L,
    val maxSessionDurationMs: Long = 30 * 60 * 1000L,
)

object InterpreterModels {
    private val whitespaceRegex = Regex("\\s+")

    fun normalizeGlossaryTerms(rawTerms: List<String>): List<String> {
        val seen = LinkedHashSet<String>()
        val cleaned = ArrayList<String>(16)
        for (term in rawTerms) {
            val trimmed = term.trim().replace(whitespaceRegex, " ")
            if (trimmed.isEmpty()) continue
            val key = trimmed.lowercase()
            if (!seen.add(key)) continue
            cleaned.add(trimmed.take(48))
            if (cleaned.size >= 16) break
        }
        return cleaned
    }

    fun sanitizeContextConfig(config: InterpreterContextConfig): InterpreterContextConfig {
        return InterpreterContextConfig(
            tone = config.tone,
            domain = config.domain,
            glossary = normalizeGlossaryTerms(config.glossary),
        )
    }

    fun dedupeOrAppendKeyPoint(
        existing: List<KeyPointItem>,
        incoming: KeyPointItem,
    ): List<KeyPointItem> {
        val normEs = incoming.esText.trim().lowercase()
        val normEn = incoming.enText.trim().lowercase()
        if (normEs.isEmpty() && normEn.isEmpty()) return existing

        val isDuplicate = existing.any { item ->
            item.esText.trim().lowercase() == normEs &&
                item.enText.trim().lowercase() == normEn
        }
        return if (isDuplicate) existing else existing + incoming
    }

    fun removeKeyPointById(
        existing: List<KeyPointItem>,
        id: String,
    ): List<KeyPointItem> = existing.filterNot { it.id == id }

    fun formatKeyPointsSummary(items: List<KeyPointItem>): String {
        if (items.isEmpty()) return ""
        return items.mapIndexed { idx, item ->
            "${idx + 1}. [${item.category.exportLabel}] (${item.timestamp})\n   ES: ${item.esText}\n   EN: ${item.enText}"
        }.joinToString("\n\n")
    }
}
