import {
  Camera,
  Geometry,
  Mesh,
  Program,
  Vec2,
  Vec4,
  type OGLRenderingContext,
  type Renderer,
} from "ogl";

import type { AmbientScene } from "~/lib/webgl/ambient";
import { disposeProgram, RESOLVE_THEME_GLSL, VALUE_NOISE_GLSL } from "~/lib/webgl/glsl";

const WEAVE_CAMERA = {
  fovDeg: 34,
  near: 0.1,
  far: 20,
  posY: 1.05,
  posZ: 4.1,
  targetY: 0.35,
  planeY: -0.46,
  parallaxX: 0.28,
  parallaxY: 0.12,
  parallaxSmoothRate: 3.5,
} as const;

const TAN_HALF_FOV = Math.tan(((WEAVE_CAMERA.fovDeg * Math.PI) / 180) * 0.5);

const WEAVE_LATTICE = {
  strands: 13,
  segments: 160,
  width: 8.4,
  depth: 1.7,
  focalStrand: 0.5,
  dofSpread: 1.85,
  edgeFadeU: 0.15,
  edgeFadeV: 0.16,
} as const;

const WEAVE_RIBBON = {
  focalHalfPx: 0.55,
  defocusExtraPx: 0.9,
  aaFeatherPx: 0.75,
  dofEnergyBlend: 0.78,
} as const;

// rest stays below app.css --border (~0.08 light / 0.10 dark) for japanese negative space
const WEAVE_TONE = {
  lightRest: 0.065,
  lightSheen: 0.055,
  lightEnergy: 0.1,
  lightMax: 0.18,
  darkRest: 0.075,
  darkSheen: 0.075,
  darkEnergy: 0.12,
  darkMax: 0.22,
  depthFarAlpha: 0.34,
} as const;

const WEAVE_MOTION = {
  maxPlucks: 8,
  pluckDurationS: 3.4,
  pluckSpeed: 1.9,
  pluckAmp: 0.12,
  breathAmpA: 0.03,
  breathAmpB: 0.02,
  gustAmp: 0.07,
  microNoiseBase: 0.04,
  microNoiseGust: 0.08,
  pointerLift: 0.16,
  strumMaxY: 0.4,
  strumMinDist: 0.012,
  strumCooldownS: 0.08,
  strumGain: 4.5,
  strumMaxAmp: 0.42,
} as const;

const HALF_WIDTH = WEAVE_LATTICE.width * 0.5;
const HALF_DEPTH = WEAVE_LATTICE.depth * 0.5;
const QUAD_EXTRA_PX = WEAVE_RIBBON.aaFeatherPx * 1.15;

