# Intérprete IA - Kui (Android Nativo)

Aplicación nativa Android desarrollada en **Kotlin**, **Jetpack Compose (Material 3)**, **SceneView 3D (Filament)**, **CameraX**, **AudioRecord/AudioTrack Full-Duplex** y **Android Keystore AES-256**.

## Estructura

- `app/src/main/assets/models/avatar.glb`: Modelo 3D nativo de Kui incluido en el APK.
- `domain/`: Lógica pura de detección de idioma, matemáticas de onda acústica, detección de escena visual, modos de reunión, privacidad y exportación `.md`/`.json`.
- `data/EncryptedSessionStore.kt`: Persistencia local cifrada con `EncryptedSharedPreferences` + `MasterKey` AES-256-GCM en Android Keystore, modo efímero y temporizador de caducidad automática.
- `network/KuiBackendClient.kt`: Cliente OkHttp + WebSocket con gestión de cookies (`kui_sid`), cabecera `Origin`, traducción rápida y reconexión/rollover automático.
- `audio/FullDuplexAudioEngine.kt`: Captura PCM16 a 16 kHz con `AcousticEchoCanceler` + `NoiseSuppressor` de hardware, reproducción a 24 kHz y *barge-in* configurable.
- `vision/CameraVisionAnalyzer.kt`: CameraX con muestreo YUV de luminancia para ahorrar batería/fotogramas y lectura proactiva de textos.
- `ui/`: Interfaz Compose oscura obsidiana (`#070A12`) con escenario 3D, ondas acústicas a 60 fps, cámara PiP, acta de reunión y Centro de Privacidad.

## Cómo abrir y compilar en Android Studio

1. Abre la carpeta `android/` directamente en **Android Studio** (Ladybug / Koala o superior con JDK 17).
2. Ejecuta el servidor backend Kui en tu máquina (`npm run dev` en la raíz del proyecto, puerto `3000`) o configura tu servidor HTTPS en `android/local.properties`:
   ```properties
   KUI_BACKEND_BASE_URL=https://tu-servidor-kui.com
   ```
   *(Por defecto apunta a `http://10.0.2.2:3000`, que conecta automáticamente desde el emulador de Android al servidor local en el puerto 3000).*
3. Sincroniza Gradle y pulsa **Run** sobre un emulador o teléfono físico Android (API 26+).
