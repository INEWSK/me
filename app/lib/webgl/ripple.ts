import { Mesh, Program, Triangle, Vec2, Vec4, type OGLRenderingContext, type Renderer } from "ogl";

import type { AmbientScene } from "~/lib/webgl/ambient";
import {
  DIST_TO_SEGMENT_GLSL,
  disposeProgram,
  FULLSCREEN_VERTEX_SHADER,
  RESOLVE_THEME_GLSL,
  VALUE_NOISE_GLSL,
} from "~/lib/webgl/glsl";
import { createWaveField, type DropPriority } from "~/lib/webgl/wave-field";

// ceilings sit near app.css --border (~0.08 light / 0.10 dark) with crisp caustic peaks only
const RIPPLE_TONE = {
  convergeGain: 11.5,
  divergeGain: 8.5,
  normalScale: 15.0,
  sanctuaryCenterY: 0.52,
  sanctuaryRadiusX: 0.34,
  sanctuaryRadiusY: 0.28,
  sanctuaryMinVis: 0.45,
  lightPaperBase: 0.004,
  lightPaperGrain: 0.003,
  lightShadow: 0.036,
  lightDiverge: 0.022,
  lightCaustic: 0.075,
  lightCrestCarve: 0.016,
  lightSpecCarve: 0.03,
  lightMax: 0.11,
  darkPaperBase: 0.003,
  darkPaperGrain: 0.002,
  darkPointerHalo: 0.01,
  darkCrest: 0.04,
  darkSpecular: 0.11,
  darkFresnel: 0.09,
  darkCaustic: 0.17,
  darkDivergeCarve: 0.012,
  darkStreak: 0.09,
  darkGlint: 0.1,
  darkMax: 0.2,
} as const;

const RIPPLE_RAIN = {
  streakDurationS: 0.36,
  reboundDelayS: 0.12,
  reboundRatio: 0.34,
  maxRebounds: 4,
  ambientRadius: 0.013,
  userRadius: 0.014,
  reboundRadius: 0.014,
  introStrength: 0.28,
  ambientDarkStrength: 0.26,
  ambientLightStrength: 0.24,
  userStrengthScale: 0.38,
  userMaxStrength: 0.4,
  initialDelayS: 3.2,
  introFirstS: 0.15,
  introSecondS: 0.65,
  pairChance: 0.4,
  pairDelayMinS: 0.42,
  pairDelaySpreadS: 0.28,
  pairOffsetSpread: 0.24,
  darkPauseMinS: 6.5,
  darkPauseSpreadS: 3.5,
  lightPauseMinS: 7.0,
  lightPauseSpreadS: 3.5,
} as const;

const RIPPLE_DISPLAY_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D tWater;
uniform vec2 uSimSize;
uniform vec2 uResolution;
uniform float uDpr;
uniform float uTheme;
uniform vec4 uThemeWipe;
uniform vec2 uPointer;
uniform float uPointerActive;
uniform vec4 uStreak;

float interleavedGradientNoise(vec2 px) {
  vec3 magic = vec3(0.06711056, 0.00583715, 52.9829189);
  return fract(magic.z * fract(dot(px, magic.xy)));
}
${VALUE_NOISE_GLSL}
vec3 washiFibers(vec2 cssPx) {
  float grain = interleavedGradientNoise(cssPx);
  float fiberA = valueNoise(vec2(cssPx.x * 0.095, cssPx.y * 0.42));
  float fiberB = valueNoise(vec2(cssPx.x * 0.36, cssPx.y * 0.085) + vec2(19.3, 7.1));
  float tex = 0.65 * grain + 0.35 * (0.5 * fiberA + 0.5 * fiberB);
  return vec3(tex, fiberA - 0.5, fiberB - 0.5);
}

float sampleLaplacian(vec2 uv, vec2 texel) {
  float hC = texture(tWater, uv).r;
  float hL = texture(tWater, uv - vec2(texel.x, 0.0)).r;
  float hR = texture(tWater, uv + vec2(texel.x, 0.0)).r;
  float hD = texture(tWater, uv - vec2(0.0, texel.y)).r;
  float hU = texture(tWater, uv + vec2(0.0, texel.y)).r;
  return (hL + hR + hD + hU) - 4.0 * hC;
}

