import crypto from 'node:crypto';
import path from 'node:path';

export interface SessionTokenPayload {
  jti: string;
  iat: number;
  exp: number;
  ipHash: string;
  sidHash?: string;
}

export const SESSION_SECURITY_LIMITS = {
  tokenTtlMs: 35 * 60 * 1000,
  maxConcurrentWsPerIp: 3,
  maxTotalConcurrentWs: 40,
  maxWsPayloadBytes: 1_500_000, // 1.5 MB
  maxSessionDurationMs: 30 * 60 * 1000, // 30 min per WS leg (auto-rollover supports longer meetings)
  maxDailySessionDurationMs: 120 * 60 * 1000, // 120 min cumulative commercial cap / 24h
  maxVideoFramesPerSession: 720,
  maxDailyVideoFramesPerClient: 2400, // Cumulative frame cap across rollovers / 24h
  restRateLimitMax: 24,
  restRateLimitWindowMs: 60 * 1000,
  wsRateLimitMax: 20,
  wsRateLimitWindowMs: 60 * 1000,
  wsAudioFramesPerSec: 45,
  wsVisionScansPerMin: 15,
  wsContextUpdatesPerMin: 15,
  maxGlossaryQueryChars: 1200,
  wsLeaseTtlMs: 60 * 1000,
} as const;

export function resolveServerRuntimePaths(
  currentDir: string,
  fileExists: (targetPath: string) => boolean,
): { avatarModelPath: string; distDir: string } {
  const localModel = path.resolve(currentDir, 'cute character 3d model.glb');
  const parentModel = path.resolve(currentDir, '..', 'cute character 3d model.glb');
  const avatarModelPath = fileExists(localModel)
    ? localModel
    : fileExists(parentModel)
      ? parentModel
      : localModel;

  const nestedDistIndex = path.resolve(currentDir, 'dist', 'index.html');
  const localIndex = path.resolve(currentDir, 'index.html');
  const localPkg = path.resolve(currentDir, 'package.json');

  let distDir: string;
  if (fileExists(nestedDistIndex)) {
    distDir = path.resolve(currentDir, 'dist');
  } else if (fileExists(localIndex) && !fileExists(localPkg)) {
    // Running from compiled dist/server.js where dist/ is __dirname itself
    distDir = currentDir;
  } else {
    distDir = path.resolve(currentDir, 'dist');
  }

  return { avatarModelPath, distDir };
}

export function hashClientIp(ip: string): string {
  return crypto.createHash('sha256').update(ip || 'unknown').digest('hex').slice(0, 16);
}

export function hashValue(val: string): string {
  return crypto.createHash('sha256').update(val).digest('hex').slice(0, 16);
}

function isPrivateOrLoopbackIp(rawIp: string | undefined): boolean {
  if (!rawIp) return false;
  const ip = rawIp.replace(/^::ffff:/i, '').trim().toLowerCase();
  if (ip === '::1' || ip === '127.0.0.1' || ip.startsWith('127.')) return true;
  if (ip.startsWith('10.') || ip.startsWith('192.168.') || ip.startsWith('169.254.')) return true;
  if (ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('fe80:')) return true;
  if (ip.startsWith('172.')) {
    const second = Number(ip.split('.')[1]);
    if (Number.isFinite(second) && second >= 16 && second <= 31) return true;
  }
  return false;
}

/**
 * Extracts client IP safely behind reverse proxies: ignores spoofed left-side
 * X-Forwarded-For entries by reading the proxy-appended rightmost address, and
 * ignores X-Forwarded-For entirely if the peer socket is not a trusted private/loopback proxy.
 */
export function extractTrustedClientIp(params: {
  socketAddress?: string;
  forwardedFor?: string | string[];
  trustProxy?: boolean;
}): string {
  const socketIp = (params.socketAddress || '').replace(/^::ffff:/i, '').trim() || 'unknown';
  const trustProxy = params.trustProxy ?? true;
  if (!trustProxy || !isPrivateOrLoopbackIp(socketIp)) {
    return socketIp;
  }

  const rawFwd = Array.isArray(params.forwardedFor)
    ? params.forwardedFor[params.forwardedFor.length - 1]
    : params.forwardedFor;
  if (typeof rawFwd === 'string' && rawFwd.trim()) {
    const entries = rawFwd
      .split(',')
      .map((part) => part.trim().replace(/^::ffff:/i, ''))
      .filter(Boolean);
    if (entries.length > 0) {
      return entries[entries.length - 1];
    }
  }
  return socketIp;
}

