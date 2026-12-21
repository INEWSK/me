"use client";

import * as React from "react";
import {
  AnimatePresence,
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
  useTransform,
  type MotionValue,
} from "motion/react";

import { cn } from "~/lib/utils";

/**
 * Keep:
 * - Every number glides on its own motion value (`useGlide`) and positions snap to whole device
 *   pixels, so the box, lines and labels move together and stay crisp without re-rendering.
 * - The scene only re-renders when its measurements change (compared as JSON); scrolling and
 *   resizing remeasure once per frame and jump there, without a glide.
 * - A fast pointer moves the box only after it rests for `hoverDelay`; a slow one moves it at
 *   once, so sweeping across nested elements doesn't flicker.
 * - A line that wasn't there before draws outward from the edge it measures with `clip-path`,
 *   and its label fades in after it; a line already shown just glides.
 * - Reduced motion skips every glide and draw, so values jump; only the short fades in and out stay.
 */
const TIMING = {
  /** The box, lines and labels gliding to a new element, in seconds (the `duration` prop). */
  duration: 0.2,
  /** That glide: a spring with no bounce, over `duration`. */
  glide: { type: "spring", bounce: 0 },
  /** A line drawing outward the first time. */
  draw: { duration: 0.3, ease: [0.22, 1, 0.36, 1] },
  /** The box, hatches, guides, spec card and labels fading in and out. */
  fade: { duration: 0.12, ease: "easeOut" },
  /** A new line's label waiting for the line to draw before it fades in, in seconds. */
  labelDelay: 0.14,
  /** How long a fast pointer rests on an element before the box moves to it, in seconds (the
   *  `hoverDelay` prop). */
  hoverDelay: 0.09,
  /** How long the tour holds on each stop, in seconds (the `tourInterval` prop). */
  tourInterval: 2.5,
  /** After the pointer leaves, before the tour picks up again, in ms. */
  resume: 2000,
} as const;

/* ─────────────────────────────────────────────────────────
 * REDLINE STORYBOARD
 *
 *  point    once the pointer settles on an element, a 1px box
 *           with corner handles lands on it, its size in a pill
 *           underneath. Padding is hatched and labeled per side,
 *           gaps between flex and grid children are hatched and
 *           labeled once, and red lines measure the space to the
 *           nearest neighbor or the parent's edge
 *  glide    pointing at another element carries all of it there
 *           on one quick spring: the box resizes on the way, the
 *           lines and hatches follow, and their numbers tick to
 *           the new values. A line that wasn't there before draws
 *           outward from the edge it measures. Sweeping across
 *           nested elements doesn't flicker: the box moves once
 *           the pointer slows or settles
 *  text     with spec, a card beside text gives its font, size
 *           and line height, weight, letter spacing and color
 *  pin      a click pins the element, instead of pressing it.
 *           Hold Alt (Option) and point at another to measure
 *           between the two; when they don't overlap on an axis,
 *           dashed guides carry its edges out to the lines
 *  leave    everything fades out quickly, unless something is
 *           pinned
 *  tour     with nobody pointing, it walks a list of elements on
 *           its own while on screen. The pointer coming in stops
 *           it, and it picks up again 2s after the pointer leaves
 *  keys     ↑ parent, ↓ first child, ←/→ siblings. Enter pins;
 *           moving on then measures between the two. Esc clears
 *  touch    a tap selects, a tap on another element measures
 *           between them, a tap outside clears
 *  reduced  no glides or drawing: everything moves at once
 * ───────────────────────────────────────────────────────── */

const REDLINE = {
  slow: 0.3, // px/ms; a pointer moving slower than this moves the box at once
  pill: 24, // px a size pill needs below or above its box
  card: 12, // px between a box and the spec card beside it
} as const;

const COLORS = {
  selection: "#0C8CE9",
  distance: "#F24822",
  spacing: "#C026D3",
};

const PILL =
  "rounded-[3px] px-1 py-px text-[11px]/[14px] font-medium whitespace-nowrap text-white tabular-nums";

const HATCH =
  "repeating-linear-gradient(-45deg, color-mix(in srgb, var(--redline-space) 34%, transparent) 0 1px, transparent 1px 5px), linear-gradient(color-mix(in srgb, var(--redline-space) 6%, transparent), color-mix(in srgb, var(--redline-space) 6%, transparent))";

// Each line is revealed from the edge it measures, outward.
const DRAW_FROM = {
  top: "inset(100% 0% 0% 0%)",
  right: "inset(0% 100% 0% 0%)",
  bottom: "inset(0% 0% 100% 0%)",
  left: "inset(0% 0% 0% 100%)",
} as const;
const DRAWN = "inset(0% 0% 0% 0%)";

type Side = "top" | "right" | "bottom" | "left";
const SIDES: Side[] = ["top", "right", "bottom", "left"];

type Rect = { x: number; y: number; w: number; h: number };
/** A hatched area: padding or a gap. `axis` is the dimension its value measures. */
type Strip = {
  key: string;
  rect: Rect;
  value: number;
  axis: "x" | "y";
  label: boolean;
  /** A column gap too narrow for its label puts it above. */
  above?: boolean;
};
/**
 * A distance line, starting at (x, y) and running `length` down (top, bottom) or across (left, right).
 * `span` is the range it can slide along to keep clear of other labels; `edge` means it ends at the
 * parent's edge. Its label sits beside it (`side`), on the other side (`flip`), or past its outer end.
 */
type Line = {
  key: string;
  side: Side;
  x: number;
  y: number;
  length: number;
  span: [number, number];
  edge: boolean;
  tag: "side" | "flip" | "end";
};
type Guide = { key: string; axis: "x" | "y"; x: number; y: number; length: number };

type Scene = {
  main: Rect;
  other: Rect | null;
  strips: Strip[];
  lines: Line[];
  guides: Guide[];
  text: RedlineText | null;
  pill: "below" | "above" | "inside";
  /** Where the text spec card goes, and how far from the box. */
  card: { side: "right" | "left" | "below"; offset: number } | null;
};

type Point = { el: Element; via: "mouse" | "key" | "touch" | "tour"; to?: Element | null };

type Tokens = Record<number, string>;

/** The font of a text element, as `RedlineSelection.text` reports it. */
export interface RedlineText {
  /** The first family in the font stack, e.g. "Inter". */
  font: string;
  size: number;
  /** In px, or null for `line-height: normal`. */
  lineHeight: number | null;
  weight: number;
  /** As a percentage of the font size, the way Figma shows it: -0.16px on 16px text is -1. */
  letterSpacing: number;
  /** Hex, with an alpha pair when it isn't opaque. */
  color: string;
}

/** What `onSelect` reports about the selected element. Sizes are CSS pixels. */
export interface RedlineSelection {
  element: Element;
  /** The element's `data-redline` name, if it has one. */
  name: string | null;
  width: number;
  height: number;
  padding: Record<Side, number>;
  /** The row and column gap of a flex or grid container, otherwise null. */
  gap: { row: number; column: number } | null;
  /** Space to the nearest neighbor, or to the parent's edge, on each side that has any. */
  spacing: Partial<Record<Side, number>>;
  /** The font, for elements with text of their own; otherwise null. */
  text: RedlineText | null;
}

