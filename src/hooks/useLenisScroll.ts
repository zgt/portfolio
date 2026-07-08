import { useEffect } from 'react'
import Lenis from 'lenis'
import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { registerLenis } from '../lib/lenisBus'
import { setScrollSnapshot } from '../lib/scrollState'

type LenisEvent = {
  limit?: number
  progress?: number
  scroll?: number
  velocity?: number
}

export function useLenisScroll() {
  useEffect(() => {
    // Always boot at the top: the loader curtain and the intro FLIP assume an
    // unscrolled viewport, so browser scroll restoration on reload would
    // strand them offscreen. This must run in THIS effect — it flushes before
    // useScrollChoreography builds its scrubbed triggers, so they are created
    // at scroll 0 and the reset's async scroll event is a 0→0 no-op (a later
    // reset would snap the hero scrub to progress 0 and render its from-state,
    // un-hiding the headline capitals mid-FLIP).
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual'
    window.scrollTo(0, 0)

    // Effect-scoped so SSR never touches the plugin; idempotent on remount.
    gsap.registerPlugin(ScrollTrigger)
    ScrollTrigger.config({ ignoreMobileResize: true })

    const reducedMotion = window.matchMedia(
      '(prefers-reduced-motion: reduce)',
    ).matches

    // Reduced motion keeps native scroll feel but still emits scroll events,
    // so the snapshot and progress line stay live.
    const lenis = new Lenis(
      reducedMotion
        ? { lerp: 1, smoothWheel: false, syncTouch: false }
        : { lerp: 0.075, smoothWheel: true, syncTouch: true, wheelMultiplier: 0.82 },
    )

    let progressFill: HTMLElement | null = null

    const update = ({ limit, progress, scroll, velocity }: LenisEvent) => {
      setScrollSnapshot({
        limit: limit ?? 1,
        progress: progress ?? 0,
        scroll: scroll ?? 0,
        velocity: velocity ?? 0,
      })
      progressFill ??= document.querySelector('.scroll-progress-fill')
      if (progressFill) {
        progressFill.style.transform = `scaleY(${(progress ?? 0).toFixed(4)})`
      }
    }

    lenis.on('scroll', ScrollTrigger.update)
    lenis.on('scroll', update)

    // Lenis rides gsap's ticker — one frame loop for scroll + DOM animation.
    // (R3F's loop stays separate; it only reads the snapshot.)
    const tick = (time: number) => {
      lenis.raf(time * 1000)
    }
    gsap.ticker.add(tick)
    gsap.ticker.lagSmoothing(0)

    registerLenis(lenis)

    return () => {
      registerLenis(null)
      gsap.ticker.remove(tick)
      lenis.off('scroll', ScrollTrigger.update)
      lenis.off('scroll', update)
      lenis.destroy()
      progressFill = null
      setScrollSnapshot({ limit: 1, progress: 0, scroll: 0, velocity: 0 })
    }
  }, [])
}
