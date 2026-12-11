import type { InterpreterContextConfig, InterpreterMode, KeyPointCategory, KeyPointItem } from './interpreterModes';
import type { TranscriptHistoryItem } from './sessionStorage';

export type RetentionOption = '1h' | '24h' | '7d';
export type BargeInSensitivity = 'high' | 'medium' | 'low';

export interface PrivacySettings {
  ephemeralMode: boolean;
  retention: RetentionOption;
  encryptAtRest: boolean;
  redactSensitiveData: boolean;
  interruptibleVoice: boolean;
  bargeInSensitivity: BargeInSensitivity;
  consentAcceptedAt: number | null;
  consentVersion: string;
}

export const CURRENT_CONSENT_VERSION = '2026.2';

export function hasValidPrivacyConsent(
  settings: Pick<PrivacySettings, 'consentAcceptedAt' | 'consentVersion'>,
): boolean {
  return Boolean(
    typeof settings.consentAcceptedAt === 'number' &&
      settings.consentAcceptedAt > 0 &&
      settings.consentVersion === CURRENT_CONSENT_VERSION,
  );
}

export const DEFAULT_PRIVACY_SETTINGS: PrivacySettings = {
  ephemeralMode: false,
  retention: '24h',
  encryptAtRest: true,
  redactSensitiveData: false,
  interruptibleVoice: true,
  bargeInSensitivity: 'medium',
  consentAcceptedAt: null,
  consentVersion: CURRENT_CONSENT_VERSION,
};

const RETENTION_MS: Record<RetentionOption, number> = {
  '1h': 60 * 60 * 1000,
  '24h': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
};

export function getRetentionDurationMs(retention: RetentionOption): number {
  return RETENTION_MS[retention] ?? RETENTION_MS['24h'];
}

export function sanitizePrivacySettings(raw: unknown): PrivacySettings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_PRIVACY_SETTINGS };
  }
  const obj = raw as Record<string, unknown>;
  const retention: RetentionOption =
    obj.retention === '1h' || obj.retention === '24h' || obj.retention === '7d'
      ? obj.retention
      : '24h';
  const bargeInSensitivity: BargeInSensitivity =
    obj.bargeInSensitivity === 'high' ||
    obj.bargeInSensitivity === 'medium' ||
    obj.bargeInSensitivity === 'low'
      ? obj.bargeInSensitivity
      : 'medium';
  const consentAcceptedAt =
    typeof obj.consentAcceptedAt === 'number' && Number.isFinite(obj.consentAcceptedAt) && obj.consentAcceptedAt > 0
      ? obj.consentAcceptedAt
      : null;

  return {
    ephemeralMode: Boolean(obj.ephemeralMode),
    retention,
    encryptAtRest: obj.encryptAtRest === undefined ? true : Boolean(obj.encryptAtRest),
    redactSensitiveData: Boolean(obj.redactSensitiveData),
    interruptibleVoice: obj.interruptibleVoice === undefined ? true : Boolean(obj.interruptibleVoice),
    bargeInSensitivity,
    consentAcceptedAt,
    consentVersion:
      typeof obj.consentVersion === 'string' && obj.consentVersion
        ? obj.consentVersion
        : CURRENT_CONSENT_VERSION,
  };
}

/**
 * Redacts common PII/PCI patterns (emails, international/local phone numbers,
 * IBANs, and 13-19 digit payment cards) while preserving regular business amounts
 * such as "2.400 EUR" or timestamps like "10:30".
 */
export function maskSensitiveText(text: string): string {
  if (!text) return text;
  let masked = text;

  // Email addresses
  masked = masked.replace(
    /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    '[email protegido]',
  );

  // API keys / tokens (e.g. sk-..., AIza..., ghp_...)
  masked = masked.replace(
    /\b(?:sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|ghp_[A-Za-z0-9]{20,})\b/g,
    '[credencial protegida]',
  );

  // IBAN codes (2 letters + 2 digits + 10-30 alphanumeric)
  masked = masked.replace(
    /\b[A-Z]{2}\d{2}(?:[\s-]?[A-Z0-9]{4}){2,7}(?:[\s-]?[A-Z0-9]{1,4})?\b/g,
    '[IBAN protegido]',
  );

  // US SSN (XXX-XX-XXXX)
  masked = masked.replace(
    /\b\d{3}-\d{2}-\d{4}\b/g,
    '[ID protegido]',
  );

  // Spanish DNI / NIE (8 digits + letter, or X/Y/Z + 7 digits + letter)
  masked = masked.replace(
    /\b(?:[XYZ]\d{7}[A-Z]|\d{8}[A-Z])\b/gi,
    '[documento protegido]',
  );

  // Payment card-like sequences (13 to 19 digits separated by spaces/dashes or contiguous)
  masked = masked.replace(
    /(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)/g,
    (match) => {
      const digitsOnly = match.replace(/\D/g, '');
      return digitsOnly.length >= 13 && digitsOnly.length <= 19
        ? '[tarjeta protegida]'
        : match;
    },
  );

  // Contiguous E.164 phone numbers (e.g. +34612345678)
  masked = masked.replace(
    /(?<!\w)\+\d{9,15}(?!\w)/g,
    '[teléfono protegido]',
  );

  // Phone numbers (international +XX or 9-12 digit phone sequences with separators)
  masked = masked.replace(
    /(?<!\w)(?:\+\d{1,3}[\s.-]?)?(?:\(?\d{2,4}\)?[\s.-]){2,4}\d{2,4}(?!\w)/g,
    (match) => {
      const digitsOnly = match.replace(/\D/g, '');
      // Avoid redacting dates like 2026-12-11 or short amounts
      if (/^\d{4}[-/]\d{2}[-/]\d{2}$/.test(match.trim())) return match;
      return digitsOnly.length >= 9 && digitsOnly.length <= 15
        ? '[teléfono protegido]'
        : match;
    },
  );

  return masked;
}

