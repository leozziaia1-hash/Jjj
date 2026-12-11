import { smoothDamp } from './audioWaveMath';
import type { SpokenLanguage } from './languageDetect';

export type FacialMood =
  | 'serene'
  | 'warm_smile'
  | 'curious'
  | 'empathetic'
  | 'focused'
  | 'surprised'
  | 'thoughtful';

export interface BrowPose {
  /** Medial/inner brow vertical offset in model units (+ = up, - = knit/down). */
  innerY: number;
  /** Mid-brow arch vertical offset in model units (+ = up, - = down). */
  archY: number;
  /** Lateral/outer brow tail vertical offset in model units (+ = up, - = down). */
  outerY: number;
  /** Horizontal inward pull toward nose bridge (+ = knit inward). */
  inwardX: number;
}

export interface FacialExpressionState {
  leftBrow: BrowPose;
  rightBrow: BrowPose;
  /** Subtle glabella / brow-ridge shading & 3D relief [0..1]. */
  browTension: number;
  /** Warm cheek / lower-orbital lift [0..1]. */
  cheekSquint: number;
  /** Subtle resting upper-eyelid posture bias (-0.04 wide alert .. +0.11 focused narrow). */
  restingLidBias: number;
  /** Suggested subtle head roll nuance (radians) coupled to current expression. */
  headRollNuance: number;
  /** Current active facial expression mood. */
  currentMood: FacialMood;
  /** Internal clock for multi-harmonic organic drift & idle choreography. */
  clockSec: number;
  /** Seconds remaining before idle expression shifts to the next natural mood. */
  moodTimerSec: number;
  /** Deterministic index into idle mood sequence. */
  moodStepIndex: number;
  /** Active asymmetric side (+1 = left dominant, -1 = right dominant). */
  asymSide: 1 | -1;
  /** Smoothed vocal prosody envelope for speech-driven brow accents. */
  prosodyEnv: number;
  /** Post-blink gentle rebound tracker. */
  prevBlinkClosure: number;
  blinkRebound: number;
  /** Previous session speaking state for turn-start recognition lifts. */
  prevSpeaking: boolean;
  recognitionBoost: number;
}

export interface FacialExpressionInput {
  isActiveSession: boolean;
  isTranslatorSpeaking: boolean;
  activeLang: SpokenLanguage | null;
  speakingLang: SpokenLanguage | null;
  inputEnergy: number;
  outputEnergy: number;
  /** Current normalized blink closure [0..1] for orbicularis-brow coupling. */
  blinkClosure: number;
  /** Optional deterministic override for testing/inspection. */
  presetOverride?:
    | 'raised'
    | 'focused'
    | 'smile'
    | 'curious'
    | 'empathetic'
    | 'surprised'
    | 'thoughtful'
    | null;
}

interface MoodTarget {
  left: BrowPose;
  right: BrowPose;
  tension: number;
  squint: number;
  lidBias: number;
  rollNuance: number;
}

const IDLE_MOOD_SEQUENCE: readonly { mood: FacialMood; durationSec: number; side: 1 | -1 }[] = [
  { mood: 'warm_smile', durationSec: 2.8, side: 1 },
  { mood: 'curious', durationSec: 3.1, side: 1 },
  { mood: 'serene', durationSec: 2.5, side: -1 },
  { mood: 'empathetic', durationSec: 3.0, side: 1 },
  { mood: 'thoughtful', durationSec: 2.9, side: -1 },
  { mood: 'curious', durationSec: 2.8, side: -1 },
  { mood: 'surprised', durationSec: 1.9, side: 1 },
  { mood: 'focused', durationSec: 2.6, side: 1 },
];

function createZeroBrow(): BrowPose {
  return { innerY: 0, archY: 0, outerY: 0, inwardX: 0 };
}

