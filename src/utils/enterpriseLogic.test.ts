import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSessionJsonExport,
  buildSessionMarkdownExport,
  CURRENT_CONSENT_VERSION,
  getRetentionDurationMs,
  hasValidPrivacyConsent,
  maskSensitiveText,
  sanitizePrivacySettings,
} from './privacyPolicy';
import {
  sealRecord,
  unsealRecord,
} from './cryptoStorage';
import {
  getNextStoredExpirationMs,
  KUI_STORAGE_KEYS,
  loadEncryptedSessionData,
  persistEncryptedSessionData,
  purgeAllStoredData,
  STORAGE_KEYS,
} from './sessionStorage';
import {
  downsampleTo16kFiltered,
  evaluateMicTransmitGate,
} from './audioWaveMath';
import {
  createSmartVideoBudgetState,
  stepSmartVideoBudget,
} from './visionSceneMath';
import {
  ClientQuotaTracker,
  DistributedSlidingWindowLimiter,
  DistributedWsConcurrencyGuard,
  extractTrustedClientIp,
  isAllowedOrigin,
  issueSessionToken,
  resolveServerRuntimePaths,
  SlidingWindowLimiter,
  verifySessionToken,
} from './serverSecurity';
import {
  mergeExtractedKeyPoints,
  shouldRunBackupExtraction,
} from './meetingMinutesExtractor';

test('maskSensitiveText redacts emails, phones, IBANs, DNI, SSN, and tokens while keeping business numbers', () => {
  const sample =
    'Contacta a ana.lopez@empresa.es, +34 612 345 678 o +34699888777. DNI 12345678Z, SSN 123-45-6789, clave sk-testtoken1234567890ab. IBAN ES91 2100 0418 4502 0005 1332. Importe: 2.400 EUR el 2026-12-11.';
  const redacted = maskSensitiveText(sample);

  assert.ok(!redacted.includes('ana.lopez@empresa.es'));
  assert.ok(!redacted.includes('612 345 678'));
  assert.ok(!redacted.includes('699888777'));
  assert.ok(!redacted.includes('12345678Z'));
  assert.ok(!redacted.includes('123-45-6789'));
  assert.ok(!redacted.includes('sk-testtoken1234567890ab'));
  assert.ok(!redacted.includes('ES91 2100'));
  assert.ok(redacted.includes('[email protegido]'));
  assert.ok(redacted.includes('[teléfono protegido]'));
  assert.ok(redacted.includes('[documento protegido]'));
  assert.ok(redacted.includes('[ID protegido]'));
  assert.ok(redacted.includes('[credencial protegida]'));
  assert.ok(redacted.includes('[IBAN protegido]'));
  assert.ok(redacted.includes('2.400 EUR'), 'Business currency amount must remain readable');
  assert.ok(redacted.includes('2026-12-11'), 'ISO date must not be falsely flagged as a phone');
});

test('cryptoStorage seals and unseals AES-GCM envelopes and enforces TTL expiration', async () => {
  const now = 1_700_000_000_000;
  const payload = { secretNote: 'Acuerdo confidencial', amount: 5000 };

  const sealed = await sealRecord(payload, 60_000, true, now);
  assert.equal(sealed.encrypted, true);
  assert.ok(!sealed.serialized.includes('Acuerdo confidencial'));

  const valid = await unsealRecord<typeof payload>(sealed.serialized, now + 30_000);
  assert.equal(valid.expired, false);
  assert.equal(valid.wasEncrypted, true);
  assert.deepEqual(valid.data, payload);

  const expired = await unsealRecord<typeof payload>(sealed.serialized, now + 61_000);
  assert.equal(expired.expired, true);
  assert.equal(expired.data, null);
});