/** A tour stop: one element's `data-redline` name, or two names to measure between. */
export type RedlineTourStep = string | [string, string];

/* ── Formatting ─────────────────────────────────────────── */

/** Whole pixels, or one decimal when the layout isn't on whole pixels. */
const px = (value: number) => {
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
};

const named = (value: number, tokens?: Tokens) => tokens?.[Number(px(value))] ?? px(value);

const percent = (value: number) => {
  const rounded = Math.round(value * 10) / 10;
  return rounded === 0 ? "0%" : `${rounded < 0 ? "−" : ""}${Math.abs(rounded)}%`;
};

let paint: CanvasRenderingContext2D | null | undefined;
const hexes = new Map<string, string>();

/** Any CSS color (Tailwind's oklch included) as hex. */
function hexOf(color: string) {
  const known = hexes.get(color);
  if (known) return known;
  paint ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!paint) return color;
  paint.clearRect(0, 0, 1, 1);
  paint.fillStyle = color;
  paint.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = paint.getImageData(0, 0, 1, 1).data;
  const pair = (n: number) => n.toString(16).padStart(2, "0");
  const hex = `#${pair(r)}${pair(g)}${pair(b)}${a < 255 ? pair(a) : ""}`.toUpperCase();
  hexes.set(color, hex);
  return hex;
}

