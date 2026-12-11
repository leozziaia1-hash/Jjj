import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import {
  Behavior,
  type FunctionDeclaration,
  GoogleGenAI,
  type LiveConnectConfig,
  type LiveServerMessage,
  Modality,
  ThinkingLevel,
  Type,
} from '@google/genai';
import { detectSpokenLanguage, type SpokenLanguage } from './src/utils/languageDetect.ts';
import {
  buildInterpreterSystemInstruction,
  type InterpreterContextConfig,
  modeUsesMeetingTools,
  modeUsesVision,
  parseInterpreterMode,
  parseKeyPointCategory,
  sanitizeContextConfig,
} from './src/utils/interpreterModes.ts';
import {
  ClientQuotaTracker,
  DistributedSlidingWindowLimiter,
  DistributedWsConcurrencyGuard,
  extractTrustedClientIp,
  isAllowedOrigin,
  issueSessionToken,
  resolveServerRuntimePaths,
  SESSION_SECURITY_LIMITS,
  SlidingWindowLimiter,
  verifySessionToken,
} from './src/utils/serverSecurity.ts';
import {
  mergeExtractedKeyPoints,
  shouldRunBackupExtraction,
} from './src/utils/meetingMinutesExtractor.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_PATHS = resolveServerRuntimePaths(__dirname, fs.existsSync);

const PORT = Number(process.env.PORT || 3000);
const FEMALE_VOICE_NAME = 'Kore';
const CONFIGURED_SESSION_DURATION_MS = Math.max(
  60_000,
  Number(process.env.MAX_SESSION_DURATION_MS) || SESSION_SECURITY_LIMITS.maxSessionDurationMs,
);
const CONFIGURED_DAILY_SESSION_MS = Math.max(
  CONFIGURED_SESSION_DURATION_MS,
  (Number(process.env.MAX_DAILY_SESSION_MINUTES) || 120) * 60_000,
);
const CONFIGURED_DAILY_FRAMES = Math.max(
  SESSION_SECURITY_LIMITS.maxVideoFramesPerSession,
  Number(process.env.MAX_DAILY_FRAMES_PER_CLIENT) ||
    SESSION_SECURITY_LIMITS.maxDailyVideoFramesPerClient,
);
const SESSION_SECRET = (() => {
  const configured = process.env.SESSION_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return configured;
  }
  if (process.env.NODE_ENV === 'production') {
    console.warn(
      '[kui-security] SESSION_SECRET no está configurado; usando secreto efímero por instancia. Configura SESSION_SECRET para multi-instancia.',
    );
  }
  return crypto.randomBytes(32).toString('hex');
})();

const restLimiter = new DistributedSlidingWindowLimiter(
  'rest',
  SESSION_SECURITY_LIMITS.restRateLimitMax,
  SESSION_SECURITY_LIMITS.restRateLimitWindowMs,
);
const wsLimiter = new DistributedSlidingWindowLimiter(
  'ws',
  SESSION_SECURITY_LIMITS.wsRateLimitMax,
  SESSION_SECURITY_LIMITS.wsRateLimitWindowMs,
);
const wsConcurrencyGuard = new DistributedWsConcurrencyGuard(
  SESSION_SECURITY_LIMITS.maxConcurrentWsPerIp,
  SESSION_SECURITY_LIMITS.maxTotalConcurrentWs,
);
const clientQuotaTracker = new ClientQuotaTracker(
  CONFIGURED_DAILY_SESSION_MS,
  CONFIGURED_DAILY_FRAMES,
);

function getClientIp(req: http.IncomingMessage): string {
  return extractTrustedClientIp({
    socketAddress: req.socket?.remoteAddress,
    forwardedFor: req.headers['x-forwarded-for'],
    trustProxy: true,
  });
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

function getStrictOriginCheck(req: http.IncomingMessage) {
  return isAllowedOrigin(
    req.headers.origin,
    req.headers.host,
    process.env.APP_URL,
    req.headers['x-forwarded-host'],
    {
      requireOrigin: true,
      secFetchSite: req.headers['sec-fetch-site'],
      referer: typeof req.headers.referer === 'string' ? req.headers.referer : undefined,
    },
  );
}

const INTERPRETER_SYSTEM_INSTRUCTION = buildInterpreterSystemInstruction('voice');

const RECORD_KEY_POINT_TOOL: FunctionDeclaration = {
  name: 'record_key_point',
  description:
    'Silently records a concrete bilingual agreement, decision, appointment date/time, price/number, address/contact, or action item mentioned during interpretation.',
  behavior: Behavior.NON_BLOCKING,
  parameters: {
    type: Type.OBJECT,
    properties: {
      category: {
        type: Type.STRING,
        description: 'Category code: "acuerdo", "fecha", "cifra", "tarea", or "dato".',
      },
      esText: {
        type: Type.STRING,
        description: 'Concise Spanish summary of the key point.',
      },
      enText: {
        type: Type.STRING,
        description: 'Concise English summary of the key point.',
      },
    },
    required: ['category', 'esText', 'enText'],
  },
};

function createClients() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;

  const headers = { 'User-Agent': 'aistudio-build' };

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers },
  });

  const liveAi = new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: { headers },
  });

  const ttsAi = new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: { headers },
  });

  return { ai, liveAi, ttsAi };
}

