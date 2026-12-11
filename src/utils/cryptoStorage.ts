const DB_NAME = 'kui-privacy-keystore';
const STORE_NAME = 'keys';
const KEY_ID = 'aes-gcm-master-v1';

export interface EncryptedEnvelope<T = unknown> {
  v: 2;
  exp: number;
  enc: boolean;
  iv?: string;
  ct?: string;
  data?: T;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function openKeyDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open keystore'));
  });
}

async function getPersistedCryptoKey(): Promise<CryptoKey | null> {
  try {
    const db = await openKeyDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(KEY_ID);
      req.onsuccess = () => {
        db.close();
        resolve((req.result as CryptoKey | undefined) ?? null);
      };
      req.onerror = () => {
        db.close();
        reject(req.error);
      };
    });
  } catch {
    return null;
  }
}

async function saveCryptoKey(key: CryptoKey): Promise<void> {
  const db = await openKeyDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.put(key, KEY_ID);
    req.onsuccess = () => {
      db.close();
      resolve();
    };
    req.onerror = () => {
      db.close();
      reject(req.error);
    };
  });
}

let inMemoryFallbackKey: CryptoKey | null = null;

async function getOrCreateAesKey(): Promise<CryptoKey | null> {
  if (typeof globalThis.crypto?.subtle === 'undefined') {
    return null;
  }

  const stored = await getPersistedCryptoKey();
  if (stored) {
    return stored;
  }

  if (inMemoryFallbackKey) {
    return inMemoryFallbackKey;
  }

  try {
    const key = await globalThis.crypto.subtle.generateKey(
      { name: 'AES-GCM', length: 256 },
      false, // non-extractable so XSS / localStorage dumps cannot export raw key material
      ['encrypt', 'decrypt'],
    );
    try {
      await saveCryptoKey(key);
    } catch {
      inMemoryFallbackKey = key;
    }
    return key;
  } catch {
    return null;
  }
}

export function isWebCryptoSupported(): boolean {
  return typeof globalThis.crypto?.subtle !== 'undefined';
}

export async function sealRecord<T>(
  data: T,
  ttlMs: number,
  encryptAtRest: boolean,
  nowMs = Date.now(),
): Promise<{ serialized: string; encrypted: boolean }> {
  const exp = nowMs + Math.max(1000, ttlMs);

  if (encryptAtRest) {
    const key = await getOrCreateAesKey();
    if (key) {
      const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
      const encoded = new TextEncoder().encode(JSON.stringify(data));
      const cipherBuf = await globalThis.crypto.subtle.encrypt(
        { name: 'AES-GCM', iv },
        key,
        encoded,
      );
      const envelope: EncryptedEnvelope = {
        v: 2,
        exp,
        enc: true,
        iv: bytesToBase64(iv),
        ct: bytesToBase64(new Uint8Array(cipherBuf)),
      };
      return { serialized: JSON.stringify(envelope), encrypted: true };
    }
  }

  const plainEnvelope: EncryptedEnvelope<T> = {
    v: 2,
    exp,
    enc: false,
    data,
  };
  return { serialized: JSON.stringify(plainEnvelope), encrypted: false };
}

export async function unsealRecord<T>(
  raw: string,
  nowMs = Date.now(),
): Promise<{ data: T | null; expired: boolean; wasEncrypted: boolean }> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { data: null, expired: false, wasEncrypted: false };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { data: null, expired: false, wasEncrypted: false };
  }

  const env = parsed as Partial<EncryptedEnvelope<T>>;
  if (env.v !== 2 || typeof env.exp !== 'number') {
    // Legacy un-enveloped payload
    return { data: parsed as T, expired: false, wasEncrypted: false };
  }

  if (nowMs > env.exp) {
    return { data: null, expired: true, wasEncrypted: Boolean(env.enc) };
  }

  if (!env.enc) {
    return { data: (env.data ?? null) as T | null, expired: false, wasEncrypted: false };
  }

  if (typeof env.iv !== 'string' || typeof env.ct !== 'string') {
    return { data: null, expired: false, wasEncrypted: true };
  }

  try {
    const key = await getPersistedCryptoKey() ?? inMemoryFallbackKey;
    if (!key) {
      return { data: null, expired: false, wasEncrypted: true };
    }
    const iv = base64ToBytes(env.iv);
    const ct = base64ToBytes(env.ct);
    const plainBuf = await globalThis.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: new Uint8Array(iv) },
      key,
      new Uint8Array(ct),
    );
    const decoded = JSON.parse(new TextDecoder().decode(plainBuf)) as T;
    return { data: decoded, expired: false, wasEncrypted: true };
  } catch {
    return { data: null, expired: false, wasEncrypted: true };
  }
}

export async function destroyCryptoKeyStore(): Promise<void> {
  inMemoryFallbackKey = null;
  try {
    if (typeof indexedDB === 'undefined') return;
    await new Promise<void>((resolve) => {
      const req = indexedDB.deleteDatabase(DB_NAME);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    });
  } catch {
    // Ignore cleanup errors
  }
}