function toBase64Url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

function fromBase64Url(input: string): string {
  return Buffer.from(input, 'base64url').toString('utf8');
}

export function issueSessionToken(params: {
  secret: string;
  clientIp: string;
  sessionId?: string;
  ttlMs?: number;
  nowMs?: number;
}): { token: string; expiresAt: number } {
  const nowMs = params.nowMs ?? Date.now();
  const ttlMs = params.ttlMs ?? SESSION_SECURITY_LIMITS.tokenTtlMs;
  const exp = nowMs + ttlMs;

  const payload: SessionTokenPayload = {
    jti: crypto.randomBytes(12).toString('hex'),
    iat: nowMs,
    exp,
    ipHash: hashClientIp(params.clientIp),
    ...(params.sessionId ? { sidHash: hashValue(params.sessionId) } : {}),
  };

  const encodedPayload = toBase64Url(JSON.stringify(payload));
  const sig = crypto
    .createHmac('sha256', params.secret)
    .update(encodedPayload)
    .digest('base64url');

  return { token: `${encodedPayload}.${sig}`, expiresAt: exp };
}

export function verifySessionToken(params: {
  token: string | null | undefined;
  secret: string;
  clientIp?: string;
  sessionId?: string;
  requireSessionId?: boolean;
  nowMs?: number;
}): { valid: boolean; reason?: string; payload?: SessionTokenPayload } {
  const raw = (params.token ?? '').trim();
  if (!raw || !raw.includes('.')) {
    return { valid: false, reason: 'missing_or_malformed' };
  }

  const parts = raw.split('.');
  if (parts.length !== 2) {
    return { valid: false, reason: 'malformed_segments' };
  }

  const [encodedPayload, providedSig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', params.secret)
    .update(encodedPayload)
    .digest('base64url');

  const providedBuf = Buffer.from(providedSig);
  const expectedBuf = Buffer.from(expectedSig);
  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return { valid: false, reason: 'invalid_signature' };
  }

  let payload: SessionTokenPayload;
  try {
    payload = JSON.parse(fromBase64Url(encodedPayload)) as SessionTokenPayload;
  } catch {
    return { valid: false, reason: 'invalid_payload' };
  }

  const nowMs = params.nowMs ?? Date.now();
  if (
    typeof payload.exp !== 'number' ||
    typeof payload.iat !== 'number' ||
    payload.iat > nowMs + 60_000 ||
    nowMs > payload.exp
  ) {
    return { valid: false, reason: 'expired' };
  }

  if (params.clientIp && payload.ipHash !== hashClientIp(params.clientIp)) {
    return { valid: false, reason: 'ip_mismatch' };
  }

  // Strictly enforce session cookie binding whenever token contains sidHash or requireSessionId is set
  if (payload.sidHash || params.requireSessionId) {
    if (
      !payload.sidHash ||
      !params.sessionId ||
      payload.sidHash !== hashValue(params.sessionId)
    ) {
      return { valid: false, reason: 'session_mismatch' };
    }
  }

  return { valid: true, payload };
}

export interface OriginCheckOptions {
  requireOrigin?: boolean;
  secFetchSite?: string | string[];
  referer?: string;
}

function hostMatchesAllowed(
  candidateHost: string,
  hostHeader: string | undefined,
  forwardedHostHeader: string | string[] | undefined,
  appUrl: string | undefined,
  hostnameLower: string,
): boolean {
  if (hostHeader && candidateHost === hostHeader) {
    return true;
  }

  const fwdHost = Array.isArray(forwardedHostHeader)
    ? forwardedHostHeader[0]
    : forwardedHostHeader;
  if (fwdHost && candidateHost === fwdHost.split(',')[0].trim()) {
    return true;
  }

  if (appUrl) {
    try {
      const parsedAppUrl = new URL(appUrl);
      if (candidateHost === parsedAppUrl.host) {
        return true;
      }
    } catch {
      // Ignore invalid APP_URL
    }
  }

  if (hostnameLower === 'localhost' || hostnameLower === '127.0.0.1') {
    return true;
  }

  return false;
}

