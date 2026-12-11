import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  createBrushedMetalRoughnessMap,
  createContactShadowTexture,
  createStudioFloorTexture,
  createWaveGlowTexture,
} from './proceduralTextures';
import {
  computeChannelWaveTargets,
  smoothDamp,
} from '../utils/audioWaveMath';
import {
  createBlinkState,
  getBlinkOutputs,
  stepBlinkState,
  triggerBlink,
} from '../utils/blinkAnimation';
import {
  createFacialExpressionState,
  stepFacialExpression,
} from '../utils/facialExpression';
import {
  createMouthState,
  type MouthPresetOverride,
  stepMouthState,
} from '../utils/mouthAnimation';
import { calibrateFaceFromMesh } from './faceCalibration';
import type { SpokenLanguage } from '../utils/languageDetect';

export interface StageVisualState {
  activeLang: SpokenLanguage | null;
  speakingLang: SpokenLanguage | null;
  inputEnergy: number;
  outputEnergy: number;
  isActiveSession: boolean;
  isTranslatorSpeaking: boolean;
}

export interface TranslatorStageController {
  setVisualState: (next: Partial<StageVisualState>) => void;
  dispose: () => void;
}

const WAVE_SPAN = 1.56;
const WAVE_CENTER_Y = 1.04;
const WAVE_CENTER_Z = 0.14;
const RIBBON_SEGMENTS_X = 144;
const RIBBON_SEGMENTS_Y = 16;

// Pre-allocated scratch math helpers (zero GC inside render loop)
const _box = new THREE.Box3();
const _size = new THREE.Vector3();
const _center = new THREE.Vector3();

// Spanish (Left) Apple-grade warm amber / champagne / coral-rose harmony
const _esCoreColor = new THREE.Color(0xfff7ed);
const _esMidColor = new THREE.Color(0xf59e0b);
const _esEdgeColor = new THREE.Color(0xfb7185);
const _esPeakColor = new THREE.Color(0xfde68a);

// English (Right) Apple-grade glacial cyan / sapphire / periwinkle harmony
const _enCoreColor = new THREE.Color(0xf0f9ff);
const _enMidColor = new THREE.Color(0x38bdf8);
const _enEdgeColor = new THREE.Color(0x818cf8);
const _enPeakColor = new THREE.Color(0xe0f2fe);

const RIBBON_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uEnergy;
  uniform float uPhase;
  uniform float uSide;
  uniform float uSpan;
  uniform float uFreqMul;
  uniform float uSpeed;
  uniform float uAmpScale;
  uniform float uThickness;

  varying vec2 vUv;

  void main() {
    vUv = uv;
    float u = uv.x;
    float v = uv.y - 0.5;

    // Raised-sine bell envelope tapers both tips cleanly to zero
    float env = pow(sin(3.14159265 * u), 1.65);

    // Smooth curvilinear spine waves in Y and subtle 3D depth twist in Z
    float flow1 = sin(u * 6.2831853 * uFreqMul - uTime * uSpeed + uPhase);
    float flow2 = cos(u * 6.2831853 * (uFreqMul * 1.65) + uTime * (uSpeed * 0.72) - uPhase * 1.25);
    float amp = (0.048 + uEnergy * 0.29) * uAmpScale * env;
    float spineY = (flow1 * 0.68 + flow2 * 0.32) * amp;

    float spineZ = sin(u * 6.2831853 * 1.35 - uTime * (uSpeed * 0.6) + uPhase) * (0.045 + uEnergy * 0.09) * env;

    // Organic lens-like width swell along the curve
    float swell = 0.5 + 0.5 * sin(u * 6.2831853 * 1.2 + uTime * (uSpeed * 0.55) + uPhase * 0.8);
    float halfThick = uThickness * (0.58 + 0.42 * swell + uEnergy * 1.35) * env;

    vec3 displaced;
    displaced.x = (u - 0.5) * uSpan * uSide;
    displaced.y = spineY + v * 2.0 * halfThick;
    displaced.z = spineZ + v * 0.055 * sin(u * 6.2831853 + uPhase);

    gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
  }
`;

const RIBBON_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uEnergy;
  uniform float uPhase;
  uniform float uOpacity;
  uniform vec3 uColorCore;
  uniform vec3 uColorMid;
  uniform vec3 uColorEdge;
  uniform vec3 uColorPeak;

  varying vec2 vUv;

  void main() {
    float d = abs(vUv.y - 0.5) * 2.0;

    // Seamless tip fade so endpoints dissolve effortlessly into dark space
    float tipFade = smoothstep(0.0, 0.14, vUv.x) * smoothstep(1.0, 0.86, vUv.x);

    // Translucent frosted optical glass body + anti-aliased liquid-glass meniscus rim
    float bodyGlow = pow(max(0.0, 1.0 - d), 1.9) * 0.42;
    float edgeRim = smoothstep(0.44, 0.88, d) * (1.0 - smoothstep(0.88, 1.0, d));
    float innerFilament = exp(-d * d * 10.5) * 0.56;

    // Subtle Apple-style longitudinal iridescent gradient
    float shimmer = 0.5 + 0.5 * sin(vUv.x * 4.4 - uTime * 1.35 + uPhase);
    vec3 gradientCol = mix(uColorMid, uColorEdge, shimmer * 0.68);
    vec3 col = mix(gradientCol, uColorCore, innerFilament);
    col = mix(col, uColorPeak, edgeRim * (0.62 + 0.38 * clamp(uEnergy, 0.0, 1.0)));

    float intensity = bodyGlow + edgeRim * 0.92 + innerFilament * 0.62;
    float energyGain = mix(0.68, 1.25, clamp(uEnergy, 0.0, 1.0));
    float alpha = clamp(intensity * tipFade * energyGain * uOpacity, 0.0, 0.94);

    gl_FragColor = vec4(col, alpha);
  }
`;

