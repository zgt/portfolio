import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getReadiness,
  reportReadiness,
  resetReadiness,
  subscribeReadiness,
} from './loadProgress'

afterEach(() => {
  resetReadiness()
})

describe('loadProgress', () => {
  it('starts at zero and reaches one when every key reports one', () => {
    expect(getReadiness()).toBe(0)
    reportReadiness('fonts', 1)
    reportReadiness('gl', 1)
    reportReadiness('frames', 1)
    reportReadiness('assets', 1)
    expect(getReadiness()).toBeCloseTo(1)
  })

  it('weights partial keys', () => {
    reportReadiness('gl', 1)
    expect(getReadiness()).toBeCloseTo(0.35)
    reportReadiness('fonts', 0.5)
    expect(getReadiness()).toBeCloseTo(0.35 + 0.15)
  })

  it('is monotonic per key', () => {
    reportReadiness('fonts', 0.8)
    reportReadiness('fonts', 0.3)
    expect(getReadiness()).toBeCloseTo(0.3 * 0.8)
  })

  it('clamps out-of-range reports', () => {
    reportReadiness('gl', 4)
    expect(getReadiness()).toBeCloseTo(0.35)
    reportReadiness('frames', -1)
    expect(getReadiness()).toBeCloseTo(0.35)
  })

  it('notifies subscribers only on change and supports unsubscribe', () => {
    const listener = vi.fn()
    const unsubscribe = subscribeReadiness(listener)

    reportReadiness('fonts', 0.5)
    expect(listener).toHaveBeenCalledWith(0.15)
    reportReadiness('fonts', 0.5)
    expect(listener).toHaveBeenCalledTimes(1)

    unsubscribe()
    reportReadiness('fonts', 1)
    expect(listener).toHaveBeenCalledTimes(1)
  })
})
