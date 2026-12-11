import type { SpokenLanguage } from './languageDetect';
import {
  DEFAULT_CONTEXT_CONFIG,
  type InterpreterContextConfig,
  type InterpreterMode,
  type KeyPointItem,
  parseInterpreterMode,
  parseKeyPointCategory,
  sanitizeContextConfig,
} from './interpreterModes';
import {
  applyOptionalRedaction,
  DEFAULT_PRIVACY_SETTINGS,
  getRetentionDurationMs,
  type PrivacySettings,
  sanitizePrivacySettings,
} from './privacyPolicy';
import { destroyCryptoKeyStore, sealRecord, unsealRecord } from './cryptoStorage';

export interface TranscriptHistoryItem {
  id: string;
  heardText: string;
  translatedText: string;
  sourceLang: SpokenLanguage | null;
  targetLang: SpokenLanguage | null;
  timestamp: string;
}

export interface PersistedSessionData {
  mode: InterpreterMode;
  contextConfig: InterpreterContextConfig;
  keyPoints: KeyPointItem[];
  history: TranscriptHistoryItem[];
}

export const STORAGE_KEYS = {
  mode: 'gestocam.mode.v1',
  context: 'gestocam.context.v1',
  keyPoints: 'gestocam.keypoints.v1',
  history: 'gestocam.history.v1',
} as const;

export const KUI_STORAGE_KEYS = {
  mode: 'kui.interpreter.mode.v2',
  context: 'kui.interpreter.context.v2',
  keyPoints: 'kui.interpreter.keypoints.v2',
  history: 'kui.interpreter.history.v2',
  privacy: 'kui.interpreter.privacy.v1',
} as const;

export function sanitizeKeyPoints(raw: unknown): KeyPointItem[] {
  if (!Array.isArray(raw)) return [];
  const out: KeyPointItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const esText = typeof obj.esText === 'string' ? obj.esText.trim() : '';
    const enText = typeof obj.enText === 'string' ? obj.enText.trim() : '';
    if (!esText && !enText) continue;
    out.push({
      id: typeof obj.id === 'string' && obj.id ? obj.id : `kp-${out.length + 1}`,
      category: parseKeyPointCategory(obj.category),
      esText: esText || enText,
      enText: enText || esText,
      timestamp: typeof obj.timestamp === 'string' && obj.timestamp ? obj.timestamp : '--:--',
    });
    if (out.length >= 80) break;
  }
  return out;
}

export function sanitizeTranscriptHistory(raw: unknown): TranscriptHistoryItem[] {
  if (!Array.isArray(raw)) return [];
  const out: TranscriptHistoryItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const heardText = typeof obj.heardText === 'string' ? obj.heardText.trim() : '';
    const translatedText =
      typeof obj.translatedText === 'string' ? obj.translatedText.trim() : '';
    if (!heardText && !translatedText) continue;
    const sourceLang: SpokenLanguage | null =
      obj.sourceLang === 'es' || obj.sourceLang === 'en' ? obj.sourceLang : null;
    const targetLang: SpokenLanguage | null =
      obj.targetLang === 'es' || obj.targetLang === 'en' ? obj.targetLang : null;
    out.push({
      id: typeof obj.id === 'string' && obj.id ? obj.id : `hist-${out.length + 1}`,
      heardText,
      translatedText,
      sourceLang,
      targetLang,
      timestamp: typeof obj.timestamp === 'string' && obj.timestamp ? obj.timestamp : '--:--',
    });
    if (out.length >= 40) break;
  }
  return out;
}

