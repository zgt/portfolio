// Bridge so DOM-side choreography (the loader reveal) and other WebGL
// components (MediaPlanes) can drive/read the fluid without holding a
// reference to the R3F scene. PortfolioScene registers its solver on mount;
// consumers must null-check — the scene may not exist yet (static tier,
// SSR) or may already be gone.

import type * as THREE from 'three'

export type FluidActions = {
  splat: (
    x: number,
    y: number,
    dx: number,
    dy: number,
    radiusScale?: number,
  ) => void
  /** The solver's live velocity texture (ping-pongs identity every step —
      re-fetch each frame, never cache the reference). Null before/after the
      solver's lifetime. */
  getVelocityTexture: () => THREE.Texture | null
}

let actions: FluidActions | null = null

export function registerFluidActions(next: FluidActions | null) {
  actions = next
}

export function getFluidActions() {
  return actions
}
