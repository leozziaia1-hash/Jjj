import { smoothDamp } from './audioWaveMath';

export type MouthPresetOverride = 'closed' | 'smile' | 'open' | 'oh' | null;

export interface MouthAnimationInput {
  isActiveSession: boolean;
  isTranslatorSpeaking: boolean;
  inputEnergy: number;
  outputEnergy: number;
  /** Optional deterministic override for testing/inspection. */
  presetOverride?: MouthPresetOverride;
}

export interface MouthControllerState {
  /** Normalized mouth opening [0 = gently closed smile, 1 = soft open speech vowel]. */
  openness: number;
  /** Gentle smile corner & width engagement [-0.15 .. 1.0]. */
  smileSpread: number;
  /** Lip rounding for O/U syllables [0 .. 1]. */
  roundness: number;
  /** Subtle lower-chin/jaw follow-through [0 .. 1]. */
  jawDrop: number;
  /** Internal clock for syllable prosody & idle micro-smiles. */
  clockSec: number;
  /** Fast-attack, natural-release smoothed voice envelope. */
  voiceEnv: number;
  /** Articulated syllable cadence envelope. */
  syllablePhase: number;
}

export interface MouthOutputs {
  openness: number;
  smileSpread: number;
  roundness: number;
  jawDrop: number;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function createMouthState(): MouthControllerState {
  return {
    openness: 0,
    smileSpread: 0.08,
    roundness: 0,
    jawDrop: 0,
    clockSec: 0,
    voiceEnv: 0,
    syllablePhase: 0,
  };
}

/**
 * Advances subtle, anatomically realistic mouth articulation for Kui.
 * - Idle: preserves Kui's signature gentle smile with feather-light breathing micro-warmth.
 * - Listening: subtle attentive smile without distracting mouth opening.
 * - Speaking: syllabic lip parting, gentle O/U rounding, and delicate chin follow-through
 *   synced to live vocal energy.
 */
export function stepMouthState(
  state: MouthControllerState,
  input: MouthAnimationInput,
  dt: number,
): MouthOutputs {
  const safeDt = Math.max(0, Math.min(dt, 0.08));
  state.clockSec += safeDt;
  const t = state.clockSec;

  if (input.presetOverride) {
    let targetOpen = 0;
    let targetSmile = 0.1;
    let targetRound = 0;

    if (input.presetOverride === 'open') {
      targetOpen = 0.72;
      targetSmile = 0.24;
      targetRound = 0.18;
    } else if (input.presetOverride === 'oh') {
      targetOpen = 0.62;
      targetSmile = 0.02;
      targetRound = 0.85;
    } else if (input.presetOverride === 'smile') {
      targetOpen = 0;
      targetSmile = 0.65;
      targetRound = 0;
    } else {
      targetOpen = 0;
      targetSmile = 0;
      targetRound = 0;
    }

    state.openness = smoothDamp(state.openness, targetOpen, 18, safeDt);
    state.smileSpread = smoothDamp(state.smileSpread, targetSmile, 14, safeDt);
    state.roundness = smoothDamp(state.roundness, targetRound, 16, safeDt);
    state.jawDrop = smoothDamp(state.jawDrop, targetOpen * 0.85, 16, safeDt);

    return getMouthOutputs(state);
  }

  const rawOut = input.isTranslatorSpeaking ? clamp(input.outputEnergy, 0, 1) : 0;
  const voiceRate = rawOut > state.voiceEnv ? 26.0 : 14.0;
  state.voiceEnv = smoothDamp(state.voiceEnv, rawOut, voiceRate, safeDt);

  let targetOpen = 0;
  let targetSmile = 0.06 + (Math.sin(t * 0.92) * 0.5 + 0.5) * 0.09;
  let targetRound = 0;

  if (input.isTranslatorSpeaking && state.voiceEnv > 0.03) {
    // Advance syllable oscillator proportional to voice activity so speech cadence feels organic
    state.syllablePhase += safeDt * (9.5 + state.voiceEnv * 6.5);
    const p = state.syllablePhase;

    // Multi-harmonic syllable envelope creates natural consonant closures between vowels
    const sylPrimary = 0.5 + 0.5 * Math.sin(p);
    const sylSecondary = 0.5 + 0.5 * Math.sin(p * 1.63 + 1.1);
    const sylPulse = 0.34 + 0.66 * Math.pow(sylPrimary * 0.68 + sylSecondary * 0.32, 0.85);

    const speechAmp = clamp((state.voiceEnv - 0.03) * 1.18, 0, 1);
    targetOpen = clamp(speechAmp * sylPulse * 0.86, 0, 0.88);

    // Subtle alternating lip rounding (O/U vs E/A) across phrases
    const roundWave = 0.5 + 0.5 * Math.sin(p * 0.42 + Math.cos(t * 2.1) * 0.7);
    targetRound = clamp(roundWave * speechAmp * 0.78, 0, 0.78);

    // Warm friendly smile widens slightly on non-rounded bright vowels
    targetSmile = clamp(0.16 + speechAmp * 0.28 * (1 - targetRound * 0.65), 0.05, 0.48);
  } else if (input.isActiveSession) {
    // Attentive listening micro-smile (lips gently closed)
    const inBoost = clamp(input.inputEnergy * 0.18, 0, 0.14);
    targetOpen = 0;
    targetRound = 0;
    targetSmile = 0.14 + inBoost + Math.sin(t * 1.25) * 0.03;
  }

  const openRate = targetOpen > state.openness ? 24.0 : 16.0;
  state.openness = smoothDamp(state.openness, targetOpen, openRate, safeDt);
  state.smileSpread = smoothDamp(state.smileSpread, targetSmile, 7.5, safeDt);
  state.roundness = smoothDamp(state.roundness, targetRound, 11.0, safeDt);
  state.jawDrop = smoothDamp(state.jawDrop, state.openness * 0.85, 16.0, safeDt);

  return getMouthOutputs(state);
}

export function getMouthOutputs(state: MouthControllerState): MouthOutputs {
  return {
    openness: state.openness,
    smileSpread: state.smileSpread,
    roundness: state.roundness,
    jawDrop: state.jawDrop,
  };
}