export function appendTranscriptHistory(
  existing: TranscriptHistoryItem[],
  incoming: Omit<TranscriptHistoryItem, 'id'>,
  maxItems = 35,
): TranscriptHistoryItem[] {
  const heard = incoming.heardText.trim();
  const translated = incoming.translatedText.trim();
  if (!heard && !translated) return existing;

  const last = existing[existing.length - 1];
  if (
    last &&
    last.heardText === heard &&
    last.translatedText === translated
  ) {
    return existing;
  }

  const next: TranscriptHistoryItem = {
    ...incoming,
    heardText: heard,
    translatedText: translated,
    id: `tr-${Date.now()}-${existing.length + 1}`,
  };
  const updated = [...existing, next];
  return updated.length > maxItems ? updated.slice(updated.length - maxItems) : updated;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'> & Partial<Pick<Storage, 'removeItem'>>;

function getSafeStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function loadPersistedSessionData(
  options?: {
    urlModeParam?: string | null;
    storage?: StorageLike | null;
  },
): PersistedSessionData {
  const store = getSafeStorage(options?.storage);
  let mode: InterpreterMode = 'voice';
  let contextConfig: InterpreterContextConfig = DEFAULT_CONTEXT_CONFIG;
  let keyPoints: KeyPointItem[] = [];
  let history: TranscriptHistoryItem[] = [];

  if (store) {
    try {
      const savedMode = store.getItem(KUI_STORAGE_KEYS.mode) ?? store.getItem(STORAGE_KEYS.mode);
      if (savedMode) mode = parseInterpreterMode(savedMode);
    } catch {
      // Ignore storage errors
    }

    try {
      const rawCtx = store.getItem(STORAGE_KEYS.context);
      if (rawCtx) {
        contextConfig = sanitizeContextConfig(JSON.parse(rawCtx) as Partial<InterpreterContextConfig>);
      }
    } catch {
      // Ignore invalid JSON
    }

    try {
      const rawKp = store.getItem(STORAGE_KEYS.keyPoints);
      if (rawKp) {
        keyPoints = sanitizeKeyPoints(JSON.parse(rawKp));
      }
    } catch {
      // Ignore invalid JSON
    }

    try {
      const rawHist = store.getItem(STORAGE_KEYS.history);
      if (rawHist) {
        history = sanitizeTranscriptHistory(JSON.parse(rawHist));
      }
    } catch {
      // Ignore invalid JSON
    }
  }

  if (options?.urlModeParam) {
    mode = parseInterpreterMode(options.urlModeParam);
  }

  return { mode, contextConfig, keyPoints, history };
}

export function persistKeyValue(
  key: string,
  value: unknown,
  storage?: StorageLike | null,
): void {
  const store = getSafeStorage(storage);
  if (!store) return;
  try {
    const serialized = typeof value === 'string' ? value : JSON.stringify(value);
    store.setItem(key, serialized);
  } catch {
    // Ignore quota or restricted iframe storage errors
  }
}

export function loadPrivacySettings(storage?: StorageLike | null): PrivacySettings {
  const store = getSafeStorage(storage);
  if (!store) return { ...DEFAULT_PRIVACY_SETTINGS };
  try {
    const raw = store.getItem(KUI_STORAGE_KEYS.privacy);
    if (!raw) return { ...DEFAULT_PRIVACY_SETTINGS };
    return sanitizePrivacySettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_PRIVACY_SETTINGS };
  }
}

export function savePrivacySettings(
  settings: PrivacySettings,
  storage?: StorageLike | null,
): void {
  persistKeyValue(KUI_STORAGE_KEYS.privacy, settings, storage);
}

export function purgeSessionDataKeys(storage?: StorageLike | null): void {
  const store = getSafeStorage(storage);
  if (!store?.removeItem) return;
  const keysToDelete = [
    STORAGE_KEYS.mode,
    STORAGE_KEYS.context,
    STORAGE_KEYS.keyPoints,
    STORAGE_KEYS.history,
    KUI_STORAGE_KEYS.mode,
    KUI_STORAGE_KEYS.context,
    KUI_STORAGE_KEYS.keyPoints,
    KUI_STORAGE_KEYS.history,
  ];
  for (const key of keysToDelete) {
    try {
      store.removeItem(key);
    } catch {
      // Ignore
    }
  }
}

