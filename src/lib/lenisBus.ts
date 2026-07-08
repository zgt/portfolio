import type Lenis from 'lenis'

/**
 * Decouples DOM code (loader timeline, nav anchors) from the Lenis instance
 * owned by useLenisScroll — same pattern as fluidBus. Callers must null-check:
 * the instance is absent during SSR and before the hook's effect runs.
 */
let instance: Lenis | null = null

export function registerLenis(lenis: Lenis | null) {
  instance = lenis
}

export function getLenis(): Lenis | null {
  return instance
}
