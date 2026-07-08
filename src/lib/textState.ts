/**
 * Registry of DOM headline/lede elements whose text FluidTextPlanes.tsx
 * rasterizes into a WebGL twin so the fluid sim's ripples can distort the
 * glyphs. React-free module singleton, mirroring mediaState.ts: each landing
 * component registers its text element on mount and unregisters on unmount.
 */

export type FluidTextEntry = {
  id: string
  el: HTMLElement
  /** Hero name only: the loader intro morphs DOM letters into this headline,
      so the WebGL twin must stay hidden (and the DOM glyphs visible) until
      the intro timeline finishes — see isIntroDone() in sceneState.ts. */
  deferUntilIntro?: boolean
}

const entries = new Map<string, FluidTextEntry>()

export function registerFluidText(entry: FluidTextEntry) {
  entries.set(entry.id, entry)
}

export function unregisterFluidText(id: string) {
  entries.delete(id)
}

export function getFluidTextEntries(): FluidTextEntry[] {
  return Array.from(entries.values())
}
