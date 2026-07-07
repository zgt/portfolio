// Weighted readiness store for the loading screen. Module-level like
// scrollState; writes are monotonic per key so StrictMode double-mounts and
// out-of-order reports can never move progress backward.

export type ReadinessKey = 'fonts' | 'gl' | 'frames' | 'assets'

const WEIGHTS: Record<ReadinessKey, number> = {
  fonts: 0.3,
  gl: 0.35,
  frames: 0.2,
  assets: 0.15,
}

const values: Record<ReadinessKey, number> = {
  fonts: 0,
  gl: 0,
  frames: 0,
  assets: 0,
}

type Listener = (readiness: number) => void
const listeners = new Set<Listener>()

export function reportReadiness(key: ReadinessKey, value: number) {
  const next = Math.max(values[key], Math.min(Math.max(value, 0), 1))
  if (next === values[key]) return
  values[key] = next
  const readiness = getReadiness()
  for (const listener of listeners) listener(readiness)
}

export function getReadiness() {
  let total = 0
  for (const key of Object.keys(WEIGHTS) as Array<ReadinessKey>) {
    total += WEIGHTS[key] * values[key]
  }
  return total
}

export function subscribeReadiness(listener: Listener) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function resetReadiness() {
  for (const key of Object.keys(values) as Array<ReadinessKey>) {
    values[key] = 0
  }
}