function fontOf(family: string) {
  const first = family.split(",")[0].trim().replace(/^["']|["']$/g, "");
  const hashed = /^__(.+?)_[\da-f]{5,}$/i.exec(first); // next/font's "__Inter_a1b2c3"
  return (hashed ? hashed[1].replace(/_/g, " ") : first) || "sans-serif";
}

const specOf = (text: RedlineText) => [
  text.font,
  `${px(text.size)}/${text.lineHeight == null ? "Auto" : px(text.lineHeight)}`,
  String(text.weight),
  percent(text.letterSpacing),
  text.color,
];

function nameOf(el: Element) {
  const label =
    el.getAttribute("data-redline") ?? el.getAttribute("aria-label") ?? el.getAttribute("alt");
  if (label) return label;
  const text = el.textContent?.trim().replace(/\s+/g, " ");
  if (text) return text.length > 32 ? `${text.slice(0, 31)}…` : text;
  return el.tagName.toLowerCase();
}

/* ── Measuring ──────────────────────────────────────────── */

const right = (r: Rect) => r.x + r.w;
const bottom = (r: Rect) => r.y + r.h;
const overlap = (a0: number, a1: number, b0: number, b1: number) =>
  Math.min(a1, b1) - Math.max(a0, b0);

/**
 * The root's padding box in the viewport, so rects can be measured in its own coordinates.
 * `clips` when it scrolls or hides overflow, so labels have to stay inside it.
 */
type Frame = {
  left: number;
  top: number;
  scale: number;
  x: number;
  y: number;
  width: number;
  height: number;
  clips: boolean;
};

function frameOf(root: HTMLElement): Frame {
  const r = root.getBoundingClientRect();
  const scale = root.offsetWidth > 0 ? r.width / root.offsetWidth || 1 : 1;
  return {
    left: r.left + root.clientLeft * scale,
    top: r.top + root.clientTop * scale,
    scale,
    x: root.scrollLeft,
    y: root.scrollTop,
    width: root.clientWidth,
    height: root.clientHeight,
    clips: getComputedStyle(root).overflow !== "visible",
  };
}

function rectOf(frame: Frame, el: Element): Rect {
  const r = el.getBoundingClientRect();
  return {
    x: (r.left - frame.left) / frame.scale + frame.x,
    y: (r.top - frame.top) / frame.scale + frame.y,
    w: r.width / frame.scale,
    h: r.height / frame.scale,
  };
}

const sides = (cs: CSSStyleDeclaration, name: (side: Side) => string) =>
  SIDES.map((side) => parseFloat(cs.getPropertyValue(name(side))) || 0) as [
    number,
    number,
    number,
    number,
  ];

const inset = (r: Rect, [t, ri, b, l]: number[]): Rect => ({
  x: r.x + l,
  y: r.y + t,
  w: Math.max(0, r.w - l - ri),
  h: Math.max(0, r.h - t - b),
});

/** Whether an element can be measured: inside the root, not inert/overlay, matching the selector, and not empty. */
function isPart(el: Element, root: HTMLElement, selector: string) {
  if (el === root || el.closest("[data-redline-ui], [inert]") || !el.matches(selector)) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 || r.height > 0;
}

/** The measurable element at a pointer target. An icon counts as one piece, not its paths. */
function partAt(target: EventTarget | null, root: HTMLElement, selector: string) {
  let el = target instanceof Element ? target : null;
  if (el instanceof SVGElement) {
    let svg = el instanceof SVGSVGElement ? el : el.ownerSVGElement;
    while (svg?.ownerSVGElement) svg = svg.ownerSVGElement;
    el = svg ?? el;
  }
  for (; el && el !== root && root.contains(el); el = el.parentElement) {
    if (isPart(el, root, selector)) return el;
  }
  return null;
}

function parentPart(el: Element, root: HTMLElement, selector: string) {
  for (let p = el.parentElement; p && p !== root; p = p.parentElement) {
    if (isPart(p, root, selector)) return p;
  }
  return null;
}

/** The nearest measurable descendants: through wrappers that don't match, never into an icon. */
function childParts(of: Element, root: HTMLElement, selector: string) {
  const parts: Element[] = [];
  const walk = (node: Element) => {
    for (const child of Array.from(node.children)) {
      if (child.hasAttribute("data-redline-ui") || child.hasAttribute("inert")) continue;
      if (isPart(child, root, selector)) parts.push(child);
      else if (!(child instanceof SVGElement)) walk(child);
    }
  };
  walk(of);
  return parts;
}

/** A flex container's items, in order, without absolutely positioned or hidden ones. */
function flexItems(el: Element): Element[] {
  return Array.from(el.children).flatMap((child) => {
    if (child.hasAttribute("data-redline-ui")) return [];
    const cs = getComputedStyle(child);
    if (cs.display === "contents") return flexItems(child);
    if (cs.display === "none" || cs.position === "absolute" || cs.position === "fixed") return [];
    return [child];
  });
}

function gapsOf(frame: Frame, el: Element, cs: CSSStyleDeclaration, content: Rect): Strip[] {
  if (cs.display.endsWith("grid")) {
    const strips: Strip[] = [];
    const lanes = (tracks: string, gap: number, start: number, room: number, align: string, axis: "x" | "y") => {
      const sizes = Array.from(tracks.matchAll(/(-?[\d.]+)px/g), (m) => parseFloat(m[1]));
      if (sizes.length < 2 || !(gap >= 0.5)) return;
      const total = sizes.reduce((sum, size) => sum + size, 0) + gap * (sizes.length - 1);
      let at = start + (align.includes("center") ? (room - total) / 2 : align.includes("end") ? room - total : 0);
      for (let i = 0; i < sizes.length - 1; i++) {
        at += sizes[i];
        strips.push({
          key: `${axis === "x" ? "col" : "row"}-${i}`,
          rect:
            axis === "x"
              ? { x: at, y: content.y, w: gap, h: content.h }
              : { x: content.x, y: at, w: content.w, h: gap },
          value: gap,
          axis,
          label: i === 0,
        });
        at += gap;
      }
    };
    lanes(cs.gridTemplateColumns, parseFloat(cs.columnGap), content.x, content.w, cs.justifyContent, "x");
    lanes(cs.gridTemplateRows, parseFloat(cs.rowGap), content.y, content.h, cs.alignContent, "y");
    return strips;
  }

  if (!cs.display.endsWith("flex")) return [];
  const row = cs.flexDirection.startsWith("row");
  const wraps = cs.flexWrap !== "nowrap";
  const items = flexItems(el)
    .map((item) => rectOf(frame, item))
    .filter((r) => r.w > 0 || r.h > 0);
  const strips: Strip[] = [];
  for (let i = 1; i < items.length; i++) {
    const a = items[i - 1];
    const b = items[i];
    // Main axis start and end, then cross axis start and end.
    const span = (r: Rect) =>
      row ? [r.x, right(r), r.y, bottom(r)] : [r.y, bottom(r), r.x, right(r)];
    const [a0, a1, ac0, ac1] = span(a);
    const [b0, b1, bc0, bc1] = span(b);
    if (overlap(ac0, ac1, bc0, bc1) <= 0) continue; // a new flex line
    const [from, to] = b0 >= a1 - 0.5 ? [a1, b0] : a0 >= b1 - 0.5 ? [b1, a0] : [0, 0];
    if (to - from < 0.5) continue;
    const c0 = wraps ? Math.min(ac0, bc0) : row ? content.y : content.x;
    const c1 = wraps ? Math.max(ac1, bc1) : row ? bottom(content) : right(content);
    strips.push({
      key: `gap-${strips.length}`,
      rect: row ? { x: from, y: c0, w: to - from, h: c1 - c0 } : { x: c0, y: from, w: c1 - c0, h: to - from },
      value: to - from,
      axis: row ? "x" : "y",
      label: true,
    });
  }
  // Equal gaps are labeled once.
  const even = strips.every((s) => Math.abs(s.value - strips[0].value) < 0.05);
  return strips.map((s, i) => ({ ...s, label: !even || i === 0 }));
}

/** Space from each side of a box to its nearest neighbor across from it, or else the parent's edge. */
function spaceAround(box: Rect, siblings: Rect[], within: Rect): Line[] {
  const lines: Line[] = [];
  for (const side of SIDES) {
    const vertical = side === "top" || side === "bottom";
    const before = side === "top" || side === "left";
    const lo = (r: Rect) => (vertical ? r.y : r.x);
    const hi = (r: Rect) => (vertical ? bottom(r) : right(r));
    const across = (r: Rect): [number, number] => (vertical ? [r.x, right(r)] : [r.y, bottom(r)]);
    const [b0, b1] = across(box);
    let edge = before ? lo(within) : hi(within);
    let span: [number, number] = [b0, b1];
    let neighbor = false;
    for (const s of siblings) {
      const [s0, s1] = across(s);
      const shared: [number, number] = [Math.max(b0, s0), Math.min(b1, s1)];
      if (shared[1] - shared[0] < 0.5) continue;
      const nearer = before
        ? hi(s) <= lo(box) + 0.5 && hi(s) > edge
        : lo(s) >= hi(box) - 0.5 && lo(s) < edge;
      if (!nearer) continue;
      edge = before ? hi(s) : lo(s);
      span = shared;
      neighbor = true;
    }
    const from = before ? edge : hi(box);
    const length = before ? lo(box) - edge : edge - hi(box);
    if (length < 0.5) continue;
    const at = (span[0] + span[1]) / 2;
    lines.push({
      key: side,
      side,
      x: vertical ? at : from,
      y: vertical ? from : at,
      length,
      span,
      edge: !neighbor,
      tag: "side",
    });
  }
  return lines;
}

/** Figma's Alt measurement from a (pinned) to b. Guides are added once the lines are placed. */
function between(a: Rect, b: Rect): Line[] {
  const lines: Line[] = [];
  const ox = overlap(a.x, right(a), b.x, right(b));
  const oy = overlap(a.y, bottom(a), b.y, bottom(b));
  // Lines run through the shared range, or from a's middle when there's none.
  const spanX: [number, number] = ox > 0 ? [Math.max(a.x, b.x), Math.min(right(a), right(b))] : [a.x, right(a)];
  const spanY: [number, number] = oy > 0 ? [Math.max(a.y, b.y), Math.min(bottom(a), bottom(b))] : [a.y, bottom(a)];
  const add = (side: Side, from: number, to: number) => {
    const length = to - from;
    if (length < 0.5) return;
    const vertical = side === "top" || side === "bottom";
    const span = vertical ? spanX : spanY;
    const at = (span[0] + span[1]) / 2;
    lines.push({
      key: `m-${side}`,
      side,
      x: vertical ? at : from,
      y: vertical ? from : at,
      length,
      span,
      edge: false,
      tag: "side",
    });
  };

  if (ox > 0 && oy > 0) {
    // Overlapping or nested: the space between matching edges.
    add("left", Math.min(a.x, b.x), Math.max(a.x, b.x));
    add("right", Math.min(right(a), right(b)), Math.max(right(a), right(b)));
    add("top", Math.min(a.y, b.y), Math.max(a.y, b.y));
    add("bottom", Math.min(bottom(a), bottom(b)), Math.max(bottom(a), bottom(b)));
    return lines;
  }
  if (b.x >= right(a)) add("right", right(a), b.x);
  else if (right(b) <= a.x) add("left", right(b), a.x);
  if (b.y >= bottom(a)) add("bottom", bottom(a), b.y);
  else if (bottom(b) <= a.y) add("top", bottom(b), a.y);
  return lines;
}

/** Where a line misses b on the other axis, a dashed guide carries b's edge out to it. */
function guidesTo(b: Rect, lines: Line[]): Guide[] {
  return lines.flatMap((line): Guide[] => {
    const vertical = line.side === "top" || line.side === "bottom";
    const at = vertical ? line.x : line.y;
    const [b0, b1] = vertical ? [b.x, right(b)] : [b.y, bottom(b)];
    if (at >= b0 - 0.5 && at <= b1 + 0.5) return [];
    const end = line.side === "right" || line.side === "bottom" ? (vertical ? line.y : line.x) + line.length : vertical ? line.y : line.x;
    const near = at < b0 ? b0 : b1;
    const from = Math.min(at, near);
    const length = Math.abs(near - at);
    return [
      vertical
        ? { key: `g-${line.side}`, axis: "x", x: from, y: end, length }
        : { key: `g-${line.side}`, axis: "y", x: end, y: from, length },
    ];
  });
}

const labelWidth = (text: string) => text.length * 6.5 + 8;

/**
 * Keep labels off each other: a line slides along its span to clear the padding label on its
 * side and the size pill, and a short line ending at the parent's edge puts its label past it.
 */
function placeLines(lines: Line[], box: Rect, strips: Strip[], pill: Scene["pill"], tokens?: Tokens) {
  const pillHalf = labelWidth(`${px(box.w)} × ${px(box.h)}`) / 2 + 6;
  return lines.map((line): Line => {
    const vertical = line.side === "top" || line.side === "bottom";
    const center = vertical ? box.x + box.w / 2 : box.y + box.h / 2;
    let keep = strips.some((strip) => strip.key === `pad-${line.side}` && strip.label)
      ? vertical
        ? 16
        : 12
      : 0;
    if ((line.side === "bottom" && pill === "below") || (line.side === "top" && pill === "above")) {
      keep = Math.max(keep, pillHalf);
    }
    let at = vertical ? line.x : line.y;
    let tag: Line["tag"] = "side";
    const [s0, s1] = line.span;
    if (keep && Math.abs(at - center) < keep) {
      if (center + keep <= s1 - 1) at = center + keep;
      else if (center - keep >= s0 + 1) {
        at = center - keep;
        tag = "flip";
      }
    }
    if (!vertical && line.edge && line.length < labelWidth(named(line.length, tokens)) + 12) tag = "end";
    return vertical ? { ...line, x: at, tag } : { ...line, y: at, tag };
  });
}

function textOf(el: Element, cs: CSSStyleDeclaration): RedlineText | null {
  const own = Array.from(el.childNodes).some(
    (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
  );
  if (!own) return null;
  const size = parseFloat(cs.fontSize) || 0;
  const tracking = cs.letterSpacing === "normal" ? 0 : parseFloat(cs.letterSpacing) || 0;
  return {
    font: fontOf(cs.fontFamily),
    size,
    lineHeight: cs.lineHeight === "normal" ? null : parseFloat(cs.lineHeight),
    weight: Number(cs.fontWeight) || 400,
    letterSpacing: size ? (tracking / size) * 100 : 0,
    color: hexOf(cs.color),
  };
}

/** Everything about one element: its box, padding, gaps and the space around it. */
function inspect(root: HTMLElement, frame: Frame, el: Element, selector: string) {
  const box = rectOf(frame, el);
  const cs = getComputedStyle(el);
  const border = sides(cs, (side) => `border-${side}-width`);
  const [pt, pr, pb, pl] = sides(cs, (side) => `padding-${side}`);
  const inner = inset(box, border);
  const content = inset(inner, [pt, pr, pb, pl]);

  // Top and bottom padding run the full width; left and right fit between them.
  const pads: [Side, Rect, number][] = [
    ["top", { ...inner, h: pt }, pt],
    ["right", { x: right(inner) - pr, y: inner.y + pt, w: pr, h: inner.h - pt - pb }, pr],
    ["bottom", { ...inner, y: bottom(inner) - pb, h: pb }, pb],
    ["left", { x: inner.x, y: inner.y + pt, w: pl, h: inner.h - pt - pb }, pl],
  ];
  const strips: Strip[] = pads
    .filter(([, rect, value]) => value >= 0.5 && rect.w > 0 && rect.h > 0)
    .map(([side, rect, value]) => ({
      key: `pad-${side}`,
      rect,
      value,
      axis: side === "top" || side === "bottom" ? "y" : "x",
      label: true,
    }));
  strips.push(...gapsOf(frame, el, cs, content));

  const parent = parentPart(el, root, selector);
  const siblings = childParts(parent ?? root, root, selector)
    .filter((sibling) => sibling !== el)
    .map((sibling) => rectOf(frame, sibling));
  const within = parent
    ? inset(rectOf(frame, parent), sides(getComputedStyle(parent), (side) => `border-${side}-width`))
    : { x: frame.x, y: frame.y, w: frame.width, h: frame.height }; // the root's visible padding box

  const flowing = cs.display.endsWith("flex") || cs.display.endsWith("grid");
  return {
    box,
    parent,
    strips,
    lines: spaceAround(box, siblings, within),
    padding: { top: pt, right: pr, bottom: pb, left: pl },
    gap: flowing ? { row: parseFloat(cs.rowGap) || 0, column: parseFloat(cs.columnGap) || 0 } : null,
    text: textOf(el, cs),
  };
}

type Look = ReturnType<typeof inspect>;

function sceneOf(
  frame: Frame,
  look: Look,
  other: Rect | null,
  measuring: boolean,
  spec: boolean,
  tokens?: Tokens,
): Scene {
  const box = look.box;
  const view = { x: frame.x, y: frame.y, r: frame.x + frame.width, b: frame.y + frame.height };
  const pill =
    !frame.clips || bottom(box) + REDLINE.pill <= view.b
      ? "below"
      : box.y - REDLINE.pill >= view.y
        ? "above"
        : "inside";
  if (other && measuring) {
    const lines = placeLines(between(box, other), box, [], pill, tokens);
    return { main: box, other, strips: [], lines, guides: guidesTo(other, lines), text: null, pill, card: null };
  }

  const strips = look.strips.map((strip) =>
    strip.axis === "x" && !strip.key.startsWith("pad") && labelWidth(named(strip.value, tokens)) > strip.rect.w + 4
      ? { ...strip, above: true }
      : strip,
  );
  const lines = placeLines(look.lines, box, strips, pill, tokens);
  // The spec card goes beside the box, past the distance line on that side, or else under it.
  const text = spec ? look.text : null;
  let card: Scene["card"] = null;
  if (text) {
    const width = labelWidth(specOf(text).join(" · ")) + 32;
    const past = (side: Side) => {
      const line = lines.find((l) => l.side === side);
      if (!line) return REDLINE.card;
      return line.length + (line.tag === "end" ? labelWidth(named(line.length, tokens)) + 6 : 0) + REDLINE.card;
    };
    const r = past("right");
    const l = past("left");
    card =
      view.r - right(box) - r >= width
        ? { side: "right", offset: r }
        : box.x - view.x - l >= width
          ? { side: "left", offset: l }
          : { side: "below", offset: 0 };
  }
  return { main: box, other, strips, lines, guides: [], text, pill, card };
}

const round = (value: number) => Math.round(value * 10) / 10;

function selectionOf(el: Element, look: Look): RedlineSelection {
  return {
    element: el,
    name: el.getAttribute("data-redline"),
    width: round(look.box.w),
    height: round(look.box.h),
    padding: look.padding,
    gap: look.gap,
    spacing: Object.fromEntries(look.lines.map((line) => [line.side, round(line.length)])),
    text: look.text,
  };
}

/* ── Redline ────────────────────────────────────────────── */

export interface RedlineColors {
  /** The selection box, its handles and size pill. */
  selection?: string;
  /** Distance lines, guides and their labels. */
  distance?: string;
  /** Padding and gap hatching and their labels. */
  spacing?: string;
}

export interface RedlineProps extends Omit<React.HTMLAttributes<HTMLDivElement>, "onSelect"> {
  /** Elements to walk through on their own while nobody is pointing, by `data-redline` name. A pair of names measures between the two. */
  tour?: RedlineTourStep[];
  /** Names for pixel values, so spacing labels read "space-4" instead of "16". */
  tokens?: Tokens;
  /** Show a card beside text elements with their font, size, line height, weight, letter spacing and color. */
  spec?: boolean;
  /** Which elements can be measured. Any element inside by default. */
  selector?: string;
  /** Called when the selected element changes, with its measurements, or with null when nothing is selected. */
  onSelect?: (selection: RedlineSelection | null) => void;
  /** Overrides for the selection, distance and spacing colors. */
  colors?: RedlineColors;
  /** Seconds the box, lines and labels take to glide to a new element. */
  duration?: number;
  /** Seconds the pointer rests on an element before the box moves to it, when it arrives moving fast. */
  hoverDelay?: number;
  /** Seconds the tour holds on each stop. */
  tourInterval?: number;
  /** Whether pointer/keyboard inspection is active. */
  active?: boolean;
  /** Descendant elements matching this selector remain clickable instead of pinning on plain click (Alt+Click still pins). */
  interactiveSelector?: string;
}

type Live = {
  point: Point | null;
  pinned: Element | null;
  alt: boolean;
  inside: boolean;
  focused: boolean;
  /** The element last reported through onSelect. */
  shown: Element | null;
  scene: string;
  observer: ResizeObserver | null;
  observed: Element[];
  pointer: { x: number; y: number; t: number; speed: number; timer: number; kind: string };
  tour: { step: number; inView: boolean; idle: boolean; timer: number; resume: number };
};

/**
 * Figma-style redlines for any layout. Point at an element to see its size,
 * padding and gaps; pin one and hold Alt to measure the distance to another.
 */
export function Redline({
  tour,
  tokens,
  spec = false,
  selector = "*",
  onSelect,
  colors,
  duration = TIMING.duration,
  hoverDelay = TIMING.hoverDelay,
  tourInterval = TIMING.tourInterval,
  active = true,
  interactiveSelector,
  className,
  style,
  children,
  "aria-label": ariaLabel = "Measurements",
  onPointerEnter,
  onPointerMove,
  onPointerLeave,
  onPointerDown,
  onMouseDownCapture,
  onClickCapture,
  onKeyDown,
  onFocus,
  onBlur,
  ...props
}: RedlineProps) {
  const rootRef = React.useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion() ?? false;
  const [scene, setScene] = React.useState<(Scene & { instant: boolean }) | null>(null);
  const [message, setMessage] = React.useState("");
  const hintId = React.useId();

  const latest = React.useRef({ tour, spec, selector, tokens, onSelect, active, interactiveSelector });
  React.useLayoutEffect(() => {
    latest.current = { tour, spec, selector, tokens, onSelect, active, interactiveSelector };
  });

  const live = React.useRef<Live>({
    point: null,
    pinned: null,
    alt: false,
    inside: false,
    focused: false,
    shown: null,
    scene: "null",
    observer: null,
    observed: [],
    pointer: { x: NaN, y: NaN, t: 0, speed: Infinity, timer: 0, kind: "mouse" },
    tour: { step: 0, inView: false, idle: true, timer: 0, resume: 0 },
  });

  /** Measure what's pointed at and redraw. `instant` skips the glide, for scrolling and resizing. */
  const refresh = (instant = false) => {
    const root = rootRef.current;
    if (!root) return;
    const s = live.current;
    const { spec, selector, tokens, onSelect } = latest.current;
    const alive = (el: Element | null | undefined) =>
      el?.isConnected && root.contains(el) && !el.closest("[inert]") ? el : null;
    s.pinned = alive(s.pinned);
    if (s.point && !alive(s.point.el)) s.point = null;

    // What gets the box, and what it's measured against.
    const p = s.point;
    let main = p?.el ?? null;
    let other = p?.via === "tour" ? alive(p.to) : null;
    let measuring = !!other;
    if (s.pinned) {
      main = s.pinned;
      other = p && p.el !== s.pinned ? p.el : null;
      measuring = !!other && (p?.via !== "mouse" || s.alt);
    }

    let next: Scene | null = null;
    let look: Look | null = null;
    if (main) {
      const frame = frameOf(root);
      look = inspect(root, frame, main, selector);
      next = sceneOf(frame, look, other && rectOf(frame, other), measuring, spec, tokens);
    }
    if (main !== s.shown) {
      s.shown = main;
      onSelect?.(main && look ? selectionOf(main, look) : null);
    }
    const json = JSON.stringify(next);
    if (json !== s.scene) {
      s.scene = json;
      setScene(next && { ...next, instant });
    }

    // Follow the size of everything the scene depends on.
    const watch = [root, main, look?.parent, other].filter((el): el is Element => !!el);
    const moved = watch.length !== s.observed.length || watch.some((el, i) => el !== s.observed[i]);
    if (s.observer && moved) {
      s.observer.disconnect();
      for (const el of watch) s.observer.observe(el);
      s.observed = watch;
    }
  };

  const describe = (el: Element) => {
    const root = rootRef.current;
    if (!root) return "";
    const s = live.current;
    const frame = frameOf(root);
    const r = rectOf(frame, el);
    let text = `${nameOf(el)}, ${px(r.w)} by ${px(r.h)}`;
    if (s.pinned && s.pinned !== el) {
      const lines = between(rectOf(frame, s.pinned), r);
      const parts = lines.map((line) => `${line.side} ${px(line.length)}`).join(", ");
      if (parts) text += `. From ${nameOf(s.pinned)}: ${parts}`;
    }
    return text;
  };

  const announce = (text: string) =>
    setMessage((last) => (last === text ? `${text} ` : text)); // repeat the same words too

  /* Tour: steps on its own while on screen and nobody's using it. */
  const syncTour = () => {
    const s = live.current;
    const t = s.tour;
    const steps = latest.current.tour ?? [];
    const running =
      latest.current.active &&
      steps.length > 0 &&
      t.inView &&
      t.idle &&
      !s.pinned &&
      !s.inside &&
      !s.focused;
    if (!running) {
      window.clearTimeout(t.timer);
      t.timer = 0;
      return;
    }
    if (t.timer) return;
    const root = rootRef.current;
    if (!root) return;
    const find = (name: string) => root.querySelector(`[data-redline="${CSS.escape(name)}"]`);
    for (let i = 0; i < steps.length; i++) {
      const index = (t.step + i) % steps.length;
      const [first, second] = Array.isArray(steps[index]) ? steps[index] : [steps[index] as string, null];
      const el = find(first);
      if (!el) continue;
      t.step = index;
      s.point = { el, via: "tour", to: second ? find(second) : null };
      break;
    }
    refresh();
    t.timer = window.setTimeout(() => {
      t.timer = 0;
      t.step += 1;
      actions.current.syncTour();
    }, tourInterval * 1000);
  };

  /** Someone's using it: the tour stops where it is. */
  const engage = () => {
    const t = live.current.tour;
    t.idle = false;
    window.clearTimeout(t.resume);
    syncTour();
  };

  /** Nobody is: the tour picks up again after a moment. */
  const release = () => {
    const s = live.current;
    const t = s.tour;
    window.clearTimeout(t.resume);
    if (s.inside || s.focused || s.pinned) return;
    t.resume = window.setTimeout(() => {
      t.idle = true;
      if (s.point?.via !== "tour") t.step += 1;
      actions.current.syncTour();
    }, TIMING.resume);
  };

  const clear = () => {
    const s = live.current;
    s.pinned = null;
    s.point = null;
    refresh();
    release();
  };

  // Global listeners, observers and timers call the latest versions of these.
  const actions = React.useRef({ refresh, syncTour, clear });
  React.useLayoutEffect(() => {
    actions.current = { refresh, syncTour, clear };
  });

  React.useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const s = live.current;
    let frame = 0;
    const remeasure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => actions.current.refresh(true));
    };
    const observer = new ResizeObserver(remeasure);
    observer.observe(root);
    s.observer = observer;
    s.observed = [root];
    root.addEventListener("scroll", remeasure, { capture: true, passive: true });
    window.addEventListener("resize", remeasure);
    document.fonts?.ready.then(remeasure);

    const view = new IntersectionObserver(([entry]) => {
      s.tour.inView = entry.isIntersecting;
      actions.current.syncTour();
    });
    view.observe(root);

    // A tap outside clears a touch selection.
    const outside = (event: PointerEvent) => {
      if (!latest.current.active) return;
      if (event.pointerType === "mouse" || root.contains(event.target as Node)) return;
      if (s.pinned || s.point?.via === "touch") actions.current.clear();
    };
    document.addEventListener("pointerdown", outside, true);

    const setAlt = (alt: boolean) => {
      if (s.alt === alt) return;
      s.alt = alt;
      if (s.pinned && s.point?.via === "mouse") actions.current.refresh();
    };
    const keyDown = (event: KeyboardEvent) => {
      if (!latest.current.active || event.key !== "Alt") return;
      setAlt(true);
    };
    const keyUp = (event: KeyboardEvent) => {
      if (!latest.current.active) return;
      if (event.key !== "Alt") return;
      setAlt(false);
      if (s.inside) event.preventDefault(); // keep Windows from focusing the menu bar
    };
    const blur = () => {
      if (!latest.current.active) return;
      setAlt(false);
    };
    window.addEventListener("keydown", keyDown);
    window.addEventListener("keyup", keyUp);
    window.addEventListener("blur", blur);

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      s.observer = null;
      view.disconnect();
      root.removeEventListener("scroll", remeasure, { capture: true });
      window.removeEventListener("resize", remeasure);
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("keydown", keyDown);
      window.removeEventListener("keyup", keyUp);
      window.removeEventListener("blur", blur);
      window.clearTimeout(s.pointer.timer);
      window.clearTimeout(s.tour.timer);
      window.clearTimeout(s.tour.resume);
      s.tour.timer = 0;
    };
  }, []);

  // New props: remeasure, and start, restart or drop the tour.
  const tourKey = JSON.stringify(tour ?? []);
  const tokensKey = JSON.stringify(tokens ?? {});
  React.useLayoutEffect(() => {
    const s = live.current;
    if (!active) {
      s.pinned = null;
      s.point = null;
      s.inside = false;
      s.focused = false;
      s.alt = false;
      window.clearTimeout(s.pointer.timer);
      window.clearTimeout(s.tour.timer);
      window.clearTimeout(s.tour.resume);
      s.tour.timer = 0;
      refresh(true);
      return;
    }
    if (!JSON.parse(tourKey).length && s.point?.via === "tour") s.point = null;
    window.clearTimeout(s.tour.timer);
    s.tour.timer = 0;
    actions.current.syncTour();
    actions.current.refresh(true);
  }, [active, tourKey, tokensKey, spec, selector]);

  /* Pointer: the box follows the mouse once it settles. Taps are handled on click. */
  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    onPointerMove?.(event);
    const root = rootRef.current;
    if (!latest.current.active || event.pointerType !== "mouse" || !root) return;
    const s = live.current;
    const p = s.pointer;
    if (s.alt !== event.altKey) {
      s.alt = event.altKey;
      if (s.pinned) refresh();
    }
    const dx = event.clientX - p.x;
    const dy = event.clientY - p.y;
    if (dx === 0 && dy === 0) return;
    const dt = event.timeStamp - p.t;
    const speed = Number.isNaN(dx) ? Infinity : dt > 0 ? Math.hypot(dx, dy) / dt : p.speed;
    p.speed = Number.isFinite(p.speed) && Number.isFinite(speed) ? (p.speed + speed) / 2 : speed;
    p.x = event.clientX;
    p.y = event.clientY;
    p.t = event.timeStamp;

    window.clearTimeout(p.timer);
    const next = partAt(event.target, root, latest.current.selector);
    if (!next) {
      if (s.point?.via === "mouse" || s.point?.via === "tour") {
        s.point = null;
        refresh();
      }
      return;
    }
    if (next === s.point?.el && s.point.via === "mouse") return;
    const go = () => {
      s.point = { el: next, via: "mouse" };
      refresh();
    };
    if (p.speed < REDLINE.slow) go();
    else p.timer = window.setTimeout(go, hoverDelay * 1000);
  };

  const handlePointerLeave = (event: React.PointerEvent<HTMLDivElement>) => {
    onPointerLeave?.(event);
    if (event.pointerType !== "mouse") return;
    const s = live.current;
    window.clearTimeout(s.pointer.timer);
    s.pointer.x = NaN;
    s.pointer.speed = Infinity;
    s.inside = false;
    if (s.point?.via === "mouse" || s.point?.via === "tour") s.point = null;
    refresh();
    release();
  };

  /** Touch: tap to select, tap another to measure, tap the selected one again to clear. */
  const tap = (el: Element | null) => {
    const s = live.current;
    engage();
    if (!el || el === s.pinned) {
      if (s.pinned || s.point) announce("Cleared");
      clear();
      return;
    }
    if (!s.pinned) s.pinned = el;
    s.point = { el, via: "touch" };
    announce(describe(el));
    refresh();
  };

  const isInteractiveTarget = (event: { altKey: boolean; target: EventTarget | null }) => {
    const { interactiveSelector: interactive } = latest.current;
    return Boolean(
      interactive &&
        !event.altKey &&
        event.target instanceof Element &&
        event.target.closest(interactive),
    );
  };

  const handleClickCapture = (event: React.MouseEvent<HTMLDivElement>) => {
    onClickCapture?.(event);
    const root = rootRef.current;
    if (!latest.current.active || !root) return;
    const s = live.current;
    if (isInteractiveTarget(event)) {
      if (s.pinned || s.point) {
        s.pinned = null;
        s.point = null;
        refresh();
      }
      return;
    }
    // Clicks pin instead of pressing whatever is underneath.
    event.preventDefault();
    event.stopPropagation();
    const el = partAt(event.target, root, latest.current.selector);
    const keyboard = event.detail === 0;
    if (!keyboard && s.pointer.kind !== "mouse") {
      tap(el);
      return;
    }
    window.clearTimeout(s.pointer.timer);
    if (!el || el === s.pinned) {
      if (s.pinned) announce("Unpinned");
      s.pinned = null;
      if (el) s.point = { el, via: keyboard ? "key" : "mouse" };
      refresh();
      return;
    }
    s.pinned = el;
    s.point = { el, via: keyboard ? "key" : "mouse" };
    announce(`Pinned ${describe(el)}`);
    refresh();
  };

  /* Keys: walk the tree, pin, clear. Only while the area itself has focus. */
  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    onKeyDown?.(event);
    const root = rootRef.current;
    if (!latest.current.active || !root || event.defaultPrevented || event.target !== root) return;
    if (event.metaKey || event.ctrlKey) return;
    const s = live.current;
    const { selector } = latest.current;
    const at = s.point?.el ?? s.pinned ?? null;

    if (event.key === "Escape") {
      if (!s.pinned && !s.point) return;
      event.preventDefault();
      if (s.pinned) s.pinned = null;
      else s.point = null;
      announce(s.point ? "Unpinned" : "Cleared");
      refresh();
      release();
      return;
    }

    if (event.key === "Enter") {
      if (!at) return;
      event.preventDefault();
      s.pinned = s.pinned === at ? null : at;
      s.point = { el: at, via: "key" };
      announce(s.pinned ? `Pinned ${describe(at)}` : "Unpinned");
      refresh();
      return;
    }

    const arrows = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];
    if (!arrows.includes(event.key)) return;
    event.preventDefault();
    s.focused = true;
    engage();
    let to: Element | null = null;
    if (!at) to = childParts(root, root, selector)[0] ?? null;
    else if (event.key === "ArrowUp") to = parentPart(at, root, selector);
    else if (event.key === "ArrowDown") to = childParts(at, root, selector)[0] ?? null;
    else {
      const siblings = childParts(parentPart(at, root, selector) ?? root, root, selector);
      to = siblings[siblings.indexOf(at) + (event.key === "ArrowRight" ? 1 : -1)] ?? null;
    }
    if (!to) return;
    s.point = { el: to, via: "key" };
    announce(describe(to));
    refresh();
  };

  return (
    <div
      {...props}
      ref={rootRef}
      tabIndex={active ? 0 : undefined}
      role={active ? "group" : undefined}
      aria-label={active ? ariaLabel : undefined}
      aria-describedby={active ? hintId : undefined}
      className={cn(
        "relative isolate outline-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-(--redline-select)",
        className,
      )}
      style={
        {
          "--redline-select": colors?.selection ?? COLORS.selection,
          "--redline-distance": colors?.distance ?? COLORS.distance,
          "--redline-space": colors?.spacing ?? COLORS.spacing,
          ...style,
        } as React.CSSProperties
      }
      onPointerEnter={(event) => {
        onPointerEnter?.(event);
        if (!latest.current.active || event.pointerType !== "mouse") return;
        live.current.inside = true;
        engage();
      }}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      onPointerDown={(event) => {
        onPointerDown?.(event);
        live.current.pointer.kind = event.pointerType;
      }}
      onMouseDownCapture={(event) => {
        onMouseDownCapture?.(event);
        if (!latest.current.active || event.button !== 0) return;
        if (isInteractiveTarget(event)) return;
        // No focusing, dragging or text selection underneath; the area takes focus for Esc.
        event.preventDefault();
        rootRef.current?.focus({ preventScroll: true });
      }}
      onClickCapture={handleClickCapture}
      onKeyDown={handleKeyDown}
      onFocus={(event) => {
        onFocus?.(event);
        const root = rootRef.current;
        if (!latest.current.active || !root || event.target !== root || !root.matches(":focus-visible")) return;
        const s = live.current;
        s.focused = true;
        engage();
        // Keyboard focus starts where the box already is, or on the first element.
        const at = s.point?.el ?? s.pinned ?? childParts(root, root, latest.current.selector)[0];
        if (!at) return;
        s.point = { el: at, via: "key" };
        announce(describe(at));
        refresh();
      }}
      onBlur={(event) => {
        onBlur?.(event);
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
        const s = live.current;
        if (!s.focused) return;
        s.focused = false;
        if (s.point?.via === "key") s.point = null;
        refresh();
        release();
      }}
    >
      {children}

      <OverlayContext.Provider value={{ instant: scene?.instant ?? true, reduced, tokens, duration }}>
        <div
          data-redline-ui=""
          aria-hidden
          className="pointer-events-none absolute top-0 left-0 z-50 size-0 overflow-visible font-sans select-none"
        >
          <AnimatePresence>
            {scene?.strips.map((strip) => <Hatch key={strip.key} strip={strip} />)}
            {scene?.other && <Outline key="other" rect={scene.other} />}
            {scene?.guides.map((guide) => <GuideLine key={guide.key} guide={guide} />)}
            {scene?.lines.map((line) => <Distance key={line.key} line={line} />)}
            {scene && (
              <SelectionBox key="main" rect={scene.main} pill={scene.pill} card={scene.card} text={scene.text} />
            )}
          </AnimatePresence>
        </div>
      </OverlayContext.Provider>

      <div data-redline-ui="" className="sr-only">
        <span id={hintId}>
          Arrow keys move between elements: up to the parent, down to the first child, left and right
          to siblings. Enter pins one, and moving on then measures the distance from it. Escape clears.
        </span>
        <span role="status" aria-live="polite">
          {message}
        </span>
      </div>
    </div>
  );
}