function detectSoftwareWebGL(): boolean {
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

interface RibbonLayerSpec {
  freqMul: number;
  speedScale: number;
  ampScale: number;
  thickness: number;
  opacity: number;
  phaseOffset: number;
  zOffset: number;
}

const RIBBON_SPECS: RibbonLayerSpec[] = [
  // Primary sweeping fluid optical ribbon
  {
    freqMul: 1.35,
    speedScale: 1.0,
    ampScale: 1.0,
    thickness: 0.115,
    opacity: 0.74,
    phaseOffset: 0.0,
    zOffset: 0.02,
  },
  // Counter-harmonic translucent veil
  {
    freqMul: 1.85,
    speedScale: 0.82,
    ampScale: 0.88,
    thickness: 0.155,
    opacity: 0.42,
    phaseOffset: 2.15,
    zOffset: -0.025,
  },
  // Secondary sculptural acoustic fold
  {
    freqMul: 2.4,
    speedScale: 1.24,
    ampScale: 0.74,
    thickness: 0.08,
    opacity: 0.55,
    phaseOffset: 4.1,
    zOffset: 0.04,
  },
  // Smooth luminous liquid filament spine (anti-aliased thickness)
  {
    freqMul: 1.35,
    speedScale: 1.0,
    ampScale: 1.04,
    thickness: 0.026,
    opacity: 0.88,
    phaseOffset: 0.0,
    zOffset: 0.055,
  },
];

interface LateralWaveRig {
  group: THREE.Group;
  ribbonMaterials: THREE.ShaderMaterial[];
  glowMat: THREE.MeshBasicMaterial;
  accentLight: THREE.PointLight;
  wavePhaseTime: number;
}

export function mountTranslatorStage(
  container: HTMLElement,
  onContextLostChange?: (lost: boolean) => void,
  onAvatarLoadState?: (info: { loaded: boolean; progress: number }) => void,
): TranslatorStageController {
  const isSoftwareGl = detectSoftwareWebGL();
  const width = Math.max(container.clientWidth, 1);
  const height = Math.max(container.clientHeight, 1);

  const renderer = new THREE.WebGLRenderer({
    antialias: !isSoftwareGl,
    powerPreference: 'high-performance',
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.72;
  renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
  renderer.setSize(width, height);
  renderer.shadowMap.enabled = !isSoftwareGl;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.style.display = 'block';
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  renderer.domElement.style.touchAction = 'none';
  container.appendChild(renderer.domElement);

  const handleContextLost = (e: Event) => {
    e.preventDefault();
    onContextLostChange?.(true);
  };
  const handleContextRestored = () => {
    onContextLostChange?.(false);
  };
  renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
  renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x060911);
  scene.fog = new THREE.FogExp2(0x060911, 0.056);

  // Studio environment reflections
  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  const roomEnv = new RoomEnvironment();
  const envTex = pmremGenerator.fromScene(roomEnv, 0.04).texture;
  scene.environment = envTex;
  roomEnv.dispose();
  pmremGenerator.dispose();

  const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 40);
  camera.position.set(0, 1.24, 5.05);

  // Constrained Subtle 3D Camera Controls (margins left/right, up/down, gentle zoom)
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 0.96, 0);
  controls.enableDamping = !isSoftwareGl;
  controls.dampingFactor = 0.065;
  controls.enablePan = false;
  controls.enableRotate = true;
  controls.enableZoom = true;
  controls.rotateSpeed = 0.38;
  controls.zoomSpeed = 0.45;
  controls.minAzimuthAngle = -0.22;
  controls.maxAzimuthAngle = 0.22;
  controls.minPolarAngle = 1.32;
  controls.maxPolarAngle = 1.58;
  controls.minDistance = 4.6;
  controls.maxDistance = 5.85;
  controls.update();

  // Procedural Textures & Shared Materials
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  const brushedRoughMap = createBrushedMetalRoughnessMap();
  const floorTex = createStudioFloorTexture(maxAniso);
  const shadowTex = createContactShadowTexture();
  const esGlowTex = createWaveGlowTexture('245, 158, 11');
  const enGlowTex = createWaveGlowTexture('56, 189, 248');

  const disposables: { dispose: () => void }[] = [
    brushedRoughMap,
    floorTex,
    shadowTex,
    esGlowTex,
    enGlowTex,
    envTex,
  ];

  // Calibrated 3-Point Warm/Cool Studio Lighting Rig (sculpted shading, no white washout)
  const hemiLight = new THREE.HemisphereLight(0x7ab8e8, 0x060a12, 0.28);
  scene.add(hemiLight);

  const keyLight = new THREE.DirectionalLight(0xffdfb8, 0.72);
  keyLight.position.set(4.6, 4.1, 1.4);
  keyLight.castShadow = !isSoftwareGl;
  keyLight.shadow.mapSize.set(1024, 1024);
  keyLight.shadow.camera.near = 0.5;
  keyLight.shadow.camera.far = 14;
  keyLight.shadow.camera.left = -4;
  keyLight.shadow.camera.right = 4;
  keyLight.shadow.camera.top = 4;
  keyLight.shadow.camera.bottom = -4;
  keyLight.shadow.bias = -0.0005;
  keyLight.shadow.normalBias = 0.02;
  scene.add(keyLight);

  const fillLight = new THREE.DirectionalLight(0x7daee8, 0.18);
  fillLight.position.set(-4.0, 2.0, 2.0);
  scene.add(fillLight);

  const rimLight = new THREE.DirectionalLight(0x38bdf8, 1.15);
  rimLight.position.set(-2.5, 3.2, -3.6);
  scene.add(rimLight);

  // Grounded Studio Floor
  const floorGeo = new THREE.CircleGeometry(16, 64);
  floorGeo.rotateX(-Math.PI / 2);
  const floorMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: floorTex,
    roughness: 0.8,
    metalness: 0.16,
  });
  const floorMesh = new THREE.Mesh(floorGeo, floorMat);
  floorMesh.position.y = 0;
  floorMesh.receiveShadow = !isSoftwareGl;
  scene.add(floorMesh);
  disposables.push(floorGeo, floorMat);

  // Contact Shadow Disc beneath Pedestal
  const contactGeo = new THREE.CircleGeometry(1.12, 48);
  contactGeo.rotateX(-Math.PI / 2);
  const contactMat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
  });
  const contactMesh = new THREE.Mesh(contactGeo, contactMat);
  contactMesh.position.y = 0.015;
  scene.add(contactMesh);
  disposables.push(contactGeo, contactMat);

  // =========================================================================
  // CENTRAL PEDESTAL + UPLOADED 3D CHARACTER GLB (/models/avatar.glb)
  // =========================================================================
  const translatorRoot = new THREE.Group();
  translatorRoot.position.set(0, 0, 0);
  scene.add(translatorRoot);

  const obsidianMat = new THREE.MeshStandardMaterial({
    color: 0x111827,
    roughness: 0.64,
    metalness: 0.35,
  });
  const titaniumMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    roughness: 0.22,
    roughnessMap: brushedRoughMap,
    metalness: 0.9,
  });
  const champagneGoldMat = new THREE.MeshStandardMaterial({
    color: 0xe2bc82,
    roughness: 0.2,
    roughnessMap: brushedRoughMap,
    metalness: 0.94,
  });
  const vocalHaloMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x38bdf8,
    emissiveIntensity: 0.35,
    roughness: 0.18,
    metalness: 0.75,
  });

  disposables.push(obsidianMat, titaniumMat, champagneGoldMat, vocalHaloMat);

  const plinthPoints = [
    new THREE.Vector2(0, 0),
    new THREE.Vector2(0.68, 0),
    new THREE.Vector2(0.65, 0.07),
    new THREE.Vector2(0.54, 0.12),
    new THREE.Vector2(0.5, 0.24),
    new THREE.Vector2(0.46, 0.3),
    new THREE.Vector2(0, 0.3),
  ];
  const plinthGeo = new THREE.LatheGeometry(plinthPoints, 48);
  const plinthMesh = new THREE.Mesh(plinthGeo, obsidianMat);
  plinthMesh.castShadow = !isSoftwareGl;
  plinthMesh.receiveShadow = !isSoftwareGl;
  translatorRoot.add(plinthMesh);
  disposables.push(plinthGeo);

  const plinthRingGeo = new THREE.TorusGeometry(0.545, 0.016, 16, 64);
  plinthRingGeo.rotateX(Math.PI / 2);
  const plinthRing = new THREE.Mesh(plinthRingGeo, champagneGoldMat);
  plinthRing.position.y = 0.12;
  translatorRoot.add(plinthRing);
  disposables.push(plinthRingGeo);

  const vocalHaloGeo = new THREE.TorusGeometry(0.47, 0.011, 12, 64);
  vocalHaloGeo.rotateX(Math.PI / 2);
  const vocalHaloMesh = new THREE.Mesh(vocalHaloGeo, vocalHaloMat);
  vocalHaloMesh.position.y = 0.302;
  translatorRoot.add(vocalHaloMesh);
  disposables.push(vocalHaloGeo);

  const orbitRingGeo = new THREE.TorusGeometry(0.78, 0.008, 12, 72);
  orbitRingGeo.rotateX(Math.PI / 2);
  const orbitRing = new THREE.Mesh(orbitRingGeo, titaniumMat);
  orbitRing.position.y = 0.08;
  orbitRing.rotation.z = 0.05;
  translatorRoot.add(orbitRing);
  disposables.push(orbitRingGeo);

  const avatarRig = new THREE.Group();
  avatarRig.position.set(0, 0.3, 0);
  translatorRoot.add(avatarRig);

  let avatarLoaded = false;
  let avatarReveal = 0.88;
  const TARGET_AVATAR_HEIGHT = 1.44;

  const blinkUniformL = { value: 0 };
  const blinkUniformR = { value: 0 };
  const squintUniformL = { value: 0 };
  const squintUniformR = { value: 0 };
  const eyeBoundsUniformL = { value: new THREE.Vector4(-0.142, 0.657, 0.058, 0.058) };
  const eyeBoundsUniformR = { value: new THREE.Vector4(0.095, 0.657, 0.058, 0.058) };
  const skinColorUniformL = { value: new THREE.Vector3(0.818, 0.620, 0.406) };
  const skinColorUniformR = { value: new THREE.Vector3(0.818, 0.620, 0.406) };
  const cheekColorUniformL = { value: new THREE.Vector3(0.852, 0.558, 0.388) };
  const cheekColorUniformR = { value: new THREE.Vector3(0.852, 0.558, 0.388) };
  const cheekSquintUniform = { value: 0 };

  // Expressive eyebrow uniforms (driven by facialExpression.ts + faceCalibration.ts)
  const browBoundsUniformL = { value: new THREE.Vector4(-0.160, 0.761, 0.034, 0.010) };
  const browBoundsUniformR = { value: new THREE.Vector4(0.106, 0.761, 0.034, 0.010) };
  const browMetaUniform = { value: new THREE.Vector4(0.796, 0.794, 0.0025, 0.0025) };
  const browPoseUniformL = { value: new THREE.Vector4(0, 0, 0, 0) };
  const browPoseUniformR = { value: new THREE.Vector4(0, 0, 0, 0) };
  const browColorUniformL = { value: new THREE.Vector3(0.220, 0.125, 0.080) };
  const browColorUniformR = { value: new THREE.Vector3(0.220, 0.125, 0.080) };
  const foreheadSkinUniformL = { value: new THREE.Vector3(0.818, 0.620, 0.406) };
  const foreheadSkinUniformR = { value: new THREE.Vector3(0.818, 0.620, 0.406) };
  const browTensionUniform = { value: 0 };

  // Mouth articulation uniforms (driven by mouthAnimation.ts + faceCalibration.ts)
  const mouthBoundsUniform = { value: new THREE.Vector4(-0.025, 0.558, 0.062, 0.017) };
  const mouthStateUniform = { value: new THREE.Vector4(0, 0.08, 0, 0) };
  const mouthLipColorUniform = { value: new THREE.Vector3(0.112, 0.036, 0.018) };
  const mouthSkinTopUniform = { value: new THREE.Vector3(0.947, 0.723, 0.468) };
  const mouthSkinBotUniform = { value: new THREE.Vector3(0.847, 0.629, 0.391) };

  const gltfLoader = new GLTFLoader();
  gltfLoader.load(
    '/models/avatar.glb',
    (gltf) => {
      if (disposed) return;
      const model = gltf.scene;

      _box.setFromObject(model);
      _box.getSize(_size);
      const heightSpan = Math.max(_size.y, 0.001);
      model.scale.setScalar(TARGET_AVATAR_HEIGHT / heightSpan);

      model.updateMatrixWorld(true);
      _box.setFromObject(model);
      _box.getCenter(_center);
      model.position.x -= _center.x;
      model.position.z -= _center.z;
      model.position.y -= _box.min.y;

      let calibratedOnce = false;

      model.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          const mesh = child as THREE.Mesh;
          mesh.castShadow = !isSoftwareGl;
          mesh.receiveShadow = !isSoftwareGl;
          if (mesh.geometry) disposables.push(mesh.geometry);

          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const mat of mats) {
            if (!mat) continue;
            disposables.push(mat);
            const stdMat = mat as THREE.MeshStandardMaterial;
            if (stdMat.map) {
              stdMat.map.colorSpace = THREE.SRGBColorSpace;
              stdMat.map.anisotropy = maxAniso;
              disposables.push(stdMat.map);
            }
            if (stdMat.normalMap) {
              stdMat.normalMap.anisotropy = maxAniso;
              disposables.push(stdMat.normalMap);
            }
            if (stdMat.roughnessMap) {
              disposables.push(stdMat.roughnessMap);
            }
            stdMat.envMapIntensity = 0.14;
            stdMat.roughness = Math.max(stdMat.roughness ?? 0.88, 0.85);
            stdMat.color.multiplyScalar(0.84);

            const calibration = calibrateFaceFromMesh(mesh, stdMat.map);
            if (!calibration.hasFaceGeometry) {
              continue;
            }

            if (!calibratedOnce) {
              calibratedOnce = true;
              eyeBoundsUniformL.value.set(
                calibration.eyeL.centerX,
                calibration.eyeL.centerY,
                calibration.eyeL.rx,
                calibration.eyeL.ry,
              );
              eyeBoundsUniformR.value.set(
                calibration.eyeR.centerX,
                calibration.eyeR.centerY,
                calibration.eyeR.rx,
                calibration.eyeR.ry,
              );
              skinColorUniformL.value.copy(calibration.skinColorL);
              skinColorUniformR.value.copy(calibration.skinColorR);
              cheekColorUniformL.value.copy(calibration.cheekColorL);
              cheekColorUniformR.value.copy(calibration.cheekColorR);

              browBoundsUniformL.value.set(
                calibration.browL.centerX,
                calibration.browL.centerY,
                calibration.browL.halfWidth,
                calibration.browL.halfHeight,
              );
              browBoundsUniformR.value.set(
                calibration.browR.centerX,
                calibration.browR.centerY,
                calibration.browR.halfWidth,
                calibration.browR.halfHeight,
              );
              browMetaUniform.value.set(
                calibration.browL.ceilY,
                calibration.browR.ceilY,
                calibration.browL.tiltY,
                calibration.browR.tiltY,
              );
              browColorUniformL.value.copy(calibration.browColorL);
              browColorUniformR.value.copy(calibration.browColorR);
              foreheadSkinUniformL.value.copy(calibration.foreheadSkinL);
              foreheadSkinUniformR.value.copy(calibration.foreheadSkinR);

              mouthBoundsUniform.value.set(
                calibration.mouth.centerX,
                calibration.mouth.centerY,
                calibration.mouth.halfWidth,
                calibration.mouth.cornerLift,
              );
              mouthLipColorUniform.value.copy(calibration.mouthLipColor);
              mouthSkinTopUniform.value.copy(calibration.mouthSkinTop);
              mouthSkinBotUniform.value.copy(calibration.mouthSkinBottom);
            }

            stdMat.customProgramCacheKey = () => 'kui-anatomical-face-v4';
            stdMat.onBeforeCompile = (shader) => {
              shader.uniforms.uBlinkL = blinkUniformL;
              shader.uniforms.uBlinkR = blinkUniformR;
              shader.uniforms.uSquintL = squintUniformL;
              shader.uniforms.uSquintR = squintUniformR;
              shader.uniforms.uEyeBoundsL = eyeBoundsUniformL;
              shader.uniforms.uEyeBoundsR = eyeBoundsUniformR;
              shader.uniforms.uSkinColorL = skinColorUniformL;
              shader.uniforms.uSkinColorR = skinColorUniformR;
              shader.uniforms.uCheekColorL = cheekColorUniformL;
              shader.uniforms.uCheekColorR = cheekColorUniformR;
              shader.uniforms.uCheekSquint = cheekSquintUniform;
              shader.uniforms.uBrowBoundsL = browBoundsUniformL;
              shader.uniforms.uBrowBoundsR = browBoundsUniformR;
              shader.uniforms.uBrowMeta = browMetaUniform;
              shader.uniforms.uBrowPoseL = browPoseUniformL;
              shader.uniforms.uBrowPoseR = browPoseUniformR;
              shader.uniforms.uBrowColorL = browColorUniformL;
              shader.uniforms.uBrowColorR = browColorUniformR;
              shader.uniforms.uForeheadSkinL = foreheadSkinUniformL;
              shader.uniforms.uForeheadSkinR = foreheadSkinUniformR;
              shader.uniforms.uBrowTension = browTensionUniform;
              shader.uniforms.uMouthBounds = mouthBoundsUniform;
              shader.uniforms.uMouthState = mouthStateUniform;
              shader.uniforms.uMouthLipColor = mouthLipColorUniform;
              shader.uniforms.uMouthSkinTop = mouthSkinTopUniform;
              shader.uniforms.uMouthSkinBot = mouthSkinBotUniform;

              shader.vertexShader =
                `uniform float uBlinkL;
                 uniform float uBlinkR;
                 uniform float uSquintL;
                 uniform float uSquintR;
                 uniform vec4 uEyeBoundsL;
                 uniform vec4 uEyeBoundsR;
                 uniform vec4 uMouthBounds;
                 uniform vec4 uMouthState;
                 varying vec3 vKuiModelPos;
                 varying vec3 vKuiModelNormal;
                 varying vec3 vKuiViewRight;
                 varying vec3 vKuiViewUp;
                 varying vec3 vKuiViewForward;\n` +
                shader.vertexShader.replace(
                  '#include <begin_vertex>',
                  `#include <begin_vertex>
                   vKuiModelPos = position;
                   vKuiModelNormal = objectNormal;
                   vKuiViewRight = normalize(normalMatrix * vec3(1.0, 0.0, 0.0));
                   vKuiViewUp = normalize(normalMatrix * vec3(0.0, 1.0, 0.0));
                   vKuiViewForward = normalize(normalMatrix * vec3(0.0, 0.0, 1.0));

                   if (position.z > 0.165 && objectNormal.z > 0.30) {
                     // Subtle 3D eyelid dome wrap swell strictly inside eye socket
                     vec2 vdL = vec2((position.x - uEyeBoundsL.x) / uEyeBoundsL.z, (position.y - uEyeBoundsL.y) / uEyeBoundsL.w);
                     vec2 vdR = vec2((position.x - uEyeBoundsR.x) / uEyeBoundsR.z, (position.y - uEyeBoundsR.y) / uEyeBoundsR.w);
                     float vDist2L = dot(vdL, vdL);
                     float vDist2R = dot(vdR, vdR);
                     float vDist2 = min(vDist2L, vDist2R);
                     float vBlink = vDist2L < vDist2R ? uBlinkL : uBlinkR;
                     if (vDist2 < 0.98 && vBlink > 0.005) {
                       float lidSwell = (1.0 - smoothstep(0.20, 0.98, vDist2)) * vBlink * 0.0022;
                       transformed += objectNormal * lidSwell;
                     }

                     // Subtle Duchenne upper-cheek lift below the eyes
                     float cheekLift = max(uSquintL, uSquintR);
                     if (cheekLift > 0.01 && position.y > 0.54 && position.y < 0.63) {
                       float cDistL = length(vec2((position.x - uEyeBoundsL.x) / 0.082, (position.y - 0.585) / 0.042));
                       float cDistR = length(vec2((position.x - uEyeBoundsR.x) / 0.082, (position.y - 0.585) / 0.042));
                       float cMask = 1.0 - smoothstep(0.2, 1.0, min(cDistL, cDistR));
                       transformed += objectNormal * (cMask * cheekLift * 0.007);
                     }

                     // Subtle lower-chin jaw drop follow-through while speaking
                     if (uMouthState.w > 0.02 && position.y < uMouthBounds.y - 0.005 && position.y > 0.47) {
                       float jawMask = (1.0 - smoothstep(0.0, 0.11, abs(position.x - uMouthBounds.x))) *
                                       smoothstep(uMouthBounds.y - 0.005, uMouthBounds.y - 0.045, position.y);
                       transformed.y -= jawMask * uMouthState.w * 0.0045;
                     }
                   }`,
                );

              shader.fragmentShader =
                `uniform float uBlinkL;
                 uniform float uBlinkR;
                 uniform float uSquintL;
                 uniform float uSquintR;
                 uniform vec4 uEyeBoundsL;
                 uniform vec4 uEyeBoundsR;
                 uniform vec3 uSkinColorL;
                 uniform vec3 uSkinColorR;
                 uniform vec3 uCheekColorL;
                 uniform vec3 uCheekColorR;
                 uniform float uCheekSquint;
                 uniform vec4 uBrowBoundsL;
                 uniform vec4 uBrowBoundsR;
                 uniform vec4 uBrowMeta;
                 uniform vec4 uBrowPoseL;
                 uniform vec4 uBrowPoseR;
                 uniform vec3 uBrowColorL;
                 uniform vec3 uBrowColorR;
                 uniform vec3 uForeheadSkinL;
                 uniform vec3 uForeheadSkinR;
                 uniform float uBrowTension;
                 uniform vec4 uMouthBounds;
                 uniform vec4 uMouthState;
                 uniform vec3 uMouthLipColor;
                 uniform vec3 uMouthSkinTop;
                 uniform vec3 uMouthSkinBot;
                 varying vec3 vKuiModelPos;
                 varying vec3 vKuiModelNormal;
                 varying vec3 vKuiViewRight;
                 varying vec3 vKuiViewUp;
                 varying vec3 vKuiViewForward;\n` +
                shader.fragmentShader
                  .replace(
                    '#include <map_fragment>',
                    `float kuiLidCover = 0.0;
                     float kuiRimFade = 0.0;
                     float kuiUpperLash = 0.0;
                     float kuiTearRim = 0.0;
                     float kuiCreaseBand = 0.0;
                     vec2 kuiEyeNorm = vec2(0.0);
                     float kuiCreaseY = 1.0;

                     #include <map_fragment>

                     if (vKuiModelPos.z > 0.172 && vKuiModelNormal.z > 0.32) {
                       // 1. Anatomical Eyelid & Blink Shader
                       if (uBlinkL > 0.002 || uBlinkR > 0.002 || uSquintL > 0.01 || uSquintR > 0.01) {
                         vec2 dL = vec2((vKuiModelPos.x - uEyeBoundsL.x) / uEyeBoundsL.z, (vKuiModelPos.y - uEyeBoundsL.y) / uEyeBoundsL.w);
                         vec2 dR = vec2((vKuiModelPos.x - uEyeBoundsR.x) / uEyeBoundsR.z, (vKuiModelPos.y - uEyeBoundsR.y) / uEyeBoundsR.w);
                         float dist2L = dot(dL, dL);
                         float dist2R = dot(dR, dR);
                         bool isLeftEye = dist2L < dist2R;
                         vec2 dEye = isLeftEye ? dL : dR;
                         float dist2 = min(dist2L, dist2R);
                         float eyeSide = isLeftEye ? 1.0 : -1.0;
                         float blinkVal = isLeftEye ? uBlinkL : uBlinkR;
                         float squintVal = isLeftEye ? uSquintL : uSquintR;

                         if (dist2 < 1.18) {
                           float ex = clamp(dEye.x, -1.0, 1.0);
                           float ey = dEye.y;
                           kuiEyeNorm = vec2(ex, ey);
                           float nasalX = ex * eyeSide;

                           float localBlink = clamp(blinkVal * 1.06 - (nasalX * 0.5 + 0.5) * 0.06, 0.0, 1.0);

                           float happyLift = uCheekSquint * 0.09 * (1.0 - ex * ex);
                           float meetY = -0.25 + 0.14 * ex * ex - 0.025 * nasalX + happyLift;
                           float upperStart = 1.08 - 0.14 * ex * ex + 0.03 * nasalX;
                           float lowerStart = -1.06 + 0.12 * ex * ex - 0.02 * nasalX + squintVal * 0.26;

                           float upperY = mix(upperStart, meetY, localBlink);
                           float lowerY = mix(lowerStart, meetY, pow(localBlink, 0.85));

                           float socketMask = 1.0 - smoothstep(0.88, 1.12, dist2);
                           float rimFade = 1.0 - smoothstep(0.45, 0.94, dist2);
                           kuiRimFade = rimFade;

                           float upperCover = smoothstep(upperY - 0.045, upperY + 0.022, ey);
                           float lowerCover = 1.0 - smoothstep(lowerY - 0.022, lowerY + 0.045, ey);
                           float lidCover = clamp(max(upperCover, lowerCover) * socketMask, 0.0, 1.0);
                           kuiLidCover = lidCover;

                           float upperEyeAO = smoothstep(upperY - 0.26, upperY - 0.01, ey) * (1.0 - upperCover);
                           float lowerEyeAO = (1.0 - smoothstep(lowerY + 0.01, lowerY + 0.16, ey)) * (1.0 - lowerCover);
                           float eyeAO = clamp(
                             (upperEyeAO * (0.30 * localBlink + 0.05) + lowerEyeAO * (0.12 * localBlink + 0.16 * squintVal)) * rimFade,
                             0.0,
                             0.40
                           );
                           diffuseColor.rgb *= 1.0 - eyeAO;

                           if (lidCover > 0.002) {
                             vec3 baseSkin = (isLeftEye ? uSkinColorL : uSkinColorR) * diffuse;
                             vec3 cheekSkin = (isLeftEye ? uCheekColorL : uCheekColorR) * diffuse;
                             float cheekMix = smoothstep(0.15, -0.95, ey) * (0.32 + 0.24 * uCheekSquint) * rimFade;
                             vec3 lidSkinBase = mix(baseSkin, cheekSkin, cheekMix);

                             float innerDomeShade = 0.96 + 0.06 * smoothstep(-0.35, 0.65, ey) - 0.04 * ex * ex;
                             float domeShade = mix(1.0, innerDomeShade, rimFade);

                             float sssGlow = smoothstep(0.25, 0.95, localBlink) *
                                             exp(-pow((ey - upperY - 0.14) / 0.26, 2.0)) *
                                             (1.0 - ex * ex * 0.45) * rimFade;
                             vec3 sssTint = vec3(0.96, 0.54, 0.36) * diffuse;
                             vec3 lidSkin = mix(lidSkinBase * domeShade, sssTint, sssGlow * 0.12);

                             float cornerTaper = 1.0 - smoothstep(0.56, 0.90, abs(ex));
                             float lashSocketMask = (1.0 - smoothstep(0.62, 0.90, dist2)) * cornerTaper;

                             float creaseY = upperY + 0.23 - 0.05 * ex * ex + 0.015 * nasalX;
                             kuiCreaseY = creaseY;
                             float creaseVis = smoothstep(0.15, 0.62, localBlink) *
                                               (1.0 - smoothstep(0.84, 1.0, localBlink) * 0.55);
                             float creaseBand = (1.0 - smoothstep(0.014, 0.085, abs(ey - creaseY))) *
                                                upperCover * lashSocketMask * creaseVis;
                             kuiCreaseBand = creaseBand;
                             lidSkin *= 1.0 - creaseBand * 0.075;

                             float rimBand = (1.0 - smoothstep(0.012, 0.050, abs(ey - upperY - 0.030))) *
                                             upperCover * lashSocketMask * smoothstep(0.05, 0.30, localBlink);
                             kuiTearRim = rimBand;
                             vec3 tearRimCol = mix(lidSkin, vec3(0.90, 0.62, 0.50) * diffuse, 0.25);
                             lidSkin = mix(lidSkin, tearRimCol, rimBand * 0.60);

                             float lashThickness = mix(0.050, 0.030, nasalX * 0.5 + 0.5) * (0.45 + 0.55 * cornerTaper);
                             float activeLashDist = mix(abs(ey - upperY), abs(ey - meetY), smoothstep(0.76, 1.0, localBlink));
                             float upperLash = (1.0 - smoothstep(0.008, lashThickness, activeLashDist)) *
                                               lashSocketMask * smoothstep(0.06, 0.34, localBlink);
                             float lowerLash = (1.0 - smoothstep(0.006, 0.036, abs(ey - lowerY))) *
                                               lashSocketMask * smoothstep(0.55, 0.95, localBlink) * 0.22;
                             kuiUpperLash = upperLash;

                             vec3 lashColor = vec3(0.122, 0.060, 0.034) * diffuse;
                             vec3 finalLidColor = mix(lidSkin, lashColor, clamp(upperLash * 0.86 + lowerLash, 0.0, 0.88));

                             diffuseColor.rgb = mix(diffuseColor.rgb, finalLidColor, lidCover);
                           }
                         }
                       }

                       // 2. Expressive Dynamic Eyebrows (only active when pose offset is non-trivial)
                       float browMag = abs(uBrowPoseL.x) + abs(uBrowPoseL.y) + abs(uBrowPoseL.z) +
                                       abs(uBrowPoseR.x) + abs(uBrowPoseR.y) + abs(uBrowPoseR.z) + uBrowTension;
                       if (browMag > 0.0015 && vKuiModelPos.y > 0.720 && vKuiModelPos.y < 0.822) {
                         bool isLeftBrow = vKuiModelPos.x < -0.025;
                         vec4 bBounds = isLeftBrow ? uBrowBoundsL : uBrowBoundsR;
                         vec4 bPose = isLeftBrow ? uBrowPoseL : uBrowPoseR;
                         float bSide = isLeftBrow ? 1.0 : -1.0;
                         float bCeilY = isLeftBrow ? uBrowMeta.x : uBrowMeta.y;
                         float bTilt = isLeftBrow ? uBrowMeta.z : uBrowMeta.w;

                         float bx = (vKuiModelPos.x - bBounds.x) / (bBounds.z * 1.45);
                         float by = vKuiModelPos.y - bBounds.y;

                         if (abs(bx) < 1.0 && abs(by) < 0.042 && vKuiModelPos.y < bCeilY) {
                           float nasal = clamp(bx * bSide, -1.0, 1.0);
                           float rx = abs(bx);
                           float healMask = (1.0 - smoothstep(0.65, 1.0, rx)) *
                                            (1.0 - smoothstep(0.018, 0.036, abs(by))) *
                                            smoothstep(bCeilY, bCeilY - 0.010, vKuiModelPos.y);

                           vec3 fhSkin = (isLeftBrow ? uForeheadSkinL : uForeheadSkinR) * diffuse;
                           // Gently heal the painted static brow when offsetting
                           float staticArchY = bTilt * nasal;
                           float staticStroke = (1.0 - smoothstep(bBounds.w * 0.55, bBounds.w * 1.35, abs(by - staticArchY))) *
                                                (1.0 - smoothstep(0.62, 0.96, rx));

                           float innerW = smoothstep(-0.1, 0.8, nasal);
                           float outerW = smoothstep(0.1, -0.8, nasal);
                           float archW = max(0.0, 1.0 - abs(nasal) * 1.4);
                           float dyOffset = clamp(bPose.x * innerW + bPose.y * archW + bPose.z * outerW, -0.014, 0.016);
                           float shiftedX = bx - (bPose.w * bSide) / bBounds.z;
                           float dynArchY = bTilt * nasal + dyOffset;
                           float dynStroke = (1.0 - smoothstep(bBounds.w * 0.52, bBounds.w * 1.28, abs(by - dynArchY))) *
                                             (1.0 - smoothstep(0.58, 0.94, abs(shiftedX))) *
                                             smoothstep(bCeilY, bCeilY - 0.008, vKuiModelPos.y);

                           float poseBlend = clamp(browMag * 38.0, 0.0, 1.0);
                           vec3 healed = mix(diffuseColor.rgb, fhSkin, staticStroke * healMask * 0.92 * poseBlend);
                           vec3 browPigment = (isLeftBrow ? uBrowColorL : uBrowColorR) * diffuse;
                           diffuseColor.rgb = mix(healed, browPigment, dynStroke * 0.88 * poseBlend);
                         }
                       }

                       // 3. Synchronized Speech Mouth Articulation (mouthAnimation.ts)
                       float mOpen = uMouthState.x;
                       float mSmile = uMouthState.y;
                       float mRound = uMouthState.z;
                       if ((mOpen > 0.015 || abs(mSmile - 0.08) > 0.03) &&
                           vKuiModelPos.y > uMouthBounds.y - 0.048 &&
                           vKuiModelPos.y < uMouthBounds.y + 0.048) {
                         float mx = (vKuiModelPos.x - uMouthBounds.x) / (uMouthBounds.z * 1.22);
                         float my = vKuiModelPos.y - uMouthBounds.y;
                         if (abs(mx) < 1.0) {
                           float x2 = mx * mx;
                           float mouthPatchMask = (1.0 - smoothstep(0.66, 0.98, abs(mx))) *
                                                  (1.0 - smoothstep(0.024, 0.044, abs(my)));
                           float baseCurveY = uMouthBounds.w * x2;
                           float widthScale = mix(1.0 + mSmile * 0.14, 0.54, mRound * 0.82);
                           float sx = mx / max(0.35, widthScale);
                           float sx2 = sx * sx;
                           float smileCurveY = (uMouthBounds.w * (0.85 + mSmile * 0.55) * (1.0 - mRound * 0.65)) * sx2;

                           // Heal static painted mouth line softly when animating speech
                           float animBlend = smoothstep(0.02, 0.14, mOpen);
                           vec3 skinGrad = mix(uMouthSkinBot, uMouthSkinTop, smoothstep(-0.028, 0.032, my)) * diffuse;
                           float staticLipMask = (1.0 - smoothstep(0.004, 0.014, abs(my - baseCurveY))) *
                                                 (1.0 - smoothstep(0.72, 0.98, abs(mx)));
                           vec3 baseMouthBg = mix(diffuseColor.rgb, skinGrad, max(mouthPatchMask * 0.92, staticLipMask) * animBlend);

                           float openHalfH = mOpen * mix(0.015, 0.020, mRound) * max(0.0, 1.0 - sx2);
                           float upperLipY = smileCurveY + openHalfH * 0.42;
                           float lowerLipY = smileCurveY - openHalfH * 1.12;

                           float insideMouth = smoothstep(lowerLipY - 0.0025, lowerLipY + 0.0025, my) *
                                               (1.0 - smoothstep(upperLipY - 0.0025, upperLipY + 0.0025, my)) *
                                               (1.0 - smoothstep(0.78, 0.98, abs(sx)));

                           vec3 cavityCol = vec3(0.085, 0.022, 0.022) * diffuse;
                           // Soft upper tooth / tongue warmth inside open vowels
                           float tongueMask = (1.0 - smoothstep(0.0, 0.65, abs(sx))) *
                                              (1.0 - smoothstep(lowerLipY, lowerLipY + openHalfH * 0.72, my));
                           cavityCol = mix(cavityCol, vec3(0.38, 0.12, 0.11) * diffuse, tongueMask * 0.55);

                           float lipOutlineUpper = (1.0 - smoothstep(0.002, 0.0065, abs(my - upperLipY))) *
                                                   (1.0 - smoothstep(0.76, 0.98, abs(sx)));
                           float lipOutlineLower = (1.0 - smoothstep(0.002, 0.0065, abs(my - lowerLipY))) *
                                                   (1.0 - smoothstep(0.76, 0.98, abs(sx)));
                           float lipBand = max(lipOutlineUpper, lipOutlineLower);
                           vec3 lipCol = uMouthLipColor * diffuse;

                           vec3 animatedMouth = mix(baseMouthBg, cavityCol, insideMouth);
                           animatedMouth = mix(animatedMouth, lipCol, lipBand * 0.90);
                           diffuseColor.rgb = mix(diffuseColor.rgb, animatedMouth, animBlend * mouthPatchMask);
                         }
                       }
                     }`,
                  )
                  .replace(
                    '#include <roughnessmap_fragment>',
                    `#include <roughnessmap_fragment>
                     if (kuiLidCover > 0.01) {
                       roughnessFactor = mix(roughnessFactor, 0.84, kuiLidCover * kuiRimFade);
                       roughnessFactor = mix(roughnessFactor, 0.58, kuiTearRim * 0.60);
                       roughnessFactor = mix(roughnessFactor, 0.92, kuiUpperLash * 0.78);
                     }`,
                  )
                  .replace(
                    '#include <normal_fragment_maps>',
                    `#include <normal_fragment_maps>
                     if (kuiLidCover > 0.02 && kuiRimFade > 0.01) {
                       float domeNx = -kuiEyeNorm.x * 0.12;
                       float domeNy = -kuiEyeNorm.y * 0.18;
                       float creaseDir = sign(kuiEyeNorm.y - kuiCreaseY);
                       domeNy -= creaseDir * kuiCreaseBand * 0.22;
                       domeNy -= kuiTearRim * 0.14;
                       normal = normalize(normal + (vKuiViewRight * domeNx + vKuiViewUp * domeNy) * (kuiLidCover * kuiRimFade));
                     }`,
                  );
            };
          }
        }
      });

      avatarRig.add(model);
      avatarLoaded = true;
      avatarReveal = 1;
      updateScene(0.016, elapsedSec);
      renderer.render(scene, camera);
      container.dataset.avatarLoaded = '1';
      onAvatarLoadState?.({ loaded: true, progress: 1 });
    },
    (xhr) => {
      if (disposed) return;
      if (xhr.lengthComputable && xhr.total > 0) {
        onAvatarLoadState?.({ loaded: false, progress: Math.min(0.99, xhr.loaded / xhr.total) });
      }
    },
    (err) => {
      console.error('Error loading /models/avatar.glb:', err);
      onAvatarLoadState?.({ loaded: true, progress: 1 });
    },
  );

  // =========================================================================
  // APPLE NEXT-GEN MINIMALIST CURVILINEAR LIQUID-SILK RIBBON SOUNDWAVES
  // (Zero bars, zero dots, zero mechanical brackets — pure fluid curves)
  // =========================================================================
  const ribbonGeo = new THREE.PlaneGeometry(WAVE_SPAN, 1, RIBBON_SEGMENTS_X, RIBBON_SEGMENTS_Y);
  const glowPlaneGeo = new THREE.PlaneGeometry(WAVE_SPAN + 0.65, 1.05);
  disposables.push(ribbonGeo, glowPlaneGeo);

  function createLateralWaveRig(
    side: -1 | 1,
    basePhase: number,
    coreCol: THREE.Color,
    midCol: THREE.Color,
    edgeCol: THREE.Color,
    peakCol: THREE.Color,
    glowTex: THREE.CanvasTexture,
  ): LateralWaveRig {
    const group = new THREE.Group();
    scene.add(group);

    const ribbonMaterials: THREE.ShaderMaterial[] = [];

    for (let r = 0; r < RIBBON_SPECS.length; r++) {
      const spec = RIBBON_SPECS[r];
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uEnergy: { value: 0 },
          uPhase: { value: basePhase + spec.phaseOffset },
          uSide: { value: side },
          uSpan: { value: WAVE_SPAN },
          uFreqMul: { value: spec.freqMul },
          uSpeed: { value: 1.55 * spec.speedScale },
          uAmpScale: { value: spec.ampScale },
          uThickness: { value: spec.thickness },
          uOpacity: { value: spec.opacity },
          uColorCore: { value: coreCol },
          uColorMid: { value: midCol },
          uColorEdge: { value: edgeCol },
          uColorPeak: { value: peakCol },
        },
        vertexShader: RIBBON_VERTEX_SHADER,
        fragmentShader: RIBBON_FRAGMENT_SHADER,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
      });

      const ribbonMesh = new THREE.Mesh(ribbonGeo, mat);
      ribbonMesh.position.set(0, WAVE_CENTER_Y, WAVE_CENTER_Z + spec.zOffset);
      ribbonMesh.renderOrder = 10 + r;
      ribbonMesh.frustumCulled = false;
      group.add(ribbonMesh);

      ribbonMaterials.push(mat);
      disposables.push(mat);
    }

    // Whisper-soft ambient aura behind the curvilinear glass ribbons
    const glowMat = new THREE.MeshBasicMaterial({
      map: glowTex,
      transparent: true,
      opacity: 0.14,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const glowPlane = new THREE.Mesh(glowPlaneGeo, glowMat);
    glowPlane.position.set(0, WAVE_CENTER_Y, WAVE_CENTER_Z - 0.14);
    group.add(glowPlane);
    disposables.push(glowMat);

    const accentLight = new THREE.PointLight(midCol.getHex(), 0.28, 3.8, 2);
    accentLight.position.set(0, WAVE_CENTER_Y, 0.72);
    group.add(accentLight);

    return {
      group,
      ribbonMaterials,
      glowMat,
      accentLight,
      wavePhaseTime: 0,
    };
  }

  const esRig = createLateralWaveRig(
    -1,
    0.0,
    _esCoreColor,
    _esMidColor,
    _esEdgeColor,
    _esPeakColor,
    esGlowTex,
  );
  const enRig = createLateralWaveRig(
    1,
    1.75,
    _enCoreColor,
    _enMidColor,
    _enEdgeColor,
    _enPeakColor,
    enGlowTex,
  );

  // Position curvilinear waves cleanly toward the outer left/right screen edges
  const updateCameraFraming = (w: number, h: number) => {
    const aspect = w / Math.max(h, 1);
    camera.aspect = aspect;

    const baseZ =
      aspect < 1.35
        ? Math.min(6.0, 5.0 + (1.35 - aspect) * 1.45)
        : aspect >= 1.85
          ? 5.35
          : 5.05;
    // Preserve current azimuth/polar offsets while updating base distance smoothly on resize
    const currentDist = camera.position.distanceTo(controls.target);
    if (Math.abs(currentDist - baseZ) > 0.05 && currentDist > 0.1) {
      camera.position
        .sub(controls.target)
        .normalize()
        .multiplyScalar(baseZ)
        .add(controls.target);
    }
    camera.updateProjectionMatrix();

    // Compute exact visible horizontal span at WAVE_CENTER_Z so waves sit closer to screen edges
    const halfFovRad = THREE.MathUtils.degToRad(camera.fov * 0.5);
    const distToWavePlane = Math.max(2.0, baseZ - WAVE_CENTER_Z);
    const visibleHalfW = Math.tan(halfFovRad) * distToWavePlane * aspect;

    // Compact slightly only on narrow portrait viewports so waves never overlap Kui or clip off-screen
    const waveScaleX = aspect < 1.15 ? Math.max(0.54, aspect * 0.74) : 1.0;
    const actualHalfSpan = (WAVE_SPAN * waveScaleX) * 0.5;
    const outerEdgeMargin = aspect >= 1.5 ? 0.34 : 0.16;
    const minSafeCenterX = 0.88 + actualHalfSpan;
    const desiredEdgeCenterX = Math.max(
      minSafeCenterX,
      visibleHalfW - outerEdgeMargin - actualHalfSpan,
    );

    esRig.group.scale.set(waveScaleX, 1, 1);
    enRig.group.scale.set(waveScaleX, 1, 1);
    esRig.group.position.x = -desiredEdgeCenterX;
    enRig.group.position.x = desiredEdgeCenterX;
  };
  updateCameraFraming(width, height);

  if (!isSoftwareGl) {
    renderer.compile(scene, camera);
  }

  const state: StageVisualState = {
    activeLang: null,
    speakingLang: null,
    inputEnergy: 0,
    outputEnergy: 0,
    isActiveSession: false,
    isTranslatorSpeaking: false,
  };

  let dampedEsEnergy = 0;
  let dampedEnEnergy = 0;
  let dampedVoiceEnergy = 0;
  let orbitAngle = 0;

  const searchParams = new URLSearchParams(window.location.search);
  const blinkParam = searchParams.get('blink');
  const blinkOverride =
    blinkParam === 'closed' ? 1.0 : blinkParam === 'half' ? 0.56 : null;
  const mouthParam = searchParams.get('mouth');
  const mouthPresetOverride: MouthPresetOverride =
    mouthParam === 'open' || mouthParam === 'smile' || mouthParam === 'oh' || mouthParam === 'closed'
      ? mouthParam
      : null;

  const blinkState = createBlinkState(1.2, 20261211);
  const facialExprState = createFacialExpressionState();
  const mouthState = createMouthState();
  let prevTranslatorSpeaking = false;
  let prevActiveLang: SpokenLanguage | null = null;
  let prevActiveSession = false;

  let lastTimeMs = performance.now();
  let elapsedSec = 0;
  let frameId = 0;
  let disposed = false;

  function updateLateralWaveRig(
    rig: LateralWaveRig,
    dt: number,
    energy: number,
  ) {
    // Fluidly accelerate wave drift speed during active speech without jumping phase
    const flowRate = 0.85 + energy * 3.1;
    rig.wavePhaseTime += dt * flowRate;

    for (let r = 0; r < rig.ribbonMaterials.length; r++) {
      const mat = rig.ribbonMaterials[r];
      mat.uniforms.uTime.value = rig.wavePhaseTime;
      mat.uniforms.uEnergy.value = energy;
    }

    rig.glowMat.opacity = 0.09 + energy * 0.38;
    rig.accentLight.intensity = 0.22 + energy * 1.35;
  }

  function updateScene(dt: number, elapsed: number) {
    if (controls.enableDamping) {
      controls.update();
    }

    const { esTargetEnergy, enTargetEnergy } = computeChannelWaveTargets({
      isActiveSession: state.isActiveSession,
      isTranslatorSpeaking: state.isTranslatorSpeaking,
      activeLang: state.activeLang,
      speakingLang: state.speakingLang,
      inputEnergy: state.inputEnergy,
      outputEnergy: state.outputEnergy,
    });

    dampedEsEnergy = smoothDamp(dampedEsEnergy, esTargetEnergy, 14, dt);
    dampedEnEnergy = smoothDamp(dampedEnEnergy, enTargetEnergy, 14, dt);

    updateLateralWaveRig(esRig, dt, dampedEsEnergy);
    updateLateralWaveRig(enRig, dt, dampedEnEnergy);

    // Central GLB Character Kinematics
    const voiceTarget = state.isTranslatorSpeaking
      ? Math.max(0.2, Math.min(1, state.outputEnergy * 1.3))
      : 0;
    dampedVoiceEnergy = smoothDamp(dampedVoiceEnergy, voiceTarget, 18, dt);

    if (avatarLoaded) {
      avatarReveal = smoothDamp(avatarReveal, 1, 9, dt);
    }

    if (
      state.isTranslatorSpeaking !== prevTranslatorSpeaking ||
      state.isActiveSession !== prevActiveSession ||
      (state.activeLang && state.activeLang !== prevActiveLang)
    ) {
      triggerBlink(blinkState, state.isTranslatorSpeaking);
      prevTranslatorSpeaking = state.isTranslatorSpeaking;
      prevActiveSession = state.isActiveSession;
      prevActiveLang = state.activeLang;
    }

    stepFacialExpression(
      facialExprState,
      {
        isActiveSession: state.isActiveSession,
        isTranslatorSpeaking: state.isTranslatorSpeaking,
        activeLang: state.activeLang,
        speakingLang: state.speakingLang,
        inputEnergy: state.inputEnergy,
        outputEnergy: dampedVoiceEnergy,
        blinkClosure: blinkState.closure,
      },
      dt,
    );

    const warmCheek = Math.max(
      facialExprState.cheekSquint,
      state.isTranslatorSpeaking
        ? Math.min(1, 0.25 + dampedVoiceEnergy * 0.75)
        : state.isActiveSession
          ? 0.16
          : 0.08,
    );
    cheekSquintUniform.value = warmCheek;

    browPoseUniformL.value.set(
      facialExprState.leftBrow.innerY,
      facialExprState.leftBrow.archY,
      facialExprState.leftBrow.outerY,
      facialExprState.leftBrow.inwardX,
    );
    browPoseUniformR.value.set(
      facialExprState.rightBrow.innerY,
      facialExprState.rightBrow.archY,
      facialExprState.rightBrow.outerY,
      facialExprState.rightBrow.inwardX,
    );
    browTensionUniform.value = facialExprState.browTension;

    const mouthOut = stepMouthState(
      mouthState,
      {
        isActiveSession: state.isActiveSession,
        isTranslatorSpeaking: state.isTranslatorSpeaking,
        inputEnergy: state.inputEnergy,
        outputEnergy: dampedVoiceEnergy,
        presetOverride: mouthPresetOverride,
      },
      dt,
    );
    mouthStateUniform.value.set(
      mouthOut.openness,
      mouthOut.smileSpread,
      mouthOut.roundness,
      mouthOut.jawDrop,
    );

    stepBlinkState(blinkState, dt, {
      isActiveSession: state.isActiveSession,
      isTranslatorSpeaking: state.isTranslatorSpeaking,
      inputEnergy: state.inputEnergy,
      outputEnergy: state.outputEnergy,
      cheekSquint: warmCheek,
    });
    const blinkOut = getBlinkOutputs(blinkState);
    const activeBlinkL = blinkOverride ?? blinkOut.leftClosure;
    const activeBlinkR = blinkOverride ?? blinkOut.rightClosure;

    blinkUniformL.value = activeBlinkL;
    blinkUniformR.value = activeBlinkR;
    squintUniformL.value = blinkOut.leftSquint;
    squintUniformR.value = blinkOut.rightSquint;

    const bobPhase = elapsed * (state.isTranslatorSpeaking ? 5.2 : 2.3);
    const bobLift = (0.5 + 0.5 * Math.sin(bobPhase)) * (state.isTranslatorSpeaking ? 0.042 : 0.024);
    avatarRig.position.y = 0.3 + bobLift;

    const breathWave = Math.sin(elapsed * 2.3);
    const speakCadence = Math.sin(elapsed * 10.5) * dampedVoiceEnergy;
    const stretchY = 1 + breathWave * 0.018 + speakCadence * 0.032;
    const squashXZ = 1 / Math.sqrt(stretchY);

    avatarRig.scale.set(
      avatarReveal * squashXZ,
      avatarReveal * stretchY,
      avatarReveal * squashXZ,
    );

    const idleYaw =
      Math.sin(elapsed * 0.95) * 0.095 + Math.sin(elapsed * 0.43) * 0.045;
    const targetYaw =
      state.activeLang === 'es'
        ? -0.16 + Math.sin(elapsed * 2.4) * 0.03
        : state.activeLang === 'en'
          ? 0.16 + Math.sin(elapsed * 2.4) * 0.03
          : idleYaw;
    const blinkHeadDip = (blinkOverride ?? blinkOut.closure) * 0.010;
    const targetPitch =
      (state.isTranslatorSpeaking
        ? Math.sin(elapsed * 6.8) * (0.028 + dampedVoiceEnergy * 0.032)
        : Math.sin(elapsed * 2.3) * 0.028) +
      blinkHeadDip;
    const targetRoll =
      (state.isTranslatorSpeaking
        ? Math.sin(elapsed * 3.4) * 0.038
        : Math.sin(elapsed * 1.45 + 0.5) * 0.040) +
      facialExprState.headRollNuance * 0.35;

    avatarRig.rotation.y = smoothDamp(avatarRig.rotation.y, targetYaw, 5.0, dt);
    avatarRig.rotation.x = smoothDamp(avatarRig.rotation.x, targetPitch, 6.0, dt);
    avatarRig.rotation.z = smoothDamp(avatarRig.rotation.z, targetRoll, 4.8, dt);

    if (state.isTranslatorSpeaking && state.speakingLang === 'es') {
      vocalHaloMat.color.lerp(_esMidColor, 0.16);
      vocalHaloMat.emissive.lerp(_esMidColor, 0.16);
    } else if (state.isTranslatorSpeaking && state.speakingLang === 'en') {
      vocalHaloMat.color.lerp(_enMidColor, 0.16);
      vocalHaloMat.emissive.lerp(_enMidColor, 0.16);
    } else {
      vocalHaloMat.color.lerp(_enMidColor, 0.08);
      vocalHaloMat.emissive.lerp(_enMidColor, 0.08);
    }
    vocalHaloMat.emissiveIntensity =
      0.3 + dampedVoiceEnergy * 2.2 + (state.isActiveSession ? 0.25 : 0);

    orbitAngle += dt * (state.isActiveSession ? 0.65 : 0.22);
    orbitRing.rotation.y = orbitAngle;
  }

  function afterDraw(cb: () => void) {
    const gl = renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (disposed) return;
      const status = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (status === gl.UNSIGNALED) {
        frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        frameId = window.setTimeout(cb, 80);
      }
    };
    frameId = window.setTimeout(poll, 5);
  }

  function tick() {
    if (disposed) return;
    const now = performance.now();
    const dt = Math.min((now - lastTimeMs) / 1000, 0.05);
    lastTimeMs = now;
    elapsedSec += dt;

    updateScene(dt, elapsedSec);
    renderer.render(scene, camera);

    if (isSoftwareGl) {
      afterDraw(tick);
    } else {
      frameId = requestAnimationFrame(tick);
    }
  }

  tick();

  const handleResize = () => {
    if (disposed) return;
    const w = Math.max(container.clientWidth, 1);
    const h = Math.max(container.clientHeight, 1);
    updateCameraFraming(w, h);
    renderer.setSize(w, h);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
  };
  window.addEventListener('resize', handleResize);

  return {
    setVisualState(next: Partial<StageVisualState>) {
      Object.assign(state, next);
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      controls.dispose();
      window.removeEventListener('resize', handleResize);
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);
      for (const item of disposables) {
        item.dispose();
      }
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    },
  };
}
