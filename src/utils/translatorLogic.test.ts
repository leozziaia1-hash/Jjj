import test from 'node:test';
import assert from 'node:assert/strict';
import { detectSpokenLanguage, getTargetLanguage } from './languageDetect';
import {
  base64Pcm16ToFloat32,
  computeChannelWaveTargets,
  computePcmRms,
  computeWaveBarHeights,
  evaluateCurvilinearWaveOffset,
  float32ToPcm16Base64,
  smoothDamp,
  updatePeakHold,
} from './audioWaveMath';
import {
  createBlinkState,
  getBlinkOutputs,
  stepBlinkState,
  triggerBlink,
} from './blinkAnimation';
import {
  createFacialExpressionState,
  stepFacialExpression,
} from './facialExpression';
import {
  createMouthState,
  stepMouthState,
} from './mouthAnimation';
import {
  computeTriangleUvJacobian,
  srgbChannelToLinear,
} from '../three/faceCalibration';
import {
  buildInterpreterSystemInstruction,
  dedupeOrAppendKeyPoint,
  formatKeyPointsSummary,
  modeUsesMeetingTools,
  modeUsesVision,
  normalizeGlossaryTerms,
  parseInterpreterMode,
  removeKeyPointById,
  sanitizeContextConfig,
} from './interpreterModes';
import {
  appendTranscriptHistory,
  loadPersistedSessionData,
  persistKeyValue,
  STORAGE_KEYS,
} from './sessionStorage';
import {
  computeLumaDifference,
  createAutoVisionState,
  stepAutoVisionState,
} from './visionSceneMath';

test('detectSpokenLanguage identifies Spanish utterances accurately', () => {
  assert.equal(detectSpokenLanguage('Hola, ¿cómo estás hoy?'), 'es');
  assert.equal(detectSpokenLanguage('Necesito ayuda con esto por favor'), 'es');
  assert.equal(detectSpokenLanguage('Buenos días, quiero un café'), 'es');
  assert.equal(detectSpokenLanguage('Estamos hablando de programación'), 'es');
});

test('detectSpokenLanguage identifies English utterances accurately', () => {
  assert.equal(detectSpokenLanguage("Hello, how are you doing today?"), 'en');
  assert.equal(detectSpokenLanguage("I'm looking for the nearest train station"), 'en');
  assert.equal(detectSpokenLanguage("Thank you very much for your help"), 'en');
  assert.equal(detectSpokenLanguage("What time does the meeting start?"), 'en');
});

test('detectSpokenLanguage falls back cleanly on ambiguous or empty strings', () => {
  assert.equal(detectSpokenLanguage('', 'es'), 'es');
  assert.equal(detectSpokenLanguage('   ', 'en'), 'en');
  assert.equal(detectSpokenLanguage('12345', 'es'), 'es');
  assert.equal(detectSpokenLanguage('12345', null), null);
});

test('getTargetLanguage returns opposite bilingual language', () => {
  assert.equal(getTargetLanguage('es'), 'en');
  assert.equal(getTargetLanguage('en'), 'es');
});

test('PCM16 base64 encode/decode round-trip preserves signal fidelity', () => {
  const input = new Float32Array([0, 0.5, -0.5, 0.99, -0.99, 0.125]);
  const encoded = float32ToPcm16Base64(input);
  const decoded = base64Pcm16ToFloat32(encoded);

  assert.equal(decoded.length, input.length);
  for (let i = 0; i < input.length; i++) {
    assert.ok(
      Math.abs(decoded[i] - input[i]) < 0.001,
      `Sample ${i} mismatch: ${decoded[i]} vs ${input[i]}`,
    );
  }
});

test('computePcmRms gates background noise and normalizes speech', () => {
  const silence = new Float32Array(128).fill(0.002);
  assert.equal(computePcmRms(silence), 0);

  const speech = new Float32Array(128);
  for (let i = 0; i < speech.length; i++) {
    speech[i] = Math.sin(i * 0.2) * 0.25;
  }
  const rms = computePcmRms(speech);
  assert.ok(rms > 0.2 && rms <= 1, `Expected bounded speech RMS, got ${rms}`);
});