/* ── Overlay pieces ─────────────────────────────────────── */

type Overlay = { instant: boolean; reduced: boolean; tokens?: Tokens; duration: number };

const OverlayContext = React.createContext<Overlay>({ instant: true, reduced: false, duration: TIMING.duration });

/** Lines stay crisp: positions land on whole device pixels. */
const snap = (value: number) => {
  const dpr = window.devicePixelRatio || 1;
  return Math.round(value * dpr) / dpr;
};

/** A number that glides to each new value, or jumps there when scrolling, resizing or reduced. */
function useGlide(value: number) {
  const { instant, reduced, duration } = React.useContext(OverlayContext);
  const mv = useMotionValue(value);
  const jump = instant || reduced;
  React.useEffect(() => {
    if (jump) {
      mv.jump(value);
      return;
    }
    const controls = animate(mv, value, { ...TIMING.glide, visualDuration: duration });
    return () => controls.stop();
  }, [mv, value, jump, duration]);
  return mv;
}

function useRect(rect: Rect) {
  const x = useGlide(rect.x);
  const y = useGlide(rect.y);
  const w = useGlide(rect.w);
  const h = useGlide(rect.h);
  const style = {
    x: useTransform(() => snap(x.get())),
    y: useTransform(() => snap(y.get())),
    width: useTransform(() => snap(x.get() + w.get()) - snap(x.get())),
    height: useTransform(() => snap(y.get() + h.get()) - snap(y.get())),
  };
  return { w, h, style };
}