test('encrypted session storage enforces ephemeral mode, TTL purge, and legacy migration', async () => {
  const backing = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => backing.get(k) ?? null,
    setItem: (k: string, v: string) => {
      backing.set(k, v);
    },
    removeItem: (k: string) => {
      backing.delete(k);
    },
  };

  const now = 1_700_000_000_000;
  const privacy = sanitizePrivacySettings({
    ephemeralMode: false,
    retention: '1h',
    encryptAtRest: true,
    redactSensitiveData: true,
  });

  await persistEncryptedSessionData(
    {
      mode: 'meeting',
      contextConfig: { tone: 'formal', domain: 'medical', glossary: ['Kui'] },
      keyPoints: [
        {
          id: 'kp-1',
          category: 'dato',
          esText: 'Correo paciente@clinica.es',
          enText: 'Email paciente@clinica.es',
          timestamp: '10:00',
        },
      ],
      history: [
        {
          id: 'h-1',
          heardText: 'Mi teléfono es +34 600 111 222',
          translatedText: 'My phone is +34 600 111 222',
          sourceLang: 'es',
          targetLang: 'en',
          timestamp: '10:01',
        },
      ],
    },
    privacy,
    mockStorage,
    now,
  );

  const rawStoredHistory = backing.get(KUI_STORAGE_KEYS.history) ?? '';
  assert.ok(!rawStoredHistory.includes('600 111 222'));
  assert.ok(!rawStoredHistory.includes('My phone'));

  const loaded = await loadEncryptedSessionData({
    storage: mockStorage,
    privacy,
    nowMs: now + 10_000,
  });
  assert.equal(loaded.mode, 'meeting');
  assert.equal(loaded.encryptedRestored, true);
  assert.equal(loaded.keyPoints.length, 1);
  assert.ok(loaded.keyPoints[0].esText.includes('[email protegido]'));
  assert.ok(loaded.history[0].translatedText.includes('[teléfono protegido]'));

  const nextExp = getNextStoredExpirationMs(mockStorage);
  assert.equal(nextExp, now + getRetentionDurationMs('1h'));

  // After TTL expires, data is wiped automatically
  const expiredLoad = await loadEncryptedSessionData({
    storage: mockStorage,
    privacy,
    nowMs: now + getRetentionDurationMs('1h') + 1000,
  });
  assert.equal(expiredLoad.expiredCleared, true);
  assert.equal(expiredLoad.keyPoints.length, 0);
  assert.equal(expiredLoad.history.length, 0);

  // Legacy keys are purged completely by purgeAllStoredData
  backing.set(STORAGE_KEYS.history, '[{"id":"old"}]');
  await purgeAllStoredData(mockStorage, true);
  assert.equal(backing.size, 0);
});

test('buildSessionMarkdownExport and buildSessionJsonExport produce clean structured reports', () => {
  const md = buildSessionMarkdownExport({
    mode: 'meeting',
    contextConfig: { tone: 'formal', domain: 'business', glossary: ['Kui'] },
    keyPoints: [
      {
        id: '1',
        category: 'acuerdo',
        esText: 'Enviar propuesta a ceo@acme.com',
        enText: 'Send proposal to ceo@acme.com',
        timestamp: '12:00',
      },
    ],
    history: [
      {
        id: 'h1',
        heardText: 'Hola',
        translatedText: 'Hello',
        sourceLang: 'es',
        targetLang: 'en',
        timestamp: '12:01',
      },
    ],
    privacy: {
      ephemeralMode: false,
      retention: '24h',
      encryptAtRest: true,
      redactSensitiveData: true,
    },
    exportedAtIso: '2026-12-11T12:05:00.000Z',
  });

  assert.ok(md.includes('# Acta y Transcripción — Intérprete IA Kui'));
  assert.ok(md.includes('[email protegido]'));
  assert.ok(!md.includes('ceo@acme.com'));

  const parsedJson = JSON.parse(
    buildSessionJsonExport({
      mode: 'all',
      contextConfig: { tone: 'natural', domain: 'general', glossary: [] },
      keyPoints: [],
      history: [],
      privacy: {
        ephemeralMode: true,
        retention: '24h',
        encryptAtRest: true,
        redactSensitiveData: false,
      },
    }),
  );
  assert.equal(parsedJson.schemaVersion, '1.0');
  assert.equal(parsedJson.privacy.ephemeralMode, true);
});

