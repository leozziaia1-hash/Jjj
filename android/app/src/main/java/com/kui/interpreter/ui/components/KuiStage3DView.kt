package com.kui.interpreter.ui.components

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Fill
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.kui.interpreter.domain.AudioWaveMath
import com.kui.interpreter.domain.ChannelWaveInput
import com.kui.interpreter.domain.SpokenLanguage
import com.kui.interpreter.ui.theme.AmberGold
import com.kui.interpreter.ui.theme.ObsidianBg
import com.kui.interpreter.ui.theme.SkyCyan
import com.kui.interpreter.ui.theme.TextSecondary
import io.github.sceneview.Scene
import io.github.sceneview.math.Position
import io.github.sceneview.math.Rotation
import io.github.sceneview.node.ModelNode
import io.github.sceneview.rememberCameraNode
import io.github.sceneview.rememberEngine
import io.github.sceneview.rememberModelLoader
import io.github.sceneview.rememberNodes
import kotlin.math.sin

@Composable
fun KuiStage3DView(
    isActiveSession: Boolean,
    isTranslatorSpeaking: Boolean,
    activeLang: SpokenLanguage?,
    speakingLang: SpokenLanguage?,
    inputEnergy: Float,
    outputEnergy: Float,
    modifier: Modifier = Modifier,
) {
    var avatarLoaded by remember { mutableStateOf(false) }
    var stageError by remember { mutableStateOf(false) }

    var timeSec by remember { mutableFloatStateOf(0f) }
    var esEnergySmooth by remember { mutableFloatStateOf(0f) }
    var enEnergySmooth by remember { mutableFloatStateOf(0f) }

    val esBars = remember { FloatArray(18) }
    val enBars = remember { FloatArray(18) }

    val targets = AudioWaveMath.computeChannelWaveTargets(
        ChannelWaveInput(
            isActiveSession = isActiveSession,
            isTranslatorSpeaking = isTranslatorSpeaking,
            activeLang = activeLang,
            speakingLang = speakingLang,
            inputEnergy = inputEnergy,
            outputEnergy = outputEnergy,
        ),
    )

    // 60fps animation clock driving both the 3D avatar subtle motion and the lateral soundwaves
    LaunchedEffect(Unit) {
        var lastNs = 0L
        while (true) {
            withFrameNanos { frameNs ->
                if (lastNs != 0L) {
                    val dt = ((frameNs - lastNs) / 1_000_000_000.0).toFloat().coerceIn(0f, 0.05f)
                    timeSec += dt
                    esEnergySmooth = AudioWaveMath.smoothDamp(esEnergySmooth, targets.esTargetEnergy, 10f, dt)
                    enEnergySmooth = AudioWaveMath.smoothDamp(enEnergySmooth, targets.enTargetEnergy, 10f, dt)
                }
                lastNs = frameNs
            }
        }
    }

    val sceneEngine = rememberEngine()
    val modelLoader = rememberModelLoader(sceneEngine)
    val cameraNode = rememberCameraNode(sceneEngine) {
        position = Position(x = 0f, y = 0.25f, z = 2.65f)
    }
    var avatarNode by remember { mutableStateOf<ModelNode?>(null) }

    LaunchedEffect(modelLoader) {
        val loader = modelLoader ?: return@LaunchedEffect
        val loaded = runCatching {
            val instance = loader.createModelInstance(assetFileLocation = "models/avatar.glb")
            ModelNode(
                modelInstance = instance,
                scaleToUnits = 1.65f,
                centerOrigin = Position(x = 0f, y = -0.1f, z = 0f),
            )
        }
        loaded.onSuccess { node ->
            avatarNode = node
            avatarLoaded = true
        }.onFailure {
            stageError = true
        }
    }

    // Apply subtle breathing & speech-reactive tilt to the 3D character node
    LaunchedEffect(timeSec, isTranslatorSpeaking, esEnergySmooth, enEnergySmooth) {
        val node = avatarNode ?: return@LaunchedEffect
        val speechBoost = if (isTranslatorSpeaking) (esEnergySmooth + enEnergySmooth) * 0.5f else 0f
        val bobY = sin(timeSec * 1.9f) * 0.032f + speechBoost * 0.025f
        val yawDeg = sin(timeSec * 0.85f) * 4.5f
        val pitchDeg = if (isTranslatorSpeaking) sin(timeSec * 6.5f) * (2.5f + speechBoost * 4f) else 0f
        node.position = Position(x = 0f, y = bobY, z = 0f)
        node.rotation = Rotation(x = pitchDeg, y = yawDeg, z = 0f)
    }

    Box(
        modifier = modifier
            .fillMaxSize()
            .background(
                Brush.radialGradient(
                    colors = listOf(
                        Color(0xFF0F1A2E),
                        ObsidianBg,
                    ),
                ),
            ),
    ) {
        // Warm amber left glow + cool cyan right glow
        Canvas(modifier = Modifier.fillMaxSize()) {
            drawCircle(
                brush = Brush.radialGradient(
                    colors = listOf(AmberGold.copy(alpha = 0.14f + esEnergySmooth * 0.14f), Color.Transparent),
                    center = Offset(size.width * 0.14f, size.height * 0.52f),
                    radius = size.minDimension * 0.55f,
                ),
                center = Offset(size.width * 0.14f, size.height * 0.52f),
                radius = size.minDimension * 0.55f,
            )
            drawCircle(
                brush = Brush.radialGradient(
                    colors = listOf(SkyCyan.copy(alpha = 0.15f + enEnergySmooth * 0.15f), Color.Transparent),
                    center = Offset(size.width * 0.86f, size.height * 0.52f),
                    radius = size.minDimension * 0.55f,
                ),
                center = Offset(size.width * 0.86f, size.height * 0.52f),
                radius = size.minDimension * 0.55f,
            )
        }

        // Native 3D GLB Avatar via SceneView
        val node = avatarNode
        if (!stageError && node != null) {
            val childNodes = rememberNodes { add(node) }
            Scene(
                modifier = Modifier.fillMaxSize(),
                engine = sceneEngine,
                modelLoader = modelLoader,
                cameraNode = cameraNode,
                childNodes = childNodes,
                isOpaque = false,
            )
        }

        // Lateral Curvilinear Ribbons + Sculpted Equalizer Bars (Left = ES Amber, Right = EN Cyan)
        Canvas(modifier = Modifier.fillMaxSize()) {
            val w = size.width
            val h = size.height
            val centerY = h * 0.56f

            AudioWaveMath.computeWaveBarHeights(esBars, timeSec.toDouble(), esEnergySmooth, isActiveSession, 0.0)
            AudioWaveMath.computeWaveBarHeights(enBars, timeSec.toDouble(), enEnergySmooth, isActiveSession, 1.8)

            // Left channel (Español - Warm Amber)
            drawChannelRibbonAndBars(
                startX = w * 0.04f,
                endX = w * 0.30f,
                baselineY = centerY,
                maxAmplitude = h * 0.085f,
                timeSec = timeSec.toDouble(),
                energy = esEnergySmooth,
                isActive = isActiveSession,
                phaseOffset = 0.0,
                bars = esBars,
                primaryColor = AmberGold,
            )

            // Right channel (English - Sky Cyan)
            drawChannelRibbonAndBars(
                startX = w * 0.70f,
                endX = w * 0.96f,
                baselineY = centerY,
                maxAmplitude = h * 0.085f,
                timeSec = timeSec.toDouble(),
                energy = enEnergySmooth,
                isActive = isActiveSession,
                phaseOffset = 1.8,
                bars = enBars,
                primaryColor = SkyCyan,
            )
        }

        if (!avatarLoaded && !stageError) {
            Surface(
                color = Color(0xBF050912),
                shape = RoundedCornerShape(999.dp),
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .padding(top = 68.dp),
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                ) {
                    Box(
                        modifier = Modifier
                            .size(6.dp)
                            .background(SkyCyan, CircleShape),
                    )
                    Text(
                        text = "Cargando avatar 3D…",
                        color = TextSecondary,
                        fontSize = 11.sp,
                    )
                }
            }
        }
    }
}

