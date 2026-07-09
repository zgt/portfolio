/**
 * Per-section WebGL scene states and the scroll → state sampler.
 *
 * React-free module singleton (same pattern as scrollState/pointerState):
 * useScrollChoreography measures section offsets on ScrollTrigger refresh,
 * and PortfolioScene's useFrame samples the blended keyframe every frame,
 * lerping live uniforms toward it. No React state, no allocations per frame.
 */

export type SectionId =
  | 'hero'
  | 'project-0'
  | 'project-1'
  | 'project-2'
  | 'about'
  | 'contact'

export type SceneKeyframe = {
  deep: [number, number, number]
  mid: [number, number, number]
  bright: [number, number, number]
  flowWarp: number
  gradWarp: number
  swell: number
  energy: number
}

/** Hero mirrors the shader's original hardcoded palette/warp values. */
export const SECTION_KEYFRAMES: Record<SectionId, SceneKeyframe> = {
  hero: {
    deep: [0.02, 0.086, 0.056],
    mid: [0.086, 0.29, 0.18],
    bright: [0.3, 0.66, 0.44],
    flowWarp: 0.0006,
    gradWarp: 0.35,
    swell: 0.035,
    energy: 1.0,
  },
  'project-0': {
    deep: [0.024, 0.1, 0.062],
    mid: [0.1, 0.33, 0.2],
    bright: [0.42, 0.78, 0.55],
    flowWarp: 0.0009,
    gradWarp: 0.45,
    swell: 0.06,
    energy: 1.12,
  },
  'project-1': {
    deep: [0.012, 0.075, 0.07],
    mid: [0.055, 0.26, 0.23],
    bright: [0.24, 0.62, 0.55],
    flowWarp: 0.0008,
    gradWarp: 0.5,
    swell: 0.05,
    energy: 1.08,
  },
  // Theater blackout beat: darkest floor on the page, punchy bright so
  // stirred fluid cuts through like a projector beam, highest gradWarp
  // for film-grain shimmer.
  'project-2': {
    deep: [0.008, 0.048, 0.028],
    mid: [0.042, 0.2, 0.115],
    bright: [0.36, 0.66, 0.4],
    flowWarp: 0.0007,
    gradWarp: 0.55,
    swell: 0.045,
    energy: 0.95,
  },
  about: {
    deep: [0.012, 0.055, 0.038],
    mid: [0.05, 0.19, 0.125],
    bright: [0.2, 0.48, 0.33],
    flowWarp: 0.0004,
    gradWarp: 0.22,
    swell: 0.02,
    energy: 0.72,
  },
  contact: {
    deep: [0.03, 0.11, 0.07],
    mid: [0.13, 0.38, 0.24],
    bright: [0.56, 0.86, 0.64],
    flowWarp: 0.0007,
    gradWarp: 0.4,
    swell: 0.055,
    energy: 1.3,
  },
}

export function cloneKeyframe(src: SceneKeyframe): SceneKeyframe {
  return {
    deep: [...src.deep],
    mid: [...src.mid],
    bright: [...src.bright],
    flowWarp: src.flowWarp,
    gradWarp: src.gradWarp,
    swell: src.swell,
    energy: src.energy,
  }
}

type SectionRange = { id: SectionId; top: number }

let ranges: SectionRange[] = []
let viewportH = 1

/** Width of the crossfade window around each section boundary, in viewports.
    Matches the DOM handoff window (the sticky overlap zone). */
const BLEND_VIEWPORTS = 0.7

export function measureSections() {
  if (typeof document === 'undefined') return
  viewportH = window.innerHeight || 1
  const next: SectionRange[] = []
  for (const el of document.querySelectorAll<HTMLElement>('[data-section]')) {
    const id = el.dataset.section as SectionId
    if (!(id in SECTION_KEYFRAMES)) continue
    next.push({ id, top: el.offsetTop })
  }
  next.sort((a, b) => a.top - b.top)
  ranges = next
}

function copyInto(src: SceneKeyframe, out: SceneKeyframe) {
  for (let i = 0; i < 3; i++) {
    out.deep[i] = src.deep[i]
    out.mid[i] = src.mid[i]
    out.bright[i] = src.bright[i]
  }
  out.flowWarp = src.flowWarp
  out.gradWarp = src.gradWarp
  out.swell = src.swell
  out.energy = src.energy
}

function mixInto(out: SceneKeyframe, src: SceneKeyframe, t: number) {
  for (let i = 0; i < 3; i++) {
    out.deep[i] += (src.deep[i] - out.deep[i]) * t
    out.mid[i] += (src.mid[i] - out.mid[i]) * t
    out.bright[i] += (src.bright[i] - out.bright[i]) * t
  }
  out.flowWarp += (src.flowWarp - out.flowWarp) * t
  out.gradWarp += (src.gradWarp - out.gradWarp) * t
  out.swell += (src.swell - out.swell) * t
  out.energy += (src.energy - out.energy) * t
}

function smoothstep01(x: number) {
  const t = Math.min(1, Math.max(0, x))
  return t * t * (3 - 2 * t)
}

/**
 * Blended keyframe for a scroll offset, written into `out` (caller-owned to
 * avoid per-frame allocation). The reference point is the viewport center;
 * each section boundary crossfades over BLEND_VIEWPORTS · viewport height.
 */
export function sampleSceneState(scroll: number, out: SceneKeyframe) {
  if (ranges.length === 0) {
    copyInto(SECTION_KEYFRAMES.hero, out)
    return out
  }
  const ref = scroll + viewportH * 0.5
  const w = viewportH * BLEND_VIEWPORTS
  copyInto(SECTION_KEYFRAMES[ranges[0].id], out)
  for (let i = 1; i < ranges.length; i++) {
    const t = smoothstep01((ref - (ranges[i].top - w / 2)) / w)
    if (t <= 0) break
    mixInto(out, SECTION_KEYFRAMES[ranges[i].id], t)
  }
  return out
}

/** Gates scroll-velocity fluid splats so they never fight the intro burst. */
let introDone = false

export function setIntroDone(value: boolean) {
  introDone = value
}

export function isIntroDone() {
  return introDone
}