test('computeWaveBarHeights differentiates active vs idle lateral waves', () => {
  const idleBars = new Float32Array(44);
  const activeBars = new Float32Array(44);

  computeWaveBarHeights(idleBars, 1.2, 0.8, false);
  computeWaveBarHeights(activeBars, 1.2, 0.8, true);

  const idleMax = Math.max(...idleBars);
  const activeMax = Math.max(...activeBars);

  assert.ok(idleMax < 0.45, `Idle bar max should stay calm (<0.45), got ${idleMax}`);
  assert.ok(activeMax > 0.75, `Active bar max should surge (>0.75), got ${activeMax}`);
  assert.ok(activeBars[22] > activeBars[0], 'Center bars should peak higher than edges');
});

test('evaluateCurvilinearWaveOffset tapers cleanly to zero at tips and expands on voice energy', () => {
  const startTip = evaluateCurvilinearWaveOffset(0, 1.5, 0.85, true);
  const endTip = evaluateCurvilinearWaveOffset(1, 1.5, 0.85, true);
  assert.ok(Math.abs(startTip.centerY) < 1e-6 && startTip.halfWidth < 1e-6);
  assert.ok(Math.abs(endTip.centerY) < 1e-6 && endTip.halfWidth < 1e-6);

  const idleCenter = evaluateCurvilinearWaveOffset(0.5, 1.5, 0, false);
  const activeCenter = evaluateCurvilinearWaveOffset(0.5, 1.5, 0.9, true);
  assert.ok(activeCenter.halfWidth > idleCenter.halfWidth * 2.5);
});

test('updatePeakHold rises instantly and decays smoothly', () => {
  const peaks = new Float32Array([0.2, 0.2]);
  const spike = new Float32Array([1.4, 0.5]);
  updatePeakHold(peaks, spike, 0.016, 1.0);
  assert.ok(Math.abs(peaks[0] - 1.4) < 0.0001);
  assert.ok(Math.abs(peaks[1] - 0.5) < 0.0001);

  const drop = new Float32Array([0.1, 0.1]);
  updatePeakHold(peaks, drop, 0.1, 1.0);
  assert.ok(Math.abs(peaks[0] - 1.3) < 0.001);
  assert.ok(Math.abs(peaks[1] - 0.4) < 0.001);
});

test('smoothDamp converges monotonically toward target', () => {
  let val = 0;
  for (let i = 0; i < 10; i++) {
    const next = smoothDamp(val, 1, 10, 0.016);
    assert.ok(next > val && next <= 1);
    val = next;
  }
});

test('blink state machine snaps closed faster than it opens and returns to 0', () => {
  const blink = createBlinkState(0.1, 12345);
  assert.equal(stepBlinkState(blink, 0.05), 0);

  triggerBlink(blink, false, 'full');
  assert.equal(blink.phase, 'closing');

  let peak = 0;
  let closingSteps = 0;
  let openingSteps = 0;
  let observedAsymmetry = false;
  for (let i = 0; i < 40; i++) {
    const c = stepBlinkState(blink, 0.016);
    const out = getBlinkOutputs(blink);
    if (Math.abs(out.leftClosure - out.rightClosure) > 1e-4) {
      observedAsymmetry = true;
    }
    peak = Math.max(peak, c);
    const phase: string = blink.phase;
    if (phase === 'closing') closingSteps++;
    if (phase === 'opening') openingSteps++;
    if (phase === 'open' && peak === 1) break;
  }

  assert.equal(peak, 1);
  assert.ok(observedAsymmetry, 'Expected subtle bilateral timing asymmetry mid-blink');
  assert.ok(openingSteps > closingSteps, `Opening (${openingSteps}) should be slower than closing (${closingSteps})`);
  assert.equal(blink.phase, 'open');
  assert.equal(blink.closure, 0);
});

test('micro blink stays partial and Duchenne squint engages while speaking', () => {
  const blink = createBlinkState(2.0, 999);
  triggerBlink(blink, false, 'micro');
  assert.equal(blink.kind, 'micro');

  let peak = 0;
  for (let i = 0; i < 30; i++) {
    const c = stepBlinkState(blink, 0.016, {
      isActiveSession: true,
      isTranslatorSpeaking: true,
      outputEnergy: 0.75,
    });
    peak = Math.max(peak, c);
  }

  assert.ok(peak >= 0.7 && peak < 0.9, `Micro blink peak should stay partial, got ${peak}`);
  const out = getBlinkOutputs(blink);
  assert.ok(out.leftSquint > 0.1, `Expected Duchenne squint while speaking, got ${out.leftSquint}`);
});

