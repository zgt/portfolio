/**
 * Registry of per-project panel scroll progress (--p, see
 * useScrollChoreography) mirrored into JS so ProjectDeck can read it
 * per-frame without React state. Module singleton, same pattern as
 * scrollState.ts.
 *
 * Progress is the panel's raw linear ScrollTrigger progress: 0 when the
 * section top hits the viewport bottom, 0.5 dwelling centered, 1 when the
 * section bottom leaves the viewport top. The default 0.5 means "resting,
 * fully stacked" — the value reduced-motion visitors keep, since the
 * choreography never writes there.
 */

const progress = new Map<number, number>()

export function setDeckProgress(index: number, p: number) {
  progress.set(index, p)
}

export function getDeckProgress(index: number): number {
  return progress.get(index) ?? 0.5
}

export function resetDeckProgress() {
  progress.clear()
}
