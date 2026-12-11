export type InterpreterMode = 'voice' | 'vision' | 'meeting' | 'all';

export type ToneStyle = 'natural' | 'formal' | 'casual';

export type DomainContext = 'general' | 'business' | 'medical' | 'travel';

export type KeyPointCategory = 'acuerdo' | 'fecha' | 'cifra' | 'tarea' | 'dato';

export interface InterpreterContextConfig {
  tone: ToneStyle;
  domain: DomainContext;
  glossary: string[];
}

export interface KeyPointItem {
  id: string;
  category: KeyPointCategory;
  esText: string;
  enText: string;
  timestamp: string;
}

export const DEFAULT_CONTEXT_CONFIG: InterpreterContextConfig = {
  tone: 'natural',
  domain: 'general',
  glossary: [],
};

export interface InterpreterModeMeta {
  id: InterpreterMode;
  label: string;
  shortDesc: string;
}

export const INTERPRETER_MODES: readonly InterpreterModeMeta[] = [
  {
    id: 'voice',
    label: 'Voz',
    shortDesc: 'Intérprete bilingüe instantáneo',
  },
  {
    id: 'vision',
    label: 'Visión',
    shortDesc: 'Cámara en vivo y lectura proactiva',
  },
  {
    id: 'meeting',
    label: 'Reunión',
    shortDesc: 'Tono adaptable y acta de acuerdos',
  },
  {
    id: 'all',
    label: 'Todo',
    shortDesc: 'Visión multimodal y acta en vivo',
  },
] as const;

export function parseInterpreterMode(raw: string | null | undefined): InterpreterMode {
  if (raw === 'vision' || raw === 'meeting' || raw === 'all' || raw === 'voice') {
    return raw;
  }
  return 'voice';
}

export function modeUsesVision(mode: InterpreterMode): boolean {
  return mode === 'vision' || mode === 'all';
}

export function modeUsesMeetingTools(mode: InterpreterMode): boolean {
  return mode === 'meeting' || mode === 'all';
}

export function normalizeGlossaryTerms(rawTerms: string[]): string[] {
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const term of rawTerms) {
    const trimmed = term.trim().replace(/\s+/g, ' ');
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push(trimmed.slice(0, 48));
    if (cleaned.length >= 16) break;
  }
  return cleaned;
}

export function sanitizeContextConfig(
  raw?: Partial<InterpreterContextConfig> | null,
): InterpreterContextConfig {
  const tone: ToneStyle =
    raw?.tone === 'formal' || raw?.tone === 'casual' || raw?.tone === 'natural'
      ? raw.tone
      : 'natural';
  const domain: DomainContext =
    raw?.domain === 'business' ||
    raw?.domain === 'medical' ||
    raw?.domain === 'travel' ||
    raw?.domain === 'general'
      ? raw.domain
      : 'general';
  const glossary = Array.isArray(raw?.glossary)
    ? normalizeGlossaryTerms(raw.glossary.filter((item): item is string => typeof item === 'string'))
    : [];
  return { tone, domain, glossary };
}

