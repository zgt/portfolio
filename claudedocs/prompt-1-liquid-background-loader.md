I'm building my personal portfolio (this repo) — fluid, dynamic, motion-heavy,
dark-forest-green identity. This task: replace the current liquid background and
loading screen with production-quality versions. The Claude Design mockups
(`Portfolio.dc.html`, `Matt Calayo.dc.html`, via DesignSync) are inspiration/vibe
only — upgrade their ideas to real WebGL + GSAP, don't copy them.

Before planning, ask me any clarifying questions about visual direction,
performance targets, or scope that you can't resolve from the repo or references.
Then present a plan for my approval before writing code.

## 1. Cursor-reactive liquid background (real fluid simulation)

Implement a genuine GPU fluid simulation — Navier-Stokes style with ping-pong
FBOs (velocity, pressure, dye fields) — integrated into the existing R3F scene
(`src/components/PortfolioScene.tsx`), not a separate canvas. The cursor should
actually stir the fluid: pointer movement injects velocity/dye splats that
advect, diffuse, and settle naturally.

- Research existing implementations first (PavelDoGreat's WebGL-Fluid-Simulation
  is the canonical reference; also check how people have adapted it to
  React Three Fiber). Study the technique and adapt it — don't paste it in.
- Color: stay inside the dark-forest-green family of the CSS vars in
  `src/styles.css` (--paper, --accent, --warm). The fluid is an atmospheric
  ground layer behind the type, not a tech demo — subtle at rest, alive under
  the cursor.
- Performance is a hard requirement: simulate at reduced resolution relative to
  render, cap solver iterations, and degrade gracefully (lower res, then a
  static gradient fallback) on weak GPUs and for prefers-reduced-motion.
- Follow the repo's core pattern: no React state or context for per-frame
  values — pointer data flows through a mutable snapshot read in useFrame,
  same as the existing scroll state.

## 2. Loading screen

A progress counter + choreographed reveal, driven by real readiness — drei's
useProgress plus font loading and shader compilation — never a fake timer.

- The counter lerps smoothly toward the real value and is monotonic (never
  jumps backward); scroll is locked while loading.
- On completion, a GSAP-choreographed reveal (mask/curtain — your call, propose
  it in the plan) hands off into the liquid background already alive
  underneath. The reveal and the fluid's first motion should read as one
  gesture, not two events.
- The site is TanStack Start SSR — the loader must be hydration-safe with no
  flash of unstyled/unloaded content.

## How to work

- Explore in parallel before planning: the current repo, the mockups via
  DesignSync, the AW-2025-Portfolio source
  (https://github.com/AntoineW/AW-2025-Portfolio) for motion feel, and
  fluid-sim references. Use subagents where parallel research helps.
- Ask your questions, then plan, then build after I approve.
- Verify visually when done: my dev server is already running on port 3000 —
  use Playwright to watch the load sequence, move the cursor, and screenshot;
  iterate until it holds up. Don't run `pnpm build` or `pnpm dev`.
- Quality bar: award-site level — deliberate easing, zero jank, nothing that
  looks like a default. Type-check with `pnpm tsc --noEmit` before calling it
  done, and report honestly anything that's untested or rough.
