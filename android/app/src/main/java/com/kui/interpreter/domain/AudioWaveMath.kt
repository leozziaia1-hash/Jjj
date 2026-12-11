package com.kui.interpreter.domain

import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

enum class BargeInSensitivity(val wireValue: String, val label: String) {
    HIGH("high", "Alta (voz suave)"),
    MEDIUM("medium", "Media"),
    LOW("low", "Baja (ruido)");

    companion object {
        fun fromWire(raw: String?): BargeInSensitivity =
            entries.firstOrNull { it.wireValue == raw } ?: MEDIUM
    }
}

data class BargeInProfile(val threshold: Float, val requiredFrames: Int)

data class MicGateInput(
    val micMuted: Boolean,
    val isTranslatorSpeaking: Boolean,
    val nowMs: Long,
    val echoCooldownUntilMs: Long,
    val interruptibleVoice: Boolean,
    val bargeInSensitivity: BargeInSensitivity = BargeInSensitivity.MEDIUM,
    val rms: Float,
    val bargeInStreak: Int,
)

data class MicGateResult(
    val canTransmit: Boolean,
    val nextBargeInStreak: Int,
    val triggeredBargeIn: Boolean,
)

data class ChannelWaveInput(
    val isActiveSession: Boolean,
    val isTranslatorSpeaking: Boolean,
    val activeLang: SpokenLanguage?,
    val speakingLang: SpokenLanguage?,
    val inputEnergy: Float,
    val outputEnergy: Float,
)

data class ChannelWaveTargets(
    val esTargetEnergy: Float,
    val enTargetEnergy: Float,
)

data class CurvilinearWaveSample(
    val centerY: Float,
    val halfWidth: Float,
)

object AudioWaveMath {
    private val bargeInProfiles = mapOf(
        BargeInSensitivity.HIGH to BargeInProfile(threshold = 0.085f, requiredFrames = 1),
        BargeInSensitivity.MEDIUM to BargeInProfile(threshold = 0.14f, requiredFrames = 2),
        BargeInSensitivity.LOW to BargeInProfile(threshold = 0.24f, requiredFrames = 2),
    )

    fun smoothDamp(
        current: Float,
        target: Float,
        lambda: Float,
        dt: Float,
    ): Float {
        val safeDt = dt.coerceIn(0f, 0.1f)
        return current + (target - current) * (1f - exp((-lambda * safeDt).toDouble()).toFloat())
    }

    fun computePcm16Rms(samples: ShortArray, length: Int = samples.size, noiseFloor: Float = 0.008f): Float {
        val count = min(samples.size, length)
        if (count <= 0) return 0f
        var sumSq = 0.0
        for (i in 0 until count) {
            val normalized = samples[i] / 32768.0
            sumSq += normalized * normalized
        }
        val rms = sqrt(sumSq / count).toFloat()
        if (rms <= noiseFloor) return 0f
        val gated = (rms - noiseFloor) * 4.5f
        return min(1f, gated.toDouble().pow(0.72).toFloat())
    }

    fun computePcm16BytesRms(pcmBytes: ByteArray, length: Int = pcmBytes.size, noiseFloor: Float = 0.008f): Float {
        val sampleCount = min(pcmBytes.size, length) / 2
        if (sampleCount <= 0) return 0f
        var sumSq = 0.0
        for (i in 0 until sampleCount) {
            val lo = pcmBytes[i * 2].toInt() and 0xFF
            val hi = pcmBytes[i * 2 + 1].toInt()
            val sample = (hi shl 8) or lo
            val normalized = sample / 32768.0
            sumSq += normalized * normalized
        }
        val rms = sqrt(sumSq / sampleCount).toFloat()
        if (rms <= noiseFloor) return 0f
        val gated = (rms - noiseFloor) * 4.5f
        return min(1f, gated.toDouble().pow(0.72).toFloat())
    }

    fun shortsToLittleEndianBytes(samples: ShortArray, length: Int = samples.size): ByteArray {
        val count = min(samples.size, length)
        val out = ByteArray(count * 2)
        for (i in 0 until count) {
            val v = samples[i].toInt()
            out[i * 2] = (v and 0xFF).toByte()
            out[i * 2 + 1] = ((v ushr 8) and 0xFF).toByte()
        }
        return out
    }