test('facial expression lifts eyebrows while listening/speaking and dips smoothly on blink', () => {
  const expr = createFacialExpressionState();

  for (let i = 0; i < 40; i++) {
    stepFacialExpression(
      expr,
      {
        isActiveSession: true,
        isTranslatorSpeaking: true,
        activeLang: 'es',
        speakingLang: 'en',
        inputEnergy: 0,
        outputEnergy: 0.7,
        blinkClosure: 0,
      },
      0.016,
    );
  }

  const speakingArchL = expr.leftBrow.archY;
  assert.ok(
    speakingArchL > 0.008 && speakingArchL <= 0.025,
    `Expected expressive brow lift while speaking, got ${speakingArchL}`,
  );

  // Full blink induces orbicularis downward coupling
  for (let i = 0; i < 8; i++) {
    stepFacialExpression(
      expr,
      {
        isActiveSession: true,
        isTranslatorSpeaking: true,
        activeLang: 'es',
        speakingLang: 'en',
        inputEnergy: 0,
        outputEnergy: 0.7,
        blinkClosure: 1,
      },
      0.016,
    );
  }

  assert.ok(
    expr.leftBrow.archY < speakingArchL,
    'Expected subtle downward orbicularis brow coupling during full blink',
  );
});

test('facial expression produces distinct brow shapes for curious, empathetic, and focused moods', () => {
  const curious = createFacialExpressionState();
  const empathetic = createFacialExpressionState();
  const focused = createFacialExpressionState();

  for (let i = 0; i < 45; i++) {
    stepFacialExpression(
      curious,
      {
        isActiveSession: false,
        isTranslatorSpeaking: false,
        activeLang: null,
        speakingLang: null,
        inputEnergy: 0,
        outputEnergy: 0,
        blinkClosure: 0,
        presetOverride: 'curious',
      },
      0.016,
    );
    stepFacialExpression(
      empathetic,
      {
        isActiveSession: false,
        isTranslatorSpeaking: false,
        activeLang: null,
        speakingLang: null,
        inputEnergy: 0,
        outputEnergy: 0,
        blinkClosure: 0,
        presetOverride: 'empathetic',
      },
      0.016,
    );
    stepFacialExpression(
      focused,
      {
        isActiveSession: false,
        isTranslatorSpeaking: false,
        activeLang: null,
        speakingLang: null,
        inputEnergy: 0,
        outputEnergy: 0,
        blinkClosure: 0,
        presetOverride: 'focused',
      },
      0.016,
    );
  }

  // Curious has clear asymmetric brow difference
  assert.ok(
    curious.leftBrow.archY - curious.rightBrow.archY > 0.012,
    'Curious mood should raise one brow significantly higher than the other',
  );
  // Empathetic raises inner brow higher than outer tail
  assert.ok(
    empathetic.leftBrow.innerY > empathetic.leftBrow.outerY + 0.015,
    'Empathetic mood should create an AU1 inner-lift / outer-soften slant',
  );
  // Focused lowers inner brow, knits inward, and increases browTension
  assert.ok(focused.leftBrow.innerY < -0.008 && focused.leftBrow.inwardX > 0.004);
  assert.ok(focused.browTension > 0.6);
});

test('idle choreography transitions naturally across moods over time', () => {
  const expr = createFacialExpressionState();
  const initialMood = expr.currentMood;
  for (let i = 0; i < 200; i++) {
    stepFacialExpression(
      expr,
      {
        isActiveSession: false,
        isTranslatorSpeaking: false,
        activeLang: null,
        speakingLang: null,
        inputEnergy: 0,
        outputEnergy: 0,
        blinkClosure: 0,
      },
      0.02,
    );
  }
  assert.notEqual(expr.currentMood, initialMood);
});