test('downsampleTo16kFiltered reduces 48kHz audio cleanly and evaluateMicTransmitGate handles barge-in', () => {
  const input48k = new Float32Array(480);
  for (let i = 0; i < input48k.length; i++) {
    input48k[i] = Math.sin((2 * Math.PI * 440 * i) / 48000) * 0.5;
  }
  const down = downsampleTo16kFiltered(input48k, 48000);
  assert.equal(down.length, 160);
  assert.ok(Math.max(...down) <= 0.55 && Math.min(...down) >= -0.55);

  // While muted, never transmit
  const muted = evaluateMicTransmitGate({
    micMuted: true,
    isTranslatorSpeaking: false,
    nowMs: 1000,
    echoCooldownUntilMs: 0,
    interruptibleVoice: true,
    rms: 0.9,
    bargeInStreak: 5,
  });
  assert.equal(muted.canTransmit, false);

  // While Kui is speaking, single spike does not interrupt, 2 consecutive loud frames do
  const frame1 = evaluateMicTransmitGate({
    micMuted: false,
    isTranslatorSpeaking: true,
    nowMs: 1000,
    echoCooldownUntilMs: 0,
    interruptibleVoice: true,
    rms: 0.35,
    bargeInStreak: 0,
  });
  assert.equal(frame1.canTransmit, false);
  assert.equal(frame1.nextBargeInStreak, 1);

  const frame2 = evaluateMicTransmitGate({
    micMuted: false,
    isTranslatorSpeaking: true,
    nowMs: 1128,
    echoCooldownUntilMs: 0,
    interruptibleVoice: true,
    bargeInSensitivity: 'medium',
    rms: 0.35,
    bargeInStreak: frame1.nextBargeInStreak,
  });
  assert.equal(frame2.canTransmit, true);
  assert.equal(frame2.triggeredBargeIn, true);

  // High sensitivity allows quiet voices (rms 0.1) to interrupt immediately
  const softVoice = evaluateMicTransmitGate({
    micMuted: false,
    isTranslatorSpeaking: true,
    nowMs: 1200,
    echoCooldownUntilMs: 0,
    interruptibleVoice: true,
    bargeInSensitivity: 'high',
    rms: 0.1,
    bargeInStreak: 0,
  });
  assert.equal(softVoice.canTransmit, true);
  assert.equal(softVoice.triggeredBargeIn, true);

  // Low sensitivity ignores 0.1 noise floor
  const noisyRoom = evaluateMicTransmitGate({
    micMuted: false,
    isTranslatorSpeaking: true,
    nowMs: 1200,
    echoCooldownUntilMs: 0,
    interruptibleVoice: true,
    bargeInSensitivity: 'low',
    rms: 0.1,
    bargeInStreak: 0,
  });
  assert.equal(noisyRoom.canTransmit, false);
});

test('stepSmartVideoBudget skips redundant static frames and sends on motion or keepalive', () => {
  const staticLuma = new Uint8Array(48).fill(80);
  const movedLuma = new Uint8Array(48).fill(140);

  let budget = createSmartVideoBudgetState();
  const s1 = stepSmartVideoBudget(budget, staticLuma, 1000);
  assert.equal(s1.shouldSendVideo, true);
  budget = s1.nextState;

  const s2 = stepSmartVideoBudget(budget, staticLuma, 2000);
  assert.equal(s2.shouldSendVideo, false);

  const s3 = stepSmartVideoBudget(budget, movedLuma, 2500);
  assert.equal(s3.shouldSendVideo, true);
  budget = s3.nextState;

  const s4Early = stepSmartVideoBudget(budget, movedLuma, 7100);
  assert.equal(s4Early.shouldSendVideo, false);

  const s5Keepalive = stepSmartVideoBudget(budget, movedLuma, 10600);
  assert.equal(s5Keepalive.shouldSendVideo, true);
});

