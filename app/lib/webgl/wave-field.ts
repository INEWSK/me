import {
  Mesh,
  Program,
  RenderTarget,
  Vec2,
  Vec4,
  type OGLRenderingContext,
  type Renderer,
  type Texture,
  type Triangle,
} from "ogl";

import { DIST_TO_SEGMENT_GLSL, disposeProgram, FULLSCREEN_VERTEX_SHADER } from "~/lib/webgl/glsl";

export type DropPriority = "ambient" | "user";

interface WaveField {
  texture: () => Texture;
  simSize: Vec2;
  injectDrop: (
    nx: number,
    ny: number,
    radius: number,
    strength: number,
    priority: DropPriority,
  ) => boolean;
  injectWake: (x0: number, y0: number, x1: number, y1: number, distance: number) => void;
  step: () => void;
  resize: (width: number, height: number) => boolean;
  clear: () => void;
  dispose: () => void;
}

const WAVE_SIM = {
  baseSize: 320,
  minSize: 80,
  maxSize: 640,
  aspectResizeTolerance: 0.08,
  tension: 1.25,
  interiorDamp: 0.988,
  borderDamp: 0.93,
  borderWidth: 0.035,
  heightDecay: 0.996,
  waveletScale: 1.25,
  waveletCutoffR: 2.6,
  wakeRadius: 0.01,
  wakeGain: 1.4,
  wakeMaxStrength: 0.08,
} as const;