/** A label that ticks through whole numbers on its way to the new value. Token names swap instead. */
function useTicker(value: MotionValue<number>, target: number, tokens?: Tokens) {
  const final = named(target, tokens);
  const isToken = final !== px(target);
  const text = useMotionValue(final);
  React.useEffect(() => {
    const show = (v: number) =>
      text.set(isToken || Math.abs(v - target) < 0.05 ? final : String(Math.round(v)));
    show(value.get());
    return value.on("change", show);
  }, [value, target, final, isToken, text]);
  return text;
}

const fade = {
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  exit: { opacity: 0 },
  transition: TIMING.fade,
};

const HANDLES = ["-top-1 -left-1", "-top-1 -right-1", "-bottom-1 -left-1", "-bottom-1 -right-1"];

function SelectionBox({
  rect,
  pill,
  card,
  text,
}: {
  rect: Rect;
  pill: Scene["pill"];
  card: Scene["card"];
  text: RedlineText | null;
}) {
  const { w, h, style } = useRect(rect);
  const width = useTicker(w, rect.w);
  const height = useTicker(h, rect.h);
  return (
    <motion.div className="absolute top-0 left-0" style={style} {...fade}>
      <div className="absolute -inset-px border border-(--redline-select)" />
      {HANDLES.map((place) => (
        <div
          key={place}
          className={cn("absolute size-[7px] border border-(--redline-select) bg-white", place)}
        />
      ))}
      <div
        className={cn(
          "absolute inset-x-0 flex justify-center",
          pill === "below" ? "top-full pt-2" : pill === "above" ? "bottom-full pb-2" : "bottom-2",
        )}
      >
        <span className={cn(PILL, "bg-(--redline-select)")}>
          <motion.span>{width}</motion.span>
          {" × "}
          <motion.span>{height}</motion.span>
        </span>
      </div>
      <AnimatePresence>
        {text && card && <SpecCard key="spec" text={text} place={card} below={pill === "below"} />}
      </AnimatePresence>
    </motion.div>
  );
}

