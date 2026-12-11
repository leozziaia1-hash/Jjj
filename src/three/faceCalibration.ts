import * as THREE from 'three';

export interface UvJacobian {
  dudx: number;
  dvdx: number;
  dudy: number;
  dvdy: number;
}

export interface BrowBounds {
  centerX: number;
  centerY: number;
  halfWidth: number;
  halfHeight: number;
  ceilY: number;
  /** Medial-upward tilt slope (dy per unit nasalX in [-1..1]). */
  tiltY: number;
}

export interface EyeSocketBounds {
  centerX: number;
  centerY: number;
  rx: number;
  ry: number;
}

export interface MouthBounds {
  centerX: number;
  centerY: number;
  halfWidth: number;
  halfHeight: number;
  cornerLift: number;
}

export interface FaceCalibrationData {
  hasFaceGeometry: boolean;
  jacobianL: UvJacobian;
  jacobianR: UvJacobian;
  browL: BrowBounds;
  browR: BrowBounds;
  eyeL: EyeSocketBounds;
  eyeR: EyeSocketBounds;
  mouth: MouthBounds;
  skinColorL: THREE.Vector3;
  skinColorR: THREE.Vector3;
  foreheadSkinL: THREE.Vector3;
  foreheadSkinR: THREE.Vector3;
  browColorL: THREE.Vector3;
  browColorR: THREE.Vector3;
  cheekColorL: THREE.Vector3;
  cheekColorR: THREE.Vector3;
  mouthLipColor: THREE.Vector3;
  mouthSkinTop: THREE.Vector3;
  mouthSkinBottom: THREE.Vector3;
}

const DEFAULT_JACOBIAN: UvJacobian = {
  dudx: 0.6,
  dvdx: 0.0,
  dudy: 0.0,
  dvdy: -0.6,
};

const DEFAULT_EYE_L: EyeSocketBounds = {
  centerX: -0.142,
  centerY: 0.657,
  rx: 0.058,
  ry: 0.058,
};

const DEFAULT_EYE_R: EyeSocketBounds = {
  centerX: 0.095,
  centerY: 0.657,
  rx: 0.058,
  ry: 0.058,
};

const DEFAULT_BROW_L: BrowBounds = {
  centerX: -0.160,
  centerY: 0.761,
  halfWidth: 0.034,
  halfHeight: 0.010,
  ceilY: 0.796,
  tiltY: 0.0025,
};

const DEFAULT_BROW_R: BrowBounds = {
  centerX: 0.106,
  centerY: 0.761,
  halfWidth: 0.034,
  halfHeight: 0.010,
  ceilY: 0.794,
  tiltY: 0.0025,
};

const DEFAULT_MOUTH: MouthBounds = {
  centerX: -0.025,
  centerY: 0.558,
  halfWidth: 0.062,
  halfHeight: 0.010,
  cornerLift: 0.017,
};

const DEFAULT_SKIN_LINEAR = new THREE.Vector3(0.818, 0.620, 0.406);
const DEFAULT_MOUTH_SKIN_TOP = new THREE.Vector3(0.947, 0.723, 0.468);
const DEFAULT_MOUTH_SKIN_BOT = new THREE.Vector3(0.847, 0.629, 0.391);
const DEFAULT_MOUTH_LIP = new THREE.Vector3(0.112, 0.036, 0.018);
const DEFAULT_BROW_LINEAR = new THREE.Vector3(0.220, 0.125, 0.080);
const DEFAULT_CHEEK_LINEAR = new THREE.Vector3(0.852, 0.558, 0.388);

