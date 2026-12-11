import { useCallback, useEffect, useRef, useState } from 'react';
import type { TranslatorStageController } from '../three/translatorStage';
import {
  base64Pcm16ToFloat32,
  computePcmRms,
  downsampleTo16kFiltered,
  evaluateMicTransmitGate,
  float32ToPcm16Base64,
} from '../utils/audioWaveMath';
import { isWebCryptoSupported } from '../utils/cryptoStorage';
import { detectSpokenLanguage, type SpokenLanguage } from '../utils/languageDetect';
import {
  DEFAULT_CONTEXT_CONFIG,
  dedupeOrAppendKeyPoint,
  type InterpreterContextConfig,
  type InterpreterMode,
  type KeyPointCategory,
  type KeyPointItem,
  modeUsesVision,
  removeKeyPointById,
  sanitizeContextConfig,
} from '../utils/interpreterModes';
import {
  applyOptionalRedaction,
  buildSessionJsonExport,
  buildSessionMarkdownExport,
  CURRENT_CONSENT_VERSION,
  hasValidPrivacyConsent,
  type PrivacySettings,
} from '../utils/privacyPolicy';
import {
  appendTranscriptHistory,
  getNextStoredExpirationMs,
  loadEncryptedSessionData,
  loadPersistedSessionData,
  loadPrivacySettings,
  persistEncryptedSessionData,
  purgeAllStoredData,
  purgeSessionDataKeys,
  savePrivacySettings,
  type TranscriptHistoryItem,
} from '../utils/sessionStorage';
import {
  createAutoVisionState,
  createSmartVideoBudgetState,
  stepAutoVisionState,
  stepSmartVideoBudget,
} from '../utils/visionSceneMath';

export type TranslatorStatus = 'idle' | 'connecting' | 'listening' | 'error';

export interface TranslatorCaptions {
  heardText: string;
  translatedText: string;
  sourceLang: SpokenLanguage | null;
  targetLang: SpokenLanguage | null;
}

export interface SessionUsageStats {
  videoFramesUsed: number;
  maxVideoFrames: number;
  turnsCompleted: number;
  elapsedMs: number;
  maxSessionDurationMs: number;
  framesSaved: number;
}

const EMPTY_CAPTIONS: TranslatorCaptions = {
  heardText: '',
  translatedText: '',
  sourceLang: null,
  targetLang: null,
};

const DEFAULT_USAGE_STATS: SessionUsageStats = {
  videoFramesUsed: 0,
  maxVideoFrames: 720,
  turnsCompleted: 0,
  elapsedMs: 0,
  maxSessionDurationMs: 30 * 60 * 1000,
  framesSaved: 0,
};

export interface MeetingSummary {
  esSummary: string;
  enSummary: string;
}

export const RECONNECT_DELAYS_MS = [800, 1800, 3500, 6000, 10000, 15000];
export const MAX_RECONNECT_ATTEMPTS = RECONNECT_DELAYS_MS.length;

const PCM_WORKLET_SOURCE = `
class KuiPcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    const targetSamples = Math.max(512, Math.min(2048, Math.round(sampleRate * 0.04)));
    this._buffer = new Float32Array(targetSamples);
    this._offset = 0;
  }
  process(inputs) {
    const input = inputs[0];
    if (input && input[0] && input[0].length > 0) {
      const channel = input[0];
      for (let i = 0; i < channel.length; i++) {
        this._buffer[this._offset++] = channel[i];
        if (this._offset >= this._buffer.length) {
          const out = new Float32Array(this._buffer);
          this.port.postMessage(out, [out.buffer]);
          this._offset = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('kui-pcm-capture', KuiPcmCaptureProcessor);
`;

function formatClockHHMM(date = new Date()): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function formatCameraError(err: unknown): string {
  if (err instanceof DOMException) {
    if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
      return 'Permiso de cámara denegado';
    }
    if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
      return 'No se encontró cámara';
    }
    if (err.name === 'NotReadableError' || err.name === 'TrackStartError') {
      return 'Cámara en uso por otra app';
    }
    if (err.name === 'OverconstrainedError') {
      return 'Cámara no compatible';
    }
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return 'No se pudo activar la cámara';
}