function SpecCard({
  text,
  place,
  below,
}: {
  text: RedlineText;
  place: NonNullable<Scene["card"]>;
  below: boolean;
}) {
  const [font, size, weight, tracking] = specOf(text);
  const dot = <span className="text-zinc-500">·</span>;
  const { side, offset } = place;
  return (
    <motion.div
      {...fade}
      className={cn(
        "absolute flex",
        side === "below" ? "inset-x-0 justify-center" : "-top-px",
        side === "below" && (below ? "top-[calc(100%+34px)]" : "top-[calc(100%+10px)]"),
      )}
      style={
        side === "right"
          ? { left: `calc(100% + ${offset}px)` }
          : side === "left"
            ? { right: `calc(100% + ${offset}px)` }
            : undefined
      }
    >
      <div className="flex items-center gap-1.5 rounded-[4px] bg-zinc-900 px-2 py-1 text-[11px]/4 font-medium whitespace-nowrap text-zinc-50 tabular-nums shadow-md ring-1 ring-white/10">
      <span className="max-w-32 truncate">{font}</span>
      {dot}
      <span>{size}</span>
      {dot}
      <span>{weight}</span>
      {dot}
      <span>{tracking}</span>
      {dot}
      <span className="flex items-center gap-1">
        <span className="size-2.5 rounded-[2px] ring-1 ring-white/30" style={{ background: text.color }} />
        {text.color}
      </span>
      </div>
    </motion.div>
  );
}