test('computeTriangleUvJacobian recovers exact rotated and mirrored UV derivatives', () => {
  // 90-degree rotated UV space: u = 0.5 - 2*y, v = 0.5 + 3*x
  const jac = computeTriangleUvJacobian(
    0, 0,
    0.05, 0,
    0, 0.05,
    0.5, 0.5,
    0.5, 0.65,
    0.4, 0.5,
  );
  assert.ok(jac !== null);
  assert.ok(Math.abs(jac.dudx - 0) < 1e-6);
  assert.ok(Math.abs(jac.dvdx - 3) < 1e-6);
  assert.ok(Math.abs(jac.dudy - -2) < 1e-6);
  assert.ok(Math.abs(jac.dvdy - 0) < 1e-6);

  assert.equal(srgbChannelToLinear(0), 0);
  assert.ok(Math.abs(srgbChannelToLinear(1) - 1) < 1e-6);
});

test('mouth animation stays closed with gentle smile when idle and articulates smoothly on speech', () => {
  const mouth = createMouthState();
  for (let i = 0; i < 30; i++) {
    stepMouthState(
      mouth,
      {
        isActiveSession: false,
        isTranslatorSpeaking: false,
        inputEnergy: 0,
        outputEnergy: 0,
      },
      0.016,
    );
  }
  assert.equal(mouth.openness, 0);
  assert.ok(mouth.smileSpread > 0.04 && mouth.smileSpread < 0.25);

  let maxOpen = 0;
  let maxRound = 0;
  for (let i = 0; i < 45; i++) {
    const out = stepMouthState(
      mouth,
      {
        isActiveSession: true,
        isTranslatorSpeaking: true,
        inputEnergy: 0,
        outputEnergy: 0.72,
      },
      0.016,
    );
    maxOpen = Math.max(maxOpen, out.openness);
    maxRound = Math.max(maxRound, out.roundness);
  }
  assert.ok(maxOpen > 0.2 && maxOpen <= 0.9, `Expected subtle speech opening, got ${maxOpen}`);
  assert.ok(maxRound > 0.05 && maxRound <= 0.85, `Expected subtle lip rounding, got ${maxRound}`);

  // When speech stops, lips return smoothly to resting closed smile
  for (let i = 0; i < 60; i++) {
    stepMouthState(
      mouth,
      {
        isActiveSession: true,
        isTranslatorSpeaking: false,
        inputEnergy: 0,
        outputEnergy: 0,
      },
      0.016,
    );
  }
  assert.ok(mouth.openness < 0.01, `Mouth should close smoothly after speech, got ${mouth.openness}`);
});

test('interpreterModes parses modes and derives vision and meeting tool capabilities', () => {
  assert.equal(parseInterpreterMode('voice'), 'voice');
  assert.equal(parseInterpreterMode('vision'), 'vision');
  assert.equal(parseInterpreterMode('meeting'), 'meeting');
  assert.equal(parseInterpreterMode('all'), 'all');
  assert.equal(parseInterpreterMode('unknown'), 'voice');

  assert.equal(modeUsesVision('voice'), false);
  assert.equal(modeUsesVision('vision'), true);
  assert.equal(modeUsesVision('meeting'), false);
  assert.equal(modeUsesVision('all'), true);

  assert.equal(modeUsesMeetingTools('voice'), false);
  assert.equal(modeUsesMeetingTools('vision'), false);
  assert.equal(modeUsesMeetingTools('meeting'), true);
  assert.equal(modeUsesMeetingTools('all'), true);
});

test('buildInterpreterSystemInstruction adapts dynamically to vision, tone, domain, and glossary', () => {
  const voiceInstr = buildInterpreterSystemInstruction('voice');
  assert.ok(!voiceInstr.includes('LIVE CAMERA VISION RULES'));
  assert.ok(!voiceInstr.includes('record_key_point'));

  const allInstr = buildInterpreterSystemInstruction(
    'all',
    sanitizeContextConfig({
      tone: 'formal',
      domain: 'medical',
      glossary: ['GestoCam', '  GestoCam ', 'Dr. Morales'],
    }),
  );
  assert.ok(allInstr.includes('LIVE CAMERA VISION RULES'));
  assert.ok(allInstr.includes('PROACTIVE AUTO-TRANSLATION'));
  assert.ok(allInstr.includes('SILENCE ON NO TEXT'));
  assert.ok(allInstr.includes('usted'));
  assert.ok(allInstr.includes('clinical'));
  assert.ok(allInstr.includes('GestoCam, Dr. Morales'));
  assert.ok(allInstr.includes('record_key_point'));

  assert.deepEqual(normalizeGlossaryTerms(['  Kui ', 'kui', '']), ['Kui']);
});

