import { useEffect } from 'react'
import Lenis from 'lenis'
import { setScrollSnapshot } from '../lib/scrollState'

type LenisEvent = {
  limit?: number
  progress?: number
  scroll?: number
  velocity?: number
}

export function useLenisScroll() {
  useEffect(() => {
    const lenis = new Lenis({
      lerp: 0.075,
      smoothWheel: true,
      syncTouch: true,
      wheelMultiplier: 0.82,
    })

    let frameId = 0

    const update = ({ limit, progress, scroll, velocity }: LenisEvent) => {
      setScrollSnapshot({
        limit: limit ?? 1,
        progress: progress ?? 0,
        scroll: scroll ?? 0,
        velocity: velocity ?? 0,
      })
    }

    lenis.on('scroll', update)

    const raf = (time: number) => {
      lenis.raf(time)
      frameId = requestAnimationFrame(raf)
    }

    frameId = requestAnimationFrame(raf)

    return () => {
      cancelAnimationFrame(frameId)
      lenis.off('scroll', update)
      lenis.destroy()
      setScrollSnapshot({ limit: 1, progress: 0, scroll: 0, velocity: 0 })
    }
  }, [])
}