function Outline({ rect }: { rect: Rect }) {
  const { style } = useRect(rect);
  return (
    <motion.div className="absolute top-0 left-0" style={style} {...fade}>
      <div className="absolute -inset-px border border-(--redline-select) opacity-70" />
    </motion.div>
  );
}

function Hatch({ strip }: { strip: Strip }) {
  const { tokens } = React.useContext(OverlayContext);
  const { w, h, style } = useRect(strip.rect);
  const label = useTicker(strip.axis === "x" ? w : h, strip.value, tokens);
  return (
    <motion.div className="absolute top-0 left-0" style={{ ...style, backgroundImage: HATCH }} {...fade}>
      {strip.label && (
        <div
          className={cn(
            "absolute flex justify-center",
            strip.above ? "inset-x-0 bottom-full pb-1" : "inset-0 items-center",
          )}
        >
          <motion.span className={cn(PILL, "bg-(--redline-space)")}>{label}</motion.span>
        </div>
      )}
    </motion.div>
  );
}

const BESIDE = "inset-y-0 left-full items-center pl-1.5";
const BEFORE = "inset-y-0 right-full items-center pr-1.5";

/** Where a line's label goes: beside it, on its other side, or past its outer end. */
function labelPlace({ side, tag }: Line) {
  if (side === "top" || side === "bottom") return tag === "flip" ? BEFORE : BESIDE;
  if (tag === "end") return side === "left" ? BEFORE : BESIDE;
  return tag === "flip"
    ? "inset-x-0 bottom-full justify-center pb-1.5"
    : "inset-x-0 top-full justify-center pt-1.5";
}