const WEAVE_VERTEX_SHADER = `#version 300 es
#define MAX_PLUCKS ${WEAVE_MOTION.maxPlucks}
#define PLUCK_DURATION ${WEAVE_MOTION.pluckDurationS.toFixed(2)}
#define PLUCK_SPEED ${WEAVE_MOTION.pluckSpeed.toFixed(2)}
#define PLUCK_AMP ${WEAVE_MOTION.pluckAmp.toFixed(3)}
#define PLANE_Y ${WEAVE_CAMERA.planeY.toFixed(3)}
#define LATTICE_WIDTH ${WEAVE_LATTICE.width.toFixed(2)}
#define LATTICE_DEPTH ${WEAVE_LATTICE.depth.toFixed(2)}

in vec2 aRibbon;
in float aStrand;

uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
uniform float uTime;
uniform float uDpr;
uniform vec2 uResolution;
uniform vec2 uPointerPlane;
uniform float uPointerActive;
uniform vec4 uPlucks[MAX_PLUCKS];

out float vCrossPx;
out float vCoreHalfPx;
out float vFocusBlur;
out float vDepth;
out float vEdgeFade;
out float vEnergy;
out vec3 vTangent;
${VALUE_NOISE_GLSL}
vec3 evalStrand(float u, float v, out float energy) {
  float x = (u - 0.5) * LATTICE_WIDTH;
  float z = (v - 0.5) * LATTICE_DEPTH;

  float breath = sin(x * 0.95 + uTime * 0.34 + v * 2.1) * ${WEAVE_MOTION.breathAmpA.toFixed(3)}
    + cos(z * 2.0 - uTime * 0.26 + x * 0.35) * ${WEAVE_MOTION.breathAmpB.toFixed(3)};

  float gustPhase = x * 0.32 + z * 0.45 - uTime * 0.72;
  float s = 0.5 + 0.5 * sin(gustPhase * 0.42 + sin(uTime * 0.17) * 1.2);
  float gustEnv = (s * s) * (s * s);
  float gust = sin(gustPhase * 2.5 + v * 1.7) * ${WEAVE_MOTION.gustAmp.toFixed(3)} * gustEnv;
  float micro = (valueNoise(vec2(x * 0.68 + uTime * 0.18, z * 0.85 - uTime * 0.13)) - 0.5)
    * (${WEAVE_MOTION.microNoiseBase.toFixed(3)} + ${WEAVE_MOTION.microNoiseGust.toFixed(3)} * gustEnv);

  float pointerDist = length(vec2(x, z) - uPointerPlane);
  float pointerGain = exp(-pointerDist * pointerDist * 1.6) * uPointerActive;
  float pointerLift = pointerGain * ${WEAVE_MOTION.pointerLift.toFixed(3)};

  float pluckWave = 0.0;
  float pluckEnergy = 0.0;
  for (int i = 0; i < MAX_PLUCKS; i++) {
    vec4 pluck = uPlucks[i];
    float age = pluck.z;
    float amp = pluck.w;
    float strength = abs(amp);
    if (strength <= 0.0001 || age >= PLUCK_DURATION) {
      continue;
    }

    float dir = amp >= 0.0 ? 1.0 : -1.0;
    float d = length(vec2(x, z) - pluck.xy);
    float radius = age * PLUCK_SPEED;
    float delta = (d - radius) * 3.0;
    float ring = exp(-(delta * delta));
    float attack = smoothstep(0.0, 0.13, age);
    float rem = max(0.0, 1.0 - age / PLUCK_DURATION);
    float decay = rem * rem;
    float env = attack * decay * strength;

    pluckWave += dir * ring * sin((d - radius) * 9.0 - age * 2.6) * PLUCK_AMP * env;
    pluckEnergy += ring * env;
  }

  float y = PLANE_Y + breath + gust + micro + pointerLift + pluckWave;
  energy = clamp(pointerGain * 0.72 + pluckEnergy + gustEnv * 0.30, 0.0, 1.0);
  return vec3(x, y, z);
}

void main() {
  float u = aRibbon.x;
  float v = aStrand;

  float energy = 0.0;
  float dummyEnergy = 0.0;
  float uA = max(0.0, u - 0.0035);
  float uB = min(1.0, u + 0.0035);

  vec3 posC = evalStrand(u, v, energy);
  vec3 posA = evalStrand(uA, v, dummyEnergy);
  vec3 posB = evalStrand(uB, v, dummyEnergy);

  vTangent = normalize(posB - posA);

  vec4 mvPos = modelViewMatrix * vec4(posC, 1.0);
  vec4 clipC = projectionMatrix * mvPos;
  vec4 clipA = projectionMatrix * (modelViewMatrix * vec4(posA, 1.0));
  vec4 clipB = projectionMatrix * (modelViewMatrix * vec4(posB, 1.0));

  vec2 halfRes = max(uResolution * 0.5, vec2(1.0));
  vec2 screenDelta = (clipB.xy / clipB.w - clipA.xy / clipA.w) * halfRes;
  float deltaLen = length(screenDelta);
  vec2 screenDir = deltaLen > 0.0001 ? screenDelta / deltaLen : vec2(1.0, 0.0);
  vec2 screenNormal = vec2(-screenDir.y, screenDir.x);

  float focusDist = abs(v - ${WEAVE_LATTICE.focalStrand.toFixed(2)}) * ${WEAVE_LATTICE.dofSpread.toFixed(2)};
  float focusBlur = focusDist * focusDist;
  float coreHalfPx = (${WEAVE_RIBBON.focalHalfPx.toFixed(2)} + focusBlur * ${WEAVE_RIBBON.defocusExtraPx.toFixed(2)}) * uDpr;
  float quadHalfPx = coreHalfPx + ${QUAD_EXTRA_PX.toFixed(2)} * uDpr;

  clipC.xy += (screenNormal * aRibbon.y * quadHalfPx / halfRes) * clipC.w;
  gl_Position = clipC;

  float fadeX = smoothstep(0.0, ${WEAVE_LATTICE.edgeFadeU.toFixed(2)}, u)
    * (1.0 - smoothstep(${(1 - WEAVE_LATTICE.edgeFadeU).toFixed(2)}, 1.0, u));
  float fadeZ = smoothstep(0.0, ${WEAVE_LATTICE.edgeFadeV.toFixed(2)}, v)
    * (1.0 - smoothstep(${(1 - WEAVE_LATTICE.edgeFadeV).toFixed(2)}, 1.0, v));

  vCrossPx = aRibbon.y * quadHalfPx;
  vCoreHalfPx = coreHalfPx;
  vFocusBlur = focusBlur;
  vEdgeFade = fadeX * fadeZ;
  vDepth = clamp((-mvPos.z - 2.6) / 3.2, 0.0, 1.0);
  vEnergy = energy;
}
`;

