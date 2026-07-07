import { describe, expect, it } from 'vitest'
import { TIER_CONFIG, detectQualityTier } from './quality'

const base = {
  reducedMotion: false,
  coarsePointer: false,
  dpr: 1,
}

describe('detectQualityTier', () => {
  it('returns high for a capable desktop', () => {
    expect(detectQualityTier(base)).toBe('high')
  })

  it('honors the URL override above everything else', () => {
    expect(
      detectQualityTier({ ...base, reducedMotion: true, override: 'lowest' }),
    ).toBe('lowest')
    expect(detectQualityTier({ ...base, override: 'static' })).toBe('static')
  })

  it('ignores unknown overrides', () => {
    expect(detectQualityTier({ ...base, override: 'debug-velocity' })).toBe(
      'high',
    )
  })

  it('returns static for prefers-reduced-motion', () => {
    expect(detectQualityTier({ ...base, reducedMotion: true })).toBe('static')
  })

  it('returns static when float render targets are unsupported', () => {
    expect(
      detectQualityTier({ ...base, hasColorBufferFloat: false }),
    ).toBe('static')
    expect(detectQualityTier({ ...base, hasColorBufferFloat: true })).toBe(
      'high',
    )
  })

  it('returns lowest for coarse pointers', () => {
    expect(detectQualityTier({ ...base, coarsePointer: true })).toBe('lowest')
  })

  it('returns low for weak GPU renderer strings', () => {
    expect(
      detectQualityTier({ ...base, rendererString: 'Mali-G72 MP3' }),
    ).toBe('low')
    expect(
      detectQualityTier({
        ...base,
        rendererString: 'Google SwiftShader',
      }),
    ).toBe('low')
  })

  it('does not flag strong GPUs as weak', () => {
    expect(
      detectQualityTier({
        ...base,
        rendererString: 'NVIDIA GeForce RTX 4070/PCIe/SSE2',
      }),
    ).toBe('high')
    expect(
      detectQualityTier({ ...base, rendererString: 'Adreno (TM) 740' }),
    ).toBe('high')
  })

  it('returns low for very high device pixel ratios', () => {
    expect(detectQualityTier({ ...base, dpr: 3 })).toBe('low')
    expect(detectQualityTier({ ...base, dpr: 2 })).toBe('high')
  })

  it('has configs for every non-static tier', () => {
    for (const tier of ['high', 'low', 'lowest'] as const) {
      const config = TIER_CONFIG[tier]
      expect(config.simRes).toBeGreaterThan(0)
      expect(config.disturbanceRes).toBeGreaterThanOrEqual(config.simRes)
      expect(config.pressureIterations).toBeGreaterThan(0)
    }
  })
})
