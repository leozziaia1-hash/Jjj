package com.kui.interpreter.audio

import android.annotation.SuppressLint
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.NoiseSuppressor
import android.util.Base64
import com.kui.interpreter.domain.AudioWaveMath
import com.kui.interpreter.domain.BargeInSensitivity
import com.kui.interpreter.domain.MicGateInput
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import kotlin.math.max

/**
 * Full-duplex 16 kHz input / 24 kHz output PCM16 audio engine with hardware AEC,
 * noise suppression, RMS metering, and configurable barge-in interruption.
 */
class FullDuplexAudioEngine(
    private val scope: CoroutineScope,
    private val onMicChunkBase64: (base64Pcm16k: String, rms: Float) -> Unit,
    private val onInputEnergy: (Float) -> Unit,
    private val onOutputEnergy: (Float) -> Unit,
    private val onSpeakingStateChanged: (Boolean) -> Unit,
    private val onBargeInTriggered: () -> Unit,
) {
    private var captureJob: Job? = null
    private var playbackJob: Job? = null

    private var audioRecord: AudioRecord? = null
    private var echoCanceler: AcousticEchoCanceler? = null
    private var noiseSuppressor: NoiseSuppressor? = null
    private var audioTrack: AudioTrack? = null

    private var playbackQueue = Channel<ByteArray>(capacity = 96)

    private val running = AtomicBoolean(false)
    private val micMuted = AtomicBoolean(false)
    private val translatorSpeaking = AtomicBoolean(false)
    private val interruptibleVoice = AtomicBoolean(true)
    private val echoCooldownUntilMs = AtomicLong(0L)

    @Volatile
    var bargeInSensitivity: BargeInSensitivity = BargeInSensitivity.MEDIUM

    @Volatile
    private var bargeInStreak: Int = 0

    fun setMicMuted(muted: Boolean) {
        micMuted.set(muted)
        if (muted) {
            onInputEnergy(0f)
        }
    }

    fun setInterruptibleVoice(enabled: Boolean) {
        interruptibleVoice.set(enabled)
    }

    @SuppressLint("MissingPermission")
    fun start(): Result<Unit> {
        if (running.get()) return Result.success(Unit)

        val minRecBuf = AudioRecord.getMinBufferSize(
            INPUT_SAMPLE_RATE,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT,
        )
        if (minRecBuf <= 0) {
            return Result.failure(IllegalStateException("El micrófono no soporta captura PCM de 16 kHz."))
        }

        val recBufferBytes = max(minRecBuf * 2, INPUT_FRAME_SAMPLES * 2 * 4)
        val record = try {
            AudioRecord(
                MediaRecorder.AudioSource.VOICE_COMMUNICATION,
                INPUT_SAMPLE_RATE,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT,
                recBufferBytes,
            )
        } catch (t: Throwable) {
            return Result.failure(t)
        }

        if (record.state != AudioRecord.STATE_INITIALIZED) {
            record.release()
            return Result.failure(IllegalStateException("No se pudo inicializar el micrófono."))
        }

        val minPlayBuf = AudioTrack.getMinBufferSize(
            OUTPUT_SAMPLE_RATE,
            AudioFormat.CHANNEL_OUT_MONO,
            AudioFormat.ENCODING_PCM_16BIT,
        )
        val playBufferBytes = max(minPlayBuf * 2, 4096)
        val track = AudioTrack.Builder()
            .setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build(),
            )
            .setAudioFormat(
                AudioFormat.Builder()
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setSampleRate(OUTPUT_SAMPLE_RATE)
                    .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                    .build(),
            )
            .setTransferMode(AudioTrack.MODE_STREAM)
            .setBufferSizeInBytes(playBufferBytes)
            .build()

        if (track.state != AudioTrack.STATE_INITIALIZED) {
            record.release()
            track.release()
            return Result.failure(IllegalStateException("No se pudo inicializar el altavoz de voz."))
        }

        if (AcousticEchoCanceler.isAvailable()) {
            echoCanceler = runCatching {
                AcousticEchoCanceler.create(record.audioSessionId)?.apply { enabled = true }
            }.getOrNull()
        }
        if (NoiseSuppressor.isAvailable()) {
            noiseSuppressor = runCatching {
                NoiseSuppressor.create(record.audioSessionId)?.apply { enabled = true }
            }.getOrNull()
        }

        audioRecord = record
        audioTrack = track
        playbackQueue = Channel(capacity = 96)
        bargeInStreak = 0
        running.set(true)

        record.startRecording()
        track.play()

        captureJob = scope.launch(Dispatchers.IO) {
            val shortBuf = ShortArray(INPUT_FRAME_SAMPLES)
            while (isActive && running.get()) {
                val read = record.read(shortBuf, 0, shortBuf.size, AudioRecord.READ_BLOCKING)
                if (read <= 0) continue

                val rms = AudioWaveMath.computePcm16Rms(shortBuf, read)
                val muted = micMuted.get()
                onInputEnergy(if (muted) 0f else rms)

                val gate = AudioWaveMath.evaluateMicTransmitGate(
                    MicGateInput(
                        micMuted = muted,
                        isTranslatorSpeaking = translatorSpeaking.get(),
                        nowMs = System.currentTimeMillis(),
                        echoCooldownUntilMs = echoCooldownUntilMs.get(),
                        interruptibleVoice = interruptibleVoice.get(),
                        bargeInSensitivity = bargeInSensitivity,
                        rms = rms,
                        bargeInStreak = bargeInStreak,
                    ),
                )
                bargeInStreak = gate.nextBargeInStreak

                if (gate.triggeredBargeIn) {
                    interruptPlaybackInternal()
                    onBargeInTriggered()
                }

                if (gate.canTransmit) {
                    val bytes = AudioWaveMath.shortsToLittleEndianBytes(shortBuf, read)
                    val encoded = Base64.encodeToString(bytes, Base64.NO_WRAP)
                    onMicChunkBase64(encoded, rms)
                }
            }
        }

        playbackJob = scope.launch(Dispatchers.IO) {
            var lastChunkMs = 0L
            for (pcmBytes in playbackQueue) {
                if (!running.get()) break
                if (!translatorSpeaking.getAndSet(true)) {
                    onSpeakingStateChanged(true)
                }
                val outRms = AudioWaveMath.computePcm16BytesRms(pcmBytes)
                onOutputEnergy(outRms)
                track.write(pcmBytes, 0, pcmBytes.size, AudioTrack.WRITE_BLOCKING)
                lastChunkMs = System.currentTimeMillis()
                if (playbackQueue.isEmpty) {
                    // Brief tail check before dropping speaking state
                    kotlinx.coroutines.delay(140)
                    if (playbackQueue.isEmpty && System.currentTimeMillis() - lastChunkMs >= 130) {
                        if (translatorSpeaking.getAndSet(false)) {
                            onSpeakingStateChanged(false)
                            onOutputEnergy(0f)
                            echoCooldownUntilMs.set(System.currentTimeMillis() + 320L)
                        }
                    }
                }
            }
        }

        return Result.success(Unit)
    }

    fun enqueuePcm24kBase64(base64Pcm: String) {
        if (!running.get() || base64Pcm.isEmpty()) return
        val bytes = runCatching { Base64.decode(base64Pcm, Base64.DEFAULT) }.getOrNull() ?: return
        if (bytes.isEmpty()) return
        playbackQueue.trySend(bytes)
    }

    fun interruptPlayback() {
        interruptPlaybackInternal()
    }

    private fun interruptPlaybackInternal() {
        while (playbackQueue.tryReceive().isSuccess) {
            // Drain pending audio chunks
        }
        runCatching {
            audioTrack?.let { track ->
                if (track.state == AudioTrack.STATE_INITIALIZED) {
                    track.pause()
                    track.flush()
                    track.play()
                }
            }
        }
        if (translatorSpeaking.getAndSet(false)) {
            onSpeakingStateChanged(false)
        }
        onOutputEnergy(0f)
        echoCooldownUntilMs.set(0L)
    }

    fun stop() {
        if (!running.getAndSet(false)) return
        captureJob?.cancel()
        playbackJob?.cancel()
        captureJob = null
        playbackJob = null

        playbackQueue.close()
        translatorSpeaking.set(false)
        onSpeakingStateChanged(false)
        onInputEnergy(0f)
        onOutputEnergy(0f)

        runCatching { echoCanceler?.release() }
        runCatching { noiseSuppressor?.release() }
        echoCanceler = null
        noiseSuppressor = null

        runCatching {
            audioRecord?.stop()
            audioRecord?.release()
        }
        audioRecord = null

        runCatching {
            audioTrack?.pause()
            audioTrack?.flush()
            audioTrack?.stop()
            audioTrack?.release()
        }
        audioTrack = null
    }

    companion object {
        const val INPUT_SAMPLE_RATE = 16_000
        const val OUTPUT_SAMPLE_RATE = 24_000
        private const val INPUT_FRAME_SAMPLES = 1024 // ~64ms at 16 kHz
    }
}