export function isAllowedOrigin(
  originHeader: string | undefined,
  hostHeader: string | undefined,
  appUrl?: string,
  forwardedHostHeader?: string | string[] | undefined,
  options?: OriginCheckOptions,
): boolean {
  if (!originHeader) {
    if (!options?.requireOrigin) {
      return true;
    }

    const fetchSiteRaw = Array.isArray(options.secFetchSite)
      ? options.secFetchSite[0]
      : options.secFetchSite;
    if (fetchSiteRaw === 'same-origin') {
      return true;
    }

    if (options.referer) {
      try {
        const refUrl = new URL(options.referer);
        if (refUrl.protocol === 'http:' || refUrl.protocol === 'https:') {
          return hostMatchesAllowed(
            refUrl.host,
            hostHeader,
            forwardedHostHeader,
            appUrl,
            refUrl.hostname.toLowerCase(),
          );
        }
      } catch {
        return false;
      }
    }

    return false;
  }

  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(originHeader);
  } catch {
    return false;
  }

  if (parsedOrigin.protocol !== 'http:' && parsedOrigin.protocol !== 'https:') {
    return false;
  }

  return hostMatchesAllowed(
    parsedOrigin.host,
    hostHeader,
    forwardedHostHeader,
    appUrl,
    parsedOrigin.hostname.toLowerCase(),
  );
}

export class SlidingWindowLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly maxHits: number;
  private readonly windowMs: number;

  constructor(maxHits: number, windowMs: number) {
    this.maxHits = maxHits;
    this.windowMs = windowMs;
  }

  allow(key: string, nowMs = Date.now()): { allowed: boolean; remaining: number } {
    const cutoff = nowMs - this.windowMs;
    const prev = this.hits.get(key) ?? [];
    const recent = prev.filter((ts) => ts > cutoff);

    if (recent.length >= this.maxHits) {
      this.hits.set(key, recent);
      return { allowed: false, remaining: 0 };
    }

    recent.push(nowMs);
    this.hits.set(key, recent);

    if (this.hits.size > 500) {
      for (const [k, timestamps] of this.hits.entries()) {
        const active = timestamps.filter((ts) => ts > cutoff);
        if (active.length === 0) {
          this.hits.delete(k);
        } else {
          this.hits.set(k, active);
        }
      }
    }

    return { allowed: true, remaining: Math.max(0, this.maxHits - recent.length) };
  }
}

export interface RedisClientConfig {
  url?: string;
  token?: string;
  fetchFn?: typeof fetch;
  failClosed?: boolean;
}

function getRedisConfig(overrides?: RedisClientConfig): {
  url: string;
  token: string;
  fetchFn: typeof fetch;
  failClosed: boolean;
} | null {
  const url = (overrides?.url ?? process.env.UPSTASH_REDIS_REST_URL)?.trim();
  const token = (overrides?.token ?? process.env.UPSTASH_REDIS_REST_TOKEN)?.trim();
  if (!url || !token) return null;
  const failClosed =
    overrides?.failClosed ?? process.env.RATE_LIMIT_FAIL_CLOSED === 'true';
  return {
    url: url.replace(/\/$/, ''),
    token,
    fetchFn: overrides?.fetchFn ?? fetch,
    failClosed,
  };
}

async function runRedisPipeline(
  cfg: { url: string; token: string; fetchFn: typeof fetch },
  commands: Array<Array<string | number>>,
): Promise<Array<{ result?: unknown }> | null> {
  const resp = await cfg.fetchFn(`${cfg.url}/pipeline`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(commands),
    signal: AbortSignal.timeout(1500),
  });
  if (!resp.ok) {
    throw new Error(`Redis pipeline HTTP ${resp.status}`);
  }
  return (await resp.json()) as Array<{ result?: unknown }>;
}

