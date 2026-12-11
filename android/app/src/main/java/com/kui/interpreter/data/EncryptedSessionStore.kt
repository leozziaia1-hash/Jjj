package com.kui.interpreter.data

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import com.kui.interpreter.domain.InterpreterContextConfig
import com.kui.interpreter.domain.KeyPointItem
import com.kui.interpreter.domain.PrivacySettings
import com.kui.interpreter.domain.TranscriptHistoryItem
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

@Serializable
data class StoredSessionSnapshot(
    val updatedAtMs: Long,
    val expiresAtMs: Long,
    val contextConfig: InterpreterContextConfig,
    val keyPoints: List<KeyPointItem>,
    val history: List<TranscriptHistoryItem>,
)

data class LoadedSessionResult(
    val snapshot: StoredSessionSnapshot?,
    val expiredAndPurged: Boolean,
)

class EncryptedSessionStore(context: Context) {
    private val appContext = context.applicationContext
    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    val encryptionActive: Boolean
    private val prefs: SharedPreferences

    init {
        val (resolvedPrefs, isEncrypted) = createSecurePrefs(appContext)
        prefs = resolvedPrefs
        encryptionActive = isEncrypted
    }

    private fun createSecurePrefs(ctx: Context): Pair<SharedPreferences, Boolean> {
        return try {
            val masterKey = MasterKey.Builder(ctx)
                .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
                .build()
            val securePrefs = EncryptedSharedPreferences.create(
                ctx,
                ENCRYPTED_PREFS_NAME,
                masterKey,
                EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
            )
            securePrefs to true
        } catch (_: Throwable) {
            ctx.getSharedPreferences(FALLBACK_PREFS_NAME, Context.MODE_PRIVATE) to false
        }
    }

    fun loadPrivacySettings(): PrivacySettings {
        val raw = prefs.getString(KEY_PRIVACY_SETTINGS, null) ?: return PrivacySettings()
        return runCatching {
            json.decodeFromString<PrivacySettings>(raw)
        }.getOrDefault(PrivacySettings())
    }

    fun savePrivacySettings(settings: PrivacySettings) {
        val serialized = json.encodeToString(settings)
        prefs.edit().putString(KEY_PRIVACY_SETTINGS, serialized).apply()
    }

    fun loadSessionSnapshot(
        privacy: PrivacySettings,
        nowMs: Long = System.currentTimeMillis(),
    ): LoadedSessionResult {
        if (privacy.ephemeralMode) {
            clearSessionSnapshotOnly()
            return LoadedSessionResult(snapshot = null, expiredAndPurged = false)
        }
        val raw = prefs.getString(KEY_SESSION_SNAPSHOT, null)
            ?: return LoadedSessionResult(snapshot = null, expiredAndPurged = false)

        val parsed = runCatching {
            json.decodeFromString<StoredSessionSnapshot>(raw)
        }.getOrNull()

        if (parsed == null) {
            clearSessionSnapshotOnly()
            return LoadedSessionResult(snapshot = null, expiredAndPurged = false)
        }

        if (nowMs >= parsed.expiresAtMs) {
            clearSessionSnapshotOnly()
            return LoadedSessionResult(snapshot = null, expiredAndPurged = true)
        }

        return LoadedSessionResult(snapshot = parsed, expiredAndPurged = false)
    }

    fun saveSessionSnapshot(
        privacy: PrivacySettings,
        contextConfig: InterpreterContextConfig,
        keyPoints: List<KeyPointItem>,
        history: List<TranscriptHistoryItem>,
        nowMs: Long = System.currentTimeMillis(),
    ) {
        if (privacy.ephemeralMode) {
            clearSessionSnapshotOnly()
            return
        }
        if (privacy.encryptAtRest && !encryptionActive) {
            // Do not persist unencrypted session data when user requires encryption at rest
            return
        }
        val expiresAtMs = nowMs + privacy.retention.durationMs
        val snapshot = StoredSessionSnapshot(
            updatedAtMs = nowMs,
            expiresAtMs = expiresAtMs,
            contextConfig = contextConfig,
            keyPoints = keyPoints.takeLast(80),
            history = history.takeLast(60),
        )
        prefs.edit()
            .putString(KEY_SESSION_SNAPSHOT, json.encodeToString(snapshot))
            .apply()
    }

    fun clearSessionSnapshotOnly() {
        prefs.edit().remove(KEY_SESSION_SNAPSHOT).apply()
    }

    fun purgeAllData() {
        prefs.edit().clear().commit()
    }

    companion object {
        private const val ENCRYPTED_PREFS_NAME = "kui_interpreter_secure_prefs"
        private const val FALLBACK_PREFS_NAME = "kui_interpreter_prefs_fallback"
        private const val KEY_PRIVACY_SETTINGS = "privacy_settings_v1"
        private const val KEY_SESSION_SNAPSHOT = "session_snapshot_v1"
    }
}
