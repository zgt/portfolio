/**
 * Registry of per-project dwell values (--g, see useScrollChoreography)
 * mirrored into JS so ProjectDeck can read them per-frame without React
 * state. Module singleton, same pattern as scrollState.ts.
 */

const dwell = new Map<number, number>()
let written = false

export function setDeckDwell(index: number, g: number) {
  dwell.set(index, g)
  written = true
}

export function getDeckDwell(index: number): number {
  return dwell.get(index) ?? 1
}

export function hasDeckDwell(): boolean {
  return written
}

export function resetDeckDwell() {
  dwell.clear()
  written = false
}