private fun androidx.compose.ui.graphics.drawscope.DrawScope.drawChannelRibbonAndBars(
    startX: Float,
    endX: Float,
    baselineY: Float,
    maxAmplitude: Float,
    timeSec: Double,
    energy: Float,
    isActive: Boolean,
    phaseOffset: Double,
    bars: FloatArray,
    primaryColor: Color,
) {
    val span = (endX - startX).coerceAtLeast(1f)
    val steps = 28
    val upperPath = Path()
    val lowerPts = ArrayList<Offset>(steps + 1)

    for (i in 0..steps) {
        val norm = i.toFloat() / steps
        val x = startX + span * norm
        val sample = AudioWaveMath.evaluateCurvilinearWaveOffset(
            norm = norm,
            time = timeSec,
            energy = energy,
            isActive = isActive,
            phaseOffset = phaseOffset,
        )
        val cy = baselineY + sample.centerY * maxAmplitude * 2.1f
        val hw = (sample.halfWidth * maxAmplitude * 1.4f).coerceAtLeast(1.2f)
        if (i == 0) upperPath.moveTo(x, cy - hw) else upperPath.lineTo(x, cy - hw)
        lowerPts.add(Offset(x, cy + hw))
    }
    for (i in lowerPts.lastIndex downTo 0) {
        upperPath.lineTo(lowerPts[i].x, lowerPts[i].y)
    }
    upperPath.close()

    drawPath(
        path = upperPath,
        brush = Brush.horizontalGradient(
            colors = listOf(
                primaryColor.copy(alpha = 0.08f),
                primaryColor.copy(alpha = 0.36f + energy * 0.32f),
                primaryColor.copy(alpha = 0.08f),
            ),
            startX = startX,
            endX = endX,
        ),
        style = Fill,
    )

    val barCount = bars.size
    val barStep = span / barCount
    val barWidth = (barStep * 0.44f).coerceAtLeast(2.2f)
    for (i in 0 until barCount) {
        val barH = bars[i] * maxAmplitude * 0.58f
        val bx = startX + i * barStep + (barStep - barWidth) * 0.5f
        drawRoundRect(
            color = primaryColor.copy(alpha = if (isActive) 0.85f else 0.35f),
            topLeft = Offset(bx, baselineY - barH * 0.5f),
            size = Size(barWidth, barH),
            cornerRadius = CornerRadius(barWidth * 0.5f, barWidth * 0.5f),
        )
    }
}