test('serverSecurity validates HMAC session tokens, forwarded Origin headers, and rate limits', () => {
  const secret = 'test-ephemeral-secret';
  const now = 1_700_000_000_000;
  const { token } = issueSessionToken({
    secret,
    clientIp: '192.0.2.10',
    ttlMs: 60_000,
    nowMs: now,
  });

  assert.equal(
    verifySessionToken({ token, secret, clientIp: '192.0.2.10', nowMs: now + 5000 }).valid,
    true,
  );
  assert.equal(
    verifySessionToken({ token, secret, clientIp: '192.0.2.10', nowMs: now - 120_000 }).valid,
    false,
    'Tokens issued far in the future must be rejected',
  );
  assert.equal(
    verifySessionToken({ token, secret, clientIp: '198.51.100.2', nowMs: now + 5000 }).valid,
    false,
  );
  assert.equal(
    verifySessionToken({ token, secret, clientIp: '192.0.2.10', nowMs: now + 65_000 }).valid,
    false,
  );
  assert.equal(
    verifySessionToken({ token: `${token}tamper`, secret, clientIp: '192.0.2.10', nowMs: now }).valid,
    false,
  );

  assert.equal(isAllowedOrigin('https://app.example.com', 'app.example.com'), true);
  assert.equal(
    isAllowedOrigin('https://proxy.example.com', 'internal:3000', undefined, 'proxy.example.com'),
    true,
  );
  assert.equal(isAllowedOrigin('https://evil.example.com', 'app.example.com'), false);
  assert.equal(isAllowedOrigin('http://localhost:3000', 'localhost:3000'), true);
  assert.equal(
    isAllowedOrigin(undefined, 'app.example.com', undefined, undefined, { requireOrigin: true }),
    false,
    'Strict origin mode rejects missing Origin without Referer or Sec-Fetch-Site',
  );
  assert.equal(
    isAllowedOrigin(undefined, 'app.example.com', undefined, undefined, {
      requireOrigin: true,
      secFetchSite: 'same-origin',
    }),
    true,
  );

  // Trusted proxy IP extraction defeats spoofed left-side X-Forwarded-For headers
  assert.equal(
    extractTrustedClientIp({
      socketAddress: '::ffff:127.0.0.1',
      forwardedFor: '9.9.9.9, 203.0.113.42',
    }),
    '203.0.113.42',
  );
  assert.equal(
    extractTrustedClientIp({
      socketAddress: '198.51.100.7',
      forwardedFor: '9.9.9.9',
    }),
    '198.51.100.7',
  );

  // Session cookie SID binding
  const bound = issueSessionToken({
    secret,
    clientIp: '192.0.2.10',
    sessionId: 'abc123session',
    nowMs: now,
  });
  assert.equal(
    verifySessionToken({
      token: bound.token,
      secret,
      clientIp: '192.0.2.10',
      sessionId: 'abc123session',
      nowMs: now + 1000,
    }).valid,
    true,
  );
  assert.equal(
    verifySessionToken({
      token: bound.token,
      secret,
      clientIp: '192.0.2.10',
      sessionId: 'attacker-sid',
      nowMs: now + 1000,
    }).valid,
    false,
  );

  const limiter = new SlidingWindowLimiter(2, 1000);
  assert.equal(limiter.allow('ip1', 100).allowed, true);
  assert.equal(limiter.allow('ip1', 200).allowed, true);
  assert.equal(limiter.allow('ip1', 300).allowed, false);
  assert.equal(limiter.allow('ip1', 1500).allowed, true);
});