/**
 * True distributed sliding-window rate limiter using Redis Sorted Sets
 * (`ZREMRANGEBYSCORE` + `ZADD` + `ZCARD` + `PEXPIRE`), preventing fixed-boundary bursts.
 * Supports configurable fail-closed mode when Redis is unreachable.
 */
export class DistributedSlidingWindowLimiter {
  private readonly local: SlidingWindowLimiter;
  private readonly namespace: string;
  private readonly maxHits: number;
  private readonly windowMs: number;
  private readonly redisOverrides?: RedisClientConfig;

  constructor(
    namespace: string,
    maxHits: number,
    windowMs: number,
    redisOverrides?: RedisClientConfig,
  ) {
    this.namespace = namespace;
    this.maxHits = maxHits;
    this.windowMs = windowMs;
    this.redisOverrides = redisOverrides;
    this.local = new SlidingWindowLimiter(maxHits, windowMs);
  }

  async allowAsync(
    key: string,
    nowMs = Date.now(),
  ): Promise<{ allowed: boolean; remaining: number; backend: 'redis' | 'local' | 'fail-closed' }> {
    const cfg = getRedisConfig(this.redisOverrides);
    if (cfg) {
      try {
        const cutoff = nowMs - this.windowMs;
        const redisKey = `kui:sw:${this.namespace}:${hashValue(key)}`;
        const member = `${nowMs}:${crypto.randomBytes(6).toString('hex')}`;
        const results = await runRedisPipeline(cfg, [
          ['ZREMRANGEBYSCORE', redisKey, 0, cutoff],
          ['ZADD', redisKey, nowMs, member],
          ['ZCARD', redisKey],
          ['PEXPIRE', redisKey, this.windowMs + 2000],
        ]);
        const count = Number(results?.[2]?.result ?? 1);
        if (Number.isFinite(count)) {
          if (count > this.maxHits) {
            // Remove rejected entry so denied attempts don't extend the lockout artificially
            void runRedisPipeline(cfg, [['ZREM', redisKey, member]]).catch(() => {});
            return { allowed: false, remaining: 0, backend: 'redis' };
          }
          return {
            allowed: true,
            remaining: Math.max(0, this.maxHits - count),
            backend: 'redis',
          };
        }
      } catch {
        if (cfg.failClosed) {
          return { allowed: false, remaining: 0, backend: 'fail-closed' };
        }
      }
    }

    const localRes = this.local.allow(key, nowMs);
    return { ...localRes, backend: 'local' };
  }
}

/**
 * Distributed-ready WebSocket concurrency guard using crash-safe Redis Sorted Set leases
 * (`kui:ws:ip:<hash>` and `kui:ws:global`), with local process fallback.
 */
export class DistributedWsConcurrencyGuard {
  private readonly maxPerIp: number;
  private readonly maxGlobal: number;
  private readonly leaseTtlMs: number;
  private readonly redisOverrides?: RedisClientConfig;
  private readonly activeByIp = new Map<string, Set<string>>();
  private readonly activeGlobal = new Set<string>();

  constructor(
    maxPerIp: number,
    maxGlobal: number,
    leaseTtlMs: number = SESSION_SECURITY_LIMITS.wsLeaseTtlMs,
    redisOverrides?: RedisClientConfig,
  ) {
    this.maxPerIp = maxPerIp;
    this.maxGlobal = maxGlobal;
    this.leaseTtlMs = leaseTtlMs;
    this.redisOverrides = redisOverrides;
  }