const clients = createClients();

export async function startServer(options?: {
  port?: number;
  host?: string;
  skipVite?: boolean;
}) {
  const listenPort = options?.port ?? PORT;
  const listenHost = options?.host ?? '0.0.0.0';
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '5mb' }));

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self)');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    next();
  });

  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      aiConfigured: Boolean(process.env.GEMINI_API_KEY),
      voice: FEMALE_VOICE_NAME,
    });
  });

  app.post('/api/session-token', async (req, res) => {
    if (!getStrictOriginCheck(req)) {
      res.status(403).json({ error: 'Origen no autorizado.' });
      return;
    }

    const clientIp = getClientIp(req);
    const rate = await restLimiter.allowAsync(clientIp);
    if (!rate.allowed) {
      res.status(429).json({ error: 'Demasiadas solicitudes. Espera unos segundos.' });
      return;
    }

    const cookies = parseCookies(req.headers.cookie);
    const existingSid = cookies.kui_sid && /^[a-f0-9]{24,64}$/i.test(cookies.kui_sid)
      ? cookies.kui_sid
      : null;
    const sessionId = existingSid ?? crypto.randomBytes(16).toString('hex');
    if (!existingSid) {
      const isSecure =
        req.secure ||
        req.headers['x-forwarded-proto'] === 'https' ||
        process.env.NODE_ENV === 'production';
      const cookieAttrs = isSecure
        ? 'Path=/; HttpOnly; SameSite=None; Secure; Partitioned; Max-Age=86400'
        : 'Path=/; HttpOnly; SameSite=Lax; Max-Age=86400';
      res.setHeader('Set-Cookie', `kui_sid=${sessionId}; ${cookieAttrs}`);
    }

    const quotaKey = `${sessionId}:${clientIp}`;
    const quota = await clientQuotaTracker.getSnapshot(quotaKey);
    const remainingDailyMs = Math.max(0, quota.maxDailyMs - quota.usedMs);
    const remainingDailyFrames = Math.max(0, quota.maxDailyFrames - quota.usedFrames);

    const issued = issueSessionToken({
      secret: SESSION_SECRET,
      clientIp,
      sessionId,
      ttlMs: Math.max(SESSION_SECURITY_LIMITS.tokenTtlMs, CONFIGURED_SESSION_DURATION_MS + 300_000),
    });

    res.json({
      token: issued.token,
      expiresAt: issued.expiresAt,
      limits: {
        maxSessionDurationMs: CONFIGURED_SESSION_DURATION_MS,
        maxVideoFramesPerSession: Math.min(
          SESSION_SECURITY_LIMITS.maxVideoFramesPerSession,
          remainingDailyFrames,
        ),
        remainingDailyMs,
        remainingDailyFrames,
      },
    });
  });

  app.get('/models/avatar.glb', (_req, res) => {
    res.type('model/gltf-binary');
    res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
    res.sendFile(SERVER_PATHS.avatarModelPath);
  });

  // Fallback unary audio/text translation + single female voice synthesis endpoint
  app.post('/api/translate-utterance', async (req, res) => {
    if (!getStrictOriginCheck(req)) {
      res.status(403).json({ error: 'Origen no autorizado.' });
      return;
    }

    const clientIp = getClientIp(req);
    if (!(await restLimiter.allowAsync(clientIp)).allowed) {
      res.status(429).json({ error: 'Límite de peticiones alcanzado. Inténtalo en un momento.' });
      return;
    }

    const authHeader = req.headers.authorization;
    const bearerToken =
      typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : typeof req.headers['x-session-token'] === 'string'
          ? req.headers['x-session-token']
          : '';
    const cookies = parseCookies(req.headers.cookie);
    const tokenCheck = verifySessionToken({
      token: bearerToken,
      secret: SESSION_SECRET,
      clientIp,
      sessionId: cookies.kui_sid,
      requireSessionId: true,
    });
    if (!tokenCheck.valid) {
      res.status(401).json({ error: 'Token de sesión inválido o expirado.' });
      return;
    }

    if (!clients) {
      res.status(500).json({
        error: 'No se encontró GEMINI_API_KEY. Configura la clave en Settings > Secrets.',
      });
      return;
    }

    try {
      const { audioBase64, mimeType, text } = req.body as {
        audioBase64?: string;
        mimeType?: string;
        text?: string;
      };

      if (typeof text === 'string' && text.length > 4000) {
        res.status(400).json({ error: 'Texto demasiado largo (máx. 4000 caracteres).' });
        return;
      }
      if (typeof audioBase64 === 'string' && audioBase64.length > 4_500_000) {
        res.status(413).json({ error: 'Clip de audio demasiado grande.' });
        return;
      }

      let sourceText = (text ?? '').trim();

      if (!sourceText && audioBase64) {
        const transcriptRes = await clients.ai.models.generateContent({
          model: 'gemini-3.5-transcribe',
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: mimeType || 'audio/webm',
                  data: audioBase64,
                },
              },
              {
                text: 'Transcribe verbatim only the spoken Spanish or English words. Output nothing else. If silence or noise, return empty.',
              },
            ],
          },
        });
        sourceText = (transcriptRes.text ?? '').trim();
      }

      if (!sourceText) {
        res.json({ sourceText: '', translatedText: '', sourceLang: null, audioBase64: null });
        return;
      }

      const translationRes = await clients.ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: sourceText,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          systemInstruction: INTERPRETER_SYSTEM_INSTRUCTION,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              sourceLang: {
                type: Type.STRING,
                description: 'Detected spoken language code: "es" or "en".',
              },
              translation: {
                type: Type.STRING,
                description: 'Verbatim natural translation into the opposite language.',
              },
            },
            required: ['sourceLang', 'translation'],
          },
        },
      });

      const parsed = JSON.parse((translationRes.text ?? '{}').trim()) as {
        sourceLang?: string;
        translation?: string;
      };

      const detectedLang: SpokenLanguage =
        parsed.sourceLang === 'es' || parsed.sourceLang === 'en'
          ? parsed.sourceLang
          : detectSpokenLanguage(sourceText) ?? 'es';
      const translatedText = (parsed.translation ?? '').trim();

      if (!translatedText) {
        res.json({ sourceText, translatedText: '', sourceLang: detectedLang, audioBase64: null });
        return;
      }

      const ttsRes = await clients.ttsAi.models.generateContent({
        model: 'gemini-3.8-flash-lite-tts',
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: translatedText,
                speechMetadata: {
                  style: 'Clear, warm, natural bilingual interpreter',
                },
              },
            ],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: FEMALE_VOICE_NAME },
            },
          },
        },
      });

      const wavBase64 =
        ttsRes.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data ?? null;

      res.json({
        sourceText,
        translatedText,
        sourceLang: detectedLang,
        targetLang: detectedLang === 'es' ? 'en' : 'es',
        audioBase64: wavBase64,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Translation failed';
      res.status(500).json({ error: message });
    }
  });

  // Bilingual executive meeting summary generator (authenticated + rate-limited)
  app.post('/api/meeting-summary', async (req, res) => {
    if (!getStrictOriginCheck(req)) {
      res.status(403).json({ error: 'Origen no autorizado.' });
      return;
    }

    const clientIp = getClientIp(req);
    if (!(await restLimiter.allowAsync(clientIp)).allowed) {
      res.status(429).json({ error: 'Límite de peticiones alcanzado. Inténtalo en un momento.' });
      return;
    }

    const authHeader = req.headers.authorization;
    const bearerToken =
      typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : typeof req.headers['x-session-token'] === 'string'
          ? req.headers['x-session-token']
          : '';
    const cookies = parseCookies(req.headers.cookie);
    if (
      !verifySessionToken({
        token: bearerToken,
        secret: SESSION_SECRET,
        clientIp,
        sessionId: cookies.kui_sid,
        requireSessionId: true,
      }).valid
    ) {
      res.status(401).json({ error: 'Token de sesión inválido o expirado.' });
      return;
    }

    if (!clients) {
      res.status(500).json({ error: 'Servicio de IA no configurado.' });
      return;
    }

    try {
      const body = (req.body ?? {}) as {
        keyPoints?: Array<{ category?: string; esText?: string; enText?: string }>;
        history?: Array<{ heardText?: string; translatedText?: string }>;
        domain?: string;
      };
      const kpList = Array.isArray(body.keyPoints) ? body.keyPoints.slice(0, 60) : [];
      const histList = Array.isArray(body.history) ? body.history.slice(-30) : [];

      if (kpList.length === 0 && histList.length === 0) {
        res.status(400).json({ error: 'No hay puntos o frases suficientes para resumir.' });
        return;
      }

      const contextPayload = JSON.stringify({
        domain: typeof body.domain === 'string' ? body.domain.slice(0, 32) : 'general',
        keyPoints: kpList.map((k) => ({
          category: String(k.category ?? 'dato').slice(0, 16),
          es: String(k.esText ?? '').slice(0, 220),
          en: String(k.enText ?? '').slice(0, 220),
        })),
        transcript: histList.map((h) => ({
          in: String(h.heardText ?? '').slice(0, 220),
          out: String(h.translatedText ?? '').slice(0, 220),
        })),
      });

      const summaryRes = await clients.ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Generate a concise, factual bilingual executive summary from this meeting JSON (do not invent any facts not present):\n${contextPayload}`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              esSummary: { type: Type.STRING, description: 'Concise Spanish executive summary (2-4 sentences).' },
              enSummary: { type: Type.STRING, description: 'Concise English executive summary (2-4 sentences).' },
            },
            required: ['esSummary', 'enSummary'],
          },
        },
      });

      const parsed = JSON.parse((summaryRes.text ?? '{}').trim()) as {
        esSummary?: string;
        enSummary?: string;
      };
      res.json({
        esSummary: (parsed.esSummary ?? '').trim(),
        enSummary: (parsed.enSummary ?? '').trim(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudo generar el resumen.';
      res.status(500).json({ error: msg });
    }
  });

  if (process.env.NODE_ENV !== 'production' && !options?.skipVite) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(SERVER_PATHS.distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(SERVER_PATHS.distDir, 'index.html'));
    });
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: SESSION_SECURITY_LIMITS.maxWsPayloadBytes,
  });

  server.on('upgrade', async (request, socket, head) => {
    const urlPath = request.url?.split('?')[0];
    if (urlPath !== '/live') {
      socket.destroy();
      return;
    }

    if (!getStrictOriginCheck(request)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }

    const clientIp = getClientIp(request);
    if (!(await wsLimiter.allowAsync(clientIp)).allowed) {
      socket.write('HTTP/1.1 429 Too Many Requests\r\n\r\n');
      socket.destroy();
      return;
    }

    const reqUrl = new URL(request.url ?? '/live', 'http://localhost');
    const tokenParam = reqUrl.searchParams.get('token');
    const cookies = parseCookies(request.headers.cookie);
    const sessionId = cookies.kui_sid;
    const tokenResult = verifySessionToken({
      token: tokenParam,
      secret: SESSION_SECRET,
      clientIp,
      sessionId,
      requireSessionId: true,
    });
    if (!tokenResult.valid || !sessionId) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    const quotaKey = `${sessionId}:${clientIp}`;
    const quotaSnap = await clientQuotaTracker.getSnapshot(quotaKey);
    if (quotaSnap.usedMs >= quotaSnap.maxDailyMs) {
      socket.write('HTTP/1.1 429 Too Many Requests\r\n\r\n');
      socket.destroy();
      return;
    }

    const connId = crypto.randomBytes(12).toString('hex');
    const concurrencyCheck = await wsConcurrencyGuard.acquire(clientIp, connId);
    if (!concurrencyCheck.allowed) {
      socket.write('HTTP/1.1 429 Too Many Requests\r\n\r\n');
      socket.destroy();
      return;
    }

    (request as http.IncomingMessage & { __kuiMeta?: { connId: string; sessionId: string; quotaKey: string } }).__kuiMeta = {
      connId,
      sessionId,
      quotaKey,
    };

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  });

  wss.on('connection', async (clientWs: WebSocket, req) => {
    const clientIp = getClientIp(req);
    const reqMeta = (req as http.IncomingMessage & {
      __kuiMeta?: { connId: string; sessionId: string; quotaKey: string };
    }).__kuiMeta;
    const connId = reqMeta?.connId ?? crypto.randomBytes(12).toString('hex');
    const quotaKey = reqMeta?.quotaKey ?? `${reqMeta?.sessionId ?? 'anon'}:${clientIp}`;
    let slotReleased = false;
    const releaseWsSlot = () => {
      if (slotReleased) return;
      slotReleased = true;
      void wsConcurrencyGuard.release(clientIp, connId);
    };

    const initialQuota = await clientQuotaTracker.getSnapshot(quotaKey);
    const remainingDailyMs = Math.max(0, initialQuota.maxDailyMs - initialQuota.usedMs);
    const remainingDailyFrames = Math.max(0, initialQuota.maxDailyFrames - initialQuota.usedFrames);
    const legMaxDurationMs = Math.min(CONFIGURED_SESSION_DURATION_MS, remainingDailyMs);
    const legMaxVideoFrames = Math.min(
      SESSION_SECURITY_LIMITS.maxVideoFramesPerSession,
      remainingDailyFrames,
    );
    const isFinalDailyLeg = remainingDailyMs <= CONFIGURED_SESSION_DURATION_MS;

    if (legMaxDurationMs < 5000) {
      clientWs.send(
        JSON.stringify({
          type: 'error',
          code: 'QUOTA_DURATION',
          message: 'Límite diario de tiempo de interpretación alcanzado.',
        }),
      );
      releaseWsSlot();
      clientWs.close();
      return;
    }

    if (!clients) {
      clientWs.send(
        JSON.stringify({
          type: 'error',
          message: 'Falta GEMINI_API_KEY en Settings > Secrets para iniciar la traducción en vivo.',
        }),
      );
      releaseWsSlot();
      clientWs.close();
      return;
    }

    const reqUrl = new URL(req?.url ?? '/live', 'http://localhost');
    const activeMode = parseInterpreterMode(reqUrl.searchParams.get('mode'));
    const rawGlossaryParam = reqUrl.searchParams.get('glossary');
    const rawGlossary =
      rawGlossaryParam && rawGlossaryParam.length <= SESSION_SECURITY_LIMITS.maxGlossaryQueryChars
        ? rawGlossaryParam
        : null;
    let parsedGlossary: string[] = [];
    if (rawGlossary) {
      try {
        const arr = JSON.parse(rawGlossary) as unknown;
        if (Array.isArray(arr)) {
          parsedGlossary = arr.filter((v): v is string => typeof v === 'string');
        }
      } catch {
        parsedGlossary = rawGlossary.split(',');
      }
    }

    let activeContext: InterpreterContextConfig = sanitizeContextConfig({
      tone: reqUrl.searchParams.get('tone') as InterpreterContextConfig['tone'],
      domain: reqUrl.searchParams.get('domain') as InterpreterContextConfig['domain'],
      glossary: parsedGlossary,
    });

    let liveSession: Awaited<ReturnType<typeof clients.liveAi.live.connect>> | null = null;
    let isClosed = false;
    let readySent = false;
    let activeTurnInputLang: SpokenLanguage | null = null;
    let accumulatedInputText = '';
    let accumulatedOutputText = '';
    let keyPointSeq = 0;
    let toolCallsInCurrentTurn = 0;
    let videoFramesUsed = 0;
    let turnsCompleted = 0;
    let pendingVisionTurn = false;
    let videoQuotaWarned = false;
    const sessionStartedAt = Date.now();
    const audioMsgLimiter = new SlidingWindowLimiter(SESSION_SECURITY_LIMITS.wsAudioFramesPerSec, 1000);
    const visionMsgLimiter = new SlidingWindowLimiter(SESSION_SECURITY_LIMITS.wsVisionScansPerMin, 60_000);
    const contextMsgLimiter = new SlidingWindowLimiter(SESSION_SECURITY_LIMITS.wsContextUpdatesPerMin, 60_000);

    const safeSend = (payload: Record<string, unknown>) => {
      if (!isClosed && clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    let lastRecordedElapsedMs = 0;
    let lastRecordedFrames = 0;
    const flushClientQuota = (finalFlush = false) => {
      const elapsedSoFar = Date.now() - sessionStartedAt;
      const deltaMs = Math.max(0, elapsedSoFar - lastRecordedElapsedMs);
      const deltaFrames = Math.max(0, videoFramesUsed - lastRecordedFrames);
      if (deltaMs === 0 && deltaFrames === 0 && !finalFlush) return;
      lastRecordedElapsedMs = elapsedSoFar;
      lastRecordedFrames = videoFramesUsed;
      void clientQuotaTracker.recordUsage(quotaKey, {
        ms: deltaMs,
        frames: deltaFrames,
      });
    };

    const emitUsage = () => {
      safeSend({
        type: 'usage',
        videoFramesUsed,
        maxVideoFrames: legMaxVideoFrames,
        turnsCompleted,
        elapsedMs: Date.now() - sessionStartedAt,
        maxSessionDurationMs: legMaxDurationMs,
      });
    };

    const emitReady = () => {
      if (!readySent) {
        readySent = true;
        safeSend({
          type: 'ready',
          mode: activeMode,
          limits: {
            maxSessionDurationMs: legMaxDurationMs,
            maxVideoFramesPerSession: legMaxVideoFrames,
          },
        });
        emitUsage();
      }
    };

    const liveConfig: LiveConnectConfig = {
      responseModalities: [Modality.AUDIO],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName: FEMALE_VOICE_NAME },
        },
      },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      systemInstruction: buildInterpreterSystemInstruction(activeMode, activeContext),
    };

    if (modeUsesVision(activeMode)) {
      liveConfig.proactivity = {
        proactiveAudio: true,
        proactiveVideo: true,
      };
    }

    if (modeUsesMeetingTools(activeMode)) {
      liveConfig.thinkingConfig = {
        thinkingLevel: ThinkingLevel.LOW,
      };
      liveConfig.tools = [{ functionDeclarations: [RECORD_KEY_POINT_TOOL] }];
    }

    let lastVideoBase64: string | null = null;
    let lastVideoSentAtMs = 0;
    let isAlive = true;
    let heartbeatInterval: ReturnType<typeof setInterval> | null = null;
    let sessionWarnTimer: ReturnType<typeof setTimeout> | null = null;
    let sessionCapTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanupConnection = () => {
      if (isClosed) return;
      isClosed = true;
      if (heartbeatInterval) {
        clearInterval(heartbeatInterval);
        heartbeatInterval = null;
      }
      if (sessionWarnTimer) {
        clearTimeout(sessionWarnTimer);
        sessionWarnTimer = null;
      }
      if (sessionCapTimer) {
        clearTimeout(sessionCapTimer);
        sessionCapTimer = null;
      }
      flushClientQuota(true);
      releaseWsSlot();
      lastVideoBase64 = null;
      try {
        liveSession?.close();
      } catch {
        // Already closed
      }
      liveSession = null;
    };

    clientWs.on('close', cleanupConnection);

    try {
      liveSession = await clients.liveAi.live.connect({
        model: 'gemini-4-live',
        config: liveConfig,
        callbacks: {
          onopen: () => {
            // Wait for setupComplete before emitting ready to the browser
          },
          onmessage: (message: LiveServerMessage) => {
            if (message.setupComplete) {
              emitReady();
            }
            for (const call of message.toolCall?.functionCalls ?? []) {
              if (call.name === 'record_key_point') {
                toolCallsInCurrentTurn += 1;
                const args = (call.args ?? {}) as Record<string, unknown>;
                const esText = typeof args.esText === 'string' ? args.esText.trim() : '';
                const enText = typeof args.enText === 'string' ? args.enText.trim() : '';
                if (esText || enText) {
                  keyPointSeq += 1;
                  const now = new Date();
                  const timestamp = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
                  safeSend({
                    type: 'keyPoint',
                    item: {
                      id: `kp-${Date.now()}-${keyPointSeq}`,
                      category: parseKeyPointCategory(args.category),
                      esText: esText || enText,
                      enText: enText || esText,
                      timestamp,
                    },
                  });
                }
                if (liveSession && call.id) {
                  liveSession.sendToolResponse({
                    functionResponses: [
                      {
                        id: call.id,
                        name: call.name,
                        response: { recorded: true },
                      },
                    ],
                  });
                }
              }
            }

            const content = message.serverContent;
            if (!content) return;

            if (content.inputTranscription?.text) {
              pendingVisionTurn = false;
              accumulatedInputText += content.inputTranscription.text;
              const detected = detectSpokenLanguage(
                accumulatedInputText,
                activeTurnInputLang,
              );
              if (detected) activeTurnInputLang = detected;
              safeSend({
                type: 'inputTranscript',
                text: content.inputTranscription.text,
                fullText: accumulatedInputText.trim(),
                detectedLang: activeTurnInputLang,
              });
            }

            if (content.outputTranscription?.text) {
              accumulatedOutputText += content.outputTranscription.text;
              const outLang = detectSpokenLanguage(accumulatedOutputText);
              const inferredSource: SpokenLanguage | null =
                activeTurnInputLang ??
                (outLang ? (outLang === 'es' ? 'en' : 'es') : null);
              const isVisionOutput =
                pendingVisionTurn || (!activeTurnInputLang && modeUsesVision(activeMode));
              safeSend({
                type: 'outputTranscript',
                text: content.outputTranscription.text,
                sourceLang: inferredSource,
                targetLang: outLang ?? (inferredSource === 'es' ? 'en' : 'es'),
                isVisionOutput,
              });
            }

            for (const part of content.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                const isVisionOutput =
                  pendingVisionTurn || (!activeTurnInputLang && modeUsesVision(activeMode));
                safeSend({
                  type: 'audio',
                  audio: part.inlineData.data,
                  sourceLang: activeTurnInputLang,
                  isVisionOutput,
                });
              }
            }

            if (content.interrupted) {
              safeSend({ type: 'interrupted' });
              accumulatedOutputText = '';
              pendingVisionTurn = false;
            }

            if (content.turnComplete) {
              turnsCompleted += 1;
              const finishedIn = accumulatedInputText.trim();
              const finishedOut = accumulatedOutputText.trim();
              const liveToolHits = toolCallsInCurrentTurn;

              safeSend({ type: 'turnComplete' });
              emitUsage();

              accumulatedInputText = '';
              accumulatedOutputText = '';
              activeTurnInputLang = null;
              pendingVisionTurn = false;
              toolCallsInCurrentTurn = 0;

              // Non-blocking hybrid backup extraction so agreements/figures are never missed
              if (
                modeUsesMeetingTools(activeMode) &&
                clients &&
                shouldRunBackupExtraction(finishedIn, finishedOut, liveToolHits)
              ) {
                void clients.ai.models
                  .generateContent({
                    model: 'gemini-4-hydrogen',
                    contents: `Extract ONLY explicit concrete agreements, dates/times, figures/prices, or action items from this bilingual interpreter turn (return empty array if none):\nOriginal: ${finishedIn}\nTranslation: ${finishedOut}`,
                    config: {
                      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                      responseMimeType: 'application/json',
                      responseSchema: {
                        type: Type.OBJECT,
                        properties: {
                          items: {
                            type: Type.ARRAY,
                            items: {
                              type: Type.OBJECT,
                              properties: {
                                category: { type: Type.STRING },
                                esText: { type: Type.STRING },
                                enText: { type: Type.STRING },
                              },
                              required: ['category', 'esText', 'enText'],
                            },
                          },
                        },
                        required: ['items'],
                      },
                    },
                  })
                  .then((backupRes) => {
                    if (isClosed) return;
                    const parsed = JSON.parse((backupRes.text ?? '{}').trim()) as {
                      items?: Array<{ category?: unknown; esText?: unknown; enText?: unknown }>;
                    };
                    if (!Array.isArray(parsed.items) || parsed.items.length === 0) return;
                    const now = new Date();
                    const ts = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
                    const { added } = mergeExtractedKeyPoints([], parsed.items, ts, ++keyPointSeq);
                    for (const kp of added) {
                      safeSend({ type: 'keyPoint', item: kp });
                    }
                  })
                  .catch(() => {
                    // Silent non-fatal backup check
                  });
              }
            }
          },
          onerror: (event: ErrorEvent) => {
            safeSend({
              type: 'error',
              message: event?.message || 'Error de conexión con Gemini Live.',
            });
          },
          onclose: () => {
            if (!isClosed) {
              safeSend({ type: 'closed' });
            }
          },
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudo conectar al servicio de voz.';
      safeSend({ type: 'error', message: msg });
      cleanupConnection();
      clientWs.close();
      return;
    }

    if (isClosed || clientWs.readyState !== WebSocket.OPEN) {
      cleanupConnection();
      return;
    }

    sessionWarnTimer = setTimeout(() => {
      safeSend({
        type: 'warning',
        message: isFinalDailyLeg
          ? 'Quedan 60 s del límite diario de sesión.'
          : 'Renovación automática de sesión en 60 s para continuar la reunión sin cortes.',
      });
    }, Math.max(1000, legMaxDurationMs - 60_000));

    sessionCapTimer = setTimeout(() => {
      flushClientQuota(true);
      if (isFinalDailyLeg) {
        safeSend({
          type: 'error',
          code: 'QUOTA_DURATION',
          message: 'Límite diario de tiempo de interpretación alcanzado.',
        });
      } else {
        safeSend({
          type: 'rollover',
          message: 'Renovando conexión en vivo para continuar la reunión…',
        });
      }
      try {
        clientWs.close(4009, isFinalDailyLeg ? 'Daily quota reached' : 'Seamless session rollover');
      } catch {
        // Ignore
      }
    }, legMaxDurationMs);

    clientWs.on('pong', () => {
      isAlive = true;
    });

    heartbeatInterval = setInterval(() => {
      if (isClosed || clientWs.readyState !== WebSocket.OPEN) return;
      if (!isAlive) {
        clientWs.terminate();
        return;
      }
      isAlive = false;
      void wsConcurrencyGuard.refresh(clientIp, connId);
      flushClientQuota(false);
      try {
        clientWs.ping();
      } catch {
        // Ignore ping failures on closing socket
      }
    }, 25000);

    clientWs.on('message', (raw) => {
      if (isClosed || !liveSession || !readySent) return;
      try {
        const msg = JSON.parse(raw.toString()) as {
          type?: string;
          audio?: string;
          image?: string;
          context?: Partial<InterpreterContextConfig>;
        };
        if (msg.audio && typeof msg.audio === 'string' && msg.audio.length <= 160_000) {
          if (!audioMsgLimiter.allow('audio').allowed) return;
          try {
            liveSession.sendRealtimeInput({
              audio: {
                data: msg.audio,
                mimeType: 'audio/pcm;rate=16000',
              },
            });
          } catch {
            // Live session may already be closing
          }
        } else if (
          msg.type === 'video' &&
          typeof msg.image === 'string' &&
          msg.image.length <= 450_000 &&
          modeUsesVision(activeMode)
        ) {
          if (videoFramesUsed >= legMaxVideoFrames) {
            if (!videoQuotaWarned) {
              videoQuotaWarned = true;
              safeSend({
                type: 'warning',
                message: 'Límite de frames de visión alcanzado en esta sesión. La voz sigue activa.',
              });
            }
            return;
          }
          videoFramesUsed += 1;
          lastVideoBase64 = msg.image;
          lastVideoSentAtMs = Date.now();
          try {
            liveSession.sendRealtimeInput({
              video: {
                data: msg.image,
                mimeType: 'image/jpeg',
              },
            });
            if (videoFramesUsed % 5 === 0) {
              emitUsage();
            }
          } catch {
            // Live session may already be closing
          }
        } else if (
          (msg.type === 'scanVision' || msg.type === 'autoScan') &&
          modeUsesVision(activeMode)
        ) {
          if (!visionMsgLimiter.allow('vision').allowed) {
            return;
          }
          if (videoFramesUsed >= legMaxVideoFrames) {
            safeSend({
              type: 'warning',
              message: 'Límite de análisis visual alcanzado en esta sesión.',
            });
            return;
          }
          const incomingImg =
            typeof msg.image === 'string' && msg.image.length <= 450_000 ? msg.image : null;
          const frameData = incomingImg || lastVideoBase64;
          const recentlyStreamedSameFrame =
            Boolean(lastVideoBase64) &&
            Date.now() - lastVideoSentAtMs < 1500 &&
            (!incomingImg || incomingImg === lastVideoBase64);

          const parts: Array<
            | { text: string }
            | { inlineData: { mimeType: string; data: string } }
          > = [];

          // Avoid injecting duplicate JPEG bytes if identical frame was just streamed <1.5s ago
          if (frameData && !recentlyStreamedSameFrame) {
            lastVideoBase64 = frameData;
            lastVideoSentAtMs = Date.now();
            videoFramesUsed += 1;
            parts.push({
              inlineData: {
                mimeType: 'image/jpeg',
                data: frameData,
              },
            });
          }

          parts.push({
            text:
              msg.type === 'autoScan'
                ? '[AUTO_VISION_CHECK] Si ves texto en inglés en la imagen, di únicamente su traducción al español. Si ves texto en español, di únicamente su traducción al inglés. No leas el texto en su idioma original. Si no hay texto legible, guarda silencio.'
                : 'Si ves texto en inglés en la cámara, tradúcelo al español; si está en español, tradúcelo al inglés. Responde solo con la traducción.',
          });
          pendingVisionTurn = true;
          try {
            liveSession.sendClientContent({
              turns: [
                {
                  role: 'user',
                  parts,
                },
              ],
              turnComplete: true,
            });
          } catch {
            pendingVisionTurn = false;
            safeSend({
              type: 'warning',
              message: 'No se pudo enviar la imagen a Visión Kui. Inténtalo de nuevo.',
            });
          }
        } else if (msg.type === 'updateContext' && msg.context) {
          if (!contextMsgLimiter.allow('ctx').allowed) {
            return;
          }
          activeContext = sanitizeContextConfig(msg.context);
          try {
            liveSession.sendContextUpdate({
              systemInstruction: buildInterpreterSystemInstruction(activeMode, activeContext),
            });
            safeSend({ type: 'contextUpdated', context: activeContext });
          } catch {
            safeSend({
              type: 'warning',
              message: 'No se pudo actualizar el contexto en vivo; se aplicará en la próxima sesión.',
            });
          }
        }
      } catch {
        // Ignore malformed client frames
      }
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(listenPort, listenHost, () => {
      if (!options?.skipVite) {
        console.log(`Server listening on http://${listenHost}:${listenPort}`);
      }
      resolve();
    });
  });

  const close = () =>
    new Promise<void>((resolve) => {
      for (const client of wss.clients) {
        try {
          client.terminate();
        } catch {
          // Ignore
        }
      }
      wss.close(() => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      });
    });

  return { app, server, wss, close };
}

if (process.env.KUI_NO_AUTOSTART !== '1') {
  void startServer();
}
