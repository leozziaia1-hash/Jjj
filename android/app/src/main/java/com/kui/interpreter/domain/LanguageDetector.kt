package com.kui.interpreter.domain

object LanguageDetector {
    private val spanishDiacritics = Regex("[áéíóúüñ¿¡]", RegexOption.IGNORE_CASE)
    private val englishApostrophe = Regex(
        "\\b(?:i'm|i've|i'll|i'd|you're|you've|you'll|we're|they're|it's|that's|what's|where's|who's|don't|doesn't|didn't|can't|couldn't|won't|wouldn't|shouldn't|isn't|aren't|wasn't|weren't|let's)\\b",
        RegexOption.IGNORE_CASE,
    )
    private val englishDigraphs = Regex(
        "\\b(?:th(?:e|is|at|ey|ere|ink|ank)|wh(?:at|ere|en|y|o)|sh(?:e|ould)|ch(?:eck|ange))\\b",
        RegexOption.IGNORE_CASE,
    )
    private val spanishEndings = Regex(
        "\\b\\w+(?:ción|sión|ando|iendo|mente)\\b",
        RegexOption.IGNORE_CASE,
    )
    private val punctuationRegex = Regex("[.,!?;:\"()\\[\\]{}¿¡]")
    private val splitSpaceRegex = Regex("\\s+")

    private val spanishWords = hashSetOf(
        "el", "la", "los", "las", "un", "una", "unos", "unas", "de", "del", "en", "con",
        "por", "para", "sin", "sobre", "entre", "hacia", "desde", "hasta", "que", "qué",
        "como", "cómo", "cuando", "cuándo", "donde", "dónde", "quien", "quién", "cual",
        "cuál", "cuanto", "cuánto", "yo", "tú", "tu", "usted", "ustedes", "nosotros",
        "ellos", "ellas", "mi", "mis", "su", "sus", "es", "son", "soy", "eres", "somos",
        "está", "esta", "están", "estan", "estoy", "estamos", "hay", "tengo", "tienes",
        "tiene", "tenemos", "tienen", "quiero", "quieres", "quiere", "puedo", "puedes",
        "puede", "podemos", "hola", "buenos", "buenas", "días", "dias", "tardes",
        "noches", "gracias", "perdón", "perdon", "disculpa", "sí", "si", "claro",
        "bueno", "bien", "mal", "muy", "más", "mas", "pero", "porque", "porqué",
        "entonces", "ahora", "hoy", "mañana", "ayer", "aquí", "aqui", "allí", "alli",
        "esto", "eso", "todo", "todos", "nada", "algo", "alguien", "nadie", "casa",
        "trabajo", "tiempo", "cosa", "cosas", "señor", "señora", "amigo", "amiga",
        "favor", "vale", "verdad", "creo", "siento", "necesito", "ayuda",
        "dime", "habla", "hablar", "escucha", "traducir", "cuéntame", "sabes",
    )

    private val englishWords = hashSetOf(
        "the", "a", "an", "of", "in", "on", "at", "to", "for", "with", "without",
        "from", "into", "about", "between", "under", "over", "after", "before",
        "that", "this", "these", "those", "which", "what", "when", "where", "who",
        "whom", "whose", "why", "how", "i", "you", "he", "she", "it", "we", "they",
        "my", "your", "his", "her", "its", "our", "their", "is", "are", "am", "was",
        "were", "be", "been", "being", "have", "has", "had", "do", "does", "did",
        "will", "would", "can", "could", "should", "shall", "may", "might", "must",
        "hello", "hi", "hey", "good", "morning", "afternoon", "evening", "night",
        "thanks", "thank", "please", "sorry", "excuse", "yes", "yeah", "yep", "okay",
        "ok", "well", "very", "much", "many", "more", "most", "but", "and", "or",
        "because", "so", "then", "now", "today", "tomorrow", "yesterday", "here",
        "there", "everything", "nothing", "something", "anything", "someone", "anyone",
        "everyone", "house", "home", "work", "time", "thing", "things", "friend",
        "want", "need", "think", "know", "feel", "help", "tell", "speak", "talk",
        "listen", "translate", "going", "doing", "trying", "looking",
    )

    fun detectSpokenLanguage(
        text: String,
        fallback: SpokenLanguage? = null,
    ): SpokenLanguage? {
        val cleaned = text.trim()
        if (cleaned.isEmpty()) return fallback

        var esScore = 0.0
        var enScore = 0.0

        if (spanishDiacritics.containsMatchIn(cleaned)) esScore += 4.0
        if (englishApostrophe.containsMatchIn(cleaned)) enScore += 4.0
        if (englishDigraphs.containsMatchIn(cleaned)) enScore += 1.5
        if (spanishEndings.containsMatchIn(cleaned)) esScore += 2.5

        val tokens = cleaned
            .lowercase()
            .replace(punctuationRegex, " ")
            .split(splitSpaceRegex)
            .filter { it.isNotEmpty() }

        for (token in tokens) {
            if (spanishWords.contains(token)) esScore += 2.0
            if (englishWords.contains(token)) enScore += 2.0
        }

        if (esScore == 0.0 && enScore == 0.0) return fallback
        if (esScore > enScore) return SpokenLanguage.ES
        if (enScore > esScore) return SpokenLanguage.EN
        return fallback
    }
}
