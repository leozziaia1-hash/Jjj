package com.kui.interpreter.network

import com.kui.interpreter.BuildConfig
import com.kui.interpreter.domain.InterpreterContextConfig
import com.kui.interpreter.domain.InterpreterMode
import com.kui.interpreter.domain.KeyPointCategory
import com.kui.interpreter.domain.KeyPointItem
import com.kui.interpreter.domain.MeetingSummaryData
import com.kui.interpreter.domain.SpokenLanguage
import com.kui.interpreter.domain.TranscriptHistoryItem
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

@Serializable
data class SessionTokenLimits(
    val maxSessionDurationMs: Long = 30 * 60 * 1000L,
    val maxVideoFramesPerSession: Int = 180,
    val remainingDailyMs: Long = 120 * 60 * 1000L,
    val remainingDailyFrames: Int = 600,
)

@Serializable
data class SessionTokenResponse(
    val token: String,
    val expiresAt: Long,
    val limits: SessionTokenLimits = SessionTokenLimits(),
)

@Serializable
data class UtteranceTranslationResponse(
    val sourceText: String = "",
    val translatedText: String = "",
    val sourceLang: String? = null,
    val targetLang: String? = null,
    val audioBase64: String? = null,
)

@Serializable
private data class QuickTranslateBody(
    val text: String,
)

@Serializable
private data class SummaryKeyPointDto(
    val category: String,
    val esText: String,
    val enText: String,
)

@Serializable
private data class SummaryHistoryDto(
    val heardText: String,
    val translatedText: String,
)

@Serializable
private data class SummaryRequestBody(
    val domain: String,
    val keyPoints: List<SummaryKeyPointDto>,
    val history: List<SummaryHistoryDto>,
)

@Serializable
private data class SummaryResponseDto(
    val esSummary: String = "",
    val enSummary: String = "",
)

@Serializable
private data class WsAudioOutMsg(
    val audio: String,
)

@Serializable
private data class WsVideoOutMsg(
    val type: String = "video",
    val image: String,
)

@Serializable
private data class WsScanOutMsg(
    val type: String,
    val image: String? = null,
)

@Serializable
private data class WsContextDto(
    val tone: String,
    val domain: String,
    val glossary: List<String>,
)

@Serializable
private data class WsUpdateContextOutMsg(
    val type: String = "updateContext",
    val context: WsContextDto,
)

sealed interface LiveServerEvent {
    data class Ready(
        val mode: InterpreterMode,
        val maxSessionDurationMs: Long,
        val maxVideoFramesPerSession: Int,
    ) : LiveServerEvent

    data class InputTranscript(
        val delta: String,
        val fullText: String,
        val detectedLang: SpokenLanguage?,
    ) : LiveServerEvent

    data class OutputTranscript(
        val delta: String,
        val sourceLang: SpokenLanguage?,
        val targetLang: SpokenLanguage?,
        val isVisionOutput: Boolean,
    ) : LiveServerEvent

    data class AudioChunk(
        val base64Pcm24k: String,
        val sourceLang: SpokenLanguage?,
        val isVisionOutput: Boolean,
    ) : LiveServerEvent

    data class KeyPointReceived(val item: KeyPointItem) : LiveServerEvent

    data class UsageUpdate(
        val videoFramesUsed: Int,
        val maxVideoFrames: Int,
        val turnsCompleted: Int,
        val elapsedMs: Long,
        val maxSessionDurationMs: Long,
    ) : LiveServerEvent

    data object TurnComplete : LiveServerEvent
    data object Interrupted : LiveServerEvent
    data object ContextUpdated : LiveServerEvent
    data class Warning(val message: String) : LiveServerEvent
    data class Error(val code: String?, val message: String) : LiveServerEvent
    data class Rollover(val message: String) : LiveServerEvent
    data class Closed(val code: Int, val reason: String) : LiveServerEvent
}

private class InMemorySessionCookieJar : CookieJar {
    private val store = ConcurrentHashMap<String, MutableMap<String, Cookie>>()

