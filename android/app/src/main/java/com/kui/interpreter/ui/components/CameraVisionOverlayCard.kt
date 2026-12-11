package com.kui.interpreter.ui.components

import android.view.ViewGroup
import androidx.camera.view.PreviewView
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.CameraAlt
import androidx.compose.material.icons.rounded.Cameraswitch
import androidx.compose.material.icons.rounded.DocumentScanner
import androidx.compose.material.icons.rounded.Pause
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.kui.interpreter.ui.theme.AmberGold
import com.kui.interpreter.ui.theme.EmeraldLive
import com.kui.interpreter.ui.theme.GlassSurface
import com.kui.interpreter.ui.theme.RoseAlert
import com.kui.interpreter.ui.theme.SkyCyan
import com.kui.interpreter.ui.theme.TextPrimary
import com.kui.interpreter.ui.theme.TextSecondary

@Composable
fun CameraVisionOverlayCard(
    hasCameraPermission: Boolean,
    cameraActive: Boolean,
    cameraPaused: Boolean,
    cameraError: String?,
    framesSent: Int,
    framesSaved: Int,
    isLiveSession: Boolean,
    visionScanning: Boolean,
    onRequestCameraPermission: () -> Unit,
    onBindPreview: (androidx.lifecycle.LifecycleOwner, PreviewView) -> Unit,
    onTogglePause: () -> Unit,
    onFlipCamera: (androidx.lifecycle.LifecycleOwner, PreviewView) -> Unit,
    onScanVision: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val lifecycleOwner = LocalLifecycleOwner.current
    var previewRef by remember { mutableStateOf<PreviewView?>(null) }

    val borderBrush = Brush.linearGradient(
        listOf(AmberGold.copy(alpha = 0.45f), Color.White.copy(alpha = 0.25f), SkyCyan.copy(alpha = 0.52f)),
    )

    Surface(
        shape = RoundedCornerShape(18.dp),
        color = GlassSurface,
        border = BorderStroke(1.dp, borderBrush),
        shadowElevation = 16.dp,
        modifier = modifier.width(172.dp),
    ) {
        Column {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .aspectRatio(4f / 3f)
                    .background(Color(0xFF0A0F1A)),
                contentAlignment = Alignment.Center,
            ) {
                if (hasCameraPermission) {
                    AndroidView(
                        factory = { ctx ->
                            PreviewView(ctx).apply {
                                layoutParams = ViewGroup.LayoutParams(
                                    ViewGroup.LayoutParams.MATCH_PARENT,
                                    ViewGroup.LayoutParams.MATCH_PARENT,
                                )
                                scaleType = PreviewView.ScaleType.FILL_CENTER
                                previewRef = this
                                onBindPreview(lifecycleOwner, this)
                            }
                        },
                        update = { pv ->
                            previewRef = pv
                            if (!cameraActive && cameraError == null) {
                                onBindPreview(lifecycleOwner, pv)
                            }
                        },
                        modifier = Modifier.fillMaxSize(),
                    )
                } else {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                        modifier = Modifier
                            .clickable { onRequestCameraPermission() }
                            .padding(10.dp),
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.CameraAlt,
                            contentDescription = "Activar cámara",
                            tint = SkyCyan,
                            modifier = Modifier.size(22.dp),
                        )
                        Text(
                            text = "Activar cámara",
                            color = TextPrimary,
                            fontSize = 11.sp,
                            fontWeight = FontWeight.Medium,
                        )
                    }
                }

                if (cameraPaused && cameraActive) {
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .background(Color(0xAA070A12)),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = "En pausa",
                            color = AmberGold,
                            fontSize = 11.sp,
                            fontWeight = FontWeight.SemiBold,
                        )
                    }
                }

                if (cameraError != null) {
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .background(Color(0xCC1A0F16))
                            .padding(8.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = cameraError,
                            color = RoseAlert,
                            fontSize = 10.sp,
                            lineHeight = 13.sp,
                        )
                    }
                }

                // Live indicator badge
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                    modifier = Modifier
                        .align(Alignment.TopStart)
                        .padding(6.dp)
                        .clip(RoundedCornerShape(999.dp))
                        .background(Color(0xB3050912))
                        .padding(horizontal = 7.dp, vertical = 3.dp),
                ) {
                    Box(
                        modifier = Modifier
                            .size(6.dp)
                            .background(
                                if (cameraActive && !cameraPaused) EmeraldLive else TextSecondary,
                                CircleShape,
                            ),
                    )
                    Text(
                        text = if (isLiveSession) "${framesSent}f · -$framesSaved" else "Visión",
                        color = TextPrimary,
                        fontSize = 9.5.sp,
                        fontWeight = FontWeight.Medium,
                    )
                }
            }

            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 8.dp, vertical = 6.dp),
            ) {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Box(
                        contentAlignment = Alignment.Center,
                        modifier = Modifier
                            .size(28.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .background(Color.White.copy(alpha = 0.08f))
                            .clickable(enabled = cameraActive) { onTogglePause() },
                    ) {
                        Icon(
                            imageVector = if (cameraPaused) Icons.Rounded.PlayArrow else Icons.Rounded.Pause,
                            contentDescription = if (cameraPaused) "Reanudar" else "Pausar",
                            tint = TextPrimary,
                            modifier = Modifier.size(16.dp),
                        )
                    }
                    Box(
                        contentAlignment = Alignment.Center,
                        modifier = Modifier
                            .size(28.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .background(Color.White.copy(alpha = 0.08f))
                            .clickable(enabled = cameraActive) {
                                previewRef?.let { onFlipCamera(lifecycleOwner, it) }
                            },
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.Cameraswitch,
                            contentDescription = "Cambiar cámara",
                            tint = TextPrimary,
                            modifier = Modifier.size(15.dp),
                        )
                    }
                }

                Surface(
                    shape = RoundedCornerShape(8.dp),
                    color = SkyCyan.copy(alpha = if (isLiveSession && !visionScanning) 0.22f else 0.08f),
                    border = BorderStroke(1.dp, SkyCyan.copy(alpha = 0.42f)),
                    modifier = Modifier
                        .clip(RoundedCornerShape(8.dp))
                        .clickable(enabled = isLiveSession && cameraActive && !visionScanning) {
                            onScanVision()
                        },
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 5.dp),
                    ) {
                        if (visionScanning) {
                            CircularProgressIndicator(
                                color = SkyCyan,
                                strokeWidth = 1.5.dp,
                                modifier = Modifier.size(11.dp),
                            )
                        } else {
                            Icon(
                                imageVector = Icons.Rounded.DocumentScanner,
                                contentDescription = "Leer texto ahora",
                                tint = SkyCyan,
                                modifier = Modifier.size(12.dp),
                            )
                        }
                        Text(
                            text = if (visionScanning) "Leyendo" else "Leer",
                            color = TextPrimary,
                            fontSize = 10.5.sp,
                            fontWeight = FontWeight.SemiBold,
                        )
                    }
                }
            }
        }
    }
}