export function useLiveTranslator(
  stageRef: React.RefObject<TranslatorStageController | null>,
) {
  const initialPrivacyRef = useRef<PrivacySettings>(loadPrivacySettings());
  const initialPersistedRef = useRef(
    initialPrivacyRef.current.ephemeralMode
      ? {
          mode:
            typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('mode')
              ? loadPersistedSessionData({
                  urlModeParam: new URLSearchParams(window.location.search).get('mode'),
                  storage: null,
                }).mode
              : ('voice' as InterpreterMode),
          contextConfig: DEFAULT_CONTEXT_CONFIG,
          keyPoints: [] as KeyPointItem[],
          history: [] as TranscriptHistoryItem[],
        }
      : loadPersistedSessionData({
          urlModeParam:
            typeof window !== 'undefined'
              ? new URLSearchParams(window.location.search).get('mode')
              : null,
        }),
  );

  const [privacySettings, setPrivacySettingsState] = useState<PrivacySettings>(
    initialPrivacyRef.current,
  );
  const [encryptionActive, setEncryptionActive] = useState<boolean>(
    () => isWebCryptoSupported() && initialPrivacyRef.current.encryptAtRest,
  );
  const [consentModalOpen, setConsentModalOpen] = useState(false);
  const [storageNotice, setStorageNotice] = useState<string | null>(null);
  const [warningMessage, setWarningMessage] = useState<string | null>(null);
  const [sessionUsage, setSessionUsage] = useState<SessionUsageStats>(DEFAULT_USAGE_STATS);
  const [reconnectAttempt, setReconnectAttempt] = useState(0);

  const [mode, setModeState] = useState<InterpreterMode>(initialPersistedRef.current.mode);
  const [contextConfig, setContextConfig] = useState<InterpreterContextConfig>(
    initialPersistedRef.current.contextConfig,
  );
  const [contextSynced, setContextSynced] = useState(false);
  const [keyPoints, setKeyPoints] = useState<KeyPointItem[]>(
    initialPersistedRef.current.keyPoints,
  );
  const [history, setHistory] = useState<TranscriptHistoryItem[]>(
    initialPersistedRef.current.history,
  );

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraPaused, setCameraPaused] = useState(false);
  const [cameraFacing, setCameraFacing] = useState<'environment' | 'user'>('environment');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [framesSent, setFramesSent] = useState(0);
  const [visionScanning, setVisionScanning] = useState(false);

  const [micMuted, setMicMuted] = useState(false);
  const [status, setStatus] = useState<TranslatorStatus>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [activeLang, setActiveLang] = useState<SpokenLanguage | null>(null);
  const [speakingLang, setSpeakingLang] = useState<SpokenLanguage | null>(null);
  const [isTranslatorSpeaking, setIsTranslatorSpeaking] = useState(false);
  const [captions, setCaptions] = useState<TranslatorCaptions>(EMPTY_CAPTIONS);
  const [meetingSummary, setMeetingSummary] = useState<MeetingSummary | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const sessionTokenRef = useRef<{ token: string; expiresAt: number } | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const cameraStartingRef = useRef(false);
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const frameCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lumaCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoIntervalRef = useRef<number | null>(null);
  const autoVisionStateRef = useRef(createAutoVisionState());
  const smartVideoBudgetRef = useRef(createSmartVideoBudgetState());
  const lastVisionModelOutputAtRef = useRef(0);

  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const workletNodeRef = useRef<AudioWorkletNode | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const outputGainRef = useRef<GainNode | null>(null);
  const outputAnalyserRef = useRef<AnalyserNode | null>(null);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const nextStartTimeRef = useRef<number>(0);
  const meterTimerRef = useRef<number | null>(null);
  const contextSyncTimerRef = useRef<number | null>(null);
  const connectTimeoutRef = useRef<number | null>(null);
  const visionScanTimerRef = useRef<number | null>(null);
  const modeRestartTimerRef = useRef<number | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const warningTimerRef = useRef<number | null>(null);
  const storageNoticeTimerRef = useRef<number | null>(null);
  const retentionTimerRef = useRef<number | null>(null);

  const isSpeakingRef = useRef(false);
  const echoCooldownUntilRef = useRef(0);
  const bargeInStreakRef = useRef(0);
  const activeLangRef = useRef<SpokenLanguage | null>(null);
  const speakingLangRef = useRef<SpokenLanguage | null>(null);
  const turnStartRef = useRef(true);
  const micMutedRef = useRef(false);
  const intentionalCloseRef = useRef(false);
  const pendingActionAfterConsentRef = useRef<'session' | 'camera' | null>(null);
  const reconnectAttemptRef = useRef(0);
  const userMutatedBeforeHydrationRef = useRef(false);

  const captionsRef = useRef<TranslatorCaptions>(captions);
  captionsRef.current = captions;
  const modeRef = useRef<InterpreterMode>(mode);
  modeRef.current = mode;
  const contextRef = useRef<InterpreterContextConfig>(contextConfig);
  contextRef.current = contextConfig;
  const keyPointsRef = useRef<KeyPointItem[]>(keyPoints);
  keyPointsRef.current = keyPoints;
  const historyRef = useRef<TranscriptHistoryItem[]>(history);
  historyRef.current = history;
  const privacyRef = useRef<PrivacySettings>(privacySettings);
  privacyRef.current = privacySettings;
  const statusRef = useRef<TranslatorStatus>(status);
  statusRef.current = status;

  const showWarning = useCallback((msg: string, durationMs = 6000) => {
    setWarningMessage(msg);
    if (warningTimerRef.current !== null) {
      window.clearTimeout(warningTimerRef.current);
    }
    if (durationMs > 0) {
      warningTimerRef.current = window.setTimeout(() => {
        setWarningMessage(null);
        warningTimerRef.current = null;
      }, durationMs);
    }
  }, []);

  const showStorageNotice = useCallback((msg: string) => {
    setStorageNotice(msg);
    if (storageNoticeTimerRef.current !== null) {
      window.clearTimeout(storageNoticeTimerRef.current);
    }
    storageNoticeTimerRef.current = window.setTimeout(() => {
      setStorageNotice(null);
      storageNoticeTimerRef.current = null;
    }, 5000);
  }, []);

  const hasAcceptedConsent = useCallback(() => {
    return hasValidPrivacyConsent(privacyRef.current);
  }, []);

  const scheduleRetentionPurgeRef = useRef<() => void>(() => {});

  const enforceRetentionExpiration = useCallback(async () => {
    if (privacyRef.current.ephemeralMode) return;
    const loaded = await loadEncryptedSessionData({
      urlModeParam:
        typeof window !== 'undefined'
          ? new URLSearchParams(window.location.search).get('mode')
          : null,
      privacy: privacyRef.current,
    });
    if (loaded.expiredCleared) {
      setKeyPoints(loaded.keyPoints);
      keyPointsRef.current = loaded.keyPoints;
      setHistory(loaded.history);
      historyRef.current = loaded.history;
      setContextConfig(loaded.contextConfig);
      contextRef.current = loaded.contextConfig;
      setMeetingSummary(null);
      showStorageNotice(
        'Los datos locales han caducado según tu política de retención y se han eliminado.',
      );
    }
    scheduleRetentionPurgeRef.current();
  }, [showStorageNotice]);

  const scheduleRetentionPurge = useCallback(() => {
    if (retentionTimerRef.current !== null) {
      window.clearTimeout(retentionTimerRef.current);
      retentionTimerRef.current = null;
    }
    if (privacyRef.current.ephemeralMode) return;
    const nextExp = getNextStoredExpirationMs();
    if (!nextExp) return;
    const remainingMs = nextExp - Date.now();
    const delayMs = Math.max(250, Math.min(remainingMs + 50, 2_147_483_000));
    retentionTimerRef.current = window.setTimeout(() => {
      retentionTimerRef.current = null;
      void enforceRetentionExpiration();
    }, delayMs);
  }, [enforceRetentionExpiration]);
  scheduleRetentionPurgeRef.current = scheduleRetentionPurge;

  const persistStateSlice = useCallback(
    (partial: Parameters<typeof persistEncryptedSessionData>[0]) => {
      void persistEncryptedSessionData(partial, privacyRef.current).then((res) => {
        setEncryptionActive(res.encrypted);
        scheduleRetentionPurge();
      });
    },
    [scheduleRetentionPurge],
  );

  // Hydrate encrypted v2 storage, enforce active TTL timers, and re-check on tab focus
  useEffect(() => {
    let cancelled = false;
    const urlModeParam =
      typeof window !== 'undefined'
        ? new URLSearchParams(window.location.search).get('mode')
        : null;

    void loadEncryptedSessionData({
      urlModeParam,
      privacy: privacyRef.current,
    }).then((loaded) => {
      if (cancelled || userMutatedBeforeHydrationRef.current) return;
      if (!urlModeParam) {
        setModeState(loaded.mode);
        modeRef.current = loaded.mode;
      }
      setContextConfig(loaded.contextConfig);
      contextRef.current = loaded.contextConfig;
      setKeyPoints(loaded.keyPoints);
      keyPointsRef.current = loaded.keyPoints;
      setHistory(loaded.history);
      historyRef.current = loaded.history;
      if (loaded.encryptedRestored) {
        setEncryptionActive(true);
      }
      if (loaded.expiredCleared) {
        showStorageNotice('Los datos locales expirados se han eliminado automáticamente.');
      }
      scheduleRetentionPurge();
    });

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void enforceRetentionExpiration();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [enforceRetentionExpiration, scheduleRetentionPurge, showStorageNotice]);

  const triggerVisionScanIndicator = useCallback(() => {
    setVisionScanning(true);
    if (visionScanTimerRef.current !== null) {
      window.clearTimeout(visionScanTimerRef.current);
    }
    visionScanTimerRef.current = window.setTimeout(() => {
      setVisionScanning(false);
      visionScanTimerRef.current = null;
    }, 3200);
  }, []);

  const clearVisionScanIndicator = useCallback(() => {
    if (visionScanTimerRef.current !== null) {
      window.clearTimeout(visionScanTimerRef.current);
      visionScanTimerRef.current = null;
    }
    setVisionScanning(false);
  }, []);

  const archiveCurrentCaptionTurn = useCallback(() => {
    const snap = captionsRef.current;
    if (!snap.heardText.trim() && !snap.translatedText.trim()) return;
    const redact = privacyRef.current.redactSensitiveData;
    const heard = applyOptionalRedaction(snap.heardText, redact);
    const translated = applyOptionalRedaction(snap.translatedText, redact);
    setHistory((prev) => {
      const updated = appendTranscriptHistory(prev, {
        heardText: heard,
        translatedText: translated,
        sourceLang: snap.sourceLang,
        targetLang: snap.targetLang,
        timestamp: formatClockHHMM(),
      });
      historyRef.current = updated;
      persistStateSlice({ history: updated });
      return updated;
    });
  }, [persistStateSlice]);

  const stopCamera = useCallback(() => {
    if (videoIntervalRef.current !== null) {
      window.clearInterval(videoIntervalRef.current);
      videoIntervalRef.current = null;
    }
    if (cameraStreamRef.current) {
      for (const track of cameraStreamRef.current.getTracks()) {
        track.onended = null;
        track.stop();
      }
      cameraStreamRef.current = null;
    }
    if (videoElRef.current) {
      videoElRef.current.srcObject = null;
    }
    autoVisionStateRef.current = createAutoVisionState();
    smartVideoBudgetRef.current = createSmartVideoBudgetState();
    clearVisionScanIndicator();
    setCameraActive(false);
    setFramesSent(0);
  }, [clearVisionScanIndicator]);

  const startCamera = useCallback(
    async (facing: 'environment' | 'user' = cameraFacing) => {
      if (cameraStartingRef.current) return;
      cameraStartingRef.current = true;
      stopCamera();
      setCameraError(null);

      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('Tu navegador no admite acceso a la cámara.');
        }

        const constraintAttempts: MediaStreamConstraints[] = [
          {
            video: {
              facingMode: { ideal: facing },
              width: { ideal: 640 },
              height: { ideal: 480 },
            },
            audio: false,
          },
          {
            video: { facingMode: facing },
            audio: false,
          },
          {
            video: true,
            audio: false,
          },
        ];

        let stream: MediaStream | null = null;
        let lastErr: unknown = null;
        for (const constraints of constraintAttempts) {
          try {
            stream = await navigator.mediaDevices.getUserMedia(constraints);
            break;
          } catch (attemptErr) {
            lastErr = attemptErr;
            if (
              attemptErr instanceof DOMException &&
              (attemptErr.name === 'NotAllowedError' ||
                attemptErr.name === 'PermissionDeniedError')
            ) {
              throw attemptErr;
            }
          }
        }

        if (!stream) {
          throw lastErr ?? new Error('No se pudo abrir la cámara.');
        }

        if (!modeUsesVision(modeRef.current)) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }

        cameraStreamRef.current = stream;
        for (const track of stream.getTracks()) {
          track.onended = () => {
            if (cameraStreamRef.current === stream) {
              stopCamera();
              setCameraError('La cámara se ha desconectado.');
            }
          };
        }
        if (videoElRef.current) {
          videoElRef.current.srcObject = stream;
          void videoElRef.current.play().catch(() => {});
        }
        setCameraActive(true);
        setCameraPaused(false);
      } catch (err) {
        setCameraError(formatCameraError(err));
        setCameraActive(false);
      } finally {
        cameraStartingRef.current = false;
      }
    },
    [cameraFacing, stopCamera],
  );

  const bindVideoRef = useCallback((el: HTMLVideoElement | null) => {
    videoElRef.current = el;
    if (el && cameraStreamRef.current) {
      el.srcObject = cameraStreamRef.current;
      void el.play().catch(() => {});
    }
  }, []);

  const captureVideoFrame = useCallback((): { base64: string; luma: Uint8Array } | null => {
    const video = videoElRef.current;
    if (!video) return null;
    if (video.paused) {
      void video.play().catch(() => {});
    }
    if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
      return null;
    }

    const targetW = Math.min(640, video.videoWidth);
    const targetH = Math.max(1, Math.round((video.videoHeight / video.videoWidth) * targetW));
    if (!frameCanvasRef.current) {
      frameCanvasRef.current = document.createElement('canvas');
    }
    const canvas = frameCanvasRef.current;
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.drawImage(video, 0, 0, targetW, targetH);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
    const base64 = dataUrl.split(',')[1];
    if (!base64) return null;

    const lumaW = 24;
    const lumaH = 18;
    if (!lumaCanvasRef.current) {
      lumaCanvasRef.current = document.createElement('canvas');
      lumaCanvasRef.current.width = lumaW;
      lumaCanvasRef.current.height = lumaH;
    }
    const lumaCtx = lumaCanvasRef.current.getContext('2d', { willReadFrequently: true });
    const luma = new Uint8Array(lumaW * lumaH);
    if (lumaCtx) {
      lumaCtx.drawImage(canvas, 0, 0, lumaW, lumaH);
      const pixels = lumaCtx.getImageData(0, 0, lumaW, lumaH).data;
      for (let i = 0, p = 0; i < luma.length; i++, p += 4) {
        luma[i] = Math.round(pixels[p] * 0.299 + pixels[p + 1] * 0.587 + pixels[p + 2] * 0.114);
      }
    }

    return { base64, luma };
  }, []);

  const captureVideoBase64 = useCallback((): string | null => {
    return captureVideoFrame()?.base64 ?? null;
  }, [captureVideoFrame]);

  useEffect(() => {
    if (!modeUsesVision(mode)) {
      stopCamera();
      setCameraError(null);
      setCameraPaused(false);
    }
  }, [mode, stopCamera]);

  // Smart 1 FPS camera stream: skips static duplicates while refreshing periodically + autoScan
  useEffect(() => {
    if (videoIntervalRef.current !== null) {
      window.clearInterval(videoIntervalRef.current);
      videoIntervalRef.current = null;
    }
    if (!modeUsesVision(mode) || !cameraActive || cameraPaused || status !== 'listening') {
      return;
    }

    autoVisionStateRef.current = createAutoVisionState();
    smartVideoBudgetRef.current = createSmartVideoBudgetState();

    const sendFrame = () => {
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      const frame = captureVideoFrame();
      if (!frame) return;

      const nowMs = performance.now();
      const budgetStep = stepSmartVideoBudget(smartVideoBudgetRef.current, frame.luma, nowMs);
      smartVideoBudgetRef.current = budgetStep.nextState;

      if (budgetStep.shouldSendVideo) {
        ws.send(JSON.stringify({ type: 'video', image: frame.base64 }));
        setFramesSent((prev) => prev + 1);
      } else {
        setSessionUsage((prev) => ({ ...prev, framesSaved: prev.framesSaved + 1 }));
      }

      const step = stepAutoVisionState(autoVisionStateRef.current, frame.luma, {
        nowMs,
        isTranslatorSpeaking: isSpeakingRef.current,
        lastModelOutputAtMs: lastVisionModelOutputAtRef.current,
      });
      autoVisionStateRef.current = step.nextState;

      if (step.shouldAutoScan) {
        triggerVisionScanIndicator();
        ws.send(JSON.stringify({ type: 'autoScan', image: frame.base64 }));
      }
    };

    const firstTimer = window.setTimeout(sendFrame, 300);
    videoIntervalRef.current = window.setInterval(sendFrame, 1000);

    return () => {
      window.clearTimeout(firstTimer);
      if (videoIntervalRef.current !== null) {
        window.clearInterval(videoIntervalRef.current);
        videoIntervalRef.current = null;
      }
    };
  }, [mode, cameraActive, cameraPaused, status, captureVideoFrame, triggerVisionScanIndicator]);

  const stopOutputPlayback = useCallback(() => {
    const sourcesToStop = Array.from(activeSourcesRef.current);
    activeSourcesRef.current.clear();
    const ctx = outputCtxRef.current;
    const gainNode = outputGainRef.current;

    if (ctx && gainNode && sourcesToStop.length > 0) {
      const t0 = ctx.currentTime;
      gainNode.gain.cancelScheduledValues(t0);
      gainNode.gain.setValueAtTime(gainNode.gain.value, t0);
      gainNode.gain.linearRampToValueAtTime(0.0001, t0 + 0.012);
      for (const node of sourcesToStop) {
        try {
          node.stop(t0 + 0.015);
        } catch {
          // Ignore already stopped
        }
      }
      nextStartTimeRef.current = t0 + 0.02;
    } else {
      for (const node of sourcesToStop) {
        try {
          node.stop();
        } catch {
          // Ignore already stopped
        }
      }
      if (ctx) {
        nextStartTimeRef.current = ctx.currentTime;
      }
    }

    isSpeakingRef.current = false;
    bargeInStreakRef.current = 0;
    setIsTranslatorSpeaking(false);
    stageRef.current?.setVisualState({
      isTranslatorSpeaking: false,
      outputEnergy: 0,
    });
  }, [stageRef]);

  const clearReconnectTimer = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    reconnectAttemptRef.current = 0;
    setReconnectAttempt(0);
  }, []);

  const stopSession = useCallback(
    (nextStatus: TranslatorStatus = 'idle') => {
      intentionalCloseRef.current = true;
      clearReconnectTimer();
      archiveCurrentCaptionTurn();

      if (connectTimeoutRef.current !== null) {
        window.clearTimeout(connectTimeoutRef.current);
        connectTimeoutRef.current = null;
      }
      if (meterTimerRef.current !== null) {
        window.clearInterval(meterTimerRef.current);
        meterTimerRef.current = null;
      }

      stopOutputPlayback();
      clearVisionScanIndicator();

      if (workletNodeRef.current) {
        workletNodeRef.current.port.onmessage = null;
        workletNodeRef.current.disconnect();
        workletNodeRef.current = null;
      }
      if (processorRef.current) {
        processorRef.current.onaudioprocess = null;
        processorRef.current.disconnect();
        processorRef.current = null;
      }
      if (sourceNodeRef.current) {
        sourceNodeRef.current.disconnect();
        sourceNodeRef.current = null;
      }
      if (mediaStreamRef.current) {
        for (const track of mediaStreamRef.current.getTracks()) {
          track.onended = null;
          track.stop();
        }
        mediaStreamRef.current = null;
      }
      if (inputCtxRef.current) {
        void inputCtxRef.current.close();
        inputCtxRef.current = null;
      }
      if (outputCtxRef.current) {
        void outputCtxRef.current.close();
        outputCtxRef.current = null;
      }
      outputGainRef.current = null;
      outputAnalyserRef.current = null;
      sessionTokenRef.current = null;

      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // Ignore
        }
        wsRef.current = null;
      }

      activeLangRef.current = null;
      speakingLangRef.current = null;
      turnStartRef.current = true;
      micMutedRef.current = false;
      lastVisionModelOutputAtRef.current = 0;
      autoVisionStateRef.current = createAutoVisionState();
      smartVideoBudgetRef.current = createSmartVideoBudgetState();
      setMicMuted(false);
      setActiveLang(null);
      setSpeakingLang(null);
      setFramesSent(0);
      setStatus(nextStatus);
      stageRef.current?.setVisualState({
        isActiveSession: false,
        activeLang: null,
        speakingLang: null,
        inputEnergy: 0,
        outputEnergy: 0,
        isTranslatorSpeaking: false,
      });
    },
    [
      archiveCurrentCaptionTurn,
      clearReconnectTimer,
      clearVisionScanIndicator,
      stageRef,
      stopOutputPlayback,
    ],
  );

  const fetchSessionToken = useCallback(async (forceRefresh = false): Promise<string> => {
    const cached = sessionTokenRef.current;
    if (!forceRefresh && cached && cached.expiresAt - Date.now() > 30_000) {
      return cached.token;
    }
    const resp = await fetch('/api/session-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    if (!resp.ok) {
      const payload = (await resp.json().catch(() => ({}))) as { error?: string };
      throw new Error(payload.error || 'No se pudo autenticar la sesión con Kui.');
    }
    const data = (await resp.json()) as {
      token: string;
      expiresAt: number;
      limits?: { maxSessionDurationMs?: number; maxVideoFramesPerSession?: number };
    };
    sessionTokenRef.current = { token: data.token, expiresAt: data.expiresAt };
    if (data.limits) {
      setSessionUsage((prev) => ({
        ...prev,
        maxSessionDurationMs: data.limits?.maxSessionDurationMs ?? prev.maxSessionDurationMs,
        maxVideoFrames: data.limits?.maxVideoFramesPerSession ?? prev.maxVideoFrames,
      }));
    }
    return data.token;
  }, []);

  const connectLiveSocket = useCallback(
    async (targetMode: InterpreterMode, isReconnect = false) => {
      const token = await fetchSessionToken(isReconnect);

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const qs = new URLSearchParams({
        mode: targetMode,
        tone: contextRef.current.tone,
        domain: contextRef.current.domain,
        token,
      });
      if (contextRef.current.glossary.length > 0) {
        qs.set('glossary', JSON.stringify(contextRef.current.glossary));
      }

      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // Ignore
        }
      }

      const ws = new WebSocket(`${protocol}//${window.location.host}/live?${qs.toString()}`);
      wsRef.current = ws;

      let quotaTerminated = false;
      let rolloverPending = false;

      const scheduleReconnect = (reasonMsg: string) => {
        if (intentionalCloseRef.current || quotaTerminated || !mediaStreamRef.current) {
          return false;
        }
        const attempt = reconnectAttemptRef.current;
        if (attempt >= RECONNECT_DELAYS_MS.length) {
          return false;
        }
        const delayMs = RECONNECT_DELAYS_MS[attempt];
        reconnectAttemptRef.current = attempt + 1;
        setReconnectAttempt(attempt + 1);
        setStatus('connecting');
        showWarning(`${reasonMsg} Reconectando (${attempt + 1}/${RECONNECT_DELAYS_MS.length})…`, 5000);

        if (reconnectTimerRef.current !== null) {
          window.clearTimeout(reconnectTimerRef.current);
        }
        reconnectTimerRef.current = window.setTimeout(() => {
          reconnectTimerRef.current = null;
          if (!intentionalCloseRef.current && mediaStreamRef.current) {
            void connectLiveSocket(modeRef.current, true).catch((err) => {
              const msg = err instanceof Error ? err.message : 'No se pudo reconectar con Kui.';
              if (!scheduleReconnect(msg)) {
                setErrorMessage(msg);
                stopSession('error');
              }
            });
          }
        }, delayMs);
        return true;
      };

      if (connectTimeoutRef.current !== null) {
        window.clearTimeout(connectTimeoutRef.current);
      }
      connectTimeoutRef.current = window.setTimeout(() => {
        if (statusRef.current === 'connecting') {
          ws.onerror = null;
          ws.onclose = null;
          try {
            ws.close();
          } catch {
            // Ignore
          }
          if (!scheduleReconnect('Tiempo de espera agotado.')) {
            setErrorMessage('Tiempo de espera agotado al conectar con Kui. Inténtalo de nuevo.');
            stopSession('error');
          }
        }
      }, 12000);

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data as string) as {
            type: string;
            code?: string;
            message?: string;
            text?: string;
            fullText?: string;
            detectedLang?: SpokenLanguage | null;
            sourceLang?: SpokenLanguage | null;
            targetLang?: SpokenLanguage | null;
            isVisionOutput?: boolean;
            audio?: string;
            item?: KeyPointItem;
            videoFramesUsed?: number;
            maxVideoFrames?: number;
            turnsCompleted?: number;
            elapsedMs?: number;
            maxSessionDurationMs?: number;
          };

          if (msg.type === 'ready') {
            if (connectTimeoutRef.current !== null) {
              window.clearTimeout(connectTimeoutRef.current);
              connectTimeoutRef.current = null;
            }
            if (reconnectAttemptRef.current > 0) {
              reconnectAttemptRef.current = 0;
              setReconnectAttempt(0);
              showWarning('Conexión restaurada con Kui.', 2600);
            }
            setStatus('listening');
            stageRef.current?.setVisualState({ isActiveSession: true });
            return;
          }

          if (msg.type === 'usage') {
            setSessionUsage((prev) => ({
              ...prev,
              videoFramesUsed: msg.videoFramesUsed ?? prev.videoFramesUsed,
              maxVideoFrames: msg.maxVideoFrames ?? prev.maxVideoFrames,
              turnsCompleted: msg.turnsCompleted ?? prev.turnsCompleted,
              elapsedMs: msg.elapsedMs ?? prev.elapsedMs,
              maxSessionDurationMs: msg.maxSessionDurationMs ?? prev.maxSessionDurationMs,
            }));
            return;
          }

          if (msg.type === 'warning') {
            clearVisionScanIndicator();
            if (msg.message) {
              showWarning(msg.message, 6500);
            }
            return;
          }

          if (msg.type === 'contextUpdated') {
            setContextSynced(true);
            if (contextSyncTimerRef.current !== null) {
              window.clearTimeout(contextSyncTimerRef.current);
            }
            contextSyncTimerRef.current = window.setTimeout(() => {
              setContextSynced(false);
            }, 2200);
            return;
          }

          if (msg.type === 'keyPoint' && msg.item) {
            const redact = privacyRef.current.redactSensitiveData;
            const sanitizedItem: KeyPointItem = {
              ...msg.item,
              esText: applyOptionalRedaction(msg.item.esText, redact),
              enText: applyOptionalRedaction(msg.item.enText, redact),
            };
            setKeyPoints((prev) => {
              const updated = dedupeOrAppendKeyPoint(prev, sanitizedItem);
              keyPointsRef.current = updated;
              persistStateSlice({ keyPoints: updated });
              return updated;
            });
            return;
          }

          if (msg.type === 'rollover') {
            rolloverPending = true;
            showWarning(
              msg.message || 'Renovando sesión para continuar la reunión sin interrupciones…',
              3200,
            );
            return;
          }

          if (msg.type === 'error') {
            if (msg.code === 'QUOTA_DURATION') {
              quotaTerminated = true;
            }
            setErrorMessage(msg.message || 'Error en el servicio de traducción.');
            stopSession('error');
            return;
          }

          if (msg.type === 'closed') {
            if (intentionalCloseRef.current) {
              stopSession('idle');
            } else if (rolloverPending) {
              rolloverPending = false;
              reconnectAttemptRef.current = 0;
              setReconnectAttempt(0);
              setStatus('connecting');
              void connectLiveSocket(modeRef.current, true).catch((err) => {
                const errMsg = err instanceof Error ? err.message : 'Error al renovar sesión.';
                if (!scheduleReconnect(errMsg)) {
                  setErrorMessage(errMsg);
                  stopSession('error');
                }
              });
            } else if (!scheduleReconnect('Sesión pausada por la red.')) {
              setErrorMessage('La sesión en vivo se cerró en el servidor.');
              stopSession('error');
            }
            return;
          }

          if (msg.type === 'interrupted') {
            archiveCurrentCaptionTurn();
            turnStartRef.current = true;
            stopOutputPlayback();
            clearVisionScanIndicator();
            return;
          }

          if (msg.type === 'inputTranscript' && msg.text) {
            const redact = privacyRef.current.redactSensitiveData;
            const incomingChunk = applyOptionalRedaction(msg.text, redact);
            const full = applyOptionalRedaction(msg.fullText ?? incomingChunk, redact);
            const lang =
              msg.detectedLang ??
              detectSpokenLanguage(full, activeLangRef.current);

            if (lang) {
              activeLangRef.current = lang;
              setActiveLang(lang);
              stageRef.current?.setVisualState({ activeLang: lang });
            }

            setCaptions((prev) => {
              const resetPrev = turnStartRef.current;
              turnStartRef.current = false;
              const nextHeard = msg.fullText
                ? full
                : resetPrev
                  ? incomingChunk
                  : applyOptionalRedaction(prev.heardText + incomingChunk, redact);
              return {
                heardText: nextHeard,
                translatedText: resetPrev ? '' : prev.translatedText,
                sourceLang: lang ?? prev.sourceLang,
                targetLang: lang ? (lang === 'es' ? 'en' : 'es') : prev.targetLang,
              };
            });
            return;
          }

          if (msg.type === 'outputTranscript' && msg.text) {
            clearVisionScanIndicator();
            const redact = privacyRef.current.redactSensitiveData;
            const incomingOut = applyOptionalRedaction(msg.text, redact);
            if (msg.isVisionOutput) {
              lastVisionModelOutputAtRef.current = performance.now();
            }
            const target =
              msg.targetLang ??
              detectSpokenLanguage(incomingOut) ??
              (activeLangRef.current === 'es' ? 'en' : 'es');
            const source = msg.sourceLang ?? (target === 'es' ? 'en' : 'es');

            speakingLangRef.current = target;
            setSpeakingLang(target);
            if (!activeLangRef.current) {
              activeLangRef.current = source;
              setActiveLang(source);
            }
            stageRef.current?.setVisualState({
              activeLang: activeLangRef.current,
              speakingLang: target,
            });

            setCaptions((prev) => {
              const resetPrev = turnStartRef.current;
              turnStartRef.current = false;
              return {
                heardText: resetPrev ? '' : prev.heardText,
                sourceLang: resetPrev ? source : (prev.sourceLang ?? source),
                targetLang: target,
                translatedText: resetPrev
                  ? incomingOut
                  : applyOptionalRedaction(prev.translatedText + incomingOut, redact),
              };
            });
            return;
          }

          if (
            msg.type === 'audio' &&
            msg.audio &&
            outputCtxRef.current &&
            outputGainRef.current
          ) {
            clearVisionScanIndicator();
            if (msg.isVisionOutput) {
              lastVisionModelOutputAtRef.current = performance.now();
            }
            const ctx = outputCtxRef.current;
            const gainNode = outputGainRef.current;
            if (ctx.state === 'suspended') {
              void ctx.resume();
            }
            const samples = base64Pcm16ToFloat32(msg.audio);
            if (samples.length === 0) return;

            const gainParam = gainNode.gain;
            gainParam.cancelScheduledValues(ctx.currentTime);
            if (gainParam.value < 0.99) {
              gainParam.setValueAtTime(Math.max(0.001, gainParam.value), ctx.currentTime);
              gainParam.linearRampToValueAtTime(1, ctx.currentTime + 0.012);
            } else {
              gainParam.setValueAtTime(1, ctx.currentTime);
            }

            const audioBuffer = ctx.createBuffer(1, samples.length, 24000);
            audioBuffer.getChannelData(0).set(samples);

            const bufSource = ctx.createBufferSource();
            bufSource.buffer = audioBuffer;
            bufSource.connect(gainNode);

            const now = ctx.currentTime;
            const startAt = Math.max(now + 0.01, nextStartTimeRef.current);
            nextStartTimeRef.current = startAt + audioBuffer.duration;

            isSpeakingRef.current = true;
            setIsTranslatorSpeaking(true);
            if (msg.sourceLang && !speakingLangRef.current) {
              const target = msg.sourceLang === 'es' ? 'en' : 'es';
              speakingLangRef.current = target;
              setSpeakingLang(target);
            }
            stageRef.current?.setVisualState({
              isTranslatorSpeaking: true,
              speakingLang: speakingLangRef.current,
            });

            activeSourcesRef.current.add(bufSource);
            bufSource.onended = () => {
              if (!activeSourcesRef.current.has(bufSource)) return;
              activeSourcesRef.current.delete(bufSource);
              if (activeSourcesRef.current.size === 0) {
                isSpeakingRef.current = false;
                bargeInStreakRef.current = 0;
                echoCooldownUntilRef.current = performance.now() + 220;
                speakingLangRef.current = null;
                setSpeakingLang(null);
                setIsTranslatorSpeaking(false);
                stageRef.current?.setVisualState({
                  isTranslatorSpeaking: false,
                  outputEnergy: 0,
                  speakingLang: null,
                });
              }
            };
            bufSource.start(startAt);
            return;
          }

          if (msg.type === 'turnComplete') {
            clearVisionScanIndicator();
            archiveCurrentCaptionTurn();
            turnStartRef.current = true;
            activeLangRef.current = null;
            setActiveLang(null);
            stageRef.current?.setVisualState({ activeLang: null });
          }
        } catch {
          // Ignore invalid JSON frames
        }
      };

      ws.onerror = () => {
        if (intentionalCloseRef.current || quotaTerminated) return;
        if (!scheduleReconnect('Error temporal de conexión.')) {
          setErrorMessage('No se pudo conectar con el servidor de traducción en vivo.');
          stopSession('error');
        }
      };

      ws.onclose = () => {
        if (
          intentionalCloseRef.current ||
          quotaTerminated ||
          statusRef.current === 'idle' ||
          statusRef.current === 'error'
        ) {
          return;
        }
        if (reconnectTimerRef.current !== null) return;
        if (!scheduleReconnect('Conexión interrumpida.')) {
          setErrorMessage('Conexión interrumpida. Pulsa Iniciar para continuar.');
          stopSession('error');
        }
      };
    },
    [
      archiveCurrentCaptionTurn,
      clearVisionScanIndicator,
      fetchSessionToken,
      persistStateSlice,
      showWarning,
      stageRef,
      stopOutputPlayback,
      stopSession,
    ],
  );

  const startSessionWithMode = useCallback(
    async (targetMode: InterpreterMode) => {
      if (statusRef.current === 'connecting' || statusRef.current === 'listening') return;
      intentionalCloseRef.current = false;
      clearReconnectTimer();
      setErrorMessage(null);
      setWarningMessage(null);
      setSessionUsage((prev) => ({
        ...prev,
        videoFramesUsed: 0,
        turnsCompleted: 0,
        elapsedMs: 0,
        framesSaved: 0,
      }));
      setStatus('connecting');
      setMicMuted(false);
      micMutedRef.current = false;
      turnStartRef.current = true;
      bargeInStreakRef.current = 0;
      lastVisionModelOutputAtRef.current = 0;
      autoVisionStateRef.current = createAutoVisionState();
      smartVideoBudgetRef.current = createSmartVideoBudgetState();
      setCaptions(EMPTY_CAPTIONS);

      // Unlock AudioContexts inside the user click gesture before async awaits
      const inputCtx = new AudioContext({ sampleRate: 16000 });
      inputCtxRef.current = inputCtx;
      const outputCtx = new AudioContext({ sampleRate: 24000 });
      outputCtxRef.current = outputCtx;
      nextStartTimeRef.current = outputCtx.currentTime;
      void inputCtx.resume().catch(() => {});
      void outputCtx.resume().catch(() => {});

      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('Tu navegador no admite acceso al micrófono.');
        }

        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            channelCount: 1,
          },
        });
        mediaStreamRef.current = stream;
        for (const track of stream.getAudioTracks()) {
          track.onended = () => {
            if (mediaStreamRef.current === stream && !intentionalCloseRef.current) {
              setErrorMessage('El micrófono se ha desconectado.');
              stopSession('error');
            }
          };
        }

        if (inputCtx.state === 'suspended') {
          await inputCtx.resume().catch(() => {});
        }
        if (outputCtx.state === 'suspended') {
          await outputCtx.resume().catch(() => {});
        }

        if (modeUsesVision(targetMode) && !cameraStreamRef.current && !cameraPaused) {
          await startCamera(cameraFacing);
        }

        const gainNode = outputCtx.createGain();
        gainNode.gain.value = 1;
        const analyser = outputCtx.createAnalyser();
        analyser.fftSize = 256;
        gainNode.connect(analyser);
        analyser.connect(outputCtx.destination);
        outputGainRef.current = gainNode;
        outputAnalyserRef.current = analyser;

        const outputSampleBuf = new Float32Array(analyser.fftSize);
        meterTimerRef.current = window.setInterval(() => {
          if (!outputAnalyserRef.current || !outputCtxRef.current) return;
          if (!isSpeakingRef.current) {
            stageRef.current?.setVisualState({ outputEnergy: 0 });
            return;
          }

          if (
            activeSourcesRef.current.size === 0 &&
            outputCtxRef.current.currentTime > nextStartTimeRef.current + 0.45
          ) {
            isSpeakingRef.current = false;
            speakingLangRef.current = null;
            setSpeakingLang(null);
            setIsTranslatorSpeaking(false);
            stageRef.current?.setVisualState({
              isTranslatorSpeaking: false,
              outputEnergy: 0,
              speakingLang: null,
            });
            return;
          }

          outputAnalyserRef.current.getFloatTimeDomainData(outputSampleBuf);
          const outRms = computePcmRms(outputSampleBuf, 0.004);
          stageRef.current?.setVisualState({
            outputEnergy: outRms,
            isTranslatorSpeaking: true,
            speakingLang: speakingLangRef.current,
          });
        }, 33);

        await connectLiveSocket(targetMode, false);

        const sourceNode = inputCtx.createMediaStreamSource(stream);
        sourceNodeRef.current = sourceNode;

        const handleCapturedAudioFrame = (raw: Float32Array) => {
          const pcm16k = downsampleTo16kFiltered(raw, inputCtx.sampleRate);
          const rms = computePcmRms(pcm16k, 0.01);

          const gate = evaluateMicTransmitGate({
            micMuted: micMutedRef.current,
            isTranslatorSpeaking: isSpeakingRef.current,
            nowMs: performance.now(),
            echoCooldownUntilMs: echoCooldownUntilRef.current,
            interruptibleVoice: privacyRef.current.interruptibleVoice,
            bargeInSensitivity: privacyRef.current.bargeInSensitivity,
            rms,
            bargeInStreak: bargeInStreakRef.current,
          });

          bargeInStreakRef.current = gate.nextBargeInStreak;

          if (gate.triggeredBargeIn) {
            stopOutputPlayback();
            echoCooldownUntilRef.current = 0;
            bargeInStreakRef.current = 0;
          }

          stageRef.current?.setVisualState({
            inputEnergy: gate.canTransmit ? rms : 0,
          });

          const activeWs = wsRef.current;
          if (gate.canTransmit && activeWs && activeWs.readyState === WebSocket.OPEN) {
            activeWs.send(JSON.stringify({ audio: float32ToPcm16Base64(pcm16k) }));
          }
        };

        let attachedWorklet = false;
        if (inputCtx.audioWorklet && typeof Blob !== 'undefined') {
          let workletUrl: string | null = null;
          try {
            const blob = new Blob([PCM_WORKLET_SOURCE], { type: 'application/javascript' });
            workletUrl = URL.createObjectURL(blob);
            await inputCtx.audioWorklet.addModule(workletUrl);
            const workletNode = new AudioWorkletNode(inputCtx, 'kui-pcm-capture', {
              numberOfInputs: 1,
              numberOfOutputs: 1,
              channelCount: 1,
            });
            workletNode.port.onmessage = (e: MessageEvent<Float32Array>) => {
              if (e.data instanceof Float32Array) {
                handleCapturedAudioFrame(e.data);
              }
            };
            // Connect through a zero-gain sink so browser runs the worklet graph cleanly without feedback
            const silentGain = inputCtx.createGain();
            silentGain.gain.value = 0;
            sourceNode.connect(workletNode);
            workletNode.connect(silentGain);
            silentGain.connect(inputCtx.destination);
            workletNodeRef.current = workletNode;
            attachedWorklet = true;
          } catch {
            attachedWorklet = false;
          } finally {
            if (workletUrl) {
              URL.revokeObjectURL(workletUrl);
            }
          }
        }

        if (!attachedWorklet) {
          const processor = inputCtx.createScriptProcessor(1024, 1, 1);
          processorRef.current = processor;
          processor.onaudioprocess = (e) => {
            handleCapturedAudioFrame(e.inputBuffer.getChannelData(0));
          };
          sourceNode.connect(processor);
          processor.connect(inputCtx.destination);
        }
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Permiso de micrófono requerido para iniciar la traducción.';
        setErrorMessage(msg);
        stopSession('error');
      }
    },
    [
      cameraFacing,
      cameraPaused,
      clearReconnectTimer,
      connectLiveSocket,
      stageRef,
      startCamera,
      stopOutputPlayback,
      stopSession,
    ],
  );

  const startSession = useCallback(
    () => startSessionWithMode(modeRef.current),
    [startSessionWithMode],
  );

  const toggleSession = useCallback(() => {
    if (status === 'listening' || status === 'connecting') {
      stopSession('idle');
      return;
    }

    if (!hasAcceptedConsent()) {
      pendingActionAfterConsentRef.current = 'session';
      setConsentModalOpen(true);
      return;
    }

    void startSession();
  }, [hasAcceptedConsent, startSession, status, stopSession]);

  const acceptPrivacyConsent = useCallback(
    (options?: { ephemeral?: boolean }) => {
      const next: PrivacySettings = {
        ...privacyRef.current,
        ephemeralMode: options?.ephemeral ?? privacyRef.current.ephemeralMode,
        consentAcceptedAt: Date.now(),
        consentVersion: CURRENT_CONSENT_VERSION,
      };
      privacyRef.current = next;
      setPrivacySettingsState(next);
      savePrivacySettings(next);
      if (next.ephemeralMode) {
        purgeSessionDataKeys();
      }
      setConsentModalOpen(false);
      const pending = pendingActionAfterConsentRef.current;
      pendingActionAfterConsentRef.current = null;
      if (pending === 'session') {
        void startSession();
      } else if (pending === 'camera') {
        setCameraPaused(false);
        void startCamera(cameraFacing);
      }
    },
    [cameraFacing, startCamera, startSession],
  );

  const dismissConsentModal = useCallback(() => {
    pendingActionAfterConsentRef.current = null;
    setConsentModalOpen(false);
  }, []);

  const updatePrivacySettings = useCallback(
    (patch: Partial<PrivacySettings>) => {
      const next: PrivacySettings = {
        ...privacyRef.current,
        ...patch,
      };
      privacyRef.current = next;
      setPrivacySettingsState(next);
      savePrivacySettings(next);

      if (next.ephemeralMode) {
        purgeSessionDataKeys();
        if (retentionTimerRef.current !== null) {
          window.clearTimeout(retentionTimerRef.current);
          retentionTimerRef.current = null;
        }
        setEncryptionActive(false);
        showStorageNotice('Modo efímero activado: nada se guarda en este dispositivo.');
        return;
      }

      const cleanKeyPoints = next.redactSensitiveData
        ? keyPointsRef.current.map((kp) => ({
            ...kp,
            esText: applyOptionalRedaction(kp.esText, true),
            enText: applyOptionalRedaction(kp.enText, true),
          }))
        : keyPointsRef.current;

      const cleanHistory = next.redactSensitiveData
        ? historyRef.current.map((item) => ({
            ...item,
            heardText: applyOptionalRedaction(item.heardText, true),
            translatedText: applyOptionalRedaction(item.translatedText, true),
          }))
        : historyRef.current;

      if (next.redactSensitiveData) {
        setKeyPoints(cleanKeyPoints);
        keyPointsRef.current = cleanKeyPoints;
        setHistory(cleanHistory);
        historyRef.current = cleanHistory;
      }

      void persistEncryptedSessionData(
        {
          mode: modeRef.current,
          contextConfig: contextRef.current,
          keyPoints: cleanKeyPoints,
          history: cleanHistory,
        },
        next,
      ).then((res) => {
        setEncryptionActive(res.encrypted);
        scheduleRetentionPurge();
      });
    },
    [scheduleRetentionPurge, showStorageNotice],
  );

  const purgeAllData = useCallback(async () => {
    userMutatedBeforeHydrationRef.current = true;
    sessionTokenRef.current = null;
    if (retentionTimerRef.current !== null) {
      window.clearTimeout(retentionTimerRef.current);
      retentionTimerRef.current = null;
    }
    await purgeAllStoredData(undefined, false);
    setKeyPoints([]);
    keyPointsRef.current = [];
    setHistory([]);
    historyRef.current = [];
    setContextConfig(DEFAULT_CONTEXT_CONFIG);
    contextRef.current = DEFAULT_CONTEXT_CONFIG;
    setCaptions(EMPTY_CAPTIONS);
    setMeetingSummary(null);
    setEncryptionActive(isWebCryptoSupported() && privacyRef.current.encryptAtRest);
    showStorageNotice('Todos los datos locales y claves de cifrado han sido eliminados.');
  }, [showStorageNotice]);

  const exportSession = useCallback((format: 'markdown' | 'json') => {
    const payload = {
      mode: modeRef.current,
      contextConfig: contextRef.current,
      keyPoints: keyPointsRef.current,
      history: historyRef.current,
      privacy: privacyRef.current,
    };
    const content =
      format === 'markdown'
        ? buildSessionMarkdownExport(payload)
        : buildSessionJsonExport(payload);
    const mimeType =
      format === 'markdown'
        ? 'text/markdown;charset=utf-8'
        : 'application/json;charset=utf-8';
    const ext = format === 'markdown' ? 'md' : 'json';
    const dateStamp = new Date().toISOString().slice(0, 10);

    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `kui-acta-${dateStamp}.${ext}`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, []);

  const generateMeetingSummary = useCallback(
    async (overrideKeyPoints?: KeyPointItem[]) => {
      const pts = overrideKeyPoints ?? keyPointsRef.current;
      const hist = historyRef.current;
      if (pts.length === 0 && hist.length === 0) {
        showWarning('Necesitas al menos un punto o frase para generar el resumen.', 3500);
        return;
      }
      setSummaryLoading(true);
      try {
        const token = await fetchSessionToken();
        const resp = await fetch('/api/meeting-summary', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            domain: contextRef.current.domain,
            keyPoints: pts.map((k) => ({
              category: k.category,
              esText: k.esText,
              enText: k.enText,
            })),
            history: hist.map((h) => ({
              heardText: h.heardText,
              translatedText: h.translatedText,
            })),
          }),
        });
        if (!resp.ok) {
          const payload = (await resp.json().catch(() => ({}))) as { error?: string };
          throw new Error(payload.error || 'No se pudo generar el resumen.');
        }
        const data = (await resp.json()) as { esSummary?: string; enSummary?: string };
        const redact = privacyRef.current.redactSensitiveData;
        setMeetingSummary({
          esSummary: applyOptionalRedaction((data.esSummary ?? '').trim(), redact),
          enSummary: applyOptionalRedaction((data.enSummary ?? '').trim(), redact),
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'No se pudo generar el resumen.';
        showWarning(msg, 4500);
      } finally {
        setSummaryLoading(false);
      }
    },
    [fetchSessionToken, showWarning],
  );

  const clearMeetingSummary = useCallback(() => {
    setMeetingSummary(null);
  }, []);

  const translateQuickText = useCallback(
    async (text: string) => {
      const cleaned = text.trim();
      if (!cleaned) return false;
      const token = await fetchSessionToken();
      const resp = await fetch('/api/translate-utterance', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ text: cleaned }),
      });
      if (!resp.ok) {
        const payload = (await resp.json().catch(() => ({}))) as { error?: string };
        throw new Error(payload.error || 'No se pudo traducir el texto.');
      }
      const data = (await resp.json()) as {
        sourceText: string;
        translatedText: string;
        sourceLang: SpokenLanguage | null;
        targetLang: SpokenLanguage | null;
      };

      const redact = privacyRef.current.redactSensitiveData;
      const heard = applyOptionalRedaction(data.sourceText || cleaned, redact);
      const translated = applyOptionalRedaction(data.translatedText || '', redact);
      const target = data.targetLang ?? (data.sourceLang === 'es' ? 'en' : 'es');

      setCaptions({
        heardText: heard,
        translatedText: translated,
        sourceLang: data.sourceLang,
        targetLang: target,
      });

      setHistory((prev) => {
        const updated = appendTranscriptHistory(prev, {
          heardText: heard,
          translatedText: translated,
          sourceLang: data.sourceLang,
          targetLang: target,
          timestamp: formatClockHHMM(),
        });
        historyRef.current = updated;
        persistStateSlice({ history: updated });
        return updated;
      });
      return true;
    },
    [fetchSessionToken, persistStateSlice],
  );

  const toggleMicMute = useCallback(() => {
    setMicMuted((prev) => {
      const next = !prev;
      micMutedRef.current = next;
      if (next) {
        stageRef.current?.setVisualState({ inputEnergy: 0 });
      }
      return next;
    });
  }, [stageRef]);

  const setMode = useCallback(
    (nextMode: InterpreterMode) => {
      if (nextMode === modeRef.current) return;
      userMutatedBeforeHydrationRef.current = true;
      setModeState(nextMode);
      modeRef.current = nextMode;
      persistStateSlice({ mode: nextMode });

      if (modeRestartTimerRef.current !== null) {
        window.clearTimeout(modeRestartTimerRef.current);
        modeRestartTimerRef.current = null;
      }

      if (
        modeUsesVision(nextMode) &&
        !cameraStreamRef.current &&
        (hasAcceptedConsent() ||
          statusRef.current === 'listening' ||
          statusRef.current === 'connecting')
      ) {
        setCameraPaused(false);
        void startCamera(cameraFacing);
      }

      if (statusRef.current === 'listening' || statusRef.current === 'connecting') {
        stopSession('idle');
        modeRestartTimerRef.current = window.setTimeout(() => {
          modeRestartTimerRef.current = null;
          void startSessionWithMode(nextMode);
        }, 90);
      }
    },
    [
      cameraFacing,
      hasAcceptedConsent,
      persistStateSlice,
      startCamera,
      startSessionWithMode,
      stopSession,
    ],
  );

  const updateContextConfig = useCallback(
    (patch: Partial<InterpreterContextConfig>) => {
      userMutatedBeforeHydrationRef.current = true;
      const next = sanitizeContextConfig({
        ...contextRef.current,
        ...patch,
      });
      setContextConfig(next);
      contextRef.current = next;
      persistStateSlice({ contextConfig: next });

      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'updateContext', context: next }));
      }
    },
    [persistStateSlice],
  );

  const addManualKeyPoint = useCallback(
    (category: KeyPointCategory, text: string) => {
      const cleaned = applyOptionalRedaction(text.trim(), privacyRef.current.redactSensitiveData);
      if (!cleaned) return;
      userMutatedBeforeHydrationRef.current = true;
      const item: KeyPointItem = {
        id: `kp-manual-${Date.now()}`,
        category,
        esText: cleaned,
        enText: cleaned,
        timestamp: formatClockHHMM(),
      };
      setKeyPoints((prev) => {
        const updated = dedupeOrAppendKeyPoint(prev, item);
        keyPointsRef.current = updated;
        persistStateSlice({ keyPoints: updated });
        return updated;
      });
    },
    [persistStateSlice],
  );

  const removeKeyPoint = useCallback(
    (id: string) => {
      userMutatedBeforeHydrationRef.current = true;
      setKeyPoints((prev) => {
        const updated = removeKeyPointById(prev, id);
        keyPointsRef.current = updated;
        persistStateSlice({ keyPoints: updated });
        return updated;
      });
    },
    [persistStateSlice],
  );

  const clearKeyPoints = useCallback(() => {
    userMutatedBeforeHydrationRef.current = true;
    setKeyPoints([]);
    keyPointsRef.current = [];
    persistStateSlice({ keyPoints: [] });
  }, [persistStateSlice]);

  const clearHistory = useCallback(() => {
    userMutatedBeforeHydrationRef.current = true;
    setHistory([]);
    historyRef.current = [];
    persistStateSlice({ history: [] });
  }, [persistStateSlice]);

  const requestCameraStart = useCallback(() => {
    if (!hasAcceptedConsent()) {
      pendingActionAfterConsentRef.current = 'camera';
      setConsentModalOpen(true);
      return;
    }
    setCameraPaused(false);
    void startCamera(cameraFacing);
  }, [cameraFacing, hasAcceptedConsent, startCamera]);

  const toggleCamera = useCallback(() => {
    if (!cameraActive) {
      requestCameraStart();
      return;
    }
    setCameraPaused((prev) => !prev);
  }, [cameraActive, requestCameraStart]);

  const flipCamera = useCallback(() => {
    const nextFacing = cameraFacing === 'environment' ? 'user' : 'environment';
    setCameraFacing(nextFacing);
    if (cameraActive) {
      void startCamera(nextFacing);
    }
  }, [cameraActive, cameraFacing, startCamera]);

  const scanVision = useCallback(() => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || !modeUsesVision(modeRef.current)) return;
    const base64 = captureVideoBase64();
    triggerVisionScanIndicator();
    ws.send(JSON.stringify({ type: 'scanVision', image: base64 ?? undefined }));
    if (base64) {
      setFramesSent((prev) => prev + 1);
    }
  }, [captureVideoBase64, triggerVisionScanIndicator]);

  useEffect(() => {
    return () => {
      stopSession('idle');
      stopCamera();
      if (contextSyncTimerRef.current !== null) {
        window.clearTimeout(contextSyncTimerRef.current);
      }
      if (modeRestartTimerRef.current !== null) {
        window.clearTimeout(modeRestartTimerRef.current);
      }
      if (warningTimerRef.current !== null) {
        window.clearTimeout(warningTimerRef.current);
      }
      if (storageNoticeTimerRef.current !== null) {
        window.clearTimeout(storageNoticeTimerRef.current);
      }
      if (retentionTimerRef.current !== null) {
        window.clearTimeout(retentionTimerRef.current);
      }
    };
  }, [stopCamera, stopSession]);

  return {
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
    cameraFacing,
    cameraError,
    framesSent,
    visionScanning,
    bindVideoRef,
    startCamera: requestCameraStart,
    toggleCamera,
    flipCamera,
    scanVision,
    micMuted,
    toggleMicMute,
    status,
    errorMessage,
    warningMessage,
    clearWarning: () => setWarningMessage(null),
    activeLang,
    speakingLang,
    isTranslatorSpeaking,
    captions,
    toggleSession,
    clearError: () => setErrorMessage(null),
    // Enterprise Privacy, Quotas & Commercial Exports
    privacySettings,
    updatePrivacySettings,
    encryptionActive,
    storageNotice,
    clearStorageNotice: () => setStorageNotice(null),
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
  };
}
