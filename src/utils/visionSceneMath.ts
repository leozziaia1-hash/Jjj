export interface AutoVisionState {
  prevLuma: Uint8Array | null;
  lastScannedLuma: Uint8Array | null;
  lastAutoScanAtMs: number;
  lastSyncedModelOutputAtMs: number;
  settledTicks: number;
}

export interface AutoVisionInput {
  nowMs: number;
  isTranslatorSpeaking: boolean;
  lastModelOutputAtMs: number;
}

export interface AutoVisionStepResult {
  nextState: AutoVisionState;
  shouldAutoScan: boolean;
}

const MOTION_SETTLED_THRESHOLD = 0.055;
const SCENE_NOVELTY_THRESHOLD = 0.14;
const AUTO_SCAN_COOLDOWN_MS = 4500;

export function createAutoVisionState(): AutoVisionState {
  return {
    prevLuma: null,
    lastScannedLuma: null,
    lastAutoScanAtMs: 0,
    lastSyncedModelOutputAtMs: 0,
    settledTicks: 0,
  };
}

export function computeLumaDifference(a: Uint8Array, b: Uint8Array): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;

  let totalDiff = 0;
  for (let i = 0; i < len; i++) {
    totalDiff += Math.abs(a[i] - b[i]);
  }
  return totalDiff / (len * 255);
}

export function stepAutoVisionState(
  state: AutoVisionState,
  currentLuma: Uint8Array,
  input: AutoVisionInput,
): AutoVisionStepResult {
  const { nowMs, isTranslatorSpeaking, lastModelOutputAtMs } = input;

  // If Gemini already spoke proactively for this scene (e.g. via proactiveVideo),
  // adopt currentLuma as already covered so autoScan does not double-speak.
  let syncedLastScanned = state.lastScannedLuma;
  let syncedModelAt = state.lastSyncedModelOutputAtMs;
  if (lastModelOutputAtMs > syncedModelAt && lastModelOutputAtMs > state.lastAutoScanAtMs) {
    syncedLastScanned = currentLuma;
    syncedModelAt = lastModelOutputAtMs;
  }

  const inModelCooldown =
    lastModelOutputAtMs > 0 && nowMs - lastModelOutputAtMs < AUTO_SCAN_COOLDOWN_MS;
  const inScanCooldown =
    state.lastAutoScanAtMs > 0 && nowMs - state.lastAutoScanAtMs < AUTO_SCAN_COOLDOWN_MS;

  if (isTranslatorSpeaking || inModelCooldown || inScanCooldown) {
    return {
      nextState: {
        prevLuma: currentLuma,
        lastScannedLuma: syncedLastScanned,
        lastAutoScanAtMs: state.lastAutoScanAtMs,
        lastSyncedModelOutputAtMs: syncedModelAt,
        settledTicks: 0,
      },
      shouldAutoScan: false,
    };
  }

  const motion = state.prevLuma ? computeLumaDifference(state.prevLuma, currentLuma) : 1;
  const novelty = syncedLastScanned
    ? computeLumaDifference(syncedLastScanned, currentLuma)
    : 1;
  const requiredSettledTicks = syncedLastScanned === null ? 2 : 1;

  if (motion <= MOTION_SETTLED_THRESHOLD && novelty >= SCENE_NOVELTY_THRESHOLD) {
    const nextSettled = state.settledTicks + 1;
    if (nextSettled >= requiredSettledTicks) {
      return {
        nextState: {
          prevLuma: currentLuma,
          lastScannedLuma: currentLuma,
          lastAutoScanAtMs: nowMs,
          lastSyncedModelOutputAtMs: syncedModelAt,
          settledTicks: 0,
        },
        shouldAutoScan: true,
      };
    }

    return {
      nextState: {
        prevLuma: currentLuma,
        lastScannedLuma: syncedLastScanned,
        lastAutoScanAtMs: state.lastAutoScanAtMs,
        lastSyncedModelOutputAtMs: syncedModelAt,
        settledTicks: nextSettled,
      },
      shouldAutoScan: false,
    };
  }

  return {
    nextState: {
      prevLuma: currentLuma,
      lastScannedLuma: syncedLastScanned,
      lastAutoScanAtMs: state.lastAutoScanAtMs,
      lastSyncedModelOutputAtMs: syncedModelAt,
      settledTicks: 0,
    },
    shouldAutoScan: false,
  };
}

export interface SmartVideoBudgetState {
  lastSentLuma: Uint8Array | null;
  lastSentAtMs: number;
}

const VIDEO_CHANGE_SEND_THRESHOLD = 0.035;
const VIDEO_KEEPALIVE_INTERVAL_MS = 8000;

export function createSmartVideoBudgetState(): SmartVideoBudgetState {
  return {
    lastSentLuma: null,
    lastSentAtMs: 0,
  };
}

/**
 * Decides whether a 1 FPS camera sample actually needs to be transmitted over WebSocket
 * to Gemini Live, skipping redundant static frames while guaranteeing periodic refresh.
 */
export function stepSmartVideoBudget(
  state: SmartVideoBudgetState,
  currentLuma: Uint8Array,
  nowMs: number,
): { nextState: SmartVideoBudgetState; shouldSendVideo: boolean } {
  if (!state.lastSentLuma || nowMs - state.lastSentAtMs >= VIDEO_KEEPALIVE_INTERVAL_MS) {
    return {
      nextState: { lastSentLuma: currentLuma, lastSentAtMs: nowMs },
      shouldSendVideo: true,
    };
  }

  const diff = computeLumaDifference(state.lastSentLuma, currentLuma);
  if (diff >= VIDEO_CHANGE_SEND_THRESHOLD) {
    return {
      nextState: { lastSentLuma: currentLuma, lastSentAtMs: nowMs },
      shouldSendVideo: true,
    };
  }

  return {
    nextState: state,
    shouldSendVideo: false,
  };
}

