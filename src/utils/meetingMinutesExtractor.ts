import {
  dedupeOrAppendKeyPoint,
  parseKeyPointCategory,
  type KeyPointItem,
} from './interpreterModes.ts';

const EXPLICIT_SIGNAL_REGEX =
  /(?:\b(?:acordamos|acuerdo|quedamos|confirmado|presupuesto|precio|cuesta|vale|total|factura|fecha|plazo|entrega|lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo|ma[ñn]ana|pr[oó]ximo|tarea|pendiente|enviar|mandar|revisar|firmar|monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|deadline|budget|price|cost|total|invoice|agreed|agreement|schedule|appointment|action item)\b|(?:\d+(?:[.,]\d+)?\s*(?:€|\$|eur|usd|gbp|%))|(?:\b\d{1,2}:\d{2}\b))/i;

/**
 * Determines whether a completed meeting turn warrants a silent backup
 * key-point verification when the real-time live tool did not fire.
 */
export function shouldRunBackupExtraction(
  inputText: string,
  outputText: string,
  toolCallsInTurn: number,
): boolean {
  if (toolCallsInTurn > 0) return false;
  const combined = `${inputText} ${outputText}`.trim();
  if (combined.length < 18) return false;
  const wordCount = combined.split(/\s+/).filter(Boolean).length;
  if (wordCount < 4) return false;
  return EXPLICIT_SIGNAL_REGEX.test(combined);
}

/**
 * Validates and merges raw LLM-extracted key points into an existing list safely.
 */
export function mergeExtractedKeyPoints(
  existing: KeyPointItem[],
  candidates: Array<{ category?: unknown; esText?: unknown; enText?: unknown }>,
  timestamp: string,
  seqStart = 1,
): { merged: KeyPointItem[]; added: KeyPointItem[] } {
  let current = existing;
  const added: KeyPointItem[] = [];
  let seq = seqStart;

  for (const cand of candidates) {
    const esText = typeof cand.esText === 'string' ? cand.esText.trim() : '';
    const enText = typeof cand.enText === 'string' ? cand.enText.trim() : '';
    if (!esText && !enText) continue;

    const item: KeyPointItem = {
      id: `kp-bk-${Date.now()}-${seq++}`,
      category: parseKeyPointCategory(cand.category),
      esText: (esText || enText).slice(0, 180),
      enText: (enText || esText).slice(0, 180),
      timestamp,
    };

    const next = dedupeOrAppendKeyPoint(current, item);
    if (next.length > current.length) {
      current = next;
      added.push(item);
    }
  }

  return { merged: current, added };
}
