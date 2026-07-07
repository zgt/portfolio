// Bridge so DOM-side choreography (the loader reveal) can drive the fluid
// without holding a reference to the R3F scene. PortfolioScene registers its
// solver on mount; consumers must null-check — the scene may not exist yet
// (static tier, SSR) or may already be gone.

export type FluidActions = {
  splat: (
    x: number,
    y: number,
    dx: number,
    dy: number,
    radiusScale?: number,
  ) => void
}

let actions: FluidActions | null = null

export function registerFluidActions(next: FluidActions | null) {
  actions = next
}

export function getFluidActions() {
  return actions
}
