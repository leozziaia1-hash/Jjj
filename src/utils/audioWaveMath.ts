/**
 * Frame-rate independent exponential damping.
 */
export function smoothDamp(
  current: number,
  target: number,
  lambda: number,
  dt: number,
): number {
  const safeDt = Math.max(0, Math.min(dt, 0.1));
  return current + (target - current) * (1 - Math.exp(-lambda * safeDt));
}

/**
 * Computes normalized RMS energy [0..1] from float PCM samples with a subtle noise gate.
 */
export function computePcmRms(samples: Float32Array, noiseFloor = 0.008): number {
  if (samples.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    sumSq += s * s;
  }
  const rms = Math.sqrt(sumSq / samples.length);
  if (rms <= noiseFloor) return 0;
  const gated = (rms - noiseFloor) * 4.5;
  return Math.min(1, Math.pow(gated, 0.72));
}

/**
 * Encodes Float32Array [-1..1] audio into little-endian 16-bit PCM base64 for Gemini Live API.
 */
export function float32ToPcm16Base64(float32: Float32Array): string {
  const len = float32.length;
  const bytes = new Uint8Array(len * 2);
  for (let i = 0; i < len; i++) {
    const clamped = Math.max(-1, Math.min(1, float32[i]));
    const int16 = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    bytes[i * 2] = int16 & 0xff;
    bytes[i * 2 + 1] = (int16 >> 8) & 0xff;
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/**
 * Decodes little-endian 16-bit PCM base64 audio from Gemini Live API into Float32Array [-1..1].
 */
export function base64Pcm16ToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const byteLen = binary.length;
  const sampleCount = Math.floor(byteLen / 2);
  const out = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    const lo = binary.charCodeAt(i * 2);
    const hi = binary.charCodeAt(i * 2 + 1);
    let val = (hi << 8) | lo;
    if (val >= 0x8000) val -= 0x10000;
    out[i] = val / 32768;
  }
  return out;
}

/**
 * Computes multi-harmonic sculpted heights for a lateral 3D acoustic bar array.
 * Writes directly into `out` to ensure zero allocations in the 60fps render loop.
 */
export function computeWaveBarHeights(
  out: Float32Array,
  time: number,
  energy: number,
  isActive: boolean,
  phaseOffset = 0,
): Float32Array {
  const count = out.length;
  const clampedEnergy = Math.max(0, Math.min(1, energy));
  const activity = isActive ? Math.max(0.18, clampedEnergy) : 0;

  for (let i = 0; i < count; i++) {
    const norm = count > 1 ? i / (count - 1) : 0.5;
    // Smooth tapered Hanning-like envelope so ends feather gracefully into anchor nodes
    const hanning = 0.5 * (1 - Math.cos(2 * Math.PI * norm));
    const envelopeWeighted = 0.14 + 0.86 * Math.pow(hanning, 0.72);

    // Sculpted idle harmonic shimmer
    const idleRipple =
      0.06 +
      0.045 * Math.sin(time * 1.8 + norm * 6.5 + phaseOffset) +
      0.02 * Math.cos(time * 3.1 - norm * 11.0 + phaseOffset);
    const idleHeight = (0.08 + 0.24 * Math.pow(hanning, 0.85)) + idleRipple * envelopeWeighted;

    if (!isActive || activity <= 0.001) {
      out[i] = Math.max(0.05, idleHeight);
      continue;
    }

    const h1 = Math.sin(time * 8.4 + norm * 14.0 + phaseOffset);
    const h2 = Math.cos(time * 13.7 - norm * 22.0 + phaseOffset * 1.4);
    const h3 = Math.sin(time * 5.1 + norm * 7.2);
    const h4 = Math.cos(time * 19.5 + norm * 31.0 - phaseOffset);
    const spectral = 0.52 + 0.24 * h1 + 0.13 * h2 + 0.07 * h3 + 0.04 * h4;

    const dynamicBoost = activity * (0.42 + spectral * 1.38) * envelopeWeighted;
    out[i] = Math.max(0.06, Math.min(2.15, idleHeight * 0.65 + dynamicBoost));
  }
  return out;
}

/**
 * Updates peak-hold telemetry markers above each equalizer column with fast rise and smooth decay.
 */
export function updatePeakHold(
  peaks: Float32Array,
  heights: Float32Array,
  dt: number,
  decayRate = 0.95,
): Float32Array {
  const safeDt = Math.max(0, Math.min(dt, 0.1));
  const len = Math.min(peaks.length, heights.length);
  for (let i = 0; i < len; i++) {
    const target = heights[i];
    if (target >= peaks[i]) {
      peaks[i] = target;
    } else {
      peaks[i] = Math.max(target, peaks[i] - decayRate * safeDt);
    }
  }
  return peaks;
}

/**
 * Computes smooth curvilinear fluid ribbon displacement [yCenter, halfThickness]
 * with raised-cosine end tapering so both tips dissolve smoothly into hairline points.
 */
