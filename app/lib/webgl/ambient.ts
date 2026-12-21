import { cancelFrame, frame, type MotionValue } from "motion/react";
import { Renderer } from "ogl";

import { createRippleScene } from "~/lib/webgl/ripple";
import { createWeaveScene } from "~/lib/webgl/weave";

export type AmbientMode = "weave" | "ripple";

export interface ThemeWipeGeometry {
  x: number;
  y: number;
  scope?: {
    left: number;
    top: number;
    width: number;
    height: number;
  };
}

interface AmbientPointerStroke {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  distance: number;
}

export interface AmbientFrameState {
  dt: number;
  time: number;
  theme: number;
  themeWipeX: number;
  themeWipeY: number;
  themeWipeRadius: number;
  themeWipeActive: number;
  bufferWidth: number;
  bufferHeight: number;
  dpr: number;
  pointerX: number;
  pointerY: number;
  pointerActive: number;
  // coalesced stroke for step(); null during render()
  pointerStroke: AmbientPointerStroke | null;
  reducedMotion: boolean;
}

export interface AmbientScene {
  step?: (state: AmbientFrameState) => void;
  render: (state: AmbientFrameState) => void;
  onImpulse?: (nx: number, ny: number, strength: number) => void;
  resize?: (viewportWidth: number, viewportHeight: number) => void;
  clear?: () => void;
  dispose: () => void;
}

interface AmbientOptions {
  mode: AmbientMode;
  reducedMotion: boolean;
  paused: boolean;
  themeProgress: MotionValue<number>;
  measureThemeWipe: () => ThemeWipeGeometry | null;
}

export interface AmbientController {
  triggerThemeImpulse: () => void;
  setMode: (mode: AmbientMode) => boolean;
  setReducedMotion: (reduced: boolean) => void;
  movePointer: (clientX: number, clientY: number) => void;
  impulseAt: (clientX: number, clientY: number) => void;
  resize: () => void;
  setPaused: (paused: boolean) => void;
  dispose: () => void;
}

const RENDER = {
  maxDpr: 1.5,
  fixedStepS: 1 / 60,
  maxDeltaS: 0.05,
  maxSubsteps: 2,
} as const;

const POINTER = {
  smoothRate: 8,
  activeDecayRate: 0.45,
  jumpThreshold: 0.25,
  minMoveDist: 0.001,
  staleMs: 300,
  dormantActiveThreshold: 0.01,
  clickStrength: 0.85,
  wipeImpulseStrength: 0.5,
} as const;

// matches domain-switch.tsx default seam (10px) + margin (2px)
const DOMAIN_SEAM_MARGIN_PX = 12;

