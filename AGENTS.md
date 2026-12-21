# AGENTS.md

## Project

This repository is a React Router 8 static single-page application (`ssr: false`) styled with Tailwind CSS v4 and shadcn `base-luma` (`@base-ui/react`), using `~/*` as the `app/*` path alias.

`app/root.tsx` owns the document shell and global `ScrollArea`. `app/routes/` owns route modules. `app/config/` owns site configuration. `app/state/` owns Jotai UI state atoms. `app/lib/webgl/` owns WebGL2 shader and rendering modules. `app/components/` owns app-level components, and `app/components/ui/` owns shadcn and KeyframeUI primitives.

Verify changes with `bun run typecheck` and `bun run build`.

## Documentation

Write documentation in [Google developer documentation style](https://developers.google.com/style): present tense, active voice, short direct sentences, and one topic per paragraph. Keep each document to one [Diátaxis](https://diataxis.fr/) type. Keep setup and build procedures in [README.md](README.md). Link to a fact instead of repeating it, and don't restate what the code shows.

## Code style

Prefer readability over fewer lines.

Return early from invalid or failure cases so the rest of the function is the success path. After a `return`, `throw`, or `continue`, omit the `else` when the next statements are the remaining case.

Keep braces on `if`, `for`, and `while` when the body is more than one line or contains nested control flow. You may omit braces only for a short, single-line `return` or `continue` guard. Don't fight the configured formatter or linter.

Avoid nested ternary expressions. Don't use `&&` to run a side-effect statement. Idiomatic JSX conditional rendering is fine, including `{condition && <Component />}` and a ternary that chooses between two elements.

Give a dense expression a named intermediate variable when the name makes the intent clearer. Destructure when the remaining code still shows where the values come from. Leave the parent object in place when dropping it would hide the source.

Don't add a helper that only forwards to another function. Extract a function when it gives a domain name, marks a boundary, or is reused in a substantive way.

Keep related state, handlers, and logic together. Don't split a file only because it is long. Follow the layer placement in [Project](#project).

Prefer inferred types for local values. Write explicit types on exported and boundary contracts when they help callers or close a real gap. Reuse upstream types from React Router, Base UI, and Motion when those types match runtime behavior. Add or correct typings only for a verified gap.

Use shadcn CLI primitives (`Button`, `buttonVariants`, `Avatar`, `Separator`, `ScrollArea`) instead of hand-rolling equivalent controls. Keep upstream registry primitives (`domain-switch.tsx`, `redline.tsx`) minimally adapted rather than forked.

Comments explain a constraint, a tradeoff, or a non-obvious why. Don't narrate syntax or restate a name the code already makes clear.
