import { Camera, ScanText, SwitchCamera, Video, VideoOff } from 'lucide-react';

interface CameraVisionCardProps {
  videoRef: (el: HTMLVideoElement | null) => void;
  cameraActive: boolean;
  cameraPaused: boolean;
  cameraError: string | null;
  framesSent: number;
  framesSaved?: number;
  isLiveSession: boolean;
  visionScanning?: boolean;
  hasMeetingPanel?: boolean;
  onStartCamera: () => void;
  onTogglePause: () => void;
  onFlipCamera: () => void;
  onScanVision: () => void;
}

export function CameraVisionCard({
  videoRef,
  cameraActive,
  cameraPaused,
  cameraError,
  framesSent,
  framesSaved = 0,
  isLiveSession,
  visionScanning = false,
  hasMeetingPanel = false,
  onStartCamera,
  onTogglePause,
  onFlipCamera,
  onScanVision,
}: CameraVisionCardProps) {
  const isStreamingFrames = cameraActive && !cameraPaused && isLiveSession;
  const portraitWidthClass = hasMeetingPanel
    ? '[@media(min-height:560px)]:w-[148px]'
    : '[@media(min-height:560px)]:w-[154px]';

  return (
    <aside
      aria-label="Visión en vivo"
      data-testid="camera-vision-card"
      className={`pointer-events-auto absolute z-10 [@media(min-height:560px)]:top-[114px] [@media(min-height:560px)]:left-3 sm:[@media(min-height:560px)]:top-[74px] sm:[@media(min-height:560px)]:left-6 ${portraitWidthClass} sm:[@media(min-height:560px)]:w-[276px] [@media(max-height:559px)_and_(min-width:640px)]:bottom-2.5 [@media(max-height:559px)_and_(min-width:640px)]:left-3 [@media(max-height:559px)_and_(min-width:640px)]:w-[242px] [@media(max-height:559px)_and_(max-width:639px)]:top-[102px] [@media(max-height:559px)_and_(max-width:639px)]:left-3 [@media(max-height:559px)_and_(max-width:639px)]:w-[164px] rounded-[20px] p-[1.25px] bg-[linear-gradient(115deg,rgba(251,191,36,0.44)_0%,rgba(255,255,255,0.26)_50%,rgba(56,189,248,0.52)_100%)] shadow-[0_22px_55px_-12px_rgba(0,0,0,0.92)]`}
    >
      <div className="relative overflow-hidden rounded-[18.75px] bg-[#050912]/80 p-1.5 sm:p-2 backdrop-blur-2xl shadow-[inset_0_1px_0_rgba(255,255,255,0.22)] [@media(max-height:559px)_and_(min-width:640px)]:flex [@media(max-height:559px)_and_(min-width:640px)]:items-stretch [@media(max-height:559px)_and_(min-width:640px)]:gap-2 [@media(max-height:559px)_and_(min-width:640px)]:p-1.5">
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-6 top-0 h-px bg-gradient-to-r from-transparent via-white/40 to-transparent"
        />

        {/* Video Frame Container */}
        <div className="relative aspect-[16/10] w-full overflow-hidden rounded-[12px] bg-[#090f1d] border border-white/[0.08] [@media(max-height:559px)_and_(min-width:640px)]:w-[150px] [@media(max-height:559px)_and_(min-width:640px)]:h-[88px] [@media(max-height:559px)_and_(min-width:640px)]:aspect-auto [@media(max-height:559px)_and_(min-width:640px)]:shrink-0">
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            onLoadedMetadata={(e) => {
              void e.currentTarget.play().catch(() => {});
            }}
            className={`h-full w-full object-cover transition-opacity duration-200 ${
              cameraActive && !cameraPaused ? 'opacity-100' : 'opacity-0'
            }`}
          />

          {(!cameraActive || cameraPaused) && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 px-2 text-center">
              <Camera className="h-4 w-4 text-sky-300/80" aria-hidden="true" />
              {cameraError ? (
                <>
                  <span className="text-[10px] leading-tight text-rose-200 line-clamp-2">
                    {cameraError}
                  </span>
                  <button
                    type="button"
                    onClick={onStartCamera}
                    className="rounded-md bg-white/[0.1] px-2.5 py-0.5 text-[10.5px] font-medium text-slate-100 hover:bg-white/[0.18] cursor-pointer whitespace-nowrap"
                  >
                    Reintentar
                  </button>
                </>
              ) : cameraPaused ? (
                <span className="text-[10.5px] text-slate-300/80">Pausada</span>
              ) : (
                <button
                  type="button"
                  onClick={onStartCamera}
                  className="rounded-md bg-sky-400/15 border border-sky-300/30 px-2.5 py-0.5 text-[10.5px] font-medium text-sky-100 hover:bg-sky-400/25 cursor-pointer whitespace-nowrap"
                >
                  Activar
                </button>
              )}
            </div>
          )}

          {cameraActive && !cameraPaused && (
            <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/25 to-transparent px-2 py-0.5">
              <span
                className={`text-[9.5px] font-medium tracking-[0.03em] tabular-nums ${
                  visionScanning ? 'text-amber-200' : 'text-slate-100/95'
                }`}
              >
                {visionScanning
                  ? 'Analizando…'
                  : isStreamingFrames
                    ? framesSent > 0
                      ? framesSaved > 0
                        ? 'Auto · Ahorro'
                        : 'Auto · 1 FPS'
                      : 'Iniciando…'
                    : 'Vista previa'}
              </span>
            </div>
          )}
        </div>

        {/* Camera Controls & Caption */}
        <div className="mt-1.5 flex items-center justify-between gap-1.5 [@media(max-height:559px)_and_(min-width:640px)]:mt-0 [@media(max-height:559px)_and_(min-width:640px)]:flex-1 [@media(max-height:559px)_and_(min-width:640px)]:min-w-0 [@media(max-height:559px)_and_(min-width:640px)]:flex-col [@media(max-height:559px)_and_(min-width:640px)]:items-stretch [@media(max-height:559px)_and_(min-width:640px)]:justify-between [@media(max-height:559px)_and_(min-width:640px)]:py-0.5">
          <div className="min-w-0">
            <p className="font-display text-[11px] sm:text-[11.5px] font-medium text-slate-100 truncate">
              Visión Kui
            </p>
            <p
              className={`text-[10px] truncate ${
                cameraError
                  ? 'hidden [@media(max-height:559px)_and_(min-width:640px)]:block sm:block text-rose-200/90'
                  : 'hidden sm:block [@media(max-height:559px)]:hidden text-slate-400'
              }`}
            >
              {cameraError
                ? cameraError
                : visionScanning
                  ? 'Leyendo imagen…'
                  : isStreamingFrames
                    ? 'Lectura automática'
                    : 'Pulsa Iniciar abajo'}
            </p>
          </div>

          <div className="flex items-center gap-1 shrink-0 [@media(max-height:559px)_and_(min-width:640px)]:flex-wrap [@media(max-height:559px)_and_(min-width:640px)]:justify-start">
            {isStreamingFrames && (
              <button
                type="button"
                onClick={onScanVision}
                aria-label="Traducir vista ahora"
                title="Leer y traducir lo visible ahora"
                className={`inline-flex h-7 sm:h-8 items-center gap-1 rounded-lg border px-1.5 sm:px-2 text-[10.5px] font-medium cursor-pointer transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/75 ${
                  visionScanning
                    ? 'border-amber-300/65 bg-amber-400/30 text-white'
                    : 'border-amber-300/35 bg-amber-400/15 text-amber-100 hover:bg-amber-400/25'
                }`}
              >
                <ScanText className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline [@media(max-height:559px)]:hidden">Leer</span>
              </button>
            )}
            <button
              type="button"
              onClick={onFlipCamera}
              aria-label="Cambiar cámara"
              title="Cambiar cámara"
              className="inline-flex h-7 w-7 sm:h-8 sm:w-8 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.04] text-slate-300 hover:bg-white/[0.1] hover:text-white cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/75"
            >
              <SwitchCamera className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onTogglePause}
              aria-label={cameraPaused || !cameraActive ? 'Activar cámara' : 'Pausar cámara'}
              title={cameraPaused || !cameraActive ? 'Activar cámara' : 'Pausar cámara'}
              className={`inline-flex h-7 w-7 sm:h-8 sm:w-8 items-center justify-center rounded-lg border cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/75 ${
                cameraActive && !cameraPaused
                  ? 'border-sky-300/35 bg-sky-400/15 text-sky-200 hover:bg-sky-400/25'
                  : 'border-white/[0.08] bg-white/[0.04] text-slate-300 hover:bg-white/[0.1] hover:text-white'
              }`}
            >
              {cameraActive && !cameraPaused ? (
                <Video className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <VideoOff className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
}