float sampleConverge(vec2 uv, vec2 texel) {
  return clamp(-sampleLaplacian(uv, texel) * ${RIPPLE_TONE.convergeGain.toFixed(1)}, 0.0, 1.0);
}
${DIST_TO_SEGMENT_GLSL}
float rainStreakAndGlint(vec2 uv, float aspect) {
  if (uStreak.w <= 0.0) {
    return 0.0;
  }

  vec2 target = uStreak.xy;
  float progress = clamp(uStreak.z, 0.0, 1.0);

  if (progress < 0.5) {
    float fall = progress * 2.0;
    vec2 head = target + vec2(-0.022 / aspect, 0.14) * (1.0 - fall);
    vec2 tail = head + vec2(-0.011 / aspect, 0.07);
    float d = distToSegment(uv, head, tail, aspect);
    float line = 1.0 - smoothstep(0.0004, 0.0020, d);
    float fade = smoothstep(0.0, 0.25, fall) * (1.0 - smoothstep(0.72, 1.0, fall));
    return line * fade * ${RIPPLE_TONE.darkStreak.toFixed(3)};
  }

  float glintT = (progress - 0.5) * 2.0;
  float dist = length((uv - target) * vec2(aspect, 1.0));
  float g = dist / 0.006;
  float glint = exp(-(g * g));
  float fade = (1.0 - glintT) * (1.0 - glintT);
  return glint * fade * ${RIPPLE_TONE.darkGlint.toFixed(3)};
}
${RESOLVE_THEME_GLSL}
void main() {
  float aspect = max(uResolution.x, 1.0) / max(uResolution.y, 1.0);
  vec2 cssPx = gl_FragCoord.xy / max(uDpr, 0.001);

  vec3 washi = washiFibers(cssPx);
  float paper = washi.x;

  vec2 simTexel = 1.0 / max(uSimSize, vec2(1.0));
  float hC = texture(tWater, vUv).r;
  float hL = texture(tWater, vUv - vec2(simTexel.x, 0.0)).r;
  float hR = texture(tWater, vUv + vec2(simTexel.x, 0.0)).r;
  float hD = texture(tWater, vUv - vec2(0.0, simTexel.y)).r;
  float hU = texture(tWater, vUv + vec2(0.0, simTexel.y)).r;

  vec2 grad = vec2(hR - hL, hU - hD);
  float waveEnergy = smoothstep(0.0014, 0.030, length(grad));
  vec2 organicGrad = grad + washi.yz * (0.011 * waveEnergy);
  vec3 normal = normalize(vec3(
    -organicGrad.x * ${RIPPLE_TONE.normalScale.toFixed(1)},
    -organicGrad.y * ${RIPPLE_TONE.normalScale.toFixed(1)},
    1.0
  ));

  vec3 lightDir = normalize(vec3(-0.45, 0.65, 0.62));
  vec3 halfVec = normalize(lightDir + vec3(0.0, 0.0, 1.0));
  float facing = clamp(dot(normal.xy, lightDir.xy) * 2.1, -1.0, 1.0);
  float litCrest = max(facing, 0.0);
  float shadowTrough = max(-facing, 0.0);
  float specular = pow(max(dot(normal, halfVec), 0.0001), 72.0) * waveEnergy;

  float oneMinusNV = 1.0 - clamp(normal.z, 0.0, 1.0);
  float fresnel = (oneMinusNV * oneMinusNV * oneMinusNV) * waveEnergy;

  // single-sided converging caustics from convex crests (laplacian < 0)
  float lapC = (hL + hR + hD + hU) - 4.0 * hC;
  float converge = clamp(-lapC * ${RIPPLE_TONE.convergeGain.toFixed(1)}, 0.0, 1.0);
  float caustic = converge * converge;
  float diverge = clamp(lapC * ${RIPPLE_TONE.divergeGain.toFixed(1)}, 0.0, 1.0);

  float prismSplit = 0.0;
  if (caustic > 0.002) {
    vec2 dispShift = normal.xy * 0.0022;
    float cR = sampleConverge(vUv + dispShift, simTexel);
    float cB = sampleConverge(vUv - dispShift, simTexel);
    prismSplit = (cR * cR) - (cB * cB);
  }

  // keep central avatar and typography calm while ripples remain visible
  vec2 sanctuaryDelta = vec2(
    (vUv.x - 0.5) / ${RIPPLE_TONE.sanctuaryRadiusX.toFixed(2)},
    (vUv.y - ${RIPPLE_TONE.sanctuaryCenterY.toFixed(2)}) / ${RIPPLE_TONE.sanctuaryRadiusY.toFixed(2)}
  );
  float sanctuary = mix(
    ${RIPPLE_TONE.sanctuaryMinVis.toFixed(2)},
    1.0,
    smoothstep(0.35, 1.0, length(sanctuaryDelta))
  );

  float pointerDist = length((vUv - uPointer) * vec2(aspect, 1.0));
  float pointerHalo = (1.0 - smoothstep(0.0, 0.28, pointerDist)) * uPointerActive;

  float lightPaper = ${RIPPLE_TONE.lightPaperBase.toFixed(4)} + ${RIPPLE_TONE.lightPaperGrain.toFixed(4)} * paper;
  float lightWave = (shadowTrough * ${RIPPLE_TONE.lightShadow.toFixed(3)}
    + diverge * ${RIPPLE_TONE.lightDiverge.toFixed(3)}
    + caustic * ${RIPPLE_TONE.lightCaustic.toFixed(3)}
    - litCrest * ${RIPPLE_TONE.lightCrestCarve.toFixed(3)}
    - specular * ${RIPPLE_TONE.lightSpecCarve.toFixed(3)}) * sanctuary;
  float lightAlpha = clamp(max(0.0, lightPaper + lightWave), 0.0, ${RIPPLE_TONE.lightMax.toFixed(2)});
  vec3 lightTint = clamp(
    vec3(0.07, 0.075, 0.09) + vec3(0.06, 0.0, -0.06) * prismSplit * caustic,
    0.0,
    1.0
  );

  float darkPaper = ${RIPPLE_TONE.darkPaperBase.toFixed(4)} + ${RIPPLE_TONE.darkPaperGrain.toFixed(4)} * paper;
  float darkPointer = pointerHalo * ${RIPPLE_TONE.darkPointerHalo.toFixed(3)};
  float streak = rainStreakAndGlint(vUv, aspect);
  float darkWave = (litCrest * ${RIPPLE_TONE.darkCrest.toFixed(3)}
    + specular * ${RIPPLE_TONE.darkSpecular.toFixed(3)}
    + fresnel * ${RIPPLE_TONE.darkFresnel.toFixed(3)}
    + caustic * ${RIPPLE_TONE.darkCaustic.toFixed(3)}
    - diverge * ${RIPPLE_TONE.darkDivergeCarve.toFixed(3)}
    + streak) * sanctuary;
  float darkAlpha = clamp(max(0.0, darkPaper + darkPointer + darkWave), 0.0, ${RIPPLE_TONE.darkMax.toFixed(2)});
  vec3 darkTint = clamp(
    vec3(0.86, 0.90, 0.96) + vec3(0.12, 0.02, -0.12) * prismSplit * caustic,
    0.0,
    1.0
  );

  float theme = resolveTheme(gl_FragCoord.xy);
  vec4 mixed = mix(
    vec4(lightTint * lightAlpha, lightAlpha),
    vec4(darkTint * darkAlpha, darkAlpha),
    theme
  );

  float dither = (interleavedGradientNoise(gl_FragCoord.xy) - 0.5) / 255.0;
  float alpha = clamp(mixed.a + dither * step(0.001, mixed.a), 0.0, ${RIPPLE_TONE.darkMax.toFixed(2)});
  vec3 rgb = mixed.a > 0.0001 ? mixed.rgb * (alpha / mixed.a) : vec3(0.0);

  fragColor = vec4(rgb, alpha);
}
`;

interface PendingRebound {
  dueIn: number;
  x: number;
  y: number;
  strength: number;
}

function clampDropCoord(value: number): number {
  return Math.min(0.88, Math.max(0.12, value));
}

function pickPeripheryPoint(): [number, number] {
  for (let i = 0; i < 4; i++) {
    const nx = 0.1 + Math.random() * 0.8;
    const ny = 0.12 + Math.random() * 0.76;
    const inCenter = Math.abs(nx - 0.5) < 0.22 && Math.abs(ny - 0.56) < 0.2;
    if (!inCenter) return [nx, ny];
  }
  return [Math.random() < 0.5 ? 0.18 : 0.82, 0.22 + Math.random() * 0.56];
}

export function createRippleScene(
  gl: OGLRenderingContext,
  renderer: Renderer,
  width: number,
  height: number,
): AmbientScene | null {
  const geometry = new Triangle(gl);
  const waveField = createWaveField(gl, renderer, geometry, width, height);
  if (!waveField) {
    if (!gl.isContextLost()) {
      geometry.remove();
    }
    return null;
  }

  const resolutionVec = new Vec2(gl.canvas.width, gl.canvas.height);
  const pointerVec = new Vec2(0.5, 0.5);
  const streakVec = new Vec4(0.5, 0.5, 0, 0);
  const themeWipeVec = new Vec4(0, 0, 0, 0);

  const uniforms = {
    tWater: { value: waveField.texture() },
    uSimSize: { value: waveField.simSize },
    uResolution: { value: resolutionVec },
    uDpr: { value: renderer.dpr },
    uTheme: { value: 0 },
    uThemeWipe: { value: themeWipeVec },
    uPointer: { value: pointerVec },
    uPointerActive: { value: 0 },
    uStreak: { value: streakVec },
  };

  let program: Program;
  try {
    program = new Program(gl, {
      vertex: FULLSCREEN_VERTEX_SHADER,
      fragment: RIPPLE_DISPLAY_FRAGMENT_SHADER,
      uniforms,
      transparent: false,
      depthTest: false,
      depthWrite: false,
    });
    if (!gl.getProgramParameter(program.program, gl.LINK_STATUS)) {
      disposeProgram(gl, renderer, program);
      waveField.dispose();
      if (!gl.isContextLost()) {
        geometry.remove();
      }
      return null;
    }
  } catch {
    waveField.dispose();
    if (!gl.isContextLost()) {
      geometry.remove();
    }
    return null;
  }

  const mesh = new Mesh(gl, { geometry, program });

  let mountClock = 0;
  let introStep = 0;
  const rebounds: PendingRebound[] = [];

  const triggerDropWithRebound = (
    nx: number,
    ny: number,
    radius: number,
    strength: number,
    priority: DropPriority,
  ) => {
    if (!waveField.injectDrop(nx, ny, radius, strength, priority)) return;
    if (rebounds.length >= RIPPLE_RAIN.maxRebounds) {
      rebounds.shift();
    }
    rebounds.push({
      dueIn: RIPPLE_RAIN.reboundDelayS,
      x: nx,
      y: ny,
      strength: strength * RIPPLE_RAIN.reboundRatio,
    });
  };

  // 0..0.5 falling streak, 0.5 surface drop, 0.5..1 impact glint
  const rain = {
    nextIn: RIPPLE_RAIN.initialDelayS as number,
    active: false,
    dropped: false,
    elapsed: 0,
    x: 0.5,
    y: 0.5,
    burstLeft: 0,
    anchorX: 0.5,
    anchorY: 0.5,
  };

  const scheduleNextRain = (isDark: boolean, isCompanion: boolean) => {
    if (isCompanion) {
      rain.burstLeft = 0;
      rain.nextIn = isDark
        ? RIPPLE_RAIN.darkPauseMinS + Math.random() * RIPPLE_RAIN.darkPauseSpreadS
        : RIPPLE_RAIN.lightPauseMinS + Math.random() * RIPPLE_RAIN.lightPauseSpreadS;
      return;
    }
    if (Math.random() < RIPPLE_RAIN.pairChance) {
      rain.burstLeft = 1;
      rain.nextIn = RIPPLE_RAIN.pairDelayMinS + Math.random() * RIPPLE_RAIN.pairDelaySpreadS;
      return;
    }
    rain.burstLeft = 0;
    rain.nextIn = isDark
      ? RIPPLE_RAIN.darkPauseMinS + Math.random() * RIPPLE_RAIN.darkPauseSpreadS
      : RIPPLE_RAIN.lightPauseMinS + Math.random() * RIPPLE_RAIN.lightPauseSpreadS;
  };

  const pickRainTarget = (isCompanion: boolean): [number, number] => {
    if (isCompanion) {
      return [
        clampDropCoord(rain.anchorX + (Math.random() - 0.5) * RIPPLE_RAIN.pairOffsetSpread),
        clampDropCoord(rain.anchorY + (Math.random() - 0.5) * RIPPLE_RAIN.pairOffsetSpread),
      ];
    }
    const [nx, ny] = pickPeripheryPoint();
    rain.anchorX = nx;
    rain.anchorY = ny;
    return [nx, ny];
  };

  const stepAmbientRain = (dt: number, isDark: boolean) => {
    if (rain.active) {
      rain.elapsed += dt;
      const progress = rain.elapsed / RIPPLE_RAIN.streakDurationS;
      if (!rain.dropped && progress >= 0.5) {
        rain.dropped = true;
        triggerDropWithRebound(
          rain.x,
          rain.y,
          RIPPLE_RAIN.ambientRadius,
          RIPPLE_RAIN.ambientDarkStrength,
          "ambient",
        );
      }
      if (progress >= 1) {
        rain.active = false;
      }
      return;
    }

    rain.nextIn -= dt;
    if (rain.nextIn > 0) return;

    const isCompanion = rain.burstLeft > 0;
    const [nx, ny] = pickRainTarget(isCompanion);
    scheduleNextRain(isDark, isCompanion);

    if (!isDark) {
      triggerDropWithRebound(
        nx,
        ny,
        RIPPLE_RAIN.ambientRadius,
        RIPPLE_RAIN.ambientLightStrength,
        "ambient",
      );
      return;
    }

    rain.active = true;
    rain.dropped = false;
    rain.elapsed = 0;
    rain.x = nx;
    rain.y = ny;
  };

  return {
    step(state) {
      if (state.reducedMotion) return;

      if (state.pointerStroke) {
        waveField.injectWake(
          state.pointerStroke.fromX,
          state.pointerStroke.fromY,
          state.pointerStroke.toX,
          state.pointerStroke.toY,
          state.pointerStroke.distance,
        );
      }

      for (let i = rebounds.length - 1; i >= 0; i--) {
        rebounds[i].dueIn -= state.dt;
        if (rebounds[i].dueIn <= 0) {
          const r = rebounds[i];
          rebounds.splice(i, 1);
          // ambient priority prevents a delayed rebound from overwriting a fresh user click
          waveField.injectDrop(r.x, r.y, RIPPLE_RAIN.reboundRadius, r.strength, "ambient");
        }
      }

      if (introStep < 2) {
        mountClock += state.dt;
        if (introStep === 0 && mountClock >= RIPPLE_RAIN.introFirstS) {
          introStep = 1;
          triggerDropWithRebound(
            0.24,
            0.64,
            RIPPLE_RAIN.ambientRadius,
            RIPPLE_RAIN.introStrength,
            "ambient",
          );
        } else if (introStep === 1 && mountClock >= RIPPLE_RAIN.introSecondS) {
          introStep = 2;
          triggerDropWithRebound(
            0.76,
            0.38,
            RIPPLE_RAIN.ambientRadius,
            RIPPLE_RAIN.introStrength,
            "ambient",
          );
        }
      } else {
        stepAmbientRain(state.dt, state.theme > 0.5);
      }

      waveField.step();
    },
    render(state) {
      uniforms.tWater.value = waveField.texture();
      resolutionVec.set(state.bufferWidth, state.bufferHeight);
      uniforms.uDpr.value = state.dpr;
      uniforms.uTheme.value = state.theme;
      themeWipeVec.set(
        state.themeWipeX,
        state.themeWipeY,
        state.themeWipeRadius,
        state.themeWipeActive,
      );
      pointerVec.set(state.pointerX, state.pointerY);
      uniforms.uPointerActive.value = state.pointerActive;
      streakVec.set(
        rain.x,
        rain.y,
        rain.active ? rain.elapsed / RIPPLE_RAIN.streakDurationS : 0,
        rain.active ? 1 : 0,
      );

      renderer.render({ scene: mesh, clear: false });
    },
    onImpulse(nx, ny, strength) {
      triggerDropWithRebound(
        nx,
        ny,
        RIPPLE_RAIN.userRadius,
        Math.min(RIPPLE_RAIN.userMaxStrength, strength * RIPPLE_RAIN.userStrengthScale),
        "user",
      );
    },
    resize(nextW, nextH) {
      if (waveField.resize(nextW, nextH)) {
        rebounds.length = 0;
        rain.active = false;
        rain.burstLeft = 0;
      }
    },
    clear() {
      rain.active = false;
      rain.burstLeft = 0;
      rebounds.length = 0;
      waveField.clear();
    },
    dispose() {
      disposeProgram(gl, renderer, program);
      waveField.dispose();
      if (!gl.isContextLost()) {
        geometry.remove();
      }
    },
  };
}
