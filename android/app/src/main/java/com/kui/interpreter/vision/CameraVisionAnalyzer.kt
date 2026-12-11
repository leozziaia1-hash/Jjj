package com.kui.interpreter.vision

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageFormat
import android.graphics.Matrix
import android.graphics.Rect
import android.graphics.YuvImage
import android.util.Base64
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import androidx.lifecycle.LifecycleOwner
import com.kui.interpreter.domain.AutoVisionInput
import com.kui.interpreter.domain.AutoVisionState
import com.kui.interpreter.domain.SmartVideoBudgetState
import com.kui.interpreter.domain.VisionSceneMath
import java.io.ByteArrayOutputStream
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import kotlin.math.max
import kotlin.math.min

class CameraVisionAnalyzer(
    private val context: Context,
    private val onFrameForStream: (base64Jpeg: String) -> Unit,
    private val onAutoScanFrame: (base64Jpeg: String) -> Unit,
    private val onFrameSkippedByBudget: () -> Unit,
    private val onError: (String) -> Unit,
) {
    private val analysisExecutor: ExecutorService = Executors.newSingleThreadExecutor()
    private var cameraProvider: ProcessCameraProvider? = null

    @Volatile
    private var lensFacing: Int = CameraSelector.LENS_FACING_BACK

    @Volatile
    var isPaused: Boolean = false

    @Volatile
    var isLiveSessionActive: Boolean = false

    @Volatile
    var isTranslatorSpeaking: Boolean = false

    @Volatile
    var lastModelOutputAtMs: Long = 0L

    @Volatile
    private var latestBase64Frame: String? = null

    private var smartBudgetState = SmartVideoBudgetState()
    private var autoVisionState = AutoVisionState()
    private var lastSampleAnalyzedAtMs = 0L

    fun startCamera(
        lifecycleOwner: LifecycleOwner,
        previewView: PreviewView,
        onStarted: () -> Unit,
    ) {
        val providerFuture = ProcessCameraProvider.getInstance(context)
        providerFuture.addListener(
            {
                try {
                    val provider = providerFuture.get()
                    cameraProvider = provider
                    bindUseCases(provider, lifecycleOwner, previewView)
                    onStarted()
                } catch (t: Throwable) {
                    onError(t.message ?: "No se pudo iniciar la cámara.")
                }
            },
            ContextCompat.getMainExecutor(context),
        )
    }

    fun flipCamera(
        lifecycleOwner: LifecycleOwner,
        previewView: PreviewView,
    ) {
        lensFacing = if (lensFacing == CameraSelector.LENS_FACING_BACK) {
            CameraSelector.LENS_FACING_FRONT
        } else {
            CameraSelector.LENS_FACING_BACK
        }
        val provider = cameraProvider ?: return
        bindUseCases(provider, lifecycleOwner, previewView)
    }

    fun captureLatestFrameBase64(): String? = latestBase64Frame

    fun stopCamera() {
        runCatching { cameraProvider?.unbindAll() }
        latestBase64Frame = null
        smartBudgetState = SmartVideoBudgetState()
        autoVisionState = AutoVisionState()
    }

    fun shutdown() {
        stopCamera()
        analysisExecutor.shutdown()
    }

    private fun bindUseCases(
        provider: ProcessCameraProvider,
        lifecycleOwner: LifecycleOwner,
        previewView: PreviewView,
    ) {
        val selector = CameraSelector.Builder()
            .requireLensFacing(lensFacing)
            .build()

        val preview = Preview.Builder().build().also {
            it.surfaceProvider = previewView.surfaceProvider
        }

        val analysis = ImageAnalysis.Builder()
            .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
            .build()

        analysis.setAnalyzer(analysisExecutor) { image ->
            try {
                processFrame(image)
            } finally {
                image.close()
            }
        }

        provider.unbindAll()
        provider.bindToLifecycle(lifecycleOwner, selector, preview, analysis)
    }

    private fun processFrame(image: ImageProxy) {
        if (isPaused) return
        val nowMs = System.currentTimeMillis()
        // Sample at ~1 FPS for low battery/bandwidth consumption
        if (nowMs - lastSampleAnalyzedAtMs < 950L) return
        lastSampleAnalyzedAtMs = nowMs

        val luma = extractLumaGrid(image, gridW = 24, gridH = 18)

        val budgetStep = VisionSceneMath.stepSmartVideoBudget(
            state = smartBudgetState,
            currentLuma = luma,
            nowMs = nowMs,
        )
        smartBudgetState = budgetStep.nextState

        var encodedJpeg: String? = null
        if (budgetStep.shouldSendVideo || latestBase64Frame == null) {
            encodedJpeg = encodeYuvImageProxyToJpegBase64(image, maxDim = 640, quality = 72)
            if (encodedJpeg != null) {
                latestBase64Frame = encodedJpeg
            }
        }

        if (!isLiveSessionActive) return

        if (budgetStep.shouldSendVideo) {
            val frame = encodedJpeg ?: latestBase64Frame
            if (frame != null) {
                onFrameForStream(frame)
            }
        } else {
            onFrameSkippedByBudget()
        }

        val autoStep = VisionSceneMath.stepAutoVisionState(
            state = autoVisionState,
            currentLuma = luma,
            input = AutoVisionInput(
                nowMs = nowMs,
                isTranslatorSpeaking = isTranslatorSpeaking,
                lastModelOutputAtMs = lastModelOutputAtMs,
            ),
        )
        autoVisionState = autoStep.nextState

        if (autoStep.shouldAutoScan) {
            val frame = encodedJpeg ?: encodeYuvImageProxyToJpegBase64(image, maxDim = 640, quality = 72)
            if (frame != null) {
                latestBase64Frame = frame
                onAutoScanFrame(frame)
            }
        }
    }

    private fun extractLumaGrid(image: ImageProxy, gridW: Int, gridH: Int): ByteArray {
        val yPlane = image.planes[0]
        val buffer = yPlane.buffer
        val rowStride = yPlane.rowStride
        val pixelStride = yPlane.pixelStride
        val width = image.width
        val height = image.height

        val out = ByteArray(gridW * gridH)
        for (gy in 0 until gridH) {
            val y = min(height - 1, (gy * height) / gridH)
            for (gx in 0 until gridW) {
                val x = min(width - 1, (gx * width) / gridW)
                val idx = y * rowStride + x * pixelStride
                if (idx in 0 until buffer.limit()) {
                    out[gy * gridW + gx] = buffer.get(idx)
                }
            }
        }
        return out
    }

    private fun encodeYuvImageProxyToJpegBase64(
        image: ImageProxy,
        maxDim: Int,
        quality: Int,
    ): String? {
        if (image.planes.size < 3) return null
        val nv21 = yuv420888ToNv21(image)
        val yuvImage = YuvImage(nv21, ImageFormat.NV21, image.width, image.height, null)
        val rawJpegOut = ByteArrayOutputStream()
        yuvImage.compressToJpeg(Rect(0, 0, image.width, image.height), 85, rawJpegOut)
        val rawBytes = rawJpegOut.toByteArray()

        val decoded = BitmapFactory.decodeByteArray(rawBytes, 0, rawBytes.size) ?: return null
        val rotation = image.imageInfo.rotationDegrees
        val matrix = Matrix()
        if (rotation != 0) {
            matrix.postRotate(rotation.toFloat())
        }

        val scale = min(1f, maxDim.toFloat() / max(decoded.width, decoded.height).toFloat())
        if (scale < 1f) {
            matrix.postScale(scale, scale)
        }

        val finalBitmap = if (rotation != 0 || scale < 1f) {
            Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, matrix, true).also {
                if (it !== decoded) decoded.recycle()
            }
        } else {
            decoded
        }

        val out = ByteArrayOutputStream()
        finalBitmap.compress(Bitmap.CompressFormat.JPEG, quality, out)
        finalBitmap.recycle()
        return Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
    }

    private fun yuv420888ToNv21(image: ImageProxy): ByteArray {
        val width = image.width
        val height = image.height
        val ySize = width * height
        val uvSize = width * height / 4
        val nv21 = ByteArray(ySize + uvSize * 2)

        val yPlane = image.planes[0]
        val uPlane = image.planes[1]
        val vPlane = image.planes[2]

        val yBuffer = yPlane.buffer
        val uBuffer = uPlane.buffer
        val vBuffer = vPlane.buffer

        var pos = 0
        val yRowStride = yPlane.rowStride
        val yPixelStride = yPlane.pixelStride
        for (row in 0 until height) {
            for (col in 0 until width) {
                nv21[pos++] = yBuffer.get(row * yRowStride + col * yPixelStride)
            }
        }

        val uvRowStride = vPlane.rowStride
        val uvPixelStride = vPlane.pixelStride
        val uRowStride = uPlane.rowStride
        val uPixelStride = uPlane.pixelStride

        for (row in 0 until height / 2) {
            for (col in 0 until width / 2) {
                val vIdx = row * uvRowStride + col * uvPixelStride
                val uIdx = row * uRowStride + col * uPixelStride
                nv21[pos++] = vBuffer.get(vIdx)
                nv21[pos++] = uBuffer.get(uIdx)
            }
        }
        return nv21
    }
}