export function createFacialExpressionState(): FacialExpressionState {
  return {
    leftBrow: createZeroBrow(),
    rightBrow: createZeroBrow(),
    browTension: 0,
    cheekSquint: 0.18,
    restingLidBias: 0,
    headRollNuance: 0,
    currentMood: 'warm_smile',
    clockSec: 0,
    moodTimerSec: IDLE_MOOD_SEQUENCE[0].durationSec,
    moodStepIndex: 0,
    asymSide: 1,
    prosodyEnv: 0,
    prevBlinkClosure: 0,
    blinkRebound: 0,
    prevSpeaking: false,
    recognitionBoost: 0,
  };
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function getMoodTarget(mood: FacialMood, asymSide: 1 | -1): MoodTarget {
  switch (mood) {
    case 'warm_smile':
      return {
        left: { innerY: 0.005, archY: 0.010, outerY: 0.008, inwardX: 0 },
        right: { innerY: 0.006, archY: 0.011, outerY: 0.009, inwardX: 0 },
        tension: 0.08,
        squint: 0.78,
        lidBias: 0.03,
        rollNuance: 0.022 * asymSide,
      };
    case 'curious': {
      const high: BrowPose = { innerY: 0.011, archY: 0.016, outerY: 0.012, inwardX: 0 };
      const low: BrowPose = { innerY: -0.006, archY: -0.002, outerY: 0.001, inwardX: 0.0028 };
      return {
        left: asymSide > 0 ? high : low,
        right: asymSide > 0 ? low : high,
        tension: 0.18,
        squint: 0.28,
        lidBias: -0.02,
        rollNuance: 0.042 * asymSide,
      };
    }
    case 'empathetic':
      // Classic AU1 inner brow lift + relaxed outer drop
      return {
        left: { innerY: 0.015, archY: 0.005, outerY: -0.007, inwardX: 0.0040 },
        right: { innerY: 0.014, archY: 0.004, outerY: -0.007, inwardX: 0.0040 },
        tension: 0.28,
        squint: 0.36,
        lidBias: 0.01,
        rollNuance: -0.028 * asymSide,
      };
    case 'focused':
      // Classic AU4 brow lowerer + medial knit
      return {
        left: { innerY: -0.013, archY: -0.008, outerY: -0.002, inwardX: 0.0075 },
        right: { innerY: -0.012, archY: -0.007, outerY: -0.002, inwardX: 0.0075 },
        tension: 0.84,
        squint: 0.32,
        lidBias: 0.085,
        rollNuance: -0.012 * asymSide,
      };
    case 'surprised':
      // High bright AU1 + AU2 recognition arch
      return {
        left: { innerY: 0.014, archY: 0.017, outerY: 0.012, inwardX: 0 },
        right: { innerY: 0.014, archY: 0.016, outerY: 0.012, inwardX: 0 },
        tension: 0.04,
        squint: 0.16,
        lidBias: -0.04,
        rollNuance: 0.014 * asymSide,
      };
    case 'thoughtful': {
      const knit: BrowPose = { innerY: -0.010, archY: -0.005, outerY: 0.001, inwardX: 0.0055 };
      const lifted: BrowPose = { innerY: 0.006, archY: 0.011, outerY: 0.008, inwardX: 0 };
      return {
        left: asymSide > 0 ? knit : lifted,
        right: asymSide > 0 ? lifted : knit,
        tension: 0.48,
        squint: 0.24,
        lidBias: 0.045,
        rollNuance: 0.032 * asymSide,
      };
    }
    case 'serene':
    default:
      return {
        left: { innerY: 0.002, archY: 0.004, outerY: 0.002, inwardX: 0 },
        right: { innerY: 0.002, archY: 0.004, outerY: 0.002, inwardX: 0 },
        tension: 0.05,
        squint: 0.22,
        lidBias: 0,
        rollNuance: 0,
      };
  }
}

function resolveOverrideMood(
  preset: FacialExpressionInput['presetOverride'],
): FacialMood | null {
  if (!preset) return null;
  if (preset === 'raised') return 'surprised';
  if (preset === 'smile') return 'warm_smile';
  return preset;
}

/**
 * Advances expressive, anatomically grounded eyebrow & cheek facial expressions.
 * Produces distinct, clearly readable facial moods (warm smile, curious asymmetric cock,
 * empathetic inner-brow lift, focused knit, bright recognition, and thoughtful asymmetry),
 * driven by idle personality choreography, live speech prosody, and orbicularis blink coupling.
 */
export function stepFacialExpression(
  state: FacialExpressionState,
  input: FacialExpressionInput,
  dt: number,
): FacialExpressionState {
  const safeDt = Math.max(0, Math.min(dt, 0.08));
  state.clockSec += safeDt;
  const t = state.clockSec;

  // Eye-opening rebound immediately after blink closure peak
  const blinkDelta = input.blinkClosure - state.prevBlinkClosure;
  state.prevBlinkClosure = input.blinkClosure;
  if (blinkDelta < -0.02) {
    state.blinkRebound = Math.min(1, state.blinkRebound + Math.abs(blinkDelta) * 1.15);
  }
  state.blinkRebound = smoothDamp(state.blinkRebound, 0, 7.5, safeDt);

  // Brief recognition lift when translator begins speaking
  if (input.isTranslatorSpeaking && !state.prevSpeaking) {
    state.recognitionBoost = 1;
  }
  state.prevSpeaking = input.isTranslatorSpeaking;
  state.recognitionBoost = smoothDamp(state.recognitionBoost, 0, 4.2, safeDt);

  // Smooth vocal energy prosody envelope
  const rawVoice = input.isTranslatorSpeaking ? input.outputEnergy : input.inputEnergy * 0.72;
  const prosodyRate = rawVoice > state.prosodyEnv ? 15 : 5.5;
  state.prosodyEnv = smoothDamp(state.prosodyEnv, clamp(rawVoice, 0, 1), prosodyRate, safeDt);

  const overrideMood = resolveOverrideMood(input.presetOverride);

  // Determine active mood
  if (overrideMood) {
    state.currentMood = overrideMood;
    state.asymSide = 1;
  } else if (input.isTranslatorSpeaking) {
    state.currentMood = state.recognitionBoost > 0.45 ? 'surprised' : 'warm_smile';
    state.asymSide = input.speakingLang === 'en' ? -1 : 1;
  } else if (input.isActiveSession) {
    if (state.prosodyEnv > 0.44) {
      state.currentMood = 'focused';
    } else if (input.activeLang) {
      state.currentMood = 'curious';
      state.asymSide = input.activeLang === 'es' ? 1 : -1;
    } else {
      state.currentMood = 'empathetic';
    }
  } else {
    // Autonomous living idle expression choreography
    state.moodTimerSec -= safeDt;
    if (state.moodTimerSec <= 0) {
      state.moodStepIndex = (state.moodStepIndex + 1) % IDLE_MOOD_SEQUENCE.length;
      const step = IDLE_MOOD_SEQUENCE[state.moodStepIndex];
      state.currentMood = step.mood;
      state.asymSide = step.side;
      state.moodTimerSec = step.durationSec;
    }
  }

  const moodTarget = getMoodTarget(state.currentMood, state.asymSide);

  // Subtle organic breathing & micro-expression life on top of the mood target
  const breath = Math.sin(t * 1.15) * 0.5 + 0.5;
  const microDriftL = Math.sin(t * 0.83) * 0.0014 + Math.sin(t * 0.37) * 0.0010;
  const microDriftR = Math.sin(t * 0.69 + 1.4) * 0.0014 + Math.cos(t * 0.29) * 0.0010;

  let targetInnerL = moodTarget.left.innerY + breath * 0.0018 + microDriftL;
  let targetArchL = moodTarget.left.archY + breath * 0.0020 + microDriftL;
  let targetOuterL = moodTarget.left.outerY + breath * 0.0014 + microDriftL * 0.7;
  const targetInwardL = moodTarget.left.inwardX;

  let targetInnerR = moodTarget.right.innerY + breath * 0.0018 + microDriftR;
  let targetArchR = moodTarget.right.archY + breath * 0.0020 + microDriftR;
  let targetOuterR = moodTarget.right.outerY + breath * 0.0014 + microDriftR * 0.7;
  const targetInwardR = moodTarget.right.inwardX;

  // Speech prosody accents when speaking or listening actively
  if (!overrideMood && (input.isTranslatorSpeaking || input.isActiveSession)) {
    const voiceAccent = state.prosodyEnv * (input.isTranslatorSpeaking ? 0.0085 : 0.0050);
    const prosodyAsym = Math.sin(t * 1.65) * 0.0022;
    targetInnerL += voiceAccent * 0.72 + prosodyAsym;
    targetArchL += voiceAccent * 1.0 + prosodyAsym * 1.1;
    targetOuterL += voiceAccent * 0.65 + prosodyAsym * 0.6;

    targetInnerR += voiceAccent * 0.72 - prosodyAsym;
    targetArchR += voiceAccent * 1.0 - prosodyAsym * 1.1;
    targetOuterR += voiceAccent * 0.65 - prosodyAsym * 0.6;
  }

  // Biomechanical orbicularis-brow coupling during blink
  const blinkDip = -0.0042 * input.blinkClosure + 0.0016 * state.blinkRebound;

  targetInnerL = clamp(targetInnerL + blinkDip, -0.015, 0.017);
  targetArchL = clamp(targetArchL + blinkDip * 0.9, -0.012, 0.018);
  targetOuterL = clamp(targetOuterL + blinkDip * 0.65, -0.010, 0.015);

  targetInnerR = clamp(targetInnerR + blinkDip, -0.015, 0.017);
  targetArchR = clamp(targetArchR + blinkDip * 0.9, -0.012, 0.018);
  targetOuterR = clamp(targetOuterR + blinkDip * 0.65, -0.010, 0.015);

  // Smooth muscular transitions (expressive yet organic)
  const browLambda = overrideMood ? 14.0 : input.isTranslatorSpeaking ? 11.5 : 6.8;
  state.leftBrow.innerY = smoothDamp(state.leftBrow.innerY, targetInnerL, browLambda, safeDt);
  state.leftBrow.archY = smoothDamp(state.leftBrow.archY, targetArchL, browLambda, safeDt);
  state.leftBrow.outerY = smoothDamp(state.leftBrow.outerY, targetOuterL, browLambda, safeDt);
  state.leftBrow.inwardX = smoothDamp(
    state.leftBrow.inwardX,
    clamp(targetInwardL, 0, 0.008),
    browLambda,
    safeDt,
  );

  state.rightBrow.innerY = smoothDamp(state.rightBrow.innerY, targetInnerR, browLambda, safeDt);
  state.rightBrow.archY = smoothDamp(state.rightBrow.archY, targetArchR, browLambda, safeDt);
  state.rightBrow.outerY = smoothDamp(state.rightBrow.outerY, targetOuterR, browLambda, safeDt);
  state.rightBrow.inwardX = smoothDamp(
    state.rightBrow.inwardX,
    clamp(targetInwardR, 0, 0.008),
    browLambda,
    safeDt,
  );

  const targetSquint = clamp(moodTarget.squint + state.prosodyEnv * 0.25, 0, 1);
  state.browTension = smoothDamp(state.browTension, clamp(moodTarget.tension, 0, 1), 7.5, safeDt);
  state.cheekSquint = smoothDamp(state.cheekSquint, targetSquint, 6.5, safeDt);
  state.restingLidBias = smoothDamp(state.restingLidBias, moodTarget.lidBias, 7.0, safeDt);
  state.headRollNuance = smoothDamp(state.headRollNuance, moodTarget.rollNuance, 4.5, safeDt);

  return state;
}
