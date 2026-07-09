# mattcalayo.com

The source of [mattcalayo.com](https://mattcalayo.com) — the personal portfolio of Matt Calayo, designer & developer. It's built as a single scroll-driven WebGL piece: a real-time fluid simulation covers the whole surface, and the page's scroll position steers its colors, motion, and the way headlines dissolve into the flow.

Design direction is minimalist, type-driven, and motion-heavy on a dark forest-green identity — with heavy inspiration from [Antoine Wodniack's portfolio](https://wodniack.dev), pushed further into WebGL.

## Stack

- **[TanStack Start](https://tanstack.com/start)** — SSR React with file-based routing, served through [Nitro](https://nitro.build/)
- **React 19**
- **[React Three Fiber](https://r3f.docs.pmnd.rs/) / [three.js](https://threejs.org/)** with drei — the WebGL canvas
- **[GSAP](https://gsap.com/) ScrollTrigger** — scroll-scrubbed DOM choreography
- **[Lenis](https://lenis.darkroom.engineering/)** — smooth scroll
- **[Tailwind CSS v4](https://tailwindcss.com/)** — CSS-config via `@theme` in `src/styles.css` (no `tailwind.config` file)
- **[Vite](https://vite.dev/)**

## Commands

Package manager is **pnpm**. There is no lint script.

```bash
pnpm dev          # dev server on port 3000
pnpm build        # production build
pnpm preview      # preview the production build
pnpm test         # run tests (Vitest)
pnpm tsc --noEmit # type-check
```

## How it works

### Scroll → WebGL bridge

A fixed, pointer-transparent WebGL canvas sits behind the normal scrollable DOM. Scroll and 3D are connected **without React re-renders**:

1. `src/hooks/useLenisScroll.ts` runs a Lenis smooth-scroll instance and, on every scroll event, writes `{ scroll, limit, progress, velocity }` into a module-level mutable singleton in `src/lib/scrollState.ts`.
2. The R3F `useFrame` loop in `src/components/PortfolioScene.tsx` reads that snapshot each frame and lerps camera/mesh/uniform targets toward scroll-derived values.

Because per-frame scroll values live in a plain mutable object rather than React state or context, scrolling never triggers a re-render. Lenis rides GSAP's ticker, so scroll and DOM animation share one frame loop; the R3F loop stays separate and only reads the snapshot.

### Fluid simulation

The background is a real Navier–Stokes-style GPU fluid solver (`src/lib/fluid/FluidSolver.ts`, `src/lib/fluid/shaders.ts`). The pointer and scroll velocity inject impulses (splats) into the velocity field, so moving the cursor and scrolling stir the fluid.

Quality auto-tiers by device capability (`src/lib/fluid/quality.ts`): simulation resolution and pressure-solver iterations scale down for coarse pointers, weak GPUs, and high-DPR displays. When WebGL float textures are unavailable or the visitor prefers reduced motion, it degrades to a static gradient. A `?fluid=high|low|lowest|static` query param forces a specific tier.

### Section palette

Each scroll section defines a WebGL keyframe — deep/mid/bright colors plus flow-warp, gradient-warp, swell, and energy — in `src/lib/sceneState.ts`. As you scroll, the keyframes crossfade around each section boundary (a smoothstep window measured in viewport heights), and `PortfolioScene` lerps the live shader uniforms toward the blended result each frame. No React state and no per-frame allocation.

### Fluid text twins

DOM headlines are rasterized per-glyph into WebGL planes (`src/components/FluidTextPlanes.tsx`), positioned to line up pixel-for-pixel with the underlying HTML. The scroll choreography then lets individual letters ride and dissolve into the fluid flow — the hero name and the contact email scramble in and out of the simulation.

## Deployment

Deployed on Vercel. Nitro auto-detects the Vercel preset from the CI environment, so no preset configuration is needed.

## Credits

Design inspiration: [Antoine Wodniack's 2025 portfolio](https://wodniack.dev).
