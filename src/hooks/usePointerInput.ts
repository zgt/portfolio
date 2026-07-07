import { useEffect } from 'react'
import { getPointerSnapshot, setPointerSnapshot } from '../lib/pointerState'

export function usePointerInput() {
  useEffect(() => {
    let lastX: number | null = null
    let lastY: number | null = null

    const onPointerMove = (event: PointerEvent) => {
      const x = event.clientX / window.innerWidth
      const y = 1 - event.clientY / window.innerHeight
      const prev = getPointerSnapshot()
      const deltaX = lastX === null ? 0 : prev.deltaX + (x - lastX)
      const deltaY = lastY === null ? 0 : prev.deltaY + (y - lastY)
      lastX = x
      lastY = y
      setPointerSnapshot({ x, y, deltaX, deltaY, active: true })
    }

    const onPointerDown = (event: PointerEvent) => {
      lastX = event.clientX / window.innerWidth
      lastY = 1 - event.clientY / window.innerHeight
      setPointerSnapshot({ x: lastX, y: lastY, down: true, active: true })
    }

    const onPointerUp = () => {
      setPointerSnapshot({ down: false })
    }

    window.addEventListener('pointermove', onPointerMove, { passive: true })
    window.addEventListener('pointerdown', onPointerDown, { passive: true })
    window.addEventListener('pointerup', onPointerUp, { passive: true })
    window.addEventListener('pointercancel', onPointerUp, { passive: true })

    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerUp)
      setPointerSnapshot({ deltaX: 0, deltaY: 0, down: false, active: false })
    }
  }, [])
}