test('key points deduplicate and format cleanly for bilingual export', () => {
  const kp1 = {
    id: '1',
    category: 'acuerdo' as const,
    esText: 'Entrega el viernes',
    enText: 'Delivery on Friday',
    timestamp: '19:15',
  };
  let list = dedupeOrAppendKeyPoint([], kp1);
  list = dedupeOrAppendKeyPoint(list, { ...kp1, id: '2' });
  assert.equal(list.length, 1);

  const summary = formatKeyPointsSummary(list);
  assert.ok(summary.includes('[Acuerdo] (19:15)'));
  assert.ok(summary.includes('ES: Entrega el viernes'));
  assert.ok(summary.includes('EN: Delivery on Friday'));
});

test('visionSceneMath triggers autoScan only when a genuinely new scene settles and respects proactive output', () => {
  const sceneA = new Uint8Array(48).fill(40);
  const sceneB = new Uint8Array(48).fill(180);
  const slightlyShiftedB = new Uint8Array(48).fill(184);

  assert.equal(computeLumaDifference(sceneA, sceneA), 0);
  assert.ok(computeLumaDifference(sceneA, sceneB) > 0.5);

  let state = createAutoVisionState();

  // First frame establishes baseline
  let res = stepAutoVisionState(state, sceneA, {
    nowMs: 300,
    isTranslatorSpeaking: false,
    lastModelOutputAtMs: 0,
  });
  state = res.nextState;
  assert.equal(res.shouldAutoScan, false);

  // Suppose proactiveVideo already answered sceneA at t=1100ms
  res = stepAutoVisionState(state, sceneA, {
    nowMs: 1300,
    isTranslatorSpeaking: false,
    lastModelOutputAtMs: 1100,
  });
  state = res.nextState;
  assert.equal(res.shouldAutoScan, false);

  // Same scene later after cooldown should NOT re-scan
  res = stepAutoVisionState(state, sceneA, {
    nowMs: 6500,
    isTranslatorSpeaking: false,
    lastModelOutputAtMs: 1100,
  });
  state = res.nextState;
  assert.equal(res.shouldAutoScan, false);

  // Pan to sceneB: first sample has high motion -> wait to settle
  res = stepAutoVisionState(state, sceneB, {
    nowMs: 7500,
    isTranslatorSpeaking: false,
    lastModelOutputAtMs: 1100,
  });
  state = res.nextState;
  assert.equal(res.shouldAutoScan, false);

  // Next sample holds steady on sceneB -> triggers autoScan cleanly
  res = stepAutoVisionState(state, slightlyShiftedB, {
    nowMs: 8500,
    isTranslatorSpeaking: false,
    lastModelOutputAtMs: 1100,
  });
  state = res.nextState;
  assert.equal(res.shouldAutoScan, true);

  // Immediate subsequent frame stays silent under cooldown & novelty check
  res = stepAutoVisionState(state, slightlyShiftedB, {
    nowMs: 9500,
    isTranslatorSpeaking: false,
    lastModelOutputAtMs: 1100,
  });
  assert.equal(res.shouldAutoScan, false);
});