    fun computeWaveBarHeights(
        out: FloatArray,
        time: Double,
        energy: Float,
        isActive: Boolean,
        phaseOffset: Double = 0.0,
    ): FloatArray {
        val count = out.size
        val clampedEnergy = energy.coerceIn(0f, 1f).toDouble()
        val activity = if (isActive) max(0.18, clampedEnergy) else 0.0

        for (i in 0 until count) {
            val norm = if (count > 1) i.toDouble() / (count - 1) else 0.5
            val hanning = 0.5 * (1.0 - cos(2.0 * PI * norm))
            val envelopeWeighted = 0.14 + 0.86 * hanning.pow(0.72)

            val idleRipple = 0.06 +
                0.045 * sin(time * 1.8 + norm * 6.5 + phaseOffset) +
                0.02 * cos(time * 3.1 - norm * 11.0 + phaseOffset)
            val idleHeight = (0.08 + 0.24 * hanning.pow(0.85)) + idleRipple * envelopeWeighted

            if (!isActive || activity <= 0.001) {
                out[i] = max(0.05, idleHeight).toFloat()
                continue
            }

            val h1 = sin(time * 8.4 + norm * 14.0 + phaseOffset)
            val h2 = cos(time * 13.7 - norm * 22.0 + phaseOffset * 1.4)
            val h3 = sin(time * 5.1 + norm * 7.2)
            val h4 = cos(time * 19.5 + norm * 31.0 - phaseOffset)
            val spectral = 0.52 + 0.24 * h1 + 0.13 * h2 + 0.07 * h3 + 0.04 * h4

            val dynamicBoost = activity * (0.42 + spectral * 1.38) * envelopeWeighted
            out[i] = (idleHeight * 0.65 + dynamicBoost).coerceIn(0.06, 2.15).toFloat()
        }
        return out
    }

    fun evaluateCurvilinearWaveOffset(
        norm: Float,
        time: Double,
        energy: Float,
        isActive: Boolean,
        phaseOffset: Double = 0.0,
    ): CurvilinearWaveSample {
        val u = norm.coerceIn(0f, 1f).toDouble()
        val clampedEnergy = energy.coerceIn(0f, 1f).toDouble()
        val envelope = sin(PI * u).pow(1.65)

        val activity = if (isActive) max(0.22, clampedEnergy) else 0.0
        val amp = (0.045 + activity * 0.24) * envelope

        val primary = sin(u * PI * 3.0 - time * (if (isActive) 4.4 else 1.15) + phaseOffset)
        val secondary = cos(u * PI * 5.0 + time * (if (isActive) 6.1 else 1.7) - phaseOffset * 0.7)
        val centerY = ((primary * 0.68 + secondary * 0.32) * amp).toFloat()

        val swell = 0.5 + 0.5 * sin(u * PI * 2.0 + time * (if (isActive) 3.2 else 0.9) + phaseOffset)
        val halfWidth = ((0.028 + activity * 0.145 * (0.55 + 0.45 * swell)) * envelope).toFloat()

        return CurvilinearWaveSample(centerY = centerY, halfWidth = halfWidth)
    }

    fun computeChannelWaveTargets(input: ChannelWaveInput): ChannelWaveTargets {
        if (!input.isActiveSession) {
            return ChannelWaveTargets(0f, 0f)
        }
        if (input.isTranslatorSpeaking) {
            val out = max(0.28f, input.outputEnergy)
            return ChannelWaveTargets(out, out)
        }
        val mic = if (input.inputEnergy > 0.02f) max(0.26f, input.inputEnergy) else 0.16f
        return ChannelWaveTargets(mic, mic)
    }

    fun evaluateMicTransmitGate(input: MicGateInput): MicGateResult {
        if (input.micMuted) {
            return MicGateResult(canTransmit = false, nextBargeInStreak = 0, triggeredBargeIn = false)
        }

        val inCooldown = input.nowMs < input.echoCooldownUntilMs
        if (!input.isTranslatorSpeaking && !inCooldown) {
            return MicGateResult(canTransmit = true, nextBargeInStreak = 0, triggeredBargeIn = false)
        }

        if (!input.interruptibleVoice) {
            return MicGateResult(canTransmit = false, nextBargeInStreak = 0, triggeredBargeIn = false)
        }

        val profile = bargeInProfiles[input.bargeInSensitivity] ?: BargeInProfile(0.14f, 2)
        if (input.rms >= profile.threshold) {
            val nextStreak = input.bargeInStreak + 1
            if (nextStreak >= profile.requiredFrames) {
                return MicGateResult(
                    canTransmit = true,
                    nextBargeInStreak = nextStreak,
                    triggeredBargeIn = true,
                )
            }
            return MicGateResult(
                canTransmit = false,
                nextBargeInStreak = nextStreak,
                triggeredBargeIn = false,
            )
        }

        return MicGateResult(canTransmit = false, nextBargeInStreak = 0, triggeredBargeIn = false)
    }
}