export function createAmbient(
  canvas: HTMLCanvasElement,
  options: AmbientOptions,
): AmbientController | null {
  let viewportWidth = Math.max(1, window.innerWidth);
  let viewportHeight = Math.max(1, window.innerHeight);

  const clearCanvasInlineSize = () => {
    // ogl setSize writes inline px dimensions; strip them so css owns layout
    canvas.style.removeProperty("width");
    canvas.style.removeProperty("height");
  };

  const measureViewport = () => {
    clearCanvasInlineSize();
    viewportWidth = Math.max(1, canvas.clientWidth || window.innerWidth);
    viewportHeight = Math.max(1, canvas.clientHeight || window.innerHeight);
  };

  measureViewport();

  let renderer: Renderer;
  try {
    renderer = new Renderer({
      canvas,
      width: viewportWidth,
      height: viewportHeight,
      webgl: 2,
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: true,
      powerPreference: "low-power",
      dpr: Math.min(window.devicePixelRatio || 1, RENDER.maxDpr),
    });
  } catch {
    return null;
  }

  clearCanvasInlineSize();
  if (!renderer.isWebgl2) return null;

  const gl = renderer.gl;

  let lastWidth = viewportWidth;
  let lastHeight = viewportHeight;
  let lastDpr = renderer.dpr;

  const buildScene = (mode: AmbientMode): AmbientScene | null => {
    if (gl.isContextLost()) return null;
    switch (mode) {
      case "weave":
        return createWeaveScene(gl, renderer, viewportWidth, viewportHeight);
      case "ripple":
        return createRippleScene(gl, renderer, viewportWidth, viewportHeight);
    }
  };

  let activeMode = options.mode;
  let activeScene: AmbientScene | null = buildScene(activeMode);

  let lastRenderedTheme = options.themeProgress.get();
  let reducedMotion = options.reducedMotion;
  let paused = options.paused;
  let disposed = false;
  let running = false;

  let wipeOriginNx = 0.5;
  let wipeOriginNy = 0.5;
  let wipeScope: ThemeWipeGeometry["scope"] | null = null;
  let wipeOriginCssX = 0;
  let wipeOriginCssYBottom = 0;
  let wipeMaxRadiusCss = 0;

  const applyWipeGeometry = (wipe?: ThemeWipeGeometry | null, resetMissing = false) => {
    if (wipe && viewportWidth > 0 && viewportHeight > 0) {
      wipeOriginNx = wipe.x / viewportWidth;
      wipeOriginNy = 1 - wipe.y / viewportHeight;
      wipeScope = wipe.scope ?? null;
    } else if (resetMissing) {
      wipeOriginNx = 0.5;
      wipeOriginNy = 0.5;
      wipeScope = null;
    }

    const cx = wipeOriginNx * viewportWidth;
    const cy = (1 - wipeOriginNy) * viewportHeight;
    wipeOriginCssX = cx;
    wipeOriginCssYBottom = viewportHeight - cy;

    const scope = wipeScope;
    const hasScope = scope && scope.width > 0 && scope.height > 0;
    const refCx = hasScope ? cx - scope.left : cx;
    const refCy = hasScope ? cy - scope.top : cy;
    const refW = hasScope ? scope.width : viewportWidth;
    const refH = hasScope ? scope.height : viewportHeight;
    wipeMaxRadiusCss =
      Math.max(
        Math.hypot(refCx, refCy),
        Math.hypot(refW - refCx, refCy),
        Math.hypot(refCx, refH - refCy),
        Math.hypot(refW - refCx, refH - refCy),
      ) + DOMAIN_SEAM_MARGIN_PX;
  };

  applyWipeGeometry(options.measureThemeWipe(), true);

  let elapsedSeconds = 0;
  let stepAccumulator = 0;

  const pointer = {
    x: 0.5,
    y: 0.5,
    targetX: 0.5,
    targetY: 0.5,
    active: 0,
    lastRawX: Number.NaN,
    lastRawY: Number.NaN,
    lastRawTime: 0,
  };

  let strokePending = false;
  const strokeSegment: AmbientPointerStroke = {
    fromX: 0.5,
    fromY: 0.5,
    toX: 0.5,
    toY: 0.5,
    distance: 0,
  };

  const frameState: AmbientFrameState = {
    dt: RENDER.fixedStepS,
    time: 0,
    theme: options.themeProgress.get(),
    themeWipeX: wipeOriginCssX,
    themeWipeY: wipeOriginCssYBottom,
    themeWipeRadius: 0,
    themeWipeActive: 0,
    bufferWidth: gl.canvas.width,
    bufferHeight: gl.canvas.height,
    dpr: renderer.dpr,
    pointerX: 0.5,
    pointerY: 0.5,
    pointerActive: 0,
    pointerStroke: null,
    reducedMotion,
  };

  const syncFrameState = (dt: number, includeStroke: boolean) => {
    const progress = options.themeProgress.get();
    const wiping = !reducedMotion && progress > 0.0005 && progress < 0.9995;
    if (wiping) {
      applyWipeGeometry(options.measureThemeWipe());
    }
    frameState.dt = dt;
    frameState.time = elapsedSeconds;
    frameState.theme = progress;
    frameState.themeWipeX = wipeOriginCssX;
    frameState.themeWipeY = wipeOriginCssYBottom;
    frameState.themeWipeRadius = progress * wipeMaxRadiusCss;
    frameState.themeWipeActive = wiping ? 1 : 0;
    frameState.bufferWidth = gl.canvas.width;
    frameState.bufferHeight = gl.canvas.height;
    frameState.dpr = renderer.dpr;
    frameState.pointerX = pointer.x;
    frameState.pointerY = pointer.y;
    frameState.pointerActive = pointer.active;
    frameState.pointerStroke = includeStroke && strokePending ? strokeSegment : null;
    frameState.reducedMotion = reducedMotion;
  };

  const renderScene = () => {
    if (disposed || gl.isContextLost()) return;
    syncFrameState(RENDER.fixedStepS, false);
    lastRenderedTheme = frameState.theme;
    if (!activeScene) {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return;
    }
    activeScene.render(frameState);
  };

  const advanceAmbient = (dt: number) => {
    elapsedSeconds += dt;

    const smooth = 1 - Math.exp(-POINTER.smoothRate * dt);
    pointer.x += (pointer.targetX - pointer.x) * smooth;
    pointer.y += (pointer.targetY - pointer.y) * smooth;
    pointer.active = Math.max(0, pointer.active - dt * POINTER.activeDecayRate);

    syncFrameState(dt, true);
    activeScene?.step?.(frameState);

    if (strokePending) {
      strokePending = false;
      strokeSegment.distance = 0;
    }
  };

  const onFrame = (frameData: { delta: number }) => {
    if (disposed || paused || reducedMotion || gl.isContextLost()) {
      running = false;
      cancelFrame(onFrame);
      return;
    }

    const dt = Math.min(frameData.delta / 1000, RENDER.maxDeltaS);
    stepAccumulator += dt;

    let steps = 0;
    while (stepAccumulator >= RENDER.fixedStepS && steps < RENDER.maxSubsteps) {
      advanceAmbient(RENDER.fixedStepS);
      stepAccumulator -= RENDER.fixedStepS;
      steps += 1;
    }
    if (steps === RENDER.maxSubsteps && stepAccumulator > RENDER.fixedStepS) {
      stepAccumulator = 0;
    }

    if (steps > 0 || options.themeProgress.get() !== lastRenderedTheme) {
      renderScene();
    }
  };

  const startLoop = () => {
    if (disposed || paused || reducedMotion || running || gl.isContextLost()) return;
    running = true;
    frame.render(onFrame, true);
  };

  const stopLoop = () => {
    if (!running) return;
    running = false;
    cancelFrame(onFrame);
  };

  const toNormalized = (clientX: number, clientY: number): [number, number] | null => {
    if (viewportWidth <= 0 || viewportHeight <= 0) return null;
    return [clientX / viewportWidth, 1 - clientY / viewportHeight];
  };

  const unsubscribeTheme = options.themeProgress.on("change", () => {
    if (reducedMotion && !paused && !disposed) {
      renderScene();
    }
  });

  if (!paused) {
    renderScene();
    startLoop();
  }

  return {
    triggerThemeImpulse() {
      applyWipeGeometry(options.measureThemeWipe(), true);
      if (reducedMotion || paused) return;
      activeScene?.onImpulse?.(wipeOriginNx, wipeOriginNy, POINTER.wipeImpulseStrength);
    },
    setMode(mode: AmbientMode) {
      if (activeMode === mode) return true;
      const nextScene = buildScene(mode);
      if (!nextScene) return false;
      activeMode = mode;
      activeScene?.dispose();
      activeScene = nextScene;
      strokePending = false;
      strokeSegment.distance = 0;
      renderScene();
      return true;
    },
    setReducedMotion(reduced: boolean) {
      if (reducedMotion === reduced) return;
      reducedMotion = reduced;
      if (reducedMotion) {
        stopLoop();
        activeScene?.clear?.();
        strokePending = false;
        strokeSegment.distance = 0;
        pointer.active = 0;
        renderScene();
        return;
      }
      startLoop();
    },
    movePointer(clientX: number, clientY: number) {
      if (reducedMotion || paused) return;
      const norm = toNormalized(clientX, clientY);
      if (!norm) return;

      const [nx, ny] = norm;
      const now = performance.now();
      const stale = now - pointer.lastRawTime > POINTER.staleMs || Number.isNaN(pointer.lastRawX);
      if (stale && pointer.active <= POINTER.dormantActiveThreshold) {
        pointer.x = nx;
        pointer.y = ny;
      }

      pointer.targetX = nx;
      pointer.targetY = ny;
      pointer.active = 1;

      const aspect = viewportWidth / Math.max(1, viewportHeight);
      const jumpDist = stale
        ? 0
        : Math.hypot((nx - pointer.lastRawX) * aspect, ny - pointer.lastRawY);

      if (!stale && jumpDist > POINTER.minMoveDist && jumpDist < POINTER.jumpThreshold) {
        if (!strokePending) {
          strokeSegment.fromX = pointer.lastRawX;
          strokeSegment.fromY = pointer.lastRawY;
          strokePending = true;
        }
        strokeSegment.toX = nx;
        strokeSegment.toY = ny;
        strokeSegment.distance += jumpDist;
      }

      pointer.lastRawX = nx;
      pointer.lastRawY = ny;
      pointer.lastRawTime = now;
    },
    impulseAt(clientX: number, clientY: number) {
      if (reducedMotion || paused) return;
      const norm = toNormalized(clientX, clientY);
      if (!norm) return;
      activeScene?.onImpulse?.(norm[0], norm[1], POINTER.clickStrength);
    },
    resize() {
      measureViewport();
      const nextDpr = Math.min(window.devicePixelRatio || 1, RENDER.maxDpr);
      const sizeChanged =
        viewportWidth !== lastWidth || viewportHeight !== lastHeight || nextDpr !== lastDpr;

      const progress = options.themeProgress.get();
      const wiping = !reducedMotion && progress > 0.0005 && progress < 0.9995;
      if (!sizeChanged && !wiping) return;

      if (sizeChanged) {
        lastWidth = viewportWidth;
        lastHeight = viewportHeight;
        lastDpr = nextDpr;

        renderer.dpr = nextDpr;
        renderer.setSize(viewportWidth, viewportHeight);
        clearCanvasInlineSize();
        activeScene?.resize?.(viewportWidth, viewportHeight);
      }

      applyWipeGeometry(options.measureThemeWipe());

      if (!gl.isContextLost()) {
        renderScene();
      }
    },
    setPaused(nextPaused: boolean) {
      if (paused === nextPaused) return;
      paused = nextPaused;
      if (paused) {
        stopLoop();
        strokePending = false;
        strokeSegment.distance = 0;
        return;
      }
      stepAccumulator = 0;
      renderScene();
      startLoop();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      stopLoop();
      unsubscribeTheme();
      activeScene?.dispose();
      activeScene = null;
    },
  };
}
