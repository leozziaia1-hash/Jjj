import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Info, Maximize2, Minimize2, Shield } from 'lucide-react';
import {
  mountTranslatorStage,
  type TranslatorStageController,
} from './three/translatorStage';
import { MAX_RECONNECT_ATTEMPTS, useLiveTranslator } from './hooks/useLiveTranslator';
import { LiveTranscriptCard } from './components/LiveTranscriptCard';
import { TranslationDock } from './components/TranslationDock';
import { ModeSelector } from './components/ModeSelector';
import { CameraVisionCard } from './components/CameraVisionCard';
import { MeetingWorkspacePanel } from './components/MeetingWorkspacePanel';
import { PrivacyConsentDialog } from './components/PrivacyConsentDialog';
import { PrivacyTrustModal } from './components/PrivacyTrustModal';
import {
  modeUsesMeetingTools,
  modeUsesVision,
  type KeyPointItem,
} from './utils/interpreterModes';

export default function App() {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<TranslatorStageController | null>(null);

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [webglLost, setWebglLost] = useState(false);
  const [avatarLoaded, setAvatarLoaded] = useState(false);
  const [avatarProgress, setAvatarProgress] = useState(0);
  const [privacyOpen, setPrivacyOpen] = useState(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('privacy') === 'open';
  });

  const {
    mode,
    setMode,
    contextConfig,
    updateContextConfig,
    contextSynced,
    keyPoints,
    addManualKeyPoint,
    removeKeyPoint,
    clearKeyPoints,
    history,
    clearHistory,
    cameraActive,
    cameraPaused,
    cameraError,
    framesSent,
    visionScanning,
    bindVideoRef,
    startCamera,
    toggleCamera,
    flipCamera,
    scanVision,
    micMuted,
    toggleMicMute,
    status,
    errorMessage,
    warningMessage,
    clearWarning,
    activeLang,
    speakingLang,
    isTranslatorSpeaking,
    captions,
    toggleSession,
    clearError,
    privacySettings,
    updatePrivacySettings,
    encryptionActive,
    storageNotice,
    clearStorageNotice,
    consentModalOpen,
    acceptPrivacyConsent,
    dismissConsentModal,
    purgeAllData,
    exportSession,
    sessionUsage,
    reconnectAttempt,
    translateQuickText,
    meetingSummary,
    summaryLoading,
    generateMeetingSummary,
    clearMeetingSummary,
  } = useLiveTranslator(stageRef);

  const esHighlighted = activeLang === 'es' || (isTranslatorSpeaking && speakingLang === 'es');
  const enHighlighted = activeLang === 'en' || (isTranslatorSpeaking && speakingLang === 'en');

  // Mount Three.js 3D Translator + Lateral Soundwaves once
  useEffect(() => {
    const container = canvasMountRef.current;
    if (!container) return;

    const controller = mountTranslatorStage(container, setWebglLost, (info) => {
      setAvatarLoaded(info.loaded);
      setAvatarProgress(info.progress);
    });
    stageRef.current = controller;

    return () => {
      controller.dispose();
      stageRef.current = null;
    };
  }, []);

  // Sync native fullscreen state when user presses Esc
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const handleToggleFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        setIsFullscreen(false);
      } else {
        const target = rootRef.current ?? document.documentElement;
        if (target.requestFullscreen) {
          await target.requestFullscreen();
          setIsFullscreen(true);
        } else {
          setIsFullscreen((prev) => !prev);
        }
      }
    } catch {
      // Graceful fallback when running inside a restricted iframe
      setIsFullscreen((prev) => !prev);
    }
  }, []);

  const isDemoCaptions = useMemo(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('captions') === 'demo';
  }, []);

  const displayedCaptions = isDemoCaptions && !captions.heardText && !captions.translatedText
    ? {
        heardText: 'Hola Kui, ¿puedes ayudarme a pedir un café con leche por favor?',
        translatedText: 'Hi Kui, could you help me order a latte please?',
        sourceLang: 'es' as const,
        targetLang: 'en' as const,
      }
    : captions;

  const effectiveStatus = isDemoCaptions && status === 'idle' ? 'listening' : status;
  const effectiveSpeaking = isDemoCaptions && status === 'idle' ? true : isTranslatorSpeaking;
  const effectiveActiveLang = isDemoCaptions && !activeLang ? 'es' : activeLang;
  const effectiveSpeakingLang = isDemoCaptions && !speakingLang ? 'en' : speakingLang;

  const isListening = effectiveStatus === 'listening';
  const isConnecting = effectiveStatus === 'connecting';

  const demoKeyPoints: KeyPointItem[] = useMemo(
    () =>
      isDemoCaptions && keyPoints.length === 0
        ? [
            {
              id: 'demo-kp-1',
              category: 'acuerdo',
              esText: 'Reunión de seguimiento el martes a las 10:00 h.',
              enText: 'Follow-up meeting scheduled for Tuesday at 10:00 AM.',
              timestamp: '19:15',
            },
            {
              id: 'demo-kp-2',
              category: 'cifra',
              esText: 'Presupuesto aprobado: 2.400 EUR.',
              enText: 'Approved budget: EUR 2,400.',
              timestamp: '19:16',
            },
          ]
        : keyPoints,
    [isDemoCaptions, keyPoints],
  );

  const statusLabel = isConnecting
    ? reconnectAttempt > 0
      ? `Reconectando (${reconnectAttempt}/${MAX_RECONNECT_ATTEMPTS})…`
      : 'Conectando…'
    : isListening
      ? micMuted
        ? 'En silencio'
        : effectiveSpeaking
          ? 'Traduciendo'
          : 'Escuchando'
      : 'Iniciar traducción';

  const esChannelActive =
    effectiveActiveLang === 'es' || (effectiveSpeaking && effectiveSpeakingLang === 'es') || esHighlighted;
  const enChannelActive =
    effectiveActiveLang === 'en' || (effectiveSpeaking && effectiveSpeakingLang === 'en') || enHighlighted;

  const activeNotice = warningMessage ?? storageNotice;

  return (
    <main
      ref={rootRef}
      data-status={status}
      data-mode={mode}
      data-active-lang={activeLang ?? 'none'}
      data-avatar-loaded={avatarLoaded ? '1' : '0'}
      className="relative w-screen h-screen overflow-hidden bg-[#070a12] text-slate-100 select-none"
    >
      {/* Full-bleed Three.js 3D Stage (unobstructed center) */}
      <div
        ref={canvasMountRef}
        data-testid="translator-stage"
        className="absolute inset-0 w-full h-full"
      />

      {/* Non-blocking subtle avatar loader */}
      {!avatarLoaded && !webglLost && (
        <div
          aria-live="polite"
          className="pointer-events-none absolute top-14 left-1/2 -translate-x-1/2 z-10 flex items-center gap-2 rounded-full border border-white/[0.08] bg-[#050912]/75 px-3 py-1 text-[11px] text-slate-300 backdrop-blur-xl"
        >
          <span className="h-1.5 w-1.5 rounded-full bg-sky-400 animate-pulse" aria-hidden="true" />
          <span className="tabular-nums">
            Cargando avatar 3D{avatarProgress > 0 && avatarProgress < 1 ? ` · ${Math.round(avatarProgress * 100)}%` : '…'}
          </span>
        </div>
      )}

      {webglLost && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#070a12]/95 px-6 text-center">
          <p className="text-sm text-slate-300">
            El contexto gráfico 3D se está recuperando. Recarga la página si persiste.
          </p>
        </div>
      )}

      {/* Top Overlay: Minimal Title Left + Privacy Shield & Fullscreen Right */}
      <header className="pointer-events-none absolute top-0 left-0 right-0 z-10 flex items-center justify-between gap-3 sm:gap-8 px-2.5 py-2.5 sm:px-5 sm:py-4 [@media(max-height:559px)_and_(min-width:640px)]:py-2">
        <div className="flex items-center gap-3.5 pl-1 sm:pl-2">
          <h1 className="font-display text-[1.1rem] sm:text-[1.38rem] leading-none tracking-[-0.025em] whitespace-nowrap shrink-0">
            <span className="font-medium text-slate-300/95">Intérprete IA</span>
            <span className="font-normal text-slate-500/90"> - </span>
            <span className="font-bold bg-gradient-to-r from-white via-slate-100 to-sky-200/95 bg-clip-text text-transparent">
              Kui
            </span>
          </h1>
          <span
            aria-hidden="true"
            className="hidden sm:block h-3.5 w-px bg-white/15 shrink-0"
          />
          <span className="hidden sm:inline text-[11px] font-medium tracking-[0.04em] text-slate-400/80 whitespace-nowrap shrink-0">
            Español · English
          </span>
        </div>

        <div className="pointer-events-auto flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setPrivacyOpen(true)}
            data-testid="open-privacy-btn"
            aria-label="Centro de privacidad y sesión"
            title={
              privacySettings.ephemeralMode
                ? 'Privacidad · Modo Efímero activo'
                : encryptionActive
                  ? 'Privacidad · Cifrado AES-GCM activo'
                  : 'Centro de privacidad y exportación'
            }
            className="relative inline-flex h-8 sm:h-9 items-center gap-1.5 rounded-lg border border-white/[0.06] bg-white/[0.02] px-2 sm:px-2.5 text-slate-300/90 backdrop-blur-xs transition-all duration-150 hover:border-white/[0.14] hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 cursor-pointer"
          >
            <Shield className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
            <span className="hidden md:inline text-[11px] font-medium whitespace-nowrap">
              {privacySettings.ephemeralMode ? 'Efímero' : 'Privacidad'}
            </span>
            <span
              aria-hidden="true"
              className={`h-1.5 w-1.5 rounded-full ${
                privacySettings.ephemeralMode
                  ? 'bg-emerald-400'
                  : encryptionActive
                    ? 'bg-sky-400'
                    : 'bg-amber-300'
              }`}
            />
          </button>

          <button
            type="button"
            onClick={handleToggleFullscreen}
            aria-label={isFullscreen ? 'Salir de pantalla completa' : 'Pantalla completa'}
            aria-pressed={isFullscreen}
            title={isFullscreen ? 'Salir de pantalla completa' : 'Pantalla completa'}
            className="inline-flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-lg border border-white/[0.06] bg-white/[0.02] text-slate-400/80 backdrop-blur-xs transition-all duration-150 hover:border-white/[0.14] hover:bg-white/[0.06] hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 shrink-0 cursor-pointer"
          >
            {isFullscreen ? (
              <Minimize2 className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </header>

      {/* Lateral Acoustic Wave Channel Labels (Left = Español, Right = English) */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-x-0 bottom-[82px] [@media(min-height:560px)]:bottom-[84px] sm:[@media(min-height:560px)]:bottom-28 ${
          modeUsesVision(mode)
            ? '[@media(max-height:559px)_and_(min-width:640px)]:bottom-[126px]'
            : ''
        } z-10 flex items-center justify-between px-6 sm:px-14 md:px-20`}
      >
        <div className="flex flex-col items-start gap-0.5">
          <span
            className={`font-display text-sm sm:text-base font-medium tracking-wide transition-colors duration-200 ${
              esChannelActive ? 'text-amber-300' : 'text-slate-200'
            }`}
          >
            Español
          </span>
          <span className="text-xs text-slate-300/80">
            {esChannelActive
              ? effectiveSpeaking && effectiveSpeakingLang === 'es'
                ? 'Traduciendo'
                : 'Hablando'
              : 'Canal izquierdo'}
          </span>
        </div>

        <div className="flex flex-col items-end gap-0.5 text-right">
          <span
            className={`font-display text-sm sm:text-base font-medium tracking-wide transition-colors duration-200 ${
              enChannelActive ? 'text-sky-300' : 'text-slate-200'
            }`}
          >
            English
          </span>
          <span className="text-xs text-slate-300/80">
            {enChannelActive
              ? effectiveSpeaking && effectiveSpeakingLang === 'en'
                ? 'Translating'
                : 'Speaking'
              : 'Right channel'}
          </span>
        </div>
      </div>

      <ModeSelector mode={mode} onChangeMode={setMode} />

      {modeUsesVision(mode) && (
        <CameraVisionCard
          videoRef={bindVideoRef}
          cameraActive={cameraActive}
          cameraPaused={cameraPaused}
          cameraError={cameraError}
          framesSent={framesSent}
          framesSaved={sessionUsage.framesSaved}
          isLiveSession={isListening}
          visionScanning={visionScanning}
          hasMeetingPanel={modeUsesMeetingTools(mode)}
          onStartCamera={() => void startCamera()}
          onTogglePause={toggleCamera}
          onFlipCamera={flipCamera}
          onScanVision={scanVision}
        />
      )}

      {modeUsesMeetingTools(mode) && (
        <MeetingWorkspacePanel
          contextConfig={contextConfig}
          onUpdateContext={updateContextConfig}
          contextSynced={contextSynced}
          isLiveSession={isListening}
          keyPoints={demoKeyPoints}
          onAddManualKeyPoint={addManualKeyPoint}
          onRemoveKeyPoint={removeKeyPoint}
          onClearKeyPoints={clearKeyPoints}
          history={history}
          onClearHistory={clearHistory}
          onExport={exportSession}
          ephemeralMode={privacySettings.ephemeralMode}
          meetingSummary={meetingSummary}
          summaryLoading={summaryLoading}
          onGenerateSummary={generateMeetingSummary}
          onClearMeetingSummary={clearMeetingSummary}
        />
      )}

      <LiveTranscriptCard
        heardText={displayedCaptions.heardText}
        translatedText={displayedCaptions.translatedText}
        sourceLang={displayedCaptions.sourceLang}
        targetLang={displayedCaptions.targetLang}
        isTranslatorSpeaking={effectiveSpeaking}
        history={history}
        onClearHistory={clearHistory}
      />

      {/* Non-fatal Warning / Storage Notice Banner */}
      {!errorMessage && activeNotice && (
        <div
          role="status"
          className="absolute z-20 flex items-center justify-between gap-3 [@media(min-height:560px)]:bottom-[118px] [@media(min-height:560px)]:left-1/2 [@media(min-height:560px)]:-translate-x-1/2 [@media(min-height:560px)]:w-[min(500px,90vw)] [@media(min-height:560px)_and_(min-width:640px)]:bottom-[90px] [@media(max-height:559px)_and_(max-width:639px)]:bottom-[76px] [@media(max-height:559px)_and_(max-width:639px)]:left-1/2 [@media(max-height:559px)_and_(max-width:639px)]:-translate-x-1/2 [@media(max-height:559px)_and_(max-width:639px)]:w-[min(480px,90vw)] [@media(max-height:559px)_and_(min-width:640px)]:top-4 [@media(max-height:559px)_and_(min-width:640px)]:right-[70px] [@media(max-height:559px)_and_(min-width:640px)]:w-[min(300px,32vw)] rounded-2xl border border-amber-300/30 bg-[#121622]/92 backdrop-blur-xl px-4 py-2.5 text-xs text-amber-100 shadow-[0_16px_40px_-10px_rgba(0,0,0,0.85)]"
        >
          <div className="flex items-center gap-2">
            <Info className="h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
            <span>{activeNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              clearWarning();
              clearStorageNotice();
            }}
            className="rounded-lg px-2 py-0.5 text-xs font-medium text-amber-200 hover:bg-amber-400/20 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Ok
          </button>
        </div>
      )}

      {/* Error Banner (Microphone / API Key / Quota) */}
      {errorMessage && (
        <div
          role="alert"
          className="absolute z-20 flex items-center justify-between gap-4 [@media(min-height:560px)]:bottom-[118px] [@media(min-height:560px)]:left-1/2 [@media(min-height:560px)]:-translate-x-1/2 [@media(min-height:560px)]:w-[min(520px,90vw)] [@media(min-height:560px)_and_(min-width:640px)]:bottom-[90px] [@media(max-height:559px)_and_(max-width:639px)]:bottom-[76px] [@media(max-height:559px)_and_(max-width:639px)]:left-1/2 [@media(max-height:559px)_and_(max-width:639px)]:-translate-x-1/2 [@media(max-height:559px)_and_(max-width:639px)]:w-[min(480px,90vw)] [@media(max-height:559px)_and_(min-width:640px)]:top-4 [@media(max-height:559px)_and_(min-width:640px)]:right-[70px] [@media(max-height:559px)_and_(min-width:640px)]:w-[min(300px,32vw)] rounded-2xl border border-rose-400/30 bg-[#1a0f16]/90 backdrop-blur-xl px-4 py-3 text-xs text-rose-200 shadow-[0_16px_40px_-10px_rgba(0,0,0,0.85)]"
        >
          <div className="flex items-center gap-2.5">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={clearError}
            className="rounded-lg px-2.5 py-1 text-xs font-medium text-rose-200 hover:bg-rose-500/20 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Cerrar
          </button>
        </div>
      )}

      <TranslationDock
        isListening={isListening}
        isConnecting={isConnecting}
        isTranslatorSpeaking={effectiveSpeaking}
        micMuted={micMuted}
        statusLabel={statusLabel}
        onToggle={toggleSession}
        onToggleMicMute={toggleMicMute}
      />

      <PrivacyConsentDialog
        open={consentModalOpen}
        onAccept={acceptPrivacyConsent}
        onCancel={dismissConsentModal}
      />

      <PrivacyTrustModal
        open={privacyOpen}
        onClose={() => setPrivacyOpen(false)}
        privacySettings={privacySettings}
        onUpdatePrivacy={updatePrivacySettings}
        encryptionActive={encryptionActive}
        onPurgeAllData={purgeAllData}
        onExport={exportSession}
        sessionUsage={sessionUsage}
        keyPointsCount={demoKeyPoints.length}
        historyCount={history.length}
        onTranslateQuickText={translateQuickText}
      />
    </main>
  );
}