test('meetingMinutesExtractor triggers silent backup only for concrete missed agreements and dedupes merges', () => {
  assert.equal(shouldRunBackupExtraction('Hola qué tal', 'Hi how are you', 0), false);
  assert.equal(
    shouldRunBackupExtraction(
      'Acordamos presupuesto de 2.400 EUR para el martes',
      'We agreed on a EUR 2,400 budget for Tuesday',
      1,
    ),
    false,
    'Skip backup when live tool already recorded a key point in this turn',
  );
  assert.equal(
    shouldRunBackupExtraction(
      'Acordamos presupuesto de 2.400 EUR para el martes',
      'We agreed on a EUR 2,400 budget for Tuesday',
      0,
    ),
    true,
  );

  const merged1 = mergeExtractedKeyPoints(
    [],
    [
      {
        category: 'cifra',
        esText: 'Presupuesto acordado: 2.400 EUR',
        enText: 'Agreed budget: EUR 2,400',
      },
      {
        category: 'cifra',
        esText: 'Presupuesto acordado: 2.400 EUR',
        enText: 'Agreed budget: EUR 2,400',
      },
    ],
    '10:15',
  );
  assert.equal(merged1.added.length, 1);
  assert.equal(merged1.merged.length, 1);
  assert.equal(merged1.merged[0].category, 'cifra');
});

test('verifySessionToken blocks omitted or empty session cookies when bound or required', () => {
  const secret = 'strict-session-secret-12345';
  const now = 1_700_000_000_000;
  const bound = issueSessionToken({
    secret,
    clientIp: '192.0.2.10',
    sessionId: 'cookie-sid-123456',
    nowMs: now,
  });

  // Omitting sessionId must FAIL when token contains sidHash
  assert.equal(
    verifySessionToken({
      token: bound.token,
      secret,
      clientIp: '192.0.2.10',
      nowMs: now + 1000,
    }).valid,
    false,
  );

  // Unbound token must FAIL when requireSessionId is true
  const unbound = issueSessionToken({
    secret,
    clientIp: '192.0.2.10',
    nowMs: now,
  });
  assert.equal(
    verifySessionToken({
      token: unbound.token,
      secret,
      clientIp: '192.0.2.10',
      requireSessionId: true,
      nowMs: now + 1000,
    }).valid,
    false,
  );
});

test('resolveServerRuntimePaths handles both root server.ts and compiled dist/server.js layouts', () => {
  const rootPaths = resolveServerRuntimePaths('/app', (p) =>
    p === '/app/cute character 3d model.glb' ||
    p === '/app/dist/index.html' ||
    p === '/app/package.json' ||
    p === '/app/index.html',
  );
  assert.equal(rootPaths.avatarModelPath, '/app/cute character 3d model.glb');
  assert.equal(rootPaths.distDir, '/app/dist');

  const compiledDistPaths = resolveServerRuntimePaths('/app/dist', (p) =>
    p === '/app/cute character 3d model.glb' ||
    p === '/app/dist/index.html' ||
    p === '/app/package.json',
  );
  assert.equal(compiledDistPaths.avatarModelPath, '/app/cute character 3d model.glb');
  assert.equal(compiledDistPaths.distDir, '/app/dist');
});