export async function purgeAllStoredData(
  storage?: StorageLike | null,
  includePrivacySettings = false,
): Promise<void> {
  purgeSessionDataKeys(storage);
  const store = getSafeStorage(storage);
  if (includePrivacySettings && store?.removeItem) {
    try {
      store.removeItem(KUI_STORAGE_KEYS.privacy);
    } catch {
      // Ignore
    }
  }
  await destroyCryptoKeyStore();
}

export async function persistEncryptedSessionData(
  partial: Partial<PersistedSessionData>,
  privacy: PrivacySettings,
  storage?: StorageLike | null,
  nowMs = Date.now(),
): Promise<{ encrypted: boolean }> {
  const store = getSafeStorage(storage);
  if (!store) return { encrypted: false };

  if (privacy.ephemeralMode) {
    purgeSessionDataKeys(store);
    return { encrypted: privacy.encryptAtRest };
  }

  const ttlMs = getRetentionDurationMs(privacy.retention);
  let encryptedUsed = false;

  if (partial.mode !== undefined) {
    persistKeyValue(KUI_STORAGE_KEYS.mode, partial.mode, store);
  }

  if (partial.contextConfig !== undefined) {
    const { serialized, encrypted } = await sealRecord(
      partial.contextConfig,
      ttlMs,
      privacy.encryptAtRest,
      nowMs,
    );
    encryptedUsed = encryptedUsed || encrypted;
    persistKeyValue(KUI_STORAGE_KEYS.context, serialized, store);
  }

  if (partial.keyPoints !== undefined) {
    const cleanPoints = partial.keyPoints.map((kp) => ({
      ...kp,
      esText: applyOptionalRedaction(kp.esText, privacy.redactSensitiveData),
      enText: applyOptionalRedaction(kp.enText, privacy.redactSensitiveData),
    }));
    const { serialized, encrypted } = await sealRecord(
      cleanPoints,
      ttlMs,
      privacy.encryptAtRest,
      nowMs,
    );
    encryptedUsed = encryptedUsed || encrypted;
    persistKeyValue(KUI_STORAGE_KEYS.keyPoints, serialized, store);
  }

  if (partial.history !== undefined) {
    const cleanHistory = partial.history.map((item) => ({
      ...item,
      heardText: applyOptionalRedaction(item.heardText, privacy.redactSensitiveData),
      translatedText: applyOptionalRedaction(item.translatedText, privacy.redactSensitiveData),
    }));
    const { serialized, encrypted } = await sealRecord(
      cleanHistory,
      ttlMs,
      privacy.encryptAtRest,
      nowMs,
    );
    encryptedUsed = encryptedUsed || encrypted;
    persistKeyValue(KUI_STORAGE_KEYS.history, serialized, store);
  }

  return { encrypted: encryptedUsed };
}

