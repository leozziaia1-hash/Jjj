export type BlinkKind = 'full' | 'micro' | 'double' | 'soft';

export interface BlinkContext {
  isActiveSession?: boolean;
  isTranslatorSpeaking?: boolean;
  inputEnergy?: number;
  outputEnergy?: number;
  /** Expression-driven warm cheek/lower-lid engagement [0..1]. */
  cheekSquint?: number;
}

export interface BlinkOutputs {
  /** Primary normalized eyelid closure [0..1]. */
  closure: number;
  /** Left eyelid closure [0..1] with subtle physiological asymmetry. */
  leftClosure: number;
  /** Right eyelid closure [0..1] with subtle physiological asymmetry. */
  rightClosure: number;
  /** Left lower-lid Duchenne smile/attentive squint [0..0.22]. */
  leftSquint: number;
  /** Right lower-lid Duchenne smile/attentive squint [0..0.22]. */
  rightSquint: number;
  /** Current blink kind. */
  kind: BlinkKind;
}

export interface BlinkControllerState {
  /** Current normalized eyelid closure [0 = fully open, 1 = fully closed]. */
  closure: number;
  /** Left eyelid closure [0..1]. */
  leftClosure: number;
  /** Right eyelid closure [0..1]. */
  rightClosure: number;
  /** Left lower-lid squint [0..0.22]. */
  leftSquint: number;
  /** Right lower-lid squint [0..0.22]. */
  rightSquint: number;
  /** Seconds remaining until next natural blink triggers. */
  cooldownSec: number;
  /** Minimum refractory time before communicative triggerBlink can fire again. */
  refractorySec: number;
  /** Current phase within an active blink cycle, or 'open'. */
  phase: 'open' | 'closing' | 'hold' | 'opening';
  /** Elapsed seconds within the current phase. */
  phaseElapsedSec: number;
  /** Total elapsed time within the active blink cycle (for bilateral asymmetry). */
  cycleElapsedSec: number;
  /** Peak closure target for current blink (1.0 for full/soft, ~0.72-0.88 for micro/double). */
  targetAmplitude: number;
  /** Duration parameters for the active blink profile. */
  closeDurationSec: number;
  holdDurationSec: number;
  openDurationSec: number;
  /** Signed bilateral timing offset (seconds): positive = left leads right slightly. */
  eyeLagSec: number;
  /** Current active blink style. */
  kind: BlinkKind;
  /** Pending double-blink queue (1 = follow-up blink will fire shortly). */
  queuedDoubleBlinks: number;
  /** Deterministic PRNG seed for natural irregular intervals. */
  rngState: number;
  /** Accumulated clock for resting micro-tone breathing modulation. */
  clockSec: number;
}

const DEFAULT_CLOSE_SEC = 0.066;
const DEFAULT_HOLD_SEC = 0.036;
const DEFAULT_OPEN_SEC = 0.168;