  async acquire(
    clientIp: string,
    connId: string,
    nowMs = Date.now(),
  ): Promise<{ allowed: boolean; reason?: 'ip_limit' | 'global_limit' | 'backend_unavailable' }> {
    const cfg = getRedisConfig(this.redisOverrides);
    if (cfg) {
      try {
        const ipKey = `kui:ws:ip:${hashClientIp(clientIp)}`;
        const globalKey = 'kui:ws:global';
        const expiresAt = nowMs + this.leaseTtlMs;
        const results = await runRedisPipeline(cfg, [
          ['ZREMRANGEBYSCORE', ipKey, 0, nowMs],
          ['ZREMRANGEBYSCORE', globalKey, 0, nowMs],
          ['ZCARD', ipKey],
          ['ZCARD', globalKey],
        ]);
        const ipCount = Number(results?.[2]?.result ?? 0);
        const globalCount = Number(results?.[3]?.result ?? 0);
        if (ipCount >= this.maxPerIp) {
          return { allowed: false, reason: 'ip_limit' };
        }
        if (globalCount >= this.maxGlobal) {
          return { allowed: false, reason: 'global_limit' };
        }
        await runRedisPipeline(cfg, [
          ['ZADD', ipKey, expiresAt, connId],
          ['PEXPIRE', ipKey, this.leaseTtlMs + 5000],
          ['ZADD', globalKey, expiresAt, connId],
          ['PEXPIRE', globalKey, this.leaseTtlMs + 5000],
        ]);
        return { allowed: true };
      } catch {
        if (cfg.failClosed) {
          return { allowed: false, reason: 'backend_unavailable' };
        }
      }
    }

    const ipSet = this.activeByIp.get(clientIp);
    if ((ipSet?.size ?? 0) >= this.maxPerIp) {
      return { allowed: false, reason: 'ip_limit' };
    }
    if (this.activeGlobal.size >= this.maxGlobal) {
      return { allowed: false, reason: 'global_limit' };
    }
    const nextIpSet = ipSet ?? new Set<string>();
    nextIpSet.add(connId);
    this.activeByIp.set(clientIp, nextIpSet);
    this.activeGlobal.add(connId);
    return { allowed: true };
  }

  async refresh(clientIp: string, connId: string, nowMs = Date.now()): Promise<void> {
    const cfg = getRedisConfig(this.redisOverrides);
    if (!cfg) return;
    try {
      const ipKey = `kui:ws:ip:${hashClientIp(clientIp)}`;
      const globalKey = 'kui:ws:global';
      const expiresAt = nowMs + this.leaseTtlMs;
      await runRedisPipeline(cfg, [
        ['ZADD', ipKey, expiresAt, connId],
        ['PEXPIRE', ipKey, this.leaseTtlMs + 5000],
        ['ZADD', globalKey, expiresAt, connId],
        ['PEXPIRE', globalKey, this.leaseTtlMs + 5000],
      ]);
    } catch {
      // Non-fatal lease refresh failure
    }
  }

  async release(clientIp: string, connId: string): Promise<void> {
    const ipSet = this.activeByIp.get(clientIp);
    if (ipSet) {
      ipSet.delete(connId);
      if (ipSet.size === 0) {
        this.activeByIp.delete(clientIp);
      }
    }
    this.activeGlobal.delete(connId);

    const cfg = getRedisConfig(this.redisOverrides);
    if (cfg) {
      try {
        const ipKey = `kui:ws:ip:${hashClientIp(clientIp)}`;
        const globalKey = 'kui:ws:global';
        await runRedisPipeline(cfg, [
          ['ZREM', ipKey, connId],
          ['ZREM', globalKey, connId],
        ]);
      } catch {
        // Lease TTL will expire automatically
      }
    }
  }

  getLocalCount(): number {
    return this.activeGlobal.size;
  }
}

export interface ClientQuotaSnapshot {
  usedMs: number;
  usedFrames: number;
  maxDailyMs: number;
  maxDailyFrames: number;
}

/**
 * Tracks cumulative 24h usage per client (session cookie + IP fallback) across
 * WebSocket rollovers and reconnects so long-meeting rollovers cannot bypass caps.
 */
export class ClientQuotaTracker {
  private readonly maxDailyMs: number;
  private readonly maxDailyFrames: number;
  private readonly redisOverrides?: RedisClientConfig;
  private readonly localUsage = new Map<
    string,
    { dayBucket: number; usedMs: number; usedFrames: number }
  >();

  constructor(
    maxDailyMs: number = SESSION_SECURITY_LIMITS.maxDailySessionDurationMs,
    maxDailyFrames: number = SESSION_SECURITY_LIMITS.maxDailyVideoFramesPerClient,
    redisOverrides?: RedisClientConfig,
  ) {
    this.maxDailyMs = maxDailyMs;
    this.maxDailyFrames = maxDailyFrames;
    this.redisOverrides = redisOverrides;
  }

