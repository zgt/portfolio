Phase two for my portfolio: the scroll experience. The liquid background and
loader are in place; now make the whole page move as one fluid system.

Heavily reference https://wodniack.dev and its source
(https://github.com/AntoineW/AW-2025-Portfolio) for how components move into
and with each other — the perspective effects, the custom progress bar, the
smooth-scroll feel. Where Wodniack used DOM/CSS animation, push further into
WebGL/R3F per this repo's design direction.

Before planning, ask me any clarifying questions (section content, how far the
3D scene should react per section, mobile behavior). Then present a plan for
approval before implementing.

## Scope

- Scroll-driven choreography: sections enter/exit with perspective and
  transform effects that overlap and hand off into each other — no discrete
  "slide in on scroll" blocks. GSAP ScrollTrigger wired to the existing Lenis
  instance (Lenis drives, ScrollTrigger listens — don't create a second
  scroll loop).
- A custom scroll progress indicator in the same design language, driven off
  the existing scroll snapshot in `src/lib/scrollState.ts`.
- The WebGL scene (fluid background included) should respond to scroll — study
  how the existing useFrame/getScrollSnapshot pattern does this and extend it;
  never route per-frame scroll values through React state.
- Respect prefers-reduced-motion throughout.

## How to work

Work the same way as before: explore the Wodniack source and current repo in
parallel, ask questions, plan for approval, implement, then verify with
Playwright — scroll through the full page at several speeds, screenshot key
moments, and fix what doesn't hold up. Dev server is on port 3000; don't run
`pnpm build`/`pnpm dev`. Type-check with `pnpm tsc --noEmit` and report
honestly what's rough or untested.
