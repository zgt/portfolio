/**
 * Registry of per-project media DOM elements that the WebGL card decks
 * track (ProjectDeck.tsx). React-free module singleton, mirroring
 * sceneState's register pattern: ProjectPanel registers its `.project-media`
 * element on mount and unregisters on unmount.
 *
 * Unlike sceneState's measureSections (which caches document-space offsets
 * for top-level, non-sticky `.panel` elements), these elements live inside
 * `.panel-sticky` — the site's scroll-driven dwell containers use CSS
 * `position: sticky`, which pins them near a constant viewport position for
 * most of a project panel's scroll range. A cached document-space offset
 * minus live scroll would drift by up to the panel's whole handoff window
 * once a section is pinned. ProjectDeck instead reads
 * `getBoundingClientRect()` directly off the handful of registered elements
 * each frame — cheap at this count (one per project), always exactly right,
 * and it automatically picks up the CSS --p/--g dwell transform for free.
 */

export type MediaEntry = {
  index: number
  el: HTMLElement
  title: string
  /** Homepage screenshots, front-of-stack first (ProjectDeck card faces). */
  images?: string[]
}

const entries = new Map<number, MediaEntry>()

export function registerMedia(entry: MediaEntry) {
  entries.set(entry.index, entry)
}

export function unregisterMedia(index: number) {
  entries.delete(index)
}

export function getMediaEntries(): MediaEntry[] {
  return Array.from(entries.values()).sort((a, b) => a.index - b.index)
}