test('DistributedSlidingWindowLimiter uses true sliding window on Redis and honors failClosed', async () => {
  const zsets = new Map<string, Map<string, number>>();
  const mockRedisFetch: typeof fetch = async (_url, init) => {
    const cmds = JSON.parse(String(init?.body ?? '[]')) as Array<Array<string | number>>;
    const results = cmds.map((cmd) => {
      const [op, key, a1, a2] = cmd;
      const k = String(key);
      const set = zsets.get(k) ?? new Map<string, number>();
      zsets.set(k, set);
      if (op === 'ZREMRANGEBYSCORE') {
        const cutoff = Number(a2);
        let removed = 0;
        for (const [member, score] of set.entries()) {
          if (score <= cutoff) {
            set.delete(member);
            removed += 1;
          }
        }
        return { result: removed };
      }
      if (op === 'ZADD') {
        set.set(String(a2), Number(a1));
        return { result: 1 };
      }
      if (op === 'ZCARD') {
        return { result: set.size };
      }
      if (op === 'ZREM') {
        return { result: set.delete(String(a1)) ? 1 : 0 };
      }
      return { result: 1 };
    });
    return new Response(JSON.stringify(results), { status: 200 });
  };

  const sliding = new DistributedSlidingWindowLimiter('test', 2, 1000, {
    url: 'https://redis.mock.local',
    token: 'mock-token',
    fetchFn: mockRedisFetch,
  });

  // Requests at t=900 and t=950 fill window [0..1000]; t=1050 (crossing 1s boundary) must STILL be blocked!
  assert.equal((await sliding.allowAsync('ip-a', 900)).allowed, true);
  assert.equal((await sliding.allowAsync('ip-a', 950)).allowed, true);
  const crossBoundary = await sliding.allowAsync('ip-a', 1050);
  assert.equal(crossBoundary.allowed, false);
  assert.equal(crossBoundary.backend, 'redis');

  // After t=1950 (>950 + 1000), slots expire and request succeeds again
  assert.equal((await sliding.allowAsync('ip-a', 1960)).allowed, true);

  // Fail-closed rejects when Redis is down
  const failingFetch: typeof fetch = async () => {
    throw new Error('Redis unreachable');
  };
  const strictLimiter = new DistributedSlidingWindowLimiter('strict', 5, 1000, {
    url: 'https://redis.mock.local',
    token: 'mock-token',
    fetchFn: failingFetch,
    failClosed: true,
  });
  const strictRes = await strictLimiter.allowAsync('ip-a', 100);
  assert.equal(strictRes.allowed, false);
  assert.equal(strictRes.backend, 'fail-closed');
});

test('DistributedWsConcurrencyGuard and ClientQuotaTracker enforce leases and cumulative rollover quotas', async () => {
  const guard = new DistributedWsConcurrencyGuard(2, 3, 5000);
  assert.equal((await guard.acquire('1.1.1.1', 'c1')).allowed, true);
  assert.equal((await guard.acquire('1.1.1.1', 'c2')).allowed, true);
  assert.equal((await guard.acquire('1.1.1.1', 'c3')).reason, 'ip_limit');
  assert.equal((await guard.acquire('2.2.2.2', 'c4')).allowed, true);
  assert.equal((await guard.acquire('3.3.3.3', 'c5')).reason, 'global_limit');
  await guard.release('1.1.1.1', 'c1');
  assert.equal((await guard.acquire('3.3.3.3', 'c5')).allowed, true);

  const tracker = new ClientQuotaTracker(100_000, 10);
  const now = 1_700_000_000_000;
  await tracker.recordUsage('sid1:ip1', { ms: 60_000, frames: 6 }, now);
  await tracker.recordUsage('sid1:ip1', { ms: 40_000, frames: 4 }, now + 1000);
  const snap = await tracker.getSnapshot('sid1:ip1', now + 2000);
  assert.equal(snap.usedMs, 100_000);
  assert.equal(snap.usedFrames, 10);
});

test('hasValidPrivacyConsent enforces versioned acceptance without query bypasses', () => {
  assert.equal(
    hasValidPrivacyConsent({ consentAcceptedAt: null, consentVersion: CURRENT_CONSENT_VERSION }),
    false,
  );
  assert.equal(
    hasValidPrivacyConsent({ consentAcceptedAt: Date.now(), consentVersion: '2026.1' }),
    false,
  );
  assert.equal(
    hasValidPrivacyConsent({ consentAcceptedAt: Date.now(), consentVersion: CURRENT_CONSENT_VERSION }),
    true,
  );
});