test('computeChannelWaveTargets activates both soundwaves whenever listening or speaking', () => {
  // Inactive session keeps both waves at 0
  assert.deepEqual(
    computeChannelWaveTargets({
      isActiveSession: false,
      isTranslatorSpeaking: false,
      activeLang: null,
      speakingLang: null,
      inputEnergy: 0.8,
      outputEnergy: 0.9,
    }),
    { esTargetEnergy: 0, enTargetEnergy: 0 },
  );

  // Active listening (even before speech spike) activates both waves gently
  const listeningIdle = computeChannelWaveTargets({
    isActiveSession: true,
    isTranslatorSpeaking: false,
    activeLang: null,
    speakingLang: null,
    inputEnergy: 0,
    outputEnergy: 0,
  });
  assert.ok(listeningIdle.esTargetEnergy > 0.1);
  assert.equal(listeningIdle.esTargetEnergy, listeningIdle.enTargetEnergy);

  // User speaking (in Spanish, English, or unclassified) animates both waves symmetrically
  const userSpeaking = computeChannelWaveTargets({
    isActiveSession: true,
    isTranslatorSpeaking: false,
    activeLang: 'es',
    speakingLang: null,
    inputEnergy: 0.6,
    outputEnergy: 0,
  });
  assert.ok(userSpeaking.esTargetEnergy >= 0.6);
  assert.equal(userSpeaking.esTargetEnergy, userSpeaking.enTargetEnergy);

  // Interpreter speaking activates both waves with output energy
  const botSpeaking = computeChannelWaveTargets({
    isActiveSession: true,
    isTranslatorSpeaking: true,
    activeLang: 'en',
    speakingLang: 'es',
    inputEnergy: 0,
    outputEnergy: 0.5,
  });
  assert.ok(botSpeaking.esTargetEnergy >= 0.5);
  assert.equal(botSpeaking.esTargetEnergy, botSpeaking.enTargetEnergy);
});

test('removeKeyPointById deletes targeted item without affecting siblings', () => {
  const kp1 = {
    id: 'kp-1',
    category: 'acuerdo' as const,
    esText: 'Entrega lunes',
    enText: 'Delivery Monday',
    timestamp: '10:00',
  };
  const kp2 = {
    id: 'kp-2',
    category: 'cifra' as const,
    esText: 'Precio 500 EUR',
    enText: 'Price EUR 500',
    timestamp: '10:02',
  };
  const remaining = removeKeyPointById([kp1, kp2], 'kp-1');
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].id, 'kp-2');
});

test('sessionStorage persists mode, context, key points, and history safely', () => {
  const backing = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => backing.get(k) ?? null,
    setItem: (k: string, v: string) => {
      backing.set(k, v);
    },
  };

  persistKeyValue(STORAGE_KEYS.mode, 'meeting', mockStorage);
  persistKeyValue(
    STORAGE_KEYS.context,
    { tone: 'formal', domain: 'business', glossary: ['GestoCam', '  kui '] },
    mockStorage,
  );
  persistKeyValue(
    STORAGE_KEYS.keyPoints,
    [{ id: '1', category: 'acuerdo', esText: 'Firmar hoy', enText: 'Sign today', timestamp: '11:00' }],
    mockStorage,
  );

  let hist = appendTranscriptHistory([], {
    heardText: 'Hola',
    translatedText: 'Hello',
    sourceLang: 'es',
    targetLang: 'en',
    timestamp: '11:01',
  });
  // Consecutive identical turn is deduplicated
  hist = appendTranscriptHistory(hist, {
    heardText: 'Hola',
    translatedText: 'Hello',
    sourceLang: 'es',
    targetLang: 'en',
    timestamp: '11:01',
  });
  assert.equal(hist.length, 1);
  persistKeyValue(STORAGE_KEYS.history, hist, mockStorage);

  const loaded = loadPersistedSessionData({ storage: mockStorage });
  assert.equal(loaded.mode, 'meeting');
  assert.equal(loaded.contextConfig.tone, 'formal');
  assert.equal(loaded.contextConfig.domain, 'business');
  assert.deepEqual(loaded.contextConfig.glossary, ['GestoCam', 'kui']);
  assert.equal(loaded.keyPoints.length, 1);
  assert.equal(loaded.history.length, 1);

  // URL ?mode= overrides stored mode cleanly
  const overridden = loadPersistedSessionData({
    urlModeParam: 'vision',
    storage: mockStorage,
  });
  assert.equal(overridden.mode, 'vision');

  // Corrupt JSON does not throw
  backing.set(STORAGE_KEYS.context, '{invalid-json');
  backing.set(STORAGE_KEYS.history, 'not-an-array');
  const recovered = loadPersistedSessionData({ storage: mockStorage });
  assert.equal(recovered.contextConfig.tone, 'natural');
  assert.deepEqual(recovered.history, []);
});