export function srgbChannelToLinear(c: number): number {
  const s = Math.max(0, Math.min(1, c));
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

/**
 * Computes exact local UV derivatives (dUV/dModelX, dUV/dModelY) for a single
 * triangle projected onto the front face XY plane.
 */
export function computeTriangleUvJacobian(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  u0: number,
  v0: number,
  u1: number,
  v1: number,
  u2: number,
  v2: number,
): (UvJacobian & { area: number }) | null {
  const dx1 = x1 - x0;
  const dy1 = y1 - y0;
  const dx2 = x2 - x0;
  const dy2 = y2 - y0;

  const det = dx1 * dy2 - dx2 * dy1;
  if (Math.abs(det) < 1e-8) return null;

  const du1 = u1 - u0;
  const dv1 = v1 - v0;
  const du2 = u2 - u0;
  const dv2 = v2 - v0;

  // Guard against UV seam triangles that jump across the atlas
  if (
    Math.abs(du1) > 0.25 ||
    Math.abs(dv1) > 0.25 ||
    Math.abs(du2) > 0.25 ||
    Math.abs(dv2) > 0.25
  ) {
    return null;
  }

  return {
    dudx: (du1 * dy2 - du2 * dy1) / det,
    dudy: (-du1 * dx2 + du2 * dx1) / det,
    dvdx: (dv1 * dy2 - dv2 * dy1) / det,
    dvdy: (-dv1 * dx2 + dv2 * dx1) / det,
    area: Math.abs(det) * 0.5,
  };
}

interface FaceTri {
  x0: number;
  y0: number;
  z0: number;
  x1: number;
  y1: number;
  z1: number;
  x2: number;
  y2: number;
  z2: number;
  u0: number;
  v0: number;
  u1: number;
  v1: number;
  u2: number;
  v2: number;
}

function sampleTriUvAtPoint(
  tri: FaceTri,
  px: number,
  py: number,
): { u: number; v: number; z: number } | null {
  const v0x = tri.x2 - tri.x0;
  const v0y = tri.y2 - tri.y0;
  const v1x = tri.x1 - tri.x0;
  const v1y = tri.y1 - tri.y0;
  const v2x = px - tri.x0;
  const v2y = py - tri.y0;

  const dot00 = v0x * v0x + v0y * v0y;
  const dot01 = v0x * v1x + v0y * v1y;
  const dot02 = v0x * v2x + v0y * v2y;
  const dot11 = v1x * v1x + v1y * v1y;
  const dot12 = v1x * v2x + v1y * v2y;

  const denom = dot00 * dot11 - dot01 * dot01;
  if (Math.abs(denom) < 1e-10) return null;

  const invDenom = 1 / denom;
  const b2 = (dot11 * dot02 - dot01 * dot12) * invDenom;
  const b1 = (dot00 * dot12 - dot01 * dot02) * invDenom;
  const b0 = 1 - b1 - b2;

  if (b0 < -0.002 || b1 < -0.002 || b2 < -0.002) return null;

  return {
    u: b0 * tri.u0 + b1 * tri.u1 + b2 * tri.u2,
    v: b0 * tri.v0 + b1 * tri.v1 + b2 * tri.v2,
    z: b0 * tri.z0 + b1 * tri.z1 + b2 * tri.z2,
  };
}

function readTexturePixels(
  map: THREE.Texture | null | undefined,
): { data: Uint8ClampedArray; width: number; height: number; flipY: boolean } | null {
  if (!map || !map.image) return null;
  try {
    const img = map.image as { width?: number; height?: number };
    const width = Number(img.width ?? 0);
    const height = Number(img.height ?? 0);
    if (width <= 0 || height <= 0) return null;

    const maxDim = 1024;
    const scale = Math.min(1, maxDim / Math.max(width, height));
    const cw = Math.max(1, Math.round(width * scale));
    const ch = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    ctx.drawImage(map.image as CanvasImageSource, 0, 0, cw, ch);
    const imgData = ctx.getImageData(0, 0, cw, ch);
    return { data: imgData.data, width: cw, height: ch, flipY: map.flipY };
  } catch {
    return null;
  }
}

function sampleLinearRgb(
  tex: { data: Uint8ClampedArray; width: number; height: number; flipY: boolean },
  u: number,
  v: number,
): [number, number, number] {
  const wu = ((u % 1) + 1) % 1;
  const wv = ((v % 1) + 1) % 1;
  const pyNorm = tex.flipY ? 1 - wv : wv;
  const px = Math.min(tex.width - 1, Math.max(0, Math.round(wu * (tex.width - 1))));
  const py = Math.min(tex.height - 1, Math.max(0, Math.round(pyNorm * (tex.height - 1))));
  const idx = (py * tex.width + px) * 4;
  return [
    srgbChannelToLinear(tex.data[idx] / 255),
    srgbChannelToLinear(tex.data[idx + 1] / 255),
    srgbChannelToLinear(tex.data[idx + 2] / 255),
  ];
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/**
 * Inspects a GLB mesh and its diffuse texture at load time to extract:
 * 1. Exact area-weighted UV Jacobians around left & right eyebrows
 * 2. Exact painted eye socket centers & radii (so lash lines never extend past the eye)
 * 3. Exact eyebrow centroids, bounds, and curved hood ceiling clearance
 * 4. Exact linear-sRGB orbital-rim skin & lower-cheek blush tones
 */
export function calibrateFaceFromMesh(
  mesh: THREE.Mesh,
  map?: THREE.Texture | null,
): FaceCalibrationData {
  const fallback: FaceCalibrationData = {
    hasFaceGeometry: false,
    jacobianL: { ...DEFAULT_JACOBIAN },
    jacobianR: { ...DEFAULT_JACOBIAN },
    browL: { ...DEFAULT_BROW_L },
    browR: { ...DEFAULT_BROW_R },
    eyeL: { ...DEFAULT_EYE_L },
    eyeR: { ...DEFAULT_EYE_R },
    mouth: { ...DEFAULT_MOUTH },
    skinColorL: DEFAULT_SKIN_LINEAR.clone(),
    skinColorR: DEFAULT_SKIN_LINEAR.clone(),
    foreheadSkinL: DEFAULT_SKIN_LINEAR.clone(),
    foreheadSkinR: DEFAULT_SKIN_LINEAR.clone(),
    browColorL: DEFAULT_BROW_LINEAR.clone(),
    browColorR: DEFAULT_BROW_LINEAR.clone(),
    cheekColorL: DEFAULT_CHEEK_LINEAR.clone(),
    cheekColorR: DEFAULT_CHEEK_LINEAR.clone(),
    mouthLipColor: DEFAULT_MOUTH_LIP.clone(),
    mouthSkinTop: DEFAULT_MOUTH_SKIN_TOP.clone(),
    mouthSkinBottom: DEFAULT_MOUTH_SKIN_BOT.clone(),
  };

  const geo = mesh.geometry;
  const posAttr = geo?.getAttribute('position');
  const normAttr = geo?.getAttribute('normal');
  const uvAttr = geo?.getAttribute('uv');
  if (!posAttr || !normAttr || !uvAttr) return fallback;

  const indexAttr = geo.getIndex();
  const triCount = indexAttr ? Math.floor(indexAttr.count / 3) : Math.floor(posAttr.count / 3);

  const faceTris: FaceTri[] = [];
  const sumL = { dudx: 0, dvdx: 0, dudy: 0, dvdy: 0, area: 0 };
  const sumR = { dudx: 0, dvdx: 0, dudy: 0, dvdy: 0, area: 0 };

  for (let t = 0; t < triCount; t++) {
    const i0 = indexAttr ? indexAttr.getX(t * 3) : t * 3;
    const i1 = indexAttr ? indexAttr.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = indexAttr ? indexAttr.getX(t * 3 + 2) : t * 3 + 2;

    const z0 = posAttr.getZ(i0);
    const z1 = posAttr.getZ(i1);
    const z2 = posAttr.getZ(i2);
    if (z0 < 0.16 && z1 < 0.16 && z2 < 0.16) continue;

    const nz = (normAttr.getZ(i0) + normAttr.getZ(i1) + normAttr.getZ(i2)) / 3;
    if (nz < 0.28) continue;

    const x0 = posAttr.getX(i0);
    const y0 = posAttr.getY(i0);
    const x1 = posAttr.getX(i1);
    const y1 = posAttr.getY(i1);
    const x2 = posAttr.getX(i2);
    const y2 = posAttr.getY(i2);

    const cx = (x0 + x1 + x2) / 3;
    const cy = (y0 + y1 + y2) / 3;

    if (cx < -0.26 || cx > 0.22 || cy < 0.53 || cy > 0.88) continue;

    const u0 = uvAttr.getX(i0);
    const v0 = uvAttr.getY(i0);
    const u1 = uvAttr.getX(i1);
    const v1 = uvAttr.getY(i1);
    const u2 = uvAttr.getX(i2);
    const v2 = uvAttr.getY(i2);

    faceTris.push({
      x0, y0, z0, x1, y1, z1, x2, y2, z2,
      u0, v0, u1, v1, u2, v2,
    });

    if (cy >= 0.720 && cy <= 0.840) {
      const jac = computeTriangleUvJacobian(
        x0, y0, x1, y1, x2, y2,
        u0, v0, u1, v1, u2, v2,
      );
      if (jac) {
        if (cx >= -0.22 && cx <= -0.055) {
          sumL.dudx += jac.dudx * jac.area;
          sumL.dvdx += jac.dvdx * jac.area;
          sumL.dudy += jac.dudy * jac.area;
          sumL.dvdy += jac.dvdy * jac.area;
          sumL.area += jac.area;
        } else if (cx >= 0.015 && cx <= 0.185) {
          sumR.dudx += jac.dudx * jac.area;
          sumR.dvdx += jac.dvdx * jac.area;
          sumR.dudy += jac.dudy * jac.area;
          sumR.dvdy += jac.dvdy * jac.area;
          sumR.area += jac.area;
        }
      }
    }
  }

  if (faceTris.length === 0) return fallback;
  fallback.hasFaceGeometry = true;

  if (sumL.area > 1e-8) {
    fallback.jacobianL = {
      dudx: sumL.dudx / sumL.area,
      dvdx: sumL.dvdx / sumL.area,
      dudy: sumL.dudy / sumL.area,
      dvdy: sumL.dvdy / sumL.area,
    };
  }
  if (sumR.area > 1e-8) {
    fallback.jacobianR = {
      dudx: sumR.dudx / sumR.area,
      dvdx: sumR.dvdx / sumR.area,
      dudy: sumR.dudy / sumR.area,
      dvdy: sumR.dvdy / sumR.area,
    };
  }

  const tex = readTexturePixels(map);
  if (!tex) return fallback;

  const sampleAtXY = (px: number, py: number): [number, number, number] | null => {
    let bestHit: { u: number; v: number; z: number } | null = null;
    for (let k = 0; k < faceTris.length; k++) {
      const hit = sampleTriUvAtPoint(faceTris[k], px, py);
      if (hit && (!bestHit || hit.z > bestHit.z)) {
        bestHit = hit;
      }
    }
    return bestHit ? sampleLinearRgb(tex, bestHit.u, bestHit.v) : null;
  };

  const analyzeEyeSide = (
    approxEyeCx: number,
    eyeSide: 1 | -1,
    defaultEye: EyeSocketBounds,
    outEye: EyeSocketBounds,
    defaultBrow: BrowBounds,
    outBrow: BrowBounds,
    outSkin: THREE.Vector3,
    outForeheadSkin: THREE.Vector3,
    outBrowColor: THREE.Vector3,
    outCheek: THREE.Vector3,
  ) => {
    // 1. Sample orbital-rim skin immediately around the eye socket (left/right/top margins)
    //    to guarantee an invisible, zero-seam match for eyelid skin
    const skinRingSamples: [number, number, number][] = [];
    const ringOffsets: [number, number][] = [
      [-0.072, 0.012],
      [-0.074, -0.006],
      [0.072, 0.012],
      [0.074, -0.006],
      [-0.036, 0.068],
      [0.0, 0.070],
      [0.036, 0.068],
    ];
    for (const [ox, oy] of ringOffsets) {
      const rgb = sampleAtXY(approxEyeCx + ox, 0.657 + oy);
      if (rgb) {
        const luma = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
        // Exclude blue hood (blue > red) or dark eye pixels
        if (rgb[0] > rgb[2] * 1.15 && luma > 0.35) {
          skinRingSamples.push(rgb);
        }
      }
    }
    if (skinRingSamples.length >= 3) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      for (const [r, g, b] of skinRingSamples) {
        sr += r;
        sg += g;
        sb += b;
      }
      outSkin.set(
        sr / skinRingSamples.length,
        sg / skinRingSamples.length,
        sb / skinRingSamples.length,
      );
    }

    const skinR = outSkin.x;
    const skinG = outSkin.y;
    const skinB = outSkin.z;
    const skinLuma = 0.2126 * skinR + 0.7152 * skinG + 0.0722 * skinB;

    // 2. Scan the eye grid to locate exact painted eye center and radii (iris + sclera)
    const eyeCols = 28;
    const eyeRows = 24;
    const exMin = approxEyeCx - 0.076;
    const exMax = approxEyeCx + 0.076;
    const eyMin = 0.588;
    const eyMax = 0.724;
    let eMinX = Infinity;
    let eMaxX = -Infinity;
    let eMinY = Infinity;
    let eMaxY = -Infinity;
    let eyePixelCount = 0;

    for (let r = 0; r < eyeRows; r++) {
      const py = eyMin + (r / (eyeRows - 1)) * (eyMax - eyMin);
      for (let c = 0; c < eyeCols; c++) {
        const px = exMin + (c / (eyeCols - 1)) * (exMax - exMin);
        const rgb = sampleAtXY(px, py);
        if (!rgb) continue;
        const luma = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
        const colorDist = Math.hypot(rgb[0] - skinR, rgb[1] - skinG, rgb[2] - skinB);
        // Either dark iris/outline OR bright neutral sclera
        const isDarkEye = luma < skinLuma * 0.68;
        const isWhiteSclera = rgb[2] > skinB + 0.14 && colorDist > 0.14 && rgb[0] >= rgb[2] * 0.85;
        if (isDarkEye || isWhiteSclera) {
          eyePixelCount++;
          if (px < eMinX) eMinX = px;
          if (px > eMaxX) eMaxX = px;
          if (py < eMinY) eMinY = py;
          if (py > eMaxY) eMaxY = py;
        }
      }
    }

    if (eyePixelCount >= 12) {
      outEye.centerX = clamp((eMinX + eMaxX) * 0.5, approxEyeCx - 0.015, approxEyeCx + 0.015);
      outEye.centerY = clamp((eMinY + eMaxY) * 0.5, 0.642, 0.672);
      outEye.rx = clamp((eMaxX - eMinX) * 0.52, 0.048, 0.064);
      outEye.ry = clamp((eMaxY - eMinY) * 0.52, 0.048, 0.064);
    } else {
      Object.assign(outEye, defaultEye);
    }

    // 3. Scan directly above the eye/brow center for hood border, rest eyebrow pigment, and forehead skin
    const eyeTopY = outEye.centerY + outEye.ry;
    const hoodScanMinY = 0.784;
    const hoodScanMaxY = 0.855;
    const hxMin = outEye.centerX - 0.036;
    const hxMax = outEye.centerX + 0.036;
    let hoodMinY = 0.825;

    for (let r = 0; r < 18; r++) {
      const py = hoodScanMinY + (r / 17) * (hoodScanMaxY - hoodScanMinY);
      for (let c = 0; c < 13; c++) {
        const px = hxMin + (c / 12) * (hxMax - hxMin);
        const rgb = sampleAtXY(px, py);
        if (!rgb) continue;
        // Detect cool blue hood fabric / cool hood shadow border above the forehead
        if (rgb[2] > rgb[0] * 1.05) {
          if (py < hoodMinY) hoodMinY = py;
        }
      }
    }

    outBrow.ceilY = clamp(hoodMinY - 0.005, 0.798, 0.836);

    const bxMin = outEye.centerX - 0.064;
    const bxMax = outEye.centerX + 0.064;
    const browYMin = Math.max(0.738, eyeTopY + 0.018);
    const browYMax = Math.min(0.786, hoodMinY - 0.010);
    const bCols = 30;
    const bRows = 24;

    const browPts: {
      x: number;
      y: number;
      weight: number;
      luma: number;
      rgb: [number, number, number];
    }[] = [];

    if (browYMax > browYMin + 0.010) {
      for (let r = 0; r < bRows; r++) {
        const py = browYMin + (r / (bRows - 1)) * (browYMax - browYMin);
        for (let c = 0; c < bCols; c++) {
          const px = bxMin + (c / (bCols - 1)) * (bxMax - bxMin);
          const rgb = sampleAtXY(px, py);
          if (!rgb) continue;
          const luma = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];

          // Detect warm dark brown eyebrow stroke strictly below hood shadow
          if (luma < skinLuma * 0.65 && rgb[0] > rgb[2] * 1.12) {
            browPts.push({
              x: px,
              y: py,
              weight: Math.max(0.05, skinLuma - luma),
              luma,
              rgb,
            });
          }
        }
      }
    }

    if (browPts.length >= 6) {
      let wSum = 0;
      let wx = 0;
      let wy = 0;
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;

      for (const p of browPts) {
        wSum += p.weight;
        wx += p.x * p.weight;
        wy += p.y * p.weight;
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }

      if (wSum > 0) {
        const cx = wx / wSum;
        const cy = wy / wSum;
        outBrow.centerX = clamp(cx, outEye.centerX - 0.032, outEye.centerX + 0.032);
        outBrow.centerY = clamp(cy, browYMin + 0.008, browYMax - 0.006);
        outBrow.halfWidth = clamp((maxX - minX) * 0.50 + 0.003, 0.031, 0.039);
        outBrow.halfHeight = clamp((maxY - minY) * 0.52 + 0.002, 0.0105, 0.0145);

        let covXY = 0;
        let varX = 0;
        for (const p of browPts) {
          const dx = p.x - cx;
          const dy = p.y - cy;
          covXY += p.weight * dx * dy;
          varX += p.weight * dx * dx;
        }
        const slopeX = varX > 1e-8 ? covXY / varX : 0;
        outBrow.tiltY = clamp(slopeX * eyeSide * outBrow.halfWidth, -0.004, 0.005);

        // Extract rich warm espresso brow pigment from the darkest core samples
        const sorted = [...browPts].sort((a, b) => a.luma - b.luma);
        const coreCount = Math.max(2, Math.ceil(sorted.length * 0.22));
        let br = 0;
        let bg = 0;
        let bb = 0;
        for (let i = 0; i < coreCount; i++) {
          br += sorted[i].rgb[0];
          bg += sorted[i].rgb[1];
          bb += sorted[i].rgb[2];
        }
        outBrowColor.set(br / coreCount, bg / coreCount, bb / coreCount);
      } else {
        Object.assign(outBrow, defaultBrow);
      }
    } else {
      Object.assign(outBrow, defaultBrow);
    }

    // Sample pure forehead skin immediately around the calibrated rest brow
    const fhSamples: [number, number, number][] = [];
    const fhOffsets: [number, number][] = [
      [-0.028, -0.022],
      [0.0, -0.022],
      [0.028, -0.022],
      [-0.022, 0.020],
      [0.0, 0.020],
      [0.022, 0.020],
      [-0.046, 0.0],
      [0.046, 0.0],
    ];
    for (const [ox, oy] of fhOffsets) {
      const py = outBrow.centerY + oy;
      if (py >= outBrow.ceilY - 0.006) continue;
      const rgb = sampleAtXY(outBrow.centerX + ox, py);
      if (rgb) {
        const luma = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
        if (rgb[0] > rgb[2] * 1.15 && luma > skinLuma * 0.86) {
          fhSamples.push(rgb);
        }
      }
    }
    if (fhSamples.length >= 2) {
      let fr = 0;
      let fg = 0;
      let fb = 0;
      for (const [r, g, b] of fhSamples) {
        fr += r;
        fg += g;
        fb += b;
      }
      outForeheadSkin.set(fr / fhSamples.length, fg / fhSamples.length, fb / fhSamples.length);
    } else {
      outForeheadSkin.copy(outSkin);
    }

    // 4. Sample warm lower-orbital / upper-cheek blush right below the eye
    let cr = 0;
    let cg = 0;
    let cb = 0;
    let ccount = 0;
    for (let ry = 0; ry < 4; ry++) {
      const py = 0.562 + (ry / 3) * 0.024;
      for (let rx = 0; rx < 5; rx++) {
        const px = outEye.centerX - 0.030 + (rx / 4) * 0.060;
        const rgb = sampleAtXY(px, py);
        if (rgb && rgb[0] > rgb[2]) {
          cr += rgb[0];
          cg += rgb[1];
          cb += rgb[2];
          ccount++;
        }
      }
    }
    if (ccount >= 4) {
      outCheek.set(cr / ccount, cg / ccount, cb / ccount);
    }
  };

  analyzeEyeSide(
    -0.142,
    1,
    DEFAULT_EYE_L,
    fallback.eyeL,
    DEFAULT_BROW_L,
    fallback.browL,
    fallback.skinColorL,
    fallback.foreheadSkinL,
    fallback.browColorL,
    fallback.cheekColorL,
  );
  analyzeEyeSide(
    0.095,
    -1,
    DEFAULT_EYE_R,
    fallback.eyeR,
    DEFAULT_BROW_R,
    fallback.browR,
    fallback.skinColorR,
    fallback.foreheadSkinR,
    fallback.browColorR,
    fallback.cheekColorR,
  );

  // 5. Calibrate painted smile mouth geometry & top/bottom chin gradient skin colors
  const approxMouthCx = (fallback.eyeL.centerX + fallback.eyeR.centerX) * 0.5;
  const mouthSkinLumaRef =
    0.2126 * fallback.skinColorL.x +
    0.7152 * fallback.skinColorL.y +
    0.0722 * fallback.skinColorL.z;

  const mouthPts: { x: number; y: number; luma: number; rgb: [number, number, number] }[] = [];
  const mxMin = approxMouthCx - 0.076;
  const mxMax = approxMouthCx + 0.076;
  const myMin = 0.532;
  const myMax = 0.598;

  for (let r = 0; r < 24; r++) {
    const py = myMin + (r / 23) * (myMax - myMin);
    for (let c = 0; c < 32; c++) {
      const px = mxMin + (c / 31) * (mxMax - mxMin);
      const rgb = sampleAtXY(px, py);
      if (!rgb) continue;
      const luma = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
      if (luma < mouthSkinLumaRef * 0.52 && rgb[0] >= rgb[2]) {
        mouthPts.push({ x: px, y: py, luma, rgb });
      }
    }
  }

  if (mouthPts.length >= 10) {
    let minX = Infinity;
    let maxX = -Infinity;
    const centerYs: number[] = [];
    const outerYs: number[] = [];

    for (const p of mouthPts) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
    }

    const cx = clamp((minX + maxX) * 0.5, approxMouthCx - 0.012, approxMouthCx + 0.012);
    const hw = clamp((maxX - minX) * 0.5, 0.048, 0.074);

    for (const p of mouthPts) {
      const normAbsX = Math.abs(p.x - cx) / hw;
      if (normAbsX < 0.25) centerYs.push(p.y);
      else if (normAbsX > 0.72) outerYs.push(p.y);
    }

    const midCenterY =
      centerYs.length > 0
        ? centerYs.reduce((a, b) => a + b, 0) / centerYs.length
        : DEFAULT_MOUTH.centerY;
    const midOuterY =
      outerYs.length > 0
        ? outerYs.reduce((a, b) => a + b, 0) / outerYs.length
        : midCenterY + DEFAULT_MOUTH.cornerLift;

    fallback.mouth = {
      centerX: cx,
      centerY: clamp(midCenterY, 0.542, 0.576),
      halfWidth: hw,
      halfHeight: 0.010,
      cornerLift: clamp(midOuterY - midCenterY, 0.010, 0.024),
    };

    const sortedMouth = [...mouthPts].sort((a, b) => a.luma - b.luma);
    const lipCount = Math.max(3, Math.ceil(sortedMouth.length * 0.35));
    let lr = 0;
    let lg = 0;
    let lb = 0;
    for (let i = 0; i < lipCount; i++) {
      lr += sortedMouth[i].rgb[0];
      lg += sortedMouth[i].rgb[1];
      lb += sortedMouth[i].rgb[2];
    }
    fallback.mouthLipColor.set(lr / lipCount, lg / lipCount, lb / lipCount);
  }

  // Sample skin immediately above and below the mouth for seamless vertical chin gradient healing
  const topSamples: [number, number, number][] = [];
  const botSamples: [number, number, number][] = [];
  for (const ox of [-0.036, 0, 0.036]) {
    const topRgb = sampleAtXY(fallback.mouth.centerX + ox, fallback.mouth.centerY + 0.042);
    if (topRgb && topRgb[0] > topRgb[2] * 1.15) topSamples.push(topRgb);
    const botRgb = sampleAtXY(fallback.mouth.centerX + ox, fallback.mouth.centerY - 0.026);
    if (botRgb && botRgb[0] > botRgb[2] * 1.15) botSamples.push(botRgb);
  }
  if (topSamples.length >= 1) {
    let r = 0;
    let g = 0;
    let b = 0;
    for (const s of topSamples) {
      r += s[0];
      g += s[1];
      b += s[2];
    }
    fallback.mouthSkinTop.set(r / topSamples.length, g / topSamples.length, b / topSamples.length);
  } else {
    fallback.mouthSkinTop.copy(fallback.skinColorL);
  }
  if (botSamples.length >= 1) {
    let r = 0;
    let g = 0;
    let b = 0;
    for (const s of botSamples) {
      r += s[0];
      g += s[1];
      b += s[2];
    }
    fallback.mouthSkinBottom.set(r / botSamples.length, g / botSamples.length, b / botSamples.length);
  } else {
    fallback.mouthSkinBottom.copy(fallback.skinColorL).multiplyScalar(0.90);
  }

  return fallback;
}
