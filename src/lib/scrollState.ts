export type ScrollSnapshot = {
  limit: number
  progress: number
  scroll: number
  velocity: number
}

const snapshot: ScrollSnapshot = {
  limit: 1,
  progress: 0,
  scroll: 0,
  velocity: 0,
}

export function setScrollSnapshot(next: Partial<ScrollSnapshot>) {
  Object.assign(snapshot, next)
}

export function getScrollSnapshot() {
  return snapshot
}