export function evaluateCurvilinearWaveOffset(
  norm: number,
  time: number,
  energy: number,
  isActive: boolean,
  phaseOffset = 0,
): { centerY: number; halfWidth: number } {
  const u = Math.max(0, Math.min(1, norm));
  const clampedEnergy = Math.max(0, Math.min(1, energy));
  const envelope = Math.pow(Math.sin(Math.PI * u), 1.65);

  const activity = isActive ? Math.max(0.22, clampedEnergy) : 0;
  const amp = (0.045 + activity * 0.24) * envelope;

  const primary = Math.sin(u * Math.PI * 3.0 - time * (isActive ? 4.4 : 1.15) + phaseOffset);
  const secondary = Math.cos(u * Math.PI * 5.0 + time * (isActive ? 6.1 : 1.7) - phaseOffset * 0.7);
  const centerY = (primary * 0.68 + secondary * 0.32) * amp;

  const swell = 0.5 + 0.5 * Math.sin(u * Math.PI * 2.0 + time * (isActive ? 3.2 : 0.9) + phaseOffset);
  const halfWidth = (0.028 + activity * 0.145 * (0.55 + 0.45 * swell)) * envelope;

  return { centerY, halfWidth };
}

export interface ChannelWaveInput {
  isActiveSession: boolean;
  isTranslatorSpeaking: boolean;
  activeLang: 'es' | 'en' | null;
  speakingLang: 'es' | 'en' | null;
  inputEnergy: number;
  outputEnergy: number;
}

export interface ChannelWaveTargets {
  esTargetEnergy: number;
  enTargetEnergy: number;
}

/**
 * Computes target energies for both Spanish (left) and English (right) soundwaves
 * so both animate symmetrically whenever the interpreter is listening or speaking.
 */
export function computeChannelWaveTargets(
  input: ChannelWaveInput,
): ChannelWaveTargets {
  if (!input.isActiveSession) {
    return { esTargetEnergy: 0, enTargetEnergy: 0 };
  }

  if (input.isTranslatorSpeaking) {
    const out = Math.max(0.28, input.outputEnergy);
    return {
      esTargetEnergy: out,
      enTargetEnergy: out,
    };
  }

  const mic = input.inputEnergy > 0.02 ? Math.max(0.26, input.inputEnergy) : 0.16;
  return {
    esTargetEnergy: mic,
    enTargetEnergy: mic,
  };
}

/**
 * Downsamples float PCM audio to 16kHz using a triangular low-pass anti-aliasing kernel
 * before decimation so 44.1kHz/48kHz hardware microphones avoid aliasing distortion.
 */
export function downsampleTo16kFiltered(
  input: Float32Array,
  sourceRate: number,
): Float32Array {
  if (sourceRate <= 16000 || input.length === 0) {
    return input;
  }

  const ratio = sourceRate / 16000;
  const targetLen = Math.max(1, Math.floor(input.length / ratio));
  const out = new Float32Array(targetLen);
  const halfKernel = Math.max(1, Math.ceil(ratio));

  for (let i = 0; i < targetLen; i++) {
    const center = (i + 0.5) * ratio;
    const start = Math.max(0, Math.floor(center - halfKernel));
    const end = Math.min(input.length - 1, Math.ceil(center + halfKernel));

    let weightedSum = 0;
    let totalWeight = 0;
    for (let j = start; j <= end; j++) {
      const dist = Math.abs(j - center) / halfKernel;
      const weight = Math.max(0, 1 - dist);
      weightedSum += input[j] * weight;
      totalWeight += weight;
    }
    out[i] = totalWeight > 0 ? weightedSum / totalWeight : input[Math.min(input.length - 1, Math.floor(center))];
  }

  return out;
}

export interface MicGateInput {
  micMuted: boolean;
  isTranslatorSpeaking: boolean;
  nowMs: number;
  echoCooldownUntilMs: number;
  interruptibleVoice: boolean;
  bargeInSensitivity?: 'high' | 'medium' | 'low';
  rms: number;
  bargeInStreak: number;
}

export interface MicGateResult {
  canTransmit: boolean;
  nextBargeInStreak: number;
  triggeredBargeIn: boolean;
}

const BARGE_IN_PROFILES: Record<
  'high' | 'medium' | 'low',
  { threshold: number; requiredFrames: number }
> = {
  high: { threshold: 0.085, requiredFrames: 1 },
  medium: { threshold: 0.14, requiredFrames: 2 },
  low: { threshold: 0.24, requiredFrames: 2 },
};

/**
 * Evaluates whether a mic frame should transmit to Gemini Live.
 * Supports configurable barge-in sensitivity so soft speakers, diverse microphones,
 * and noisy environments can trigger natural interruption without false speaker triggers.
 */
export function evaluateMicTransmitGate(input: MicGateInput): MicGateResult {
  if (input.micMuted) {
    return { canTransmit: false, nextBargeInStreak: 0, triggeredBargeIn: false };
  }

  const inCooldown = input.nowMs < input.echoCooldownUntilMs;
  if (!input.isTranslatorSpeaking && !inCooldown) {
    return { canTransmit: true, nextBargeInStreak: 0, triggeredBargeIn: false };
  }

  if (!input.interruptibleVoice) {
    return { canTransmit: false, nextBargeInStreak: 0, triggeredBargeIn: false };
  }

  const profile = BARGE_IN_PROFILES[input.bargeInSensitivity ?? 'medium'];
  if (input.rms >= profile.threshold) {
    const nextStreak = input.bargeInStreak + 1;
    if (nextStreak >= profile.requiredFrames) {
      return {
        canTransmit: true,
        nextBargeInStreak: nextStreak,
        triggeredBargeIn: true,
      };
    }
    return {
      canTransmit: false,
      nextBargeInStreak: nextStreak,
      triggeredBargeIn: false,
    };
  }

  return { canTransmit: false, nextBargeInStreak: 0, triggeredBargeIn: false };
}