const WEAVE_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in float vCrossPx;
in float vCoreHalfPx;
in float vFocusBlur;
in float vDepth;
in float vEdgeFade;
in float vEnergy;
in vec3 vTangent;

out vec4 fragColor;

uniform float uDpr;
uniform float uTheme;
uniform vec4 uThemeWipe;
${RESOLVE_THEME_GLSL}
void main() {
  float distPx = abs(vCrossPx);
  float aa = ${WEAVE_RIBBON.aaFeatherPx.toFixed(2)} * uDpr;
  float sharpProfile = 1.0 - smoothstep(max(0.0, vCoreHalfPx - aa), vCoreHalfPx + aa, distPx);
  float normCross = distPx / max(vCoreHalfPx, 0.001);
  float bokehProfile = exp(-(normCross * normCross) * 1.65)
    * (1.0 - smoothstep(vCoreHalfPx, vCoreHalfPx + ${QUAD_EXTRA_PX.toFixed(2)} * uDpr, distPx));
  float profile = mix(sharpProfile, bokehProfile, clamp(vFocusBlur, 0.0, 1.0));
  if (profile <= 0.001) discard;

  float dofAtten = mix(
    1.0,
    (${WEAVE_RIBBON.focalHalfPx.toFixed(2)} * uDpr) / max(vCoreHalfPx, 0.001),
    ${WEAVE_RIBBON.dofEnergyBlend.toFixed(2)}
  );
  float depthAtten = mix(1.0, ${WEAVE_TONE.depthFarAlpha.toFixed(2)}, vDepth);

  // kajiya-kay anisotropic silk sheen along curved tangent
  vec3 tangent = normalize(vTangent);
  vec3 lightDir = normalize(vec3(-0.38, 0.82, 0.42));
  float dotTL = dot(tangent, lightDir);
  float sinTL = sqrt(max(0.0, 1.0 - dotTL * dotTL));
  float sheen = pow(max(sinTL, 0.0001), 18.0) * exp(-(normCross * normCross) * 2.8);

  float envelope = profile * dofAtten * depthAtten * vEdgeFade;
  float lightAlpha = clamp(
    (${WEAVE_TONE.lightRest.toFixed(3)} + sheen * ${WEAVE_TONE.lightSheen.toFixed(3)} + vEnergy * ${WEAVE_TONE.lightEnergy.toFixed(3)}) * envelope,
    0.0,
    ${WEAVE_TONE.lightMax.toFixed(2)}
  );
  float darkAlpha = clamp(
    (${WEAVE_TONE.darkRest.toFixed(3)} + sheen * ${WEAVE_TONE.darkSheen.toFixed(3)} + vEnergy * ${WEAVE_TONE.darkEnergy.toFixed(3)}) * envelope,
    0.0,
    ${WEAVE_TONE.darkMax.toFixed(2)}
  );

  vec3 lightTint = vec3(0.07, 0.075, 0.09);
  vec3 darkTint = mix(
    vec3(0.82, 0.87, 0.95),
    vec3(0.96, 0.98, 1.0),
    clamp(sheen + vEnergy * 0.45, 0.0, 1.0)
  );

  float theme = resolveTheme(gl_FragCoord.xy);
  fragColor = mix(
    vec4(lightTint * lightAlpha, lightAlpha),
    vec4(darkTint * darkAlpha, darkAlpha),
    theme
  );
}
`;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function buildWeaveRibbon(): {
  ribbon: Float32Array;
  strands: Float32Array;
} {
  const ribbon = new Float32Array((WEAVE_LATTICE.segments + 1) * 2 * 2);
  let rIdx = 0;
  for (let i = 0; i <= WEAVE_LATTICE.segments; i++) {
    const u = i / WEAVE_LATTICE.segments;
    ribbon[rIdx++] = u;
    ribbon[rIdx++] = -1;
    ribbon[rIdx++] = u;
    ribbon[rIdx++] = 1;
  }

  const strands = new Float32Array(WEAVE_LATTICE.strands);
  for (let row = 0; row < WEAVE_LATTICE.strands; row++) {
    strands[row] = row / (WEAVE_LATTICE.strands - 1);
  }

  return { ribbon, strands };
}

export function createWeaveScene(
  gl: OGLRenderingContext,
  renderer: Renderer,
  width: number,
  height: number,
): AmbientScene | null {
  const { ribbon, strands } = buildWeaveRibbon();

  const geometry = new Geometry(gl, {
    aRibbon: { size: 2, data: ribbon },
    aStrand: { size: 1, data: strands, instanced: 1 },
  });

  const resolutionVec = new Vec2(gl.canvas.width, gl.canvas.height);
  const pointerPlaneVec = new Vec2(0, 0);
  const themeWipeVec = new Vec4(0, 0, 0, 0);
  // flat [planeX, planeZ, age, signedStrength] tuples; ogl requires Array.isArray for uniform arrays
  const plucksData: number[] = new Array<number>(WEAVE_MOTION.maxPlucks * 4).fill(0);
  let aspect = width / Math.max(1, height);

  let program: Program;
  try {
    program = new Program(gl, {
      vertex: WEAVE_VERTEX_SHADER,
      fragment: WEAVE_FRAGMENT_SHADER,
      uniforms: {
        uTime: { value: 0 },
        uTheme: { value: 0 },
        uDpr: { value: renderer.dpr },
        uResolution: { value: resolutionVec },
        uThemeWipe: { value: themeWipeVec },
        uPointerPlane: { value: pointerPlaneVec },
        uPointerActive: { value: 0 },
        uPlucks: { value: plucksData },
      },
      transparent: true,
      cullFace: false,
      depthTest: false,
      depthWrite: false,
    });
    if (!gl.getProgramParameter(program.program, gl.LINK_STATUS)) {
      disposeProgram(gl, renderer, program);
      if (!gl.isContextLost()) {
        geometry.remove();
      }
      return null;
    }
    program.setBlendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  } catch {
    if (!gl.isContextLost()) {
      geometry.remove();
    }
    return null;
  }

  const camera = new Camera(gl, {
    fov: WEAVE_CAMERA.fovDeg,
    near: WEAVE_CAMERA.near,
    far: WEAVE_CAMERA.far,
    aspect,
  });
  camera.position.set(0, WEAVE_CAMERA.posY, WEAVE_CAMERA.posZ);
  camera.lookAt([0, WEAVE_CAMERA.targetY, 0]);

  const mesh = new Mesh(gl, {
    geometry,
    program,
    mode: gl.TRIANGLE_STRIP,
    frustumCulled: false,
  });

  let nextPluckSlot = 0;
  let strumCooldown = 0;
  let camX = 0;
  let camY = 0;

  // unproject once on cpu with the live camera pose so active plucks never drift on resize or parallax
  const unprojectToLattice = (nx: number, ny: number): [number, number] => {
    const eyeX = camX;
    const eyeY = WEAVE_CAMERA.posY + camY;
    const eyeZ = WEAVE_CAMERA.posZ;

    const fx = -eyeX;
    const fy = WEAVE_CAMERA.targetY - eyeY;
    const fz = -eyeZ;
    const fLen = Math.hypot(fx, fy, fz);
    const fwdX = fx / fLen;
    const fwdY = fy / fLen;
    const fwdZ = fz / fLen;

    // right = normalize(fwd x (0, 1, 0))
    const rLen = Math.hypot(fwdZ, fwdX);
    const rightX = -fwdZ / rLen;
    const rightZ = fwdX / rLen;

    // up = right x fwd (already unit length)
    const upX = -rightZ * fwdY;
    const upY = rightZ * fwdX - rightX * fwdZ;
    const upZ = rightX * fwdY;

    const sx = (nx * 2 - 1) * aspect * TAN_HALF_FOV;
    const sy = (ny * 2 - 1) * TAN_HALF_FOV;

    const dx = fwdX + sx * rightX + sy * upX;
    const dy = fwdY + sy * upY;
    const dz = fwdZ + sx * rightZ + sy * upZ;

    const backEdgeT = (eyeZ + HALF_DEPTH) / Math.max(0.1, -dz);
    const t = dy < -0.001 ? Math.min((WEAVE_CAMERA.planeY - eyeY) / dy, backEdgeT) : backEdgeT;

    return [
      clamp(eyeX + t * dx, -HALF_WIDTH, HALF_WIDTH),
      clamp(eyeZ + t * dz, -HALF_DEPTH, HALF_DEPTH),
    ];
  };

  const pushPluck = (nx: number, ny: number, signedAmp: number) => {
    const [planeX, planeZ] = unprojectToLattice(nx, ny);
    const base = nextPluckSlot * 4;
    plucksData[base] = planeX;
    plucksData[base + 1] = planeZ;
    plucksData[base + 2] = 0;
    plucksData[base + 3] = signedAmp;
    nextPluckSlot = (nextPluckSlot + 1) % WEAVE_MOTION.maxPlucks;
  };

  return {
    step(state) {
      if (strumCooldown > 0) {
        strumCooldown = Math.max(0, strumCooldown - state.dt);
      }

      if (
        state.pointerStroke &&
        strumCooldown <= 0 &&
        state.pointerStroke.toY < WEAVE_MOTION.strumMaxY &&
        state.pointerStroke.distance > WEAVE_MOTION.strumMinDist
      ) {
        const dir = state.pointerStroke.toY >= state.pointerStroke.fromY ? 1 : -1;
        const amp =
          Math.min(WEAVE_MOTION.strumMaxAmp, state.pointerStroke.distance * WEAVE_MOTION.strumGain) *
          dir;
        pushPluck(state.pointerStroke.toX, state.pointerStroke.toY, amp);
        strumCooldown = WEAVE_MOTION.strumCooldownS;
      }

      for (let i = 0; i < WEAVE_MOTION.maxPlucks; i++) {
        const base = i * 4;
        if (Math.abs(plucksData[base + 3]) <= 0.0001) continue;
        const nextAge = plucksData[base + 2] + state.dt;
        if (nextAge >= WEAVE_MOTION.pluckDurationS) {
          plucksData[base + 3] = 0;
        } else {
          plucksData[base + 2] = nextAge;
        }
      }

      const smooth = 1 - Math.exp(-WEAVE_CAMERA.parallaxSmoothRate * state.dt);
      const targetCamX = (state.pointerX - 0.5) * WEAVE_CAMERA.parallaxX;
      const targetCamY = (state.pointerY - 0.5) * WEAVE_CAMERA.parallaxY;
      camX += (targetCamX - camX) * smooth;
      camY += (targetCamY - camY) * smooth;
    },
    render(state) {
      const [pointerX, pointerZ] = unprojectToLattice(state.pointerX, state.pointerY);
      program.uniforms.uTime.value = state.time;
      program.uniforms.uTheme.value = state.theme;
      program.uniforms.uDpr.value = state.dpr;
      resolutionVec.set(state.bufferWidth, state.bufferHeight);
      themeWipeVec.set(
        state.themeWipeX,
        state.themeWipeY,
        state.themeWipeRadius,
        state.themeWipeActive,
      );
      pointerPlaneVec.set(pointerX, pointerZ);
      program.uniforms.uPointerActive.value = state.pointerActive;

      camera.position.set(camX, WEAVE_CAMERA.posY + camY, WEAVE_CAMERA.posZ);
      camera.lookAt([0, WEAVE_CAMERA.targetY, 0]);

      gl.clearColor(0, 0, 0, 0);
      renderer.render({ scene: mesh, camera });
    },
    onImpulse(nx, ny, strength) {
      pushPluck(nx, ny, -Math.min(1, strength));
    },
    resize(nextW, nextH) {
      aspect = nextW / Math.max(1, nextH);
      camera.perspective({ aspect });
    },
    clear() {
      strumCooldown = 0;
      for (let i = 0; i < WEAVE_MOTION.maxPlucks; i++) {
        plucksData[i * 4 + 3] = 0;
      }
    },
    dispose() {
      disposeProgram(gl, renderer, program);
      if (!gl.isContextLost()) {
        geometry.remove();
      }
    },
  };
}