    override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
        val hostCookies = store.getOrPut(url.host) { ConcurrentHashMap() }
        for (cookie in cookies) {
            if (cookie.expiresAt < System.currentTimeMillis()) {
                hostCookies.remove(cookie.name)
            } else {
                hostCookies[cookie.name] = cookie
            }
        }
    }

    override fun loadForRequest(url: HttpUrl): List<Cookie> {
        val hostCookies = store[url.host] ?: return emptyList()
        val now = System.currentTimeMillis()
        val valid = mutableListOf<Cookie>()
        val expired = mutableListOf<String>()
        for ((name, cookie) in hostCookies) {
            if (cookie.expiresAt < now) {
                expired.add(name)
            } else if (cookie.matches(url)) {
                valid.add(cookie)
            }
        }
        expired.forEach { hostCookies.remove(it) }
        return valid
    }

    fun clear() {
        store.clear()
    }
}

class KuiBackendClient(
    baseUrlString: String = BuildConfig.KUI_BACKEND_BASE_URL,
) {
    private val baseHttpUrl: HttpUrl = baseUrlString.trim().trimEnd('/').toHttpUrlOrNull()
        ?: "http://10.0.2.2:3000".toHttpUrlOrNull()!!

    private val originHeader: String = buildString {
        append(baseHttpUrl.scheme)
        append("://")
        append(baseHttpUrl.host)
        val isDefaultPort =
            (baseHttpUrl.scheme == "https" && baseHttpUrl.port == 443) ||
                (baseHttpUrl.scheme == "http" && baseHttpUrl.port == 80)
        if (!isDefaultPort) {
            append(":")
            append(baseHttpUrl.port)
        }
    }

    private val cookieJar = InMemorySessionCookieJar()

    private val client = OkHttpClient.Builder()
        .cookieJar(cookieJar)
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(35, TimeUnit.SECONDS)
        .writeTimeout(20, TimeUnit.SECONDS)
        .pingInterval(25, TimeUnit.SECONDS)
        .build()

    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()

    @Volatile
    private var cachedToken: SessionTokenResponse? = null

    fun resetSessionAuth() {
        cachedToken = null
        cookieJar.clear()
    }

    suspend fun ensureSessionToken(forceRefresh: Boolean = false): SessionTokenResponse {
        val existing = cachedToken
        if (!forceRefresh && existing != null && existing.expiresAt > System.currentTimeMillis() + 30_000L) {
            return existing
        }
        return withContext(Dispatchers.IO) {
            val url = baseHttpUrl.newBuilder().addPathSegments("api/session-token").build()
            val req = Request.Builder()
                .url(url)
                .header("Origin", originHeader)
                .post("{}".toRequestBody(jsonMediaType))
                .build()

            client.newCall(req).execute().use { res ->
                val rawBody = res.body?.string().orEmpty()
                if (!res.isSuccessful) {
                    throw IOException(extractErrorMessage(rawBody, "Error de sesión (${res.code})"))
                }
                val parsed = json.decodeFromString<SessionTokenResponse>(rawBody)
                cachedToken = parsed
                parsed
            }
        }
    }

    suspend fun translateQuickText(text: String): UtteranceTranslationResponse = withContext(Dispatchers.IO) {
        val tokenResp = ensureSessionToken()
        val url = baseHttpUrl.newBuilder().addPathSegments("api/translate-utterance").build()
        val payload = json.encodeToString(QuickTranslateBody(text = text.trim()))
        val req = Request.Builder()
            .url(url)
            .header("Origin", originHeader)
            .header("Authorization", "Bearer ${tokenResp.token}")
            .post(payload.toRequestBody(jsonMediaType))
            .build()

        client.newCall(req).execute().use { res ->
            val rawBody = res.body?.string().orEmpty()
            if (res.code == 401) {
                val refreshed = ensureSessionToken(forceRefresh = true)
                val retryReq = req.newBuilder()
                    .header("Authorization", "Bearer ${refreshed.token}")
                    .build()
                client.newCall(retryReq).execute().use { retryRes ->
                    val retryBody = retryRes.body?.string().orEmpty()
                    if (!retryRes.isSuccessful) {
                        throw IOException(extractErrorMessage(retryBody, "Error al traducir (${retryRes.code})"))
                    }
                    return@withContext json.decodeFromString<UtteranceTranslationResponse>(retryBody)
                }
            }
            if (!res.isSuccessful) {
                throw IOException(extractErrorMessage(rawBody, "Error al traducir (${res.code})"))
            }
            json.decodeFromString<UtteranceTranslationResponse>(rawBody)
        }
    }

    suspend fun generateMeetingSummary(
        domain: String,
        keyPoints: List<KeyPointItem>,
        history: List<TranscriptHistoryItem>,
    ): MeetingSummaryData = withContext(Dispatchers.IO) {
        val tokenResp = ensureSessionToken()
        val url = baseHttpUrl.newBuilder().addPathSegments("api/meeting-summary").build()
        val payload = json.encodeToString(
            SummaryRequestBody(
                domain = domain,
                keyPoints = keyPoints.take(60).map {
                    SummaryKeyPointDto(it.category.wireValue, it.esText, it.enText)
                },
                history = history.takeLast(30).map {
                    SummaryHistoryDto(it.heardText, it.translatedText)
                },
            ),
        )
        val req = Request.Builder()
            .url(url)
            .header("Origin", originHeader)
            .header("Authorization", "Bearer ${tokenResp.token}")
            .post(payload.toRequestBody(jsonMediaType))
            .build()

        client.newCall(req).execute().use { res ->
            val rawBody = res.body?.string().orEmpty()
            if (!res.isSuccessful) {
                throw IOException(extractErrorMessage(rawBody, "No se pudo generar el resumen (${res.code})"))
            }
            val parsed = json.decodeFromString<SummaryResponseDto>(rawBody)
            MeetingSummaryData(esSummary = parsed.esSummary, enSummary = parsed.enSummary)
        }
    }

    fun openLiveSocket(
        token: String,
        mode: InterpreterMode,
        contextConfig: InterpreterContextConfig,
        onEvent: (LiveServerEvent) -> Unit,
    ): LiveSocketHandle {
        val glossaryJson = json.encodeToString(contextConfig.glossary)
        val httpUrl = baseHttpUrl.newBuilder()
            .addPathSegment("live")
            .addQueryParameter("token", token)
            .addQueryParameter("mode", mode.wireValue)
            .addQueryParameter("tone", contextConfig.tone.wireValue)
            .addQueryParameter("domain", contextConfig.domain.wireValue)
            .addQueryParameter("glossary", glossaryJson)
            .build()

        val wsSchemeUrl = httpUrl.toString().replaceFirst(Regex("^http"), "ws")
        val req = Request.Builder()
            .url(wsSchemeUrl)
            .header("Origin", originHeader)
            .build()

        val socket = client.newWebSocket(req, object : WebSocketListener() {
            override fun onMessage(webSocket: WebSocket, text: String) {
                val event = parseLiveMessage(text) ?: return
                onEvent(event)
            }

            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                webSocket.close(code, reason)
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                onEvent(LiveServerEvent.Closed(code = code, reason = reason))
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                val msg = t.message ?: "Error de conexión en tiempo real"
                onEvent(LiveServerEvent.Error(code = null, message = msg))
                onEvent(LiveServerEvent.Closed(code = response?.code ?: 1006, reason = msg))
            }
        })

        return LiveSocketHandle(socket, json)
    }

    private fun parseLiveMessage(raw: String): LiveServerEvent? {
        val obj: JsonObject = runCatching { json.parseToJsonElement(raw).jsonObject }.getOrNull() ?: return null
        val type = obj["type"]?.jsonPrimitive?.content ?: return null

        return when (type) {
            "ready" -> {
                val mode = InterpreterMode.fromWire(obj["mode"]?.jsonPrimitive?.content)
                val limits = obj["limits"]?.jsonObject
                LiveServerEvent.Ready(
                    mode = mode,
                    maxSessionDurationMs = limits?.get("maxSessionDurationMs")?.jsonPrimitive?.longOrNull ?: 1_800_000L,
                    maxVideoFramesPerSession = limits?.get("maxVideoFramesPerSession")?.jsonPrimitive?.intOrNull ?: 180,
                )
            }
            "inputTranscript" -> LiveServerEvent.InputTranscript(
                delta = obj["text"]?.jsonPrimitive?.content.orEmpty(),
                fullText = obj["fullText"]?.jsonPrimitive?.content.orEmpty(),
                detectedLang = SpokenLanguage.fromCode(obj["detectedLang"]?.jsonPrimitive?.content),
            )
            "outputTranscript" -> LiveServerEvent.OutputTranscript(
                delta = obj["text"]?.jsonPrimitive?.content.orEmpty(),
                sourceLang = SpokenLanguage.fromCode(obj["sourceLang"]?.jsonPrimitive?.content),
                targetLang = SpokenLanguage.fromCode(obj["targetLang"]?.jsonPrimitive?.content),
                isVisionOutput = obj["isVisionOutput"]?.jsonPrimitive?.content == "true",
            )
            "audio" -> LiveServerEvent.AudioChunk(
                base64Pcm24k = obj["audio"]?.jsonPrimitive?.content.orEmpty(),
                sourceLang = SpokenLanguage.fromCode(obj["sourceLang"]?.jsonPrimitive?.content),
                isVisionOutput = obj["isVisionOutput"]?.jsonPrimitive?.content == "true",
            )
            "keyPoint" -> {
                val itemObj = obj["item"]?.jsonObject ?: return null
                LiveServerEvent.KeyPointReceived(
                    KeyPointItem(
                        id = itemObj["id"]?.jsonPrimitive?.content ?: "kp-${System.currentTimeMillis()}",
                        category = KeyPointCategory.fromWire(itemObj["category"]?.jsonPrimitive?.content),
                        esText = itemObj["esText"]?.jsonPrimitive?.content.orEmpty(),
                        enText = itemObj["enText"]?.jsonPrimitive?.content.orEmpty(),
                        timestamp = itemObj["timestamp"]?.jsonPrimitive?.content.orEmpty(),
                    ),
                )
            }
            "usage" -> LiveServerEvent.UsageUpdate(
                videoFramesUsed = obj["videoFramesUsed"]?.jsonPrimitive?.intOrNull ?: 0,
                maxVideoFrames = obj["maxVideoFrames"]?.jsonPrimitive?.intOrNull ?: 180,
                turnsCompleted = obj["turnsCompleted"]?.jsonPrimitive?.intOrNull ?: 0,
                elapsedMs = obj["elapsedMs"]?.jsonPrimitive?.longOrNull ?: 0L,
                maxSessionDurationMs = obj["maxSessionDurationMs"]?.jsonPrimitive?.longOrNull ?: 1_800_000L,
            )
            "turnComplete" -> LiveServerEvent.TurnComplete
            "interrupted" -> LiveServerEvent.Interrupted
            "contextUpdated" -> LiveServerEvent.ContextUpdated
            "warning" -> LiveServerEvent.Warning(obj["message"]?.jsonPrimitive?.content.orEmpty())
            "error" -> LiveServerEvent.Error(
                code = obj["code"]?.jsonPrimitive?.content,
                message = obj["message"]?.jsonPrimitive?.content ?: "Error del servidor de interpretación.",
            )
            "rollover" -> LiveServerEvent.Rollover(obj["message"]?.jsonPrimitive?.content.orEmpty())
            "closed" -> LiveServerEvent.Closed(code = 1000, reason = "Upstream closed")
            else -> null
        }
    }

    private fun extractErrorMessage(rawBody: String, fallback: String): String {
        val parsed = runCatching { json.parseToJsonElement(rawBody).jsonObject }.getOrNull()
        return parsed?.get("error")?.jsonPrimitive?.content?.takeIf { it.isNotBlank() } ?: fallback
    }
}

class LiveSocketHandle(
    private val socket: WebSocket,
    private val json: Json,
) {
    fun sendAudioPcmBase64(base64Audio: String): Boolean =
        socket.send(json.encodeToString(WsAudioOutMsg(audio = base64Audio)))

    fun sendVideoFrameBase64(base64Jpeg: String): Boolean =
        socket.send(json.encodeToString(WsVideoOutMsg(image = base64Jpeg)))

    fun sendVisionScan(type: String, base64Jpeg: String?): Boolean =
        socket.send(json.encodeToString(WsScanOutMsg(type = type, image = base64Jpeg)))

    fun sendContextUpdate(config: InterpreterContextConfig): Boolean =
        socket.send(
            json.encodeToString(
                WsUpdateContextOutMsg(
                    context = WsContextDto(
                        tone = config.tone.wireValue,
                        domain = config.domain.wireValue,
                        glossary = config.glossary,
                    ),
                ),
            ),
        )

    fun close(code: Int = 1000, reason: String = "User closed") {
        socket.close(code, reason)
    }
}