  private getDayBucket(nowMs: number): number {
    return Math.floor(nowMs / 86_400_000);
  }

  async getSnapshot(clientKey: string, nowMs = Date.now()): Promise<ClientQuotaSnapshot> {
    const dayBucket = this.getDayBucket(nowMs);
    const cfg = getRedisConfig(this.redisOverrides);
    if (cfg) {
      try {
        const baseKey = `kui:quota:${hashValue(clientKey)}:${dayBucket}`;
        const results = await runRedisPipeline(cfg, [
          ['GET', `${baseKey}:ms`],
          ['GET', `${baseKey}:frames`],
        ]);
        const usedMs = Math.max(0, Number(results?.[0]?.result ?? 0) || 0);
        const usedFrames = Math.max(0, Number(results?.[1]?.result ?? 0) || 0);
        return {
          usedMs,
          usedFrames,
          maxDailyMs: this.maxDailyMs,
          maxDailyFrames: this.maxDailyFrames,
        };
      } catch {
        // Fallback to local
      }
    }

    const entry = this.localUsage.get(clientKey);
    if (!entry || entry.dayBucket !== dayBucket) {
      return {
        usedMs: 0,
        usedFrames: 0,
        maxDailyMs: this.maxDailyMs,
        maxDailyFrames: this.maxDailyFrames,
      };
    }
    return {
      usedMs: entry.usedMs,
      usedFrames: entry.usedFrames,
      maxDailyMs: this.maxDailyMs,
      maxDailyFrames: this.maxDailyFrames,
    };
  }

  async recordUsage(
    clientKey: string,
    delta: { ms?: number; frames?: number },
    nowMs = Date.now(),
  ): Promise<ClientQuotaSnapshot> {
    const addMs = Math.max(0, Math.round(delta.ms ?? 0));
    const addFrames = Math.max(0, Math.round(delta.frames ?? 0));
    const dayBucket = this.getDayBucket(nowMs);

    const cfg = getRedisConfig(this.redisOverrides);
    if (cfg && (addMs > 0 || addFrames > 0)) {
      try {
        const baseKey = `kui:quota:${hashValue(clientKey)}:${dayBucket}`;
        const cmds: Array<Array<string | number>> = [];
        if (addMs > 0) {
          cmds.push(['INCRBY', `${baseKey}:ms`, addMs]);
          cmds.push(['PEXPIRE', `${baseKey}:ms`, 90_000_000]);
        } else {
          cmds.push(['GET', `${baseKey}:ms`]);
        }
        if (addFrames > 0) {
          cmds.push(['INCRBY', `${baseKey}:frames`, addFrames]);
          cmds.push(['PEXPIRE', `${baseKey}:frames`, 90_000_000]);
        } else {
          cmds.push(['GET', `${baseKey}:frames`]);
        }
        const results = await runRedisPipeline(cfg, cmds);
        const msIdx = 0;
        const framesIdx = addMs > 0 ? 2 : 1;
        return {
          usedMs: Math.max(0, Number(results?.[msIdx]?.result ?? 0) || 0),
          usedFrames: Math.max(0, Number(results?.[framesIdx]?.result ?? 0) || 0),
          maxDailyMs: this.maxDailyMs,
          maxDailyFrames: this.maxDailyFrames,
        };
      } catch {
        // Fallback to local
      }
    }

    const prev = this.localUsage.get(clientKey);
    const base =
      prev && prev.dayBucket === dayBucket
        ? prev
        : { dayBucket, usedMs: 0, usedFrames: 0 };
    const next = {
      dayBucket,
      usedMs: base.usedMs + addMs,
      usedFrames: base.usedFrames + addFrames,
    };
    this.localUsage.set(clientKey, next);

    if (this.localUsage.size > 1000) {
      for (const [k, v] of this.localUsage.entries()) {
        if (v.dayBucket !== dayBucket) {
          this.localUsage.delete(k);
        }
      }
    }

    return {
      usedMs: next.usedMs,
      usedFrames: next.usedFrames,
      maxDailyMs: this.maxDailyMs,
      maxDailyFrames: this.maxDailyFrames,
    };
  }
}
