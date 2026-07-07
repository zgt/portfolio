export type PointerSnapshot = {
  x: number
  y: number
  deltaX: number
  deltaY: number
  down: boolean
  active: boolean
}

const snapshot: PointerSnapshot = {
  x: 0.5,
  y: 0.5,
  deltaX: 0,
  deltaY: 0,
  down: false,
  active: false,
}

export function setPointerSnapshot(next: Partial<PointerSnapshot>) {
  Object.assign(snapshot, next)
}

export function getPointerSnapshot() {
  return snapshot
}

export function consumePointerDeltas() {
  const dx = snapshot.deltaX
  const dy = snapshot.deltaY
  snapshot.deltaX = 0
  snapshot.deltaY = 0
  return { dx, dy }
}
