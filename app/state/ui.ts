import { atom } from "jotai";

import type { AmbientMode } from "~/lib/webgl/ambient";

export const darkAtom = atom(false);
export const redlineAtom = atom(false);
export const ambientModeAtom = atom<AmbientMode>("weave");