function Distance({ line }: { line: Line }) {
  const { reduced, tokens } = React.useContext(OverlayContext);
  const vertical = line.side === "top" || line.side === "bottom";
  const x = useGlide(line.x);
  const y = useGlide(line.y);
  const length = useGlide(line.length);
  const label = useTicker(length, line.length, tokens);
  const sx = useTransform(() => snap(x.get()));
  const sy = useTransform(() => snap(y.get()));
  const span = useTransform(() =>
    vertical ? snap(y.get() + length.get()) - snap(y.get()) : snap(x.get() + length.get()) - snap(x.get()),
  );
  return (
    <motion.div
      className="absolute top-0 left-0"
      style={vertical ? { x: sx, y: sy, width: 1, height: span } : { x: sx, y: sy, width: span, height: 1 }}
      exit={{ opacity: 0 }}
      transition={TIMING.fade}
    >
      <motion.div
        className={cn("absolute", vertical ? "inset-y-0 -left-[3px] w-[7px]" : "inset-x-0 -top-[3px] h-[7px]")}
        initial={reduced ? false : { clipPath: DRAW_FROM[line.side] }}
        animate={{ clipPath: DRAWN }}
        transition={TIMING.draw}
      >
        <div
          className={cn(
            "absolute bg-(--redline-distance)",
            vertical ? "inset-y-0 left-[3px] w-px" : "inset-x-0 top-[3px] h-px",
          )}
        />
        {/* End ticks */}
        <div className={cn("absolute bg-(--redline-distance)", vertical ? "inset-x-0 top-0 h-px" : "inset-y-0 left-0 w-px")} />
        <div className={cn("absolute bg-(--redline-distance)", vertical ? "inset-x-0 bottom-0 h-px" : "inset-y-0 right-0 w-px")} />
      </motion.div>
      {/* Beside the line, not on it */}
      <motion.div
        className={cn("absolute flex", labelPlace(line))}
        initial={reduced ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ ...TIMING.fade, delay: reduced ? 0 : TIMING.labelDelay }}
      >
        <motion.span className={cn(PILL, "bg-(--redline-distance)")}>{label}</motion.span>
      </motion.div>
    </motion.div>
  );
}

function GuideLine({ guide }: { guide: Guide }) {
  const vertical = guide.axis === "y";
  const x = useGlide(guide.x);
  const y = useGlide(guide.y);
  const length = useGlide(guide.length);
  const sx = useTransform(() => snap(x.get()));
  const sy = useTransform(() => snap(y.get()));
  const span = useTransform(() =>
    vertical ? snap(y.get() + length.get()) - snap(y.get()) : snap(x.get() + length.get()) - snap(x.get()),
  );
  return (
    <motion.div
      className="absolute top-0 left-0"
      style={{
        x: sx,
        y: sy,
        width: vertical ? 1 : span,
        height: vertical ? span : 1,
        backgroundImage: `repeating-linear-gradient(${vertical ? "to bottom" : "to right"}, var(--redline-distance) 0 3px, transparent 3px 6px)`,
      }}
      {...fade}
    />
  );
}