export function applyOptionalRedaction(text: string, redact: boolean): string {
  return redact ? maskSensitiveText(text) : text;
}

export interface SessionExportPayload {
  mode: InterpreterMode;
  contextConfig: InterpreterContextConfig;
  keyPoints: KeyPointItem[];
  history: TranscriptHistoryItem[];
  privacy: Pick<PrivacySettings, 'ephemeralMode' | 'retention' | 'encryptAtRest' | 'redactSensitiveData'>;
  exportedAtIso?: string;
}

const CATEGORY_TITLES: Record<KeyPointCategory, string> = {
  acuerdo: 'Acuerdo',
  fecha: 'Fecha / Hora',
  cifra: 'Cifra',
  tarea: 'Tarea',
  dato: 'Dato clave',
};

const MODE_TITLES: Record<InterpreterMode, string> = {
  voice: 'Voz en vivo',
  vision: 'Visión multimodal',
  meeting: 'Reunión y acta',
  all: 'Suite completa (Voz + Visión + Reunión)',
};

const DOMAIN_TITLES: Record<InterpreterContextConfig['domain'], string> = {
  general: 'General',
  business: 'Negocios',
  medical: 'Médico',
  travel: 'Viaje',
};

const TONE_TITLES: Record<InterpreterContextConfig['tone'], string> = {
  natural: 'Natural',
  formal: 'Formal',
  casual: 'Casual',
};

export function buildSessionMarkdownExport(payload: SessionExportPayload): string {
  const exportedAt = payload.exportedAtIso ?? new Date().toISOString();
  const redact = payload.privacy.redactSensitiveData;

  const lines: string[] = [
    '# Acta y Transcripción — Intérprete IA Kui',
    '',
    `- **Fecha de exportación:** ${exportedAt}`,
    `- **Modo:** ${MODE_TITLES[payload.mode]}`,
    `- **Perfil y registro:** ${DOMAIN_TITLES[payload.contextConfig.domain]} · ${TONE_TITLES[payload.contextConfig.tone]}`,
    `- **Privacidad aplicada:** ${payload.privacy.ephemeralMode ? 'Modo Efímero (sin guardado local)' : `Cifrado AES-GCM · Retención ${payload.privacy.retention}`}${redact ? ' · PII enmascarada' : ''}`,
  ];

  if (payload.contextConfig.glossary.length > 0) {
    lines.push(`- **Glosario protegido:** ${payload.contextConfig.glossary.join(', ')}`);
  }

  lines.push('', '## Puntos clave y acuerdos (Acta bilingüe)', '');

  if (payload.keyPoints.length === 0) {
    lines.push('_Sin puntos clave registrados en esta sesión._');
  } else {
    payload.keyPoints.forEach((kp, idx) => {
      const es = applyOptionalRedaction(kp.esText, redact);
      const en = applyOptionalRedaction(kp.enText, redact);
      lines.push(
        `${idx + 1}. **[${CATEGORY_TITLES[kp.category]}]** \`${kp.timestamp}\``,
        `   - **ES:** ${es}`,
        `   - **EN:** ${en}`,
      );
    });
  }

  lines.push('', '## Registro de conversación', '');

  if (payload.history.length === 0) {
    lines.push('_Sin turnos de conversación registrados._');
  } else {
    payload.history.forEach((item) => {
      const heard = applyOptionalRedaction(item.heardText, redact);
      const translated = applyOptionalRedaction(item.translatedText, redact);
      const pair =
        item.sourceLang && item.targetLang
          ? ` (${item.sourceLang.toUpperCase()} → ${item.targetLang.toUpperCase()})`
          : '';
      lines.push(`- **${item.timestamp}${pair}**`);
      if (heard) lines.push(`  - Original: ${heard}`);
      if (translated) lines.push(`  - Traducción: ${translated}`);
    });
  }

  lines.push('');
  return lines.join('\n');
}

export function buildSessionJsonExport(payload: SessionExportPayload): string {
  const redact = payload.privacy.redactSensitiveData;
  const sanitized = {
    schemaVersion: '1.0',
    app: 'Intérprete IA - Kui',
    exportedAt: payload.exportedAtIso ?? new Date().toISOString(),
    privacy: payload.privacy,
    session: {
      mode: payload.mode,
      context: payload.contextConfig,
    },
    keyPoints: payload.keyPoints.map((kp) => ({
      ...kp,
      esText: applyOptionalRedaction(kp.esText, redact),
      enText: applyOptionalRedaction(kp.enText, redact),
    })),
    transcript: payload.history.map((item) => ({
      ...item,
      heardText: applyOptionalRedaction(item.heardText, redact),
      translatedText: applyOptionalRedaction(item.translatedText, redact),
    })),
  };
  return JSON.stringify(sanitized, null, 2);
}