export async function loadEncryptedSessionData(options?: {
  urlModeParam?: string | null;
  storage?: StorageLike | null;
  privacy?: PrivacySettings;
  nowMs?: number;
}): Promise<PersistedSessionData & { expiredCleared: boolean; encryptedRestored: boolean }> {
  const store = getSafeStorage(options?.storage);
  const privacy = options?.privacy ?? loadPrivacySettings(store);
  const nowMs = options?.nowMs ?? Date.now();

  const urlMode = options?.urlModeParam ? parseInterpreterMode(options.urlModeParam) : null;

  if (privacy.ephemeralMode || !store) {
    if (privacy.ephemeralMode && store) {
      purgeSessionDataKeys(store);
    }
    return {
      mode: urlMode ?? 'voice',
      contextConfig: DEFAULT_CONTEXT_CONFIG,
      keyPoints: [],
      history: [],
      expiredCleared: false,
      encryptedRestored: false,
    };
  }

  let expiredCleared = false;
  let encryptedRestored = false;

  const savedMode = store.getItem(KUI_STORAGE_KEYS.mode) ?? store.getItem(STORAGE_KEYS.mode);
  const mode = urlMode ?? (savedMode ? parseInterpreterMode(savedMode) : 'voice');

  let contextConfig: InterpreterContextConfig = DEFAULT_CONTEXT_CONFIG;
  const rawCtx = store.getItem(KUI_STORAGE_KEYS.context) ?? store.getItem(STORAGE_KEYS.context);
  if (rawCtx) {
    const res = await unsealRecord<Partial<InterpreterContextConfig>>(rawCtx, nowMs);
    if (res.expired) {
      expiredCleared = true;
      store.removeItem?.(KUI_STORAGE_KEYS.context);
      store.removeItem?.(STORAGE_KEYS.context);
    } else if (res.data) {
      contextConfig = sanitizeContextConfig(res.data);
      encryptedRestored = encryptedRestored || res.wasEncrypted;
    }
  }

  let keyPoints: KeyPointItem[] = [];
  const rawKp = store.getItem(KUI_STORAGE_KEYS.keyPoints) ?? store.getItem(STORAGE_KEYS.keyPoints);
  if (rawKp) {
    const res = await unsealRecord<unknown>(rawKp, nowMs);
    if (res.expired) {
      expiredCleared = true;
      store.removeItem?.(KUI_STORAGE_KEYS.keyPoints);
      store.removeItem?.(STORAGE_KEYS.keyPoints);
    } else if (res.data) {
      keyPoints = sanitizeKeyPoints(res.data);
      encryptedRestored = encryptedRestored || res.wasEncrypted;
    }
  }

  let history: TranscriptHistoryItem[] = [];
  const rawHist = store.getItem(KUI_STORAGE_KEYS.history) ?? store.getItem(STORAGE_KEYS.history);
  if (rawHist) {
    const res = await unsealRecord<unknown>(rawHist, nowMs);
    if (res.expired) {
      expiredCleared = true;
      store.removeItem?.(KUI_STORAGE_KEYS.history);
      store.removeItem?.(STORAGE_KEYS.history);
    } else if (res.data) {
      history = sanitizeTranscriptHistory(res.data);
      encryptedRestored = encryptedRestored || res.wasEncrypted;
    }
  }

  // Migrate legacy plain keys to encrypted v2 keys and purge legacy keys
  if (
    store.getItem(STORAGE_KEYS.context) ||
    store.getItem(STORAGE_KEYS.keyPoints) ||
    store.getItem(STORAGE_KEYS.history)
  ) {
    await persistEncryptedSessionData({ mode, contextConfig, keyPoints, history }, privacy, store, nowMs);
    store.removeItem?.(STORAGE_KEYS.mode);
    store.removeItem?.(STORAGE_KEYS.context);
    store.removeItem?.(STORAGE_KEYS.keyPoints);
    store.removeItem?.(STORAGE_KEYS.history);
  }

  return {
    mode,
    contextConfig,
    keyPoints,
    history,
    expiredCleared,
    encryptedRestored,
  };
}

/**
 * Inspects v2 local storage envelopes and returns the earliest UNIX expiration timestamp (ms)
 * so active browser tabs can schedule an exact in-memory purge timer without waiting for reload.
 */
export function getNextStoredExpirationMs(storage?: StorageLike | null): number | null {
  const store = getSafeStorage(storage);
  if (!store) return null;

  const keys = [
    KUI_STORAGE_KEYS.context,
    KUI_STORAGE_KEYS.keyPoints,
    KUI_STORAGE_KEYS.history,
  ];
  let earliest: number | null = null;

  for (const key of keys) {
    try {
      const raw = store.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as { v?: unknown; exp?: unknown };
      if (parsed?.v === 2 && typeof parsed.exp === 'number' && Number.isFinite(parsed.exp)) {
        if (earliest === null || parsed.exp < earliest) {
          earliest = parsed.exp;
        }
      }
    } catch {
      // Ignore malformed entries
    }
  }

  return earliest;
}
