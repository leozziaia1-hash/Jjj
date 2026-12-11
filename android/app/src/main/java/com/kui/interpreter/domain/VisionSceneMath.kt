package com.kui.interpreter.domain

import kotlin.math.abs
import kotlin.math.min

data class AutoVisionState(
    val prevLuma: ByteArray? = null,
    val lastScannedLuma: ByteArray? = null,
    val lastAutoScanAtMs: Long = 0L,
    val lastSyncedModelOutputAtMs: Long = 0L,
    val settledTicks: Int = 0,
) {
    override fun equals(other: Any?): Boolean {
        if (this === other) return true
        if (other !is AutoVisionState) return false
        return prevLuma.contentEqualsNullable(other.prevLuma) &&
            lastScannedLuma.contentEqualsNullable(other.lastScannedLuma) &&
            lastAutoScanAtMs == other.lastAutoScanAtMs &&
            lastSyncedModelOutputAtMs == other.lastSyncedModelOutputAtMs &&
            settledTicks == other.settledTicks
    }

    override fun hashCode(): Int {
        var result = prevLuma?.contentHashCode() ?: 0
        result = 31 * result + (lastScannedLuma?.contentHashCode() ?: 0)
        result = 31 * result + lastAutoScanAtMs.hashCode()
        result = 31 * result + lastSyncedModelOutputAtMs.hashCode()
        result = 31 * result + settledTicks
        return result
    }
}

private fun ByteArray?.contentEqualsNullable(other: ByteArray?): Boolean =
    if (this == null && other == null) true
    else if (this == null || other == null) false
    else this.contentEquals(other)

data class AutoVisionInput(
    val nowMs: Long,
    val isTranslatorSpeaking: Boolean,
    val lastModelOutputAtMs: Long,
)

data class AutoVisionStepResult(
    val nextState: AutoVisionState,
    val shouldAutoScan: Boolean,
)

data class SmartVideoBudgetState(
    val lastSentLuma: ByteArray? = null,
    val lastSentAtMs: Long = 0L,
) {
    override fun equals(other: Any?): Boolean {
        if (this === other) return true
        if (other !is SmartVideoBudgetState) return false
        return lastSentLuma.contentEqualsNullable(other.lastSentLuma) &&
            lastSentAtMs == other.lastSentAtMs
    }

    override fun hashCode(): Int {
        var result = lastSentLuma?.contentHashCode() ?: 0
        result = 31 * result + lastSentAtMs.hashCode()
        return result
    }
}

data class SmartVideoStepResult(
    val nextState: SmartVideoBudgetState,
    val shouldSendVideo: Boolean,
)

object VisionSceneMath {
    private const val MOTION_SETTLED_THRESHOLD = 0.055f
    private const val SCENE_NOVELTY_THRESHOLD = 0.14f
    private const val AUTO_SCAN_COOLDOWN_MS = 4500L
    private const val VIDEO_CHANGE_SEND_THRESHOLD = 0.035f
    private const val VIDEO_KEEPALIVE_INTERVAL_MS = 8000L

    fun computeLumaDifference(a: ByteArray, b: ByteArray): Float {
        val len = min(a.size, b.size)
        if (len == 0) return 0f

        var totalDiff = 0L
        for (i in 0 until len) {
            val av = a[i].toInt() and 0xFF
            val bv = b[i].toInt() and 0xFF
            totalDiff += abs(av - bv)
        }
        return totalDiff.toFloat() / (len * 255f)
    }

    fun stepAutoVisionState(
        state: AutoVisionState,
        currentLuma: ByteArray,
        input: AutoVisionInput,
    ): AutoVisionStepResult {
        var syncedLastScanned = state.lastScannedLuma
        var syncedModelAt = state.lastSyncedModelOutputAtMs
        if (input.lastModelOutputAtMs > syncedModelAt && input.lastModelOutputAtMs > state.lastAutoScanAtMs) {
            syncedLastScanned = currentLuma
            syncedModelAt = input.lastModelOutputAtMs
        }

        val inModelCooldown =
            input.lastModelOutputAtMs > 0L && input.nowMs - input.lastModelOutputAtMs < AUTO_SCAN_COOLDOWN_MS
        val inScanCooldown =
            state.lastAutoScanAtMs > 0L && input.nowMs - state.lastAutoScanAtMs < AUTO_SCAN_COOLDOWN_MS

        if (input.isTranslatorSpeaking || inModelCooldown || inScanCooldown) {
            return AutoVisionStepResult(
                nextState = AutoVisionState(
                    prevLuma = currentLuma,
                    lastScannedLuma = syncedLastScanned,
                    lastAutoScanAtMs = state.lastAutoScanAtMs,
                    lastSyncedModelOutputAtMs = syncedModelAt,
                    settledTicks = 0,
                ),
                shouldAutoScan = false,
            )
        }

        val motion = state.prevLuma?.let { computeLumaDifference(it, currentLuma) } ?: 1f
        val novelty = syncedLastScanned?.let { computeLumaDifference(it, currentLuma) } ?: 1f
        val requiredSettledTicks = if (syncedLastScanned == null) 2 else 1

        if (motion <= MOTION_SETTLED_THRESHOLD && novelty >= SCENE_NOVELTY_THRESHOLD) {
            val nextSettled = state.settledTicks + 1
            if (nextSettled >= requiredSettledTicks) {
                return AutoVisionStepResult(
                    nextState = AutoVisionState(
                        prevLuma = currentLuma,
                        lastScannedLuma = currentLuma,
                        lastAutoScanAtMs = input.nowMs,
                        lastSyncedModelOutputAtMs = syncedModelAt,
                        settledTicks = 0,
                    ),
                    shouldAutoScan = true,
                )
            }
            return AutoVisionStepResult(
                nextState = AutoVisionState(
                    prevLuma = currentLuma,
                    lastScannedLuma = syncedLastScanned,
                    lastAutoScanAtMs = state.lastAutoScanAtMs,
                    lastSyncedModelOutputAtMs = syncedModelAt,
                    settledTicks = nextSettled,
                ),
                shouldAutoScan = false,
            )
        }

        return AutoVisionStepResult(
            nextState = AutoVisionState(
                prevLuma = currentLuma,
                lastScannedLuma = syncedLastScanned,
                lastAutoScanAtMs = state.lastAutoScanAtMs,
                lastSyncedModelOutputAtMs = syncedModelAt,
                settledTicks = 0,
            ),
            shouldAutoScan = false,
        )
    }

    fun stepSmartVideoBudget(
        state: SmartVideoBudgetState,
        currentLuma: ByteArray,
        nowMs: Long,
    ): SmartVideoStepResult {
        if (state.lastSentLuma == null || nowMs - state.lastSentAtMs >= VIDEO_KEEPALIVE_INTERVAL_MS) {
            return SmartVideoStepResult(
                nextState = SmartVideoBudgetState(lastSentLuma = currentLuma, lastSentAtMs = nowMs),
                shouldSendVideo = true,
            )
        }

        val diff = computeLumaDifference(state.lastSentLuma, currentLuma)
        if (diff >= VIDEO_CHANGE_SEND_THRESHOLD) {
            return SmartVideoStepResult(
                nextState = SmartVideoBudgetState(lastSentLuma = currentLuma, lastSentAtMs = nowMs),
                shouldSendVideo = true,
            )
        }

        return SmartVideoStepResult(nextState = state, shouldSendVideo = false)
    }
}