export function buildInterpreterSystemInstruction(
  mode: InterpreterMode,
  context: InterpreterContextConfig = DEFAULT_CONTEXT_CONFIG,
): string {
  const hasVision = modeUsesVision(mode);
  const lines: string[] = [
    hasVision
      ? 'You are Kui, a strict real-time bilingual voice and live-camera interpreter between Spanish and English.'
      : 'You are a strict, real-time simultaneous bilingual voice interpreter between Spanish and English.',
    'ABSOLUTE RULES:',
    '1. NEVER answer spoken questions conversationally, NEVER greet, and NEVER add filler or commentary.',
    '2. Whenever you hear speech, translate what you hear verbatim and naturally:',
    '   - If the speaker speaks Spanish, output ONLY the natural English translation.',
    '   - If the speaker speaks English, output ONLY the natural Spanish translation.',
    '3. If the speaker asks a question (for example "How are you?" or "¿Qué hora es?"), translate the question itself ("¿Cómo estás?" or "What time is it?")—NEVER answer it.',
    hasVision
      ? '4. If you only hear background noise, breathing, or silence AND there is no new clearly readable text on camera, produce ZERO output.'
      : '4. If you only hear background noise, breathing, or silence, produce no output.',
  ];

  if (hasVision) {
    lines.push(
      'LIVE CAMERA VISION RULES:',
      '5. You also receive live camera frames showing what the user is pointing at (menus, signs, labels, documents, slides, or screens).',
      '6. PROACTIVE AUTO-TRANSLATION: Even during complete silence, whenever new clearly readable Spanish or English text appears in the camera view (or an [AUTO_VISION_CHECK] arrives with new readable text), translate the main visible text into the OPPOSITE language ONCE: if the visible text is in English, output ONLY its natural Spanish translation; if the visible text is in Spanish, output ONLY its natural English translation. NEVER read or repeat the visible text out loud in its original language. Do NOT repeat text you already translated unless a clearly different sign or screen appears.',
      '7. SILENCE ON NO TEXT: If the camera shows only walls, faces, blurry movement, or no clearly readable text, produce ZERO output and stay completely silent.',
      '8. When a speaker references something visible ("this dish", "ese cartel", "the total here"), use the visible text/items in the camera frame to make the spoken translation exact and unambiguous.',
    );
  }

  if (modeUsesMeetingTools(mode)) {
    const toneInstruction =
      context.tone === 'formal'
        ? 'Use formal register ("usted" in Spanish, courteous professional phrasing in English).'
        : context.tone === 'casual'
          ? 'Use warm, casual register ("tú" in Spanish, natural conversational English).'
          : 'Match the speaker’s natural register smoothly.';

    const domainInstruction =
      context.domain === 'business'
        ? 'Prefer precise business, negotiation, and corporate terminology.'
        : context.domain === 'medical'
          ? 'Prefer accurate clinical, symptom, dosage, and healthcare terminology.'
          : context.domain === 'travel'
            ? 'Prefer natural travel, hospitality, directions, and dining terminology.'
            : 'General everyday simultaneous interpretation.';

    lines.push('ADAPTIVE CONTEXT & LIVE MINUTES RULES:', `- Register: ${toneInstruction}`, `- Domain: ${domainInstruction}`);

    if (context.glossary.length > 0) {
      lines.push(
        `- Protected Glossary (preserve exact spelling/pronunciation and preferred meaning): ${context.glossary.join(', ')}.`,
      );
    }

    lines.push(
      'LIVE KEY-POINT EXTRACTION TOOL:',
      '- Whenever a speaker states a concrete agreement, decision, appointment date/time, price/quantity, address/contact, or action item, call the non-blocking tool `record_key_point` silently in the background with both Spanish (`esText`) and English (`enText`) summaries while continuing to speak the translation normally without pausing.',
    );
  }

  return lines.join('\n');
}

export function parseKeyPointCategory(raw: unknown): KeyPointCategory {
  if (
    raw === 'acuerdo' ||
    raw === 'fecha' ||
    raw === 'cifra' ||
    raw === 'tarea' ||
    raw === 'dato'
  ) {
    return raw;
  }
  return 'dato';
}

export function dedupeOrAppendKeyPoint(
  existing: KeyPointItem[],
  incoming: KeyPointItem,
): KeyPointItem[] {
  const normEs = incoming.esText.trim().toLowerCase();
  const normEn = incoming.enText.trim().toLowerCase();
  if (!normEs && !normEn) return existing;

  const isDuplicate = existing.some(
    (item) =>
      item.esText.trim().toLowerCase() === normEs &&
      item.enText.trim().toLowerCase() === normEn,
  );
  if (isDuplicate) return existing;
  return [...existing, incoming];
}

export function removeKeyPointById(
  existing: KeyPointItem[],
  id: string,
): KeyPointItem[] {
  return existing.filter((item) => item.id !== id);
}

export function formatKeyPointsSummary(items: KeyPointItem[]): string {
  if (items.length === 0) return '';
  const labels: Record<KeyPointCategory, string> = {
    acuerdo: 'Acuerdo',
    fecha: 'Fecha/Hora',
    cifra: 'Cifra',
    tarea: 'Tarea',
    dato: 'Dato clave',
  };
  return items
    .map(
      (item, idx) =>
        `${idx + 1}. [${labels[item.category]}] (${item.timestamp})\n   ES: ${item.esText}\n   EN: ${item.enText}`,
    )
    .join('\n\n');
}
