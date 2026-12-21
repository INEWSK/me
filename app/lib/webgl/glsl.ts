import type { OGLRenderingContext, Program, Renderer } from "ogl";

export const FULLSCREEN_VERTEX_SHADER = `#version 300 es
in vec2 position;
in vec2 uv;

out vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = vec4(position, 0.0, 1.0);
}
`;

export const VALUE_NOISE_GLSL = `
float hash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}
`;

export const DIST_TO_SEGMENT_GLSL = `
float distToSegment(vec2 p, vec2 a, vec2 b, float aspect) {
  vec2 pa = (p - a) * vec2(aspect, 1.0);
  vec2 ba = (b - a) * vec2(aspect, 1.0);
  float denom = dot(ba, ba);
  float t = denom > 0.000001 ? clamp(dot(pa, ba) / denom, 0.0, 1.0) : 0.0;
  return length(pa - ba * t);
}
`;

export const THEME_WIPE_FEATHER_PX = 6.0;

export const RESOLVE_THEME_GLSL = `
float resolveTheme(vec2 fragCoord) {
  if (uThemeWipe.w <= 0.5) {
    return clamp(uTheme, 0.0, 1.0);
  }
  float dist = length(fragCoord / max(uDpr, 0.001) - uThemeWipe.xy);
  return 1.0 - smoothstep(
    uThemeWipe.z - ${THEME_WIPE_FEATHER_PX.toFixed(1)},
    uThemeWipe.z + ${THEME_WIPE_FEATHER_PX.toFixed(1)},
    dist
  );
}
`;

export function disposeProgram(
  gl: OGLRenderingContext,
  renderer: Renderer,
  program: Program,
): void {
  const uniformCache = (
    renderer.state as { uniformLocations?: Map<WebGLUniformLocation, unknown> }
  ).uniformLocations;
  // ogl returns before assigning uniformLocations when shader linking fails
  if (program.uniformLocations) {
    for (const loc of program.uniformLocations.values()) {
      if (loc) {
        uniformCache?.delete(loc);
      }
    }
  }

  if (renderer.state.currentProgram === program.id) {
    renderer.state.currentProgram = null;
    if (!gl.isContextLost()) {
      gl.useProgram(null);
    }
  }

  if (!gl.isContextLost()) {
    if (program.vertexShader) {
      gl.deleteShader(program.vertexShader);
    }
    if (program.fragmentShader) {
      gl.deleteShader(program.fragmentShader);
    }
    program.remove();
  }
}
