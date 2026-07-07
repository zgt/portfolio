export type FluidTier = 'high' | 'low' | 'lowest' | 'static'

export type FluidConfig = {
  simRes: number
  disturbanceRes: number
  pressureIterations: number
  curlStrength: number
  splatForce: number
  splatRadius: number
  velocityDissipation: number
  disturbanceDissipation: number
}

const BASE = {
  curlStrength: 20,
  splatForce: 3800,
  splatRadius: 0.0033,
  velocityDissipation: 0.6,
  disturbanceDissipation: 1.4,
}

export const TIER_CONFIG: Record<Exclude<FluidTier, 'static'>, FluidConfig> = {
  high: { ...BASE, simRes: 128, disturbanceRes: 256, pressureIterations: 20 },
  low: { ...BASE, simRes: 96, disturbanceRes: 192, pressureIterations: 12 },
  lowest: { ...BASE, simRes: 64, disturbanceRes: 128, pressureIterations: 8 },
}

const WEAK_GPU_PATTERN = /Mali|Adreno [345]\d\d|Intel(R)? (U)?HD Graphics [456]\d\d|SwiftShader|llvmpipe/i

export type QualityEnv = {
  reducedMotion: boolean
  coarsePointer: boolean
  dpr: number
  hasColorBufferFloat?: boolean
  rendererString?: string
  override?: string | null
}

const TIER_OVERRIDES: ReadonlySet<string> = new Set([
  'high',
  'low',
  'lowest',
  'static',
])

export function detectQualityTier(env: QualityEnv): FluidTier {
  if (env.override && TIER_OVERRIDES.has(env.override)) {
    return env.override as FluidTier
  }
  if (env.reducedMotion) return 'static'
  if (env.hasColorBufferFloat === false) return 'static'
  if (env.coarsePointer) return 'lowest'
  if (env.rendererString && WEAK_GPU_PATTERN.test(env.rendererString)) return 'low'
  if (env.dpr > 2) return 'low'
  return 'high'
}
