import { useAtom, useAtomValue } from "jotai";
import { Waves, Wind } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import { useReducedMotion } from "motion/react";

import { Button } from "~/components/ui/button";
import { useDomainSwitch } from "~/components/ui/domain-switch";
import { INTERACTIVE_SELECTOR } from "~/config/site";
import {
  createAmbient,
  type AmbientController,
  type ThemeWipeGeometry,
} from "~/lib/webgl/ambient";
import { ambientModeAtom, darkAtom } from "~/state/ui";

function measureThemeWipe(): ThemeWipeGeometry | null {
  const toggle = document.querySelector<HTMLElement>("[data-theme-origin]");
  if (!toggle) return null;
  const rect = toggle.getBoundingClientRect();
  if (rect.width <= 0 && rect.height <= 0) return null;

  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  const scope = document.querySelector<HTMLElement>("[data-domain-scope]");
  if (!scope) {
    return { x, y };
  }

  const scopeRect = scope.getBoundingClientRect();
  return {
    x,
    y,
    scope: {
      left: scopeRect.left,
      top: scopeRect.top,
      width: scopeRect.width,
      height: scopeRect.height,
    },
  };
}

export function Ambient() {
  const dark = useAtomValue(darkAtom);
  const [mode, setMode] = useAtom(ambientModeAtom);
  const { progress: themeProgress } = useDomainSwitch();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const statusRef = useRef<HTMLSpanElement>(null);
  const controllerRef = useRef<AmbientController | null>(null);
  const reducedMotion = useReducedMotion() ?? false;
  // keep latest state for webglcontextrestored without rebinding listeners
  const latestRef = useRef({ dark, mode, reducedMotion });
  const prevDarkRef = useRef(dark);
  const prevModeRef = useRef(mode);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const mountController = () => {
      controllerRef.current?.dispose();
      const next = createAmbient(canvas, {
        mode: latestRef.current.mode,
        reducedMotion: latestRef.current.reducedMotion,
        paused: document.hidden,
        themeProgress,
        measureThemeWipe,
      });
      prevDarkRef.current = latestRef.current.dark;
      controllerRef.current = next;
    };

    mountController();

    const onResize = () => {
      controllerRef.current?.resize();
    };
    const onVisibilityChange = () => {
      controllerRef.current?.setPaused(document.hidden);
    };
    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      controllerRef.current?.movePointer(event.clientX, event.clientY);
    };
    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      if (event.target instanceof Element && event.target.closest(INTERACTIVE_SELECTOR)) {
        return;
      }
      controllerRef.current?.impulseAt(event.clientX, event.clientY);
    };
    const onContextLost = (event: Event) => {
      event.preventDefault();
      controllerRef.current?.dispose();
      controllerRef.current = null;
    };

    const resizeObserver = new ResizeObserver(onResize);
    resizeObserver.observe(canvas);

    window.addEventListener("resize", onResize);
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerdown", onPointerDown, { passive: true });
    document.addEventListener("visibilitychange", onVisibilityChange);
    canvas.addEventListener("webglcontextlost", onContextLost);
    canvas.addEventListener("webglcontextrestored", mountController);

    return () => {
      resizeObserver.disconnect();
      window.removeEventListener("resize", onResize);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", mountController);
      controllerRef.current?.dispose();
      controllerRef.current = null;
    };
  }, [themeProgress]);

  useLayoutEffect(() => {
    latestRef.current = { dark, mode, reducedMotion };
    const darkChanged = prevDarkRef.current !== dark;
    const modeChanged = prevModeRef.current !== mode;
    prevDarkRef.current = dark;

    const controller = controllerRef.current;
    if (!controller) return;

    controller.setReducedMotion(reducedMotion);
    if (darkChanged) {
      controller.triggerThemeImpulse();
    }

    const switched = controller.setMode(mode);
    if (!switched) {
      if (mode !== "weave") {
        setMode("weave");
      }
      return;
    }

    if (modeChanged) {
      prevModeRef.current = mode;
      if (statusRef.current) {
        statusRef.current.textContent = `Ambient mode: ${mode}`;
      }
    }
  }, [dark, mode, reducedMotion, setMode]);

  return (
    <>
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-10 size-full"
      />
      <span ref={statusRef} role="status" aria-live="polite" className="sr-only" />
    </>
  );
}

const AMBIENT_ICON = {
  weave: Wind,
  ripple: Waves,
} as const;

export function AmbientToggle() {
  const [mode, setMode] = useAtom(ambientModeAtom);

  const nextMode = mode === "weave" ? "ripple" : "weave";
  const ModeIcon = AMBIENT_ICON[mode];

  return (
    <Button
      type="button"
      variant="outline"
      size="icon"
      data-redline="ambient-toggle"
      aria-label={`Ambient mode: ${mode}, switch to ${nextMode}`}
      onClick={() => setMode(nextMode)}
      className="cursor-pointer text-muted-foreground active:scale-95 active:not-aria-[haspopup]:translate-y-0"
    >
      <ModeIcon className="size-4" aria-hidden="true" />
    </Button>
  );
}