const WAVE_FIELD_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D tWater;
uniform vec2 uSimSize;
uniform vec4 uDrop;
uniform vec4 uPointerSegment;
uniform float uPointerStrength;
${DIST_TO_SEGMENT_GLSL}
void main() {
  vec2 texel = 1.0 / max(uSimSize, vec2(1.0));
  float aspect = uSimSize.x / max(uSimSize.y, 1.0);

  vec2 center = texture(tWater, vUv).rg;
  float h = center.r;
  float v = center.g;

  float hL = texture(tWater, vUv - vec2(texel.x, 0.0)).r;
  float hR = texture(tWater, vUv + vec2(texel.x, 0.0)).r;
  float hD = texture(tWater, vUv - vec2(0.0, texel.y)).r;
  float hU = texture(tWater, vUv + vec2(0.0, texel.y)).r;

  float avg = 0.25 * (hL + hR + hD + hU);

  // absorb energy near borders so waves don't reflect
  float edge = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));
  float edgeMask = smoothstep(0.0, ${WAVE_SIM.borderWidth.toFixed(3)}, edge);

  v += (avg - h) * ${WAVE_SIM.tension.toFixed(2)};
  v *= mix(${WAVE_SIM.borderDamp.toFixed(2)}, ${WAVE_SIM.interiorDamp.toFixed(3)}, edgeMask);

  if (uDrop.w > 0.0) {
    float r = length((vUv - uDrop.xy) * vec2(aspect, 1.0)) / max(uDrop.z, 0.004);
    if (r < ${WAVE_SIM.waveletCutoffR.toFixed(1)}) {
      float r2 = r * r;
      // zero-mean 2d crater + crown preserves basin volume while exciting capillary rings
      v -= (1.0 - ${WAVE_SIM.waveletScale.toFixed(2)} * r2) * exp(-${WAVE_SIM.waveletScale.toFixed(2)} * r2) * uDrop.w;
    }
  }

  if (uPointerStrength > 0.0) {
    float segDist = distToSegment(vUv, uPointerSegment.xy, uPointerSegment.zw, aspect);
    v -= (1.0 - smoothstep(0.0, ${WAVE_SIM.wakeRadius.toFixed(3)}, segDist)) * uPointerStrength;
  }

  h += v;
  h *= ${WAVE_SIM.heightDecay.toFixed(3)};

  fragColor = vec4(clamp(h, -1.0, 1.0), clamp(v, -1.0, 1.0), 0.0, 1.0);
}
`;

function hasFloatRenderTargetSupport(gl: OGLRenderingContext): boolean {
  return Boolean(
    gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float"),
  );
}

function clearRenderTarget(
  gl: OGLRenderingContext,
  renderer: Renderer,
  target: RenderTarget,
): void {
  renderer.bindFramebuffer({ buffer: target.buffer });
  // route through renderer.setViewport so ogl's cached viewport state stays in sync
  renderer.setViewport(target.width, target.height);
  gl.clearColor(0, 0, 0, 1);
  gl.clear(gl.COLOR_BUFFER_BIT);
  renderer.bindFramebuffer({ buffer: null });
}

function disposeRenderTarget(gl: OGLRenderingContext, target: RenderTarget): void {
  if (gl.isContextLost()) return;
  gl.deleteFramebuffer(target.buffer);
  for (const tex of target.textures) {
    if (tex.texture) {
      gl.deleteTexture(tex.texture);
    }
  }
}

function createFloatTarget(
  gl: OGLRenderingContext,
  renderer: Renderer,
  width: number,
  height: number,
): RenderTarget | null {
  const gl2 = gl as unknown as WebGL2RenderingContext;
  let target: RenderTarget;
  try {
    target = new RenderTarget(gl, {
      width,
      height,
      type: gl2.HALF_FLOAT,
      internalFormat: gl2.RGBA16F,
      format: gl.RGBA,
      minFilter: gl.LINEAR,
      magFilter: gl.LINEAR,
      wrapS: gl.CLAMP_TO_EDGE,
      wrapT: gl.CLAMP_TO_EDGE,
      depth: false,
      stencil: false,
    });
  } catch {
    return null;
  }

  renderer.bindFramebuffer({ buffer: target.buffer });
  const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
  renderer.bindFramebuffer({ buffer: null });

  if (status !== gl.FRAMEBUFFER_COMPLETE) {
    disposeRenderTarget(gl, target);
    return null;
  }

  clearRenderTarget(gl, renderer, target);
  return target;
}

function computeSimDimensions(width: number, height: number): { simW: number; simH: number } {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  const aspect = safeW / safeH;

  if (aspect >= 1) {
    const simW = Math.min(
      WAVE_SIM.maxSize,
      Math.max(128, Math.round(WAVE_SIM.baseSize * aspect)),
    );
    const simH = Math.max(WAVE_SIM.minSize, Math.round(simW / aspect));
    return { simW, simH };
  }

  const simH = Math.min(
    WAVE_SIM.maxSize,
    Math.max(128, Math.round(WAVE_SIM.baseSize / aspect)),
  );
  const simW = Math.max(WAVE_SIM.minSize, Math.round(simH * aspect));
  return { simW, simH };
}

export function createWaveField(
  gl: OGLRenderingContext,
  renderer: Renderer,
  geometry: Triangle,
  initialWidth: number,
  initialHeight: number,
): WaveField | null {
  if (!hasFloatRenderTargetSupport(gl)) return null;

  let { simW, simH } = computeSimDimensions(initialWidth, initialHeight);
  let simAspect = simW / simH;

  let readTarget = createFloatTarget(gl, renderer, simW, simH);
  let writeTarget = createFloatTarget(gl, renderer, simW, simH);
  if (!readTarget || !writeTarget) {
    if (readTarget) {
      disposeRenderTarget(gl, readTarget);
    }
    if (writeTarget) {
      disposeRenderTarget(gl, writeTarget);
    }
    return null;
  }

  const simSize = new Vec2(simW, simH);
  const dropVec = new Vec4(0.5, 0.5, 0.014, 0);
  const pointerSegmentVec = new Vec4(0.5, 0.5, 0.5, 0.5);

  const simUniforms = {
    tWater: { value: readTarget.texture },
    uSimSize: { value: simSize },
    uDrop: { value: dropVec },
    uPointerSegment: { value: pointerSegmentVec },
    uPointerStrength: { value: 0 },
  };

  let simProgram: Program | null = null;
  try {
    simProgram = new Program(gl, {
      vertex: FULLSCREEN_VERTEX_SHADER,
      fragment: WAVE_FIELD_FRAGMENT_SHADER,
      uniforms: simUniforms,
      transparent: false,
      depthTest: false,
      depthWrite: false,
    });
    if (!gl.getProgramParameter(simProgram.program, gl.LINK_STATUS)) {
      disposeProgram(gl, renderer, simProgram);
      disposeRenderTarget(gl, readTarget);
      disposeRenderTarget(gl, writeTarget);
      return null;
    }
  } catch {
    disposeRenderTarget(gl, readTarget);
    disposeRenderTarget(gl, writeTarget);
    return null;
  }

  const simMesh = new Mesh(gl, { geometry, program: simProgram });

  let pendingDropPriority: DropPriority | null = null;
  let active = false;

  const clearAll = () => {
    if (!readTarget || !writeTarget) return;
    clearRenderTarget(gl, renderer, readTarget);
    clearRenderTarget(gl, renderer, writeTarget);
    dropVec.w = 0;
    pendingDropPriority = null;
    simUniforms.uPointerStrength.value = 0;
    active = false;
  };

  return {
    texture: () => readTarget!.texture,
    simSize,
    injectDrop(nx, ny, radius, strength, priority) {
      if (pendingDropPriority === "user" && priority === "ambient") return false;
      if (pendingDropPriority === "user" && strength < dropVec.w) return false;
      dropVec.set(nx, ny, radius, strength);
      pendingDropPriority = priority;
      active = true;
      return true;
    },
    injectWake(x0, y0, x1, y1, distance) {
      pointerSegmentVec.set(x0, y0, x1, y1);
      simUniforms.uPointerStrength.value = Math.min(
        WAVE_SIM.wakeMaxStrength,
        distance * WAVE_SIM.wakeGain,
      );
      active = true;
    },
    step() {
      if (!active || !readTarget || !writeTarget) return;

      simUniforms.tWater.value = readTarget.texture;
      renderer.render({ scene: simMesh, target: writeTarget, clear: false });

      const prev = readTarget;
      readTarget = writeTarget;
      writeTarget = prev;

      dropVec.w = 0;
      pendingDropPriority = null;
      simUniforms.uPointerStrength.value = 0;
    },
    resize(width: number, height: number) {
      const nextSim = computeSimDimensions(width, height);
      const nextAspect = nextSim.simW / nextSim.simH;
      // ignore minor aspect shifts (e.g. mobile url bar) to preserve active waves
      if (Math.abs(nextAspect - simAspect) / simAspect <= WAVE_SIM.aspectResizeTolerance) {
        return false;
      }

      const nextRead = createFloatTarget(gl, renderer, nextSim.simW, nextSim.simH);
      const nextWrite = createFloatTarget(gl, renderer, nextSim.simW, nextSim.simH);
      if (!nextRead || !nextWrite) {
        if (nextRead) {
          disposeRenderTarget(gl, nextRead);
        }
        if (nextWrite) {
          disposeRenderTarget(gl, nextWrite);
        }
        return false;
      }

      if (readTarget) {
        disposeRenderTarget(gl, readTarget);
      }
      if (writeTarget) {
        disposeRenderTarget(gl, writeTarget);
      }
      readTarget = nextRead;
      writeTarget = nextWrite;
      simW = nextSim.simW;
      simH = nextSim.simH;
      simAspect = nextAspect;
      simSize.set(simW, simH);
      clearAll();
      return true;
    },
    clear: clearAll,
    dispose() {
      if (readTarget) {
        disposeRenderTarget(gl, readTarget);
      }
      if (writeTarget) {
        disposeRenderTarget(gl, writeTarget);
      }
      readTarget = null;
      writeTarget = null;
      if (simProgram) {
        disposeProgram(gl, renderer, simProgram);
        simProgram = null;
      }
    },
  };
}