function nextPseudoRandom(seed: number): { value: number; nextSeed: number } {
  // Linear congruential generator (fast, zero allocations, deterministic)
  const nextSeed = (seed * 1664525 + 1013904223) >>> 0;
  return { value: nextSeed / 0xffffffff, nextSeed };
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function configureBlinkProfile(
  state: BlinkControllerState,
  kind: BlinkKind,
  isFollowUpDouble = false,
): void {
  const r1 = nextPseudoRandom(state.rngState);
  const r2 = nextPseudoRandom(r1.nextSeed);
  const r3 = nextPseudoRandom(r2.nextSeed);
  state.rngState = r3.nextSeed;

  state.kind = kind;
  state.cycleElapsedSec = 0;

  // Subtle physiological 8-20ms bilateral lead/lag alternating naturally
  const lagMag = 0.008 + r2.value * 0.012;
  state.eyeLagSec = r3.value < 0.5 ? lagMag : -lagMag;

  if (kind === 'micro') {
    state.targetAmplitude = 0.72 + r1.value * 0.15;
    state.closeDurationSec = 0.052 + r2.value * 0.010;
    state.holdDurationSec = 0.012 + r3.value * 0.008;
    state.openDurationSec = 0.118 + r1.value * 0.022;
  } else if (kind === 'soft') {
    state.targetAmplitude = 1.0;
    state.closeDurationSec = 0.084 + r2.value * 0.016;
    state.holdDurationSec = 0.048 + r3.value * 0.018;
    state.openDurationSec = 0.195 + r1.value * 0.035;
  } else if (kind === 'double' && isFollowUpDouble) {
    state.targetAmplitude = 0.86 + r1.value * 0.12;
    state.closeDurationSec = 0.056 + r2.value * 0.010;
    state.holdDurationSec = 0.020 + r3.value * 0.012;
    state.openDurationSec = 0.140 + r1.value * 0.024;
  } else {
    state.targetAmplitude = 1.0;
    state.closeDurationSec = DEFAULT_CLOSE_SEC + (r2.value - 0.5) * 0.010;
    state.holdDurationSec = DEFAULT_HOLD_SEC + (r3.value - 0.5) * 0.010;
    state.openDurationSec = DEFAULT_OPEN_SEC + (r1.value - 0.5) * 0.024;
  }
}

/**
 * Evaluates normalized eyelid closure at any local cycle timestamp `tSec`,
 * enabling smooth phase-offset evaluation for left/right bilateral asymmetry.
 */
function evaluateCycleCurve(state: BlinkControllerState, tSec: number): number {
  const { closeDurationSec, holdDurationSec, openDurationSec, targetAmplitude } = state;
  const total = closeDurationSec + holdDurationSec + openDurationSec;
  if (tSec <= 0 || tSec >= total) return 0;

  if (tSec < closeDurationSec) {
    // Accelerating downward orbicularis oculi snap with tiny soft contact cushion at end
    const u = tSec / closeDurationSec;
    const snap = u * u * (1.22 - 0.22 * u);
    return clamp01(snap) * targetAmplitude;
  }

  if (tSec < closeDurationSec + holdDurationSec) {
    return targetAmplitude;
  }

  // Smooth decelerating levator palpebrae lift with asymptotic top settle
  const u = (tSec - closeDurationSec - holdDurationSec) / openDurationSec;
  const inv = 1 - clamp01(u);
  const lift = Math.pow(inv, 2.55);
  return lift * targetAmplitude;
}

export function createBlinkState(initialCooldownSec = 1.6, seed = 424242): BlinkControllerState {
  return {
    closure: 0,
    leftClosure: 0,
    rightClosure: 0,
    leftSquint: 0,
    rightSquint: 0,
    cooldownSec: initialCooldownSec,
    refractorySec: 0,
    phase: 'open',
    phaseElapsedSec: 0,
    cycleElapsedSec: 0,
    targetAmplitude: 1,
    closeDurationSec: DEFAULT_CLOSE_SEC,
    holdDurationSec: DEFAULT_HOLD_SEC,
    openDurationSec: DEFAULT_OPEN_SEC,
    eyeLagSec: 0.012,
    kind: 'full',
    queuedDoubleBlinks: 0,
    rngState: seed >>> 0,
    clockSec: 0,
  };
}

/**
 * Triggers a natural communicative blink (e.g., on speaker turn change) if eyes are open
 * and outside the minimum refractory period.
 */
export function triggerBlink(
  state: BlinkControllerState,
  allowDouble = false,
  preferredKind?: BlinkKind,
): void {
  if (state.phase !== 'open' || state.refractorySec > 0) return;

  const r = nextPseudoRandom(state.rngState);
  state.rngState = r.nextSeed;

  const chosenKind: BlinkKind =
    preferredKind ?? (r.value < 0.16 ? 'micro' : 'full');

  configureBlinkProfile(state, chosenKind, false);
  state.phase = 'closing';
  state.phaseElapsedSec = 0;

  if (allowDouble) {
    const rDouble = nextPseudoRandom(state.rngState);
    state.rngState = rDouble.nextSeed;
    state.queuedDoubleBlinks = rDouble.value < 0.22 ? 1 : 0;
  }
}

/**
 * Advances realistic eyelid biomechanics (fast orbicularis snap, brief contact hold,
 * smooth asymptotic levator lift, bilateral 8-20ms asymmetry, micro-blinks, double-blinks,
 * and Duchenne lower-lid smile/listening squint).
 */
export function stepBlinkState(
  state: BlinkControllerState,
  dt: number,
  context?: BlinkContext,
): number {
  const safeDt = Math.max(0, Math.min(dt, 0.08));
  state.clockSec += safeDt;
  state.refractorySec = Math.max(0, state.refractorySec - safeDt);

  // Compute warm Duchenne lower-lid engagement from conversational state
  const isActive = Boolean(context?.isActiveSession);
  const isSpeaking = Boolean(context?.isTranslatorSpeaking);
  const outEnergy = context?.outputEnergy ?? 0;
  const inEnergy = context?.inputEnergy ?? 0;
  const exprSquint = (context?.cheekSquint ?? 0) * 0.14;

  const baseSquint = isSpeaking
    ? 0.095 + Math.min(0.085, outEnergy * 0.11)
    : isActive
      ? 0.045 + Math.min(0.055, inEnergy * 0.07)
      : 0.022 + Math.sin(state.clockSec * 0.85) * 0.008;
  const targetSquint = Math.max(baseSquint, exprSquint);

  const squintAlpha = 1 - Math.exp(-7.5 * safeDt);
  state.leftSquint += (targetSquint - state.leftSquint) * squintAlpha;
  state.rightSquint += (targetSquint * 0.96 - state.rightSquint) * squintAlpha;

  if (state.phase === 'open') {
    state.closure = 0;
    state.leftClosure = 0;
    state.rightClosure = 0;
    state.cooldownSec -= safeDt;
    if (state.cooldownSec <= 0) {
      const r = nextPseudoRandom(state.rngState);
      state.rngState = r.nextSeed;

      let chosenKind: BlinkKind = 'full';
      if (state.queuedDoubleBlinks > 0) {
        chosenKind = 'double';
      } else if (isActive && !isSpeaking && r.value < 0.24) {
        chosenKind = 'micro';
      } else if (!isActive && r.value < 0.28) {
        chosenKind = 'soft';
      }

      const isFollowUp = state.queuedDoubleBlinks > 0 && chosenKind === 'double';
      configureBlinkProfile(state, chosenKind, isFollowUp);
      state.phase = 'closing';
      state.phaseElapsedSec = 0;

      if (!isFollowUp && state.queuedDoubleBlinks === 0) {
        const rDouble = nextPseudoRandom(state.rngState);
        state.rngState = rDouble.nextSeed;
        state.queuedDoubleBlinks = rDouble.value < 0.18 ? 1 : 0;
      }
    }
    return 0;
  }

  state.phaseElapsedSec += safeDt;
  state.cycleElapsedSec += safeDt;

  if (state.phase === 'closing') {
    const t = Math.min(1, state.phaseElapsedSec / state.closeDurationSec);
    state.closure = clamp01(t * t * (1.22 - 0.22 * t)) * state.targetAmplitude;
    if (t >= 1) {
      state.phase = 'hold';
      state.phaseElapsedSec = 0;
      state.closure = state.targetAmplitude;
    }
  } else if (state.phase === 'hold') {
    state.closure = state.targetAmplitude;
    if (state.phaseElapsedSec >= state.holdDurationSec) {
      state.phase = 'opening';
      state.phaseElapsedSec = 0;
    }
  } else {
    // 'opening' phase: smooth decelerating lift (levator palpebrae)
    const t = Math.min(1, state.phaseElapsedSec / state.openDurationSec);
    state.closure = Math.pow(1 - t, 2.55) * state.targetAmplitude;

    if (t >= 1) {
      state.phase = 'open';
      state.phaseElapsedSec = 0;
      state.closure = 0;
      state.refractorySec = state.queuedDoubleBlinks > 0 ? 0.08 : 0.42;

      if (state.queuedDoubleBlinks > 0) {
        state.queuedDoubleBlinks -= 1;
        state.cooldownSec = 0.12;
      } else {
        const r = nextPseudoRandom(state.rngState);
        state.rngState = r.nextSeed;
        // Slightly more frequent attentive blinks when active, calmer in idle
        const minWait = isActive ? 1.9 : 2.5;
        const spanWait = isActive ? 2.4 : 2.9;
        state.cooldownSec = minWait + r.value * spanWait;
      }
    }
  }

  if (state.phase === 'open') {
    state.leftClosure = 0;
    state.rightClosure = 0;
  } else {
    const halfLag = state.eyeLagSec * 0.5;
    state.leftClosure = evaluateCycleCurve(state, state.cycleElapsedSec + halfLag);
    state.rightClosure = evaluateCycleCurve(state, state.cycleElapsedSec - halfLag);
  }

  return state.closure;
}

export function getBlinkOutputs(state: BlinkControllerState): BlinkOutputs {
  return {
    closure: state.closure,
    leftClosure: state.leftClosure,
    rightClosure: state.rightClosure,
    leftSquint: state.leftSquint,
    rightSquint: state.rightSquint,
    kind: state.kind,
  };
}
