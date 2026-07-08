import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { getDeckDwell, hasDeckDwell } from '../lib/deckState'
import { sampleFluidVelocityAt } from '../lib/fluid/fluidReadback'
import { getFluidActions } from '../lib/fluidBus'
import { getMediaEntries } from '../lib/mediaState'
import type { MediaEntry } from '../lib/mediaState'
import { getPointerSnapshot } from '../lib/pointerState'

const TILT_CLAMP = 0.06
const TILT_DAMP_RATE = 5
const VELOCITY_TILT_GAIN = 0.0006
const POINTER_TILT_GAIN = 0.05
const POINTER_RADIUS = 0.28
// Raw solver velocities span O(10) at rest to the ±1000 clamp mid-stir, so a
// linear gain can't stay subtle across the range — the shader saturates the
// displacement instead. uRefract is the UV-offset ceiling (fraction of the
// image), uChroma the fixed RGB-split share of that offset.
const REFRACT_STRENGTH = 0.014
const CHROMA_STRENGTH = 0.35

// Deck choreography (see useScrollChoreography's --g dwell + deckState.ts).
// Cards stack behind the dwelling (anchor) card and deal off the top as the
// user scrolls past; units are fractions of the anchor's world width/height
// except where noted.
const SLOT_Y = 0.11
const LIFT = 1.05
const ENTER_DROP = 0.12
const SLOT_Z = 0.12
const DEAL_Z = 0.25
const BASE_TILT_X = -0.05
const BASE_TILT_Y = 0.1
const DEAL_TILT = -0.17
const DEAL_ROLL = 0.05
const SLOT_SCALE = 0.03
const SLOT_SHADE = 0.22
const DEPTH_RATIO = 0.02

const TEX_WIDTH = 1024
const TEX_HEIGHT = 640
/** In the same green family as PortfolioScene's fluid palette. */
const PLACEHOLDER_COLORS = {
  bgFrom: '#0c2418',
  bgTo: '#123420',
  rule: 'rgba(230, 239, 232, 0.14)',
  ruleFaint: 'rgba(230, 239, 232, 0.09)',
  index: 'rgba(143, 208, 166, 0.88)',
  title: '#e6efe8',
  dot: 'rgba(230, 239, 232, 0.24)',
}
/** Card edges/back — dark forest green, same family as the placeholder. */
const EDGE_COLOR = '#0a1f14'

const vertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const fragmentShader = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D uMap;
  uniform sampler2D uVelocity;
  uniform vec2 uScreenOrigin;
  uniform vec2 uScreenScale;
  uniform float uRefract;
  uniform float uChroma;
  uniform float uOpacity;
  uniform float uShade;

  void main() {
    vec2 screenUv = uScreenOrigin + vUv * uScreenScale;
    vec2 flow = texture2D(uVelocity, screenUv).xy;
    float mag = length(flow);
    // Saturating response: ~half strength at |v|=140, asymptotes to uRefract
    // at the solver's velocity clamp so hard stirs can't smear the image.
    vec2 offset = flow * (uRefract / (mag + 140.0));
    vec2 rOff = offset * (1.0 + uChroma);
    vec2 bOff = offset * (1.0 - uChroma);
    vec4 base = texture2D(uMap, vUv + offset);
    float r = texture2D(uMap, vUv + rOff).r;
    float b = texture2D(uMap, vUv + bOff).b;
    gl_FragColor = vec4(r, base.g, b, base.a * uOpacity);
    gl_FragColor.rgb *= uShade;
  }
`

type CardRuntime = {
  mesh: THREE.Mesh
  material: THREE.ShaderMaterial
  edgeMaterial: THREE.MeshBasicMaterial
  activeTexture: THREE.Texture
  /** Live computed style of the anchor element (choreography opacity). */
  style: CSSStyleDeclaration
  imageUrl?: string
  loadingImage: boolean
  disposed: boolean
}

function clamp01(x: number) {
  return Math.min(1, Math.max(0, x))
}

function smoothstep(edge0: number, edge1: number, x: number) {
  const t = clamp01((x - edge0) / (edge1 - edge0))
  return t * t * (3 - 2 * t)
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
) {
  const words = text.split(' ')
  const lines: string[] = []
  let line = ''
  for (const word of words) {
    const test = line ? `${line} ${word}` : word
    if (line && ctx.measureText(test).width > maxWidth) {
      lines.push(line)
      line = word
    } else {
      line = test
    }
  }
  if (line) lines.push(line)
  return lines
}

/**
 * A dark forest green "browser-window" placeholder: index, title, a faint
 * rule — evokes an unloaded homepage screenshot without lorem-ipsum noise.
 * Swapped out once (if ever) entry.image loads successfully.
 */
function createPlaceholderTexture(entry: MediaEntry): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = TEX_WIDTH
  canvas.height = TEX_HEIGHT
  const ctx = canvas.getContext('2d')
  if (!ctx) return new THREE.CanvasTexture(canvas)

  const grad = ctx.createLinearGradient(0, 0, TEX_WIDTH, TEX_HEIGHT)
  grad.addColorStop(0, PLACEHOLDER_COLORS.bgFrom)
  grad.addColorStop(1, PLACEHOLDER_COLORS.bgTo)
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, TEX_WIDTH, TEX_HEIGHT)

  // Minimal browser-chrome cue: a hairline under a row of muted dots.
  ctx.fillStyle = PLACEHOLDER_COLORS.dot
  for (let i = 0; i < 3; i++) {
    ctx.beginPath()
    ctx.arc(40 + i * 26, 40, 6, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.strokeStyle = PLACEHOLDER_COLORS.rule
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(0, 76)
  ctx.lineTo(TEX_WIDTH, 76)
  ctx.stroke()

  ctx.fillStyle = PLACEHOLDER_COLORS.index
  ctx.font = '600 24px "IBM Plex Mono", ui-monospace, monospace'
  ctx.textBaseline = 'alphabetic'
  ctx.fillText(String(entry.index + 1).padStart(2, '0'), 44, 140)

  ctx.fillStyle = PLACEHOLDER_COLORS.title
  // Numbered so cards stay tellable apart mid-transition (both faces are
  // near-black until real screenshots land).
  const label = `${entry.title} ${entry.index + 1}`
  const fontSize = label.length > 16 ? 68 : 88
  ctx.font = `400 ${fontSize}px "Newsreader", Georgia, serif`
  const lineHeight = fontSize * 1.08
  const lines = wrapLines(ctx, label, TEX_WIDTH - 88)
  const blockHeight = lines.length * lineHeight
  let y = TEX_HEIGHT / 2 - blockHeight / 2 + fontSize * 0.8
  for (const line of lines) {
    ctx.fillText(line, 44, y)
    y += lineHeight
  }

  ctx.strokeStyle = PLACEHOLDER_COLORS.ruleFaint
  ctx.beginPath()
  ctx.moveTo(44, TEX_HEIGHT - 56)
  ctx.lineTo(TEX_WIDTH - 44, TEX_HEIGHT - 56)
  ctx.stroke()

  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.needsUpdate = true
  return texture
}

function loadImageTexture(
  url: string,
  onLoad: (texture: THREE.Texture) => void,
  onError: () => void,
) {
  const loader = new THREE.TextureLoader()
  loader.load(
    url,
    (texture) => {
      texture.colorSpace = THREE.SRGBColorSpace
      onLoad(texture)
    },
    undefined,
    // Graceful failure: keep whatever's already bound (the placeholder).
    onError,
  )
}

function disposeCard(group: THREE.Group | null, rt: CardRuntime) {
  group?.remove(rt.mesh)
  rt.material.dispose()
  rt.edgeMaterial.dispose()
  rt.activeTexture.dispose()
  rt.disposed = true
}

/**
 * Stacked card deck: each project's media plane is a thin box. While a
 * project panel dwells centered (--g ≈ 0, see deckState.ts), its card sits
 * on top of the stack; as it deals away (--g → −1, scrolling past), it lifts
 * and slides off while the next card rises into the stack's front slot.
 * Falls back to flat per-card anchoring (the old MediaPlanes behavior) until
 * the choreography has written its first dwell value.
 */
export default function ProjectDeck() {
  const groupRef = useRef<THREE.Group>(null)
  const runtimes = useRef(new Map<number, CardRuntime>())
  const tiltRef = useRef({ x: 0, y: 0 })
  const geometry = useMemo(() => new THREE.BoxGeometry(1, 1, 1), [])

  useEffect(() => {
    const group = groupRef.current
    return () => {
      for (const rt of runtimes.current.values()) disposeCard(group, rt)
      runtimes.current.clear()
      geometry.dispose()
    }
  }, [geometry])

  useFrame((state, delta) => {
    const group = groupRef.current
    if (!group) return

    const entries = getMediaEntries()
    const liveIndices = new Set(entries.map((entry) => entry.index))

    for (const [index, rt] of runtimes.current) {
      if (!liveIndices.has(index)) {
        disposeCard(group, rt)
        runtimes.current.delete(index)
      }
    }

    const { width: cw, height: ch } = state.size
    if (cw === 0 || ch === 0 || entries.length === 0) return

    const viewport = state.viewport
    const velocityTexture = getFluidActions()?.getVelocityTexture() ?? null

    for (const entry of entries) {
      let rt = runtimes.current.get(entry.index)
      if (!rt) {
        const placeholder = createPlaceholderTexture(entry)
        const material = new THREE.ShaderMaterial({
          vertexShader,
          fragmentShader,
          depthTest: false,
          depthWrite: false,
          transparent: true,
          uniforms: {
            uMap: { value: placeholder },
            uVelocity: { value: null },
            uScreenOrigin: { value: new THREE.Vector2() },
            uScreenScale: { value: new THREE.Vector2(1, 1) },
            uRefract: { value: REFRACT_STRENGTH },
            uChroma: { value: CHROMA_STRENGTH },
            uOpacity: { value: 1 },
            uShade: { value: 1 },
          },
        })
        const edgeMaterial = new THREE.MeshBasicMaterial({
          color: EDGE_COLOR,
          transparent: true,
          depthTest: false,
          depthWrite: false,
          opacity: 1,
        })
        // BoxGeometry face group order: [+x, -x, +y, -y, +z, -z]. +z is the
        // front face (UVs run 0-1 correctly) and carries the refraction
        // shader; the other five faces share one flat edge material.
        const mesh = new THREE.Mesh(geometry, [
          edgeMaterial,
          edgeMaterial,
          edgeMaterial,
          edgeMaterial,
          material,
          edgeMaterial,
        ])
        mesh.frustumCulled = false
        mesh.renderOrder = 1
        group.add(mesh)
        rt = {
          mesh,
          material,
          edgeMaterial,
          activeTexture: placeholder,
          style: getComputedStyle(entry.el),
          imageUrl: undefined,
          loadingImage: false,
          disposed: false,
        }
        runtimes.current.set(entry.index, rt)
      }

      if (entry.image && entry.image !== rt.imageUrl && !rt.loadingImage) {
        rt.imageUrl = entry.image
        rt.loadingImage = true
        const target = rt
        loadImageTexture(
          entry.image,
          (texture) => {
            // The card may have been disposed while the load was in flight.
            if (target.disposed) {
              texture.dispose()
              return
            }
            target.material.uniforms.uMap.value = texture
            target.activeTexture.dispose()
            target.activeTexture = texture
            target.loadingImage = false
          },
          () => {
            target.loadingImage = false
          },
        )
      }
    }

    if (!hasDeckDwell()) {
      // Reduced motion / pre-choreography: no --g has been written yet, so
      // fall back to flat per-card anchoring at each card's own rect.
      for (const entry of entries) {
        const rt = runtimes.current.get(entry.index)
        if (!rt) continue
        const rect = entry.el.getBoundingClientRect()
        if (rect.width === 0 || rect.height === 0) continue

        const centerXpx = rect.left + rect.width / 2
        const centerYpx = rect.top + rect.height / 2
        const worldX = (centerXpx / cw - 0.5) * viewport.width
        const worldY = -(centerYpx / ch - 0.5) * viewport.height
        const worldW = (rect.width / cw) * viewport.width
        const worldH = (rect.height / ch) * viewport.height

        rt.mesh.position.set(worldX, worldY, 0)
        rt.mesh.rotation.set(0, 0, 0)
        rt.mesh.scale.set(worldW, worldH, worldW * DEPTH_RATIO)
        rt.mesh.renderOrder = 1

        const originU = rect.left / cw
        const originV = 1 - (rect.top + rect.height) / ch
        const scaleU = rect.width / cw
        const scaleV = rect.height / ch
        rt.material.uniforms.uScreenOrigin.value.set(originU, originV)
        rt.material.uniforms.uScreenScale.value.set(scaleU, scaleV)
        rt.material.uniforms.uVelocity.value = velocityTexture
        const opacity = parseFloat(rt.style.opacity) || 0
        rt.material.uniforms.uOpacity.value = opacity
        rt.material.uniforms.uShade.value = 1
        rt.edgeMaterial.opacity = opacity
      }
      return
    }

    // Deck mode: the anchor is whichever card is closest to dwell center
    // (|g| smallest); every card's base size/position derives from its rect.
    let anchorEntry = entries[0]
    let anchorAbsG = Infinity
    const deals: number[] = []
    for (const entry of entries) {
      const g = getDeckDwell(entry.index)
      const deal = clamp01(-g)
      deals.push(deal)
      if (Math.abs(g) < anchorAbsG) {
        anchorAbsG = Math.abs(g)
        anchorEntry = entry
      }
    }

    const anchorRect = anchorEntry.el.getBoundingClientRect()
    if (anchorRect.width === 0 || anchorRect.height === 0) return

    // The anchor's sticky container travels a full viewport during the panel
    // handoff (released outgoing / not-yet-pinned incoming), and the min-|g|
    // switch would snap the deck between the two rects. Subtracting the
    // sticky's top yields the media's constant dwell position, so cards deal
    // in place instead of chasing a moving rect.
    const stickyTop =
      anchorEntry.el.closest('.panel-sticky')?.getBoundingClientRect().top ?? 0
    const anchorTopPx = anchorRect.top - stickyTop
    const anchorCenterXpx = anchorRect.left + anchorRect.width / 2
    const anchorCenterYpx = anchorTopPx + anchorRect.height / 2
    const anchorX = (anchorCenterXpx / cw - 0.5) * viewport.width
    const anchorY = -(anchorCenterYpx / ch - 0.5) * viewport.height
    const worldW = (anchorRect.width / cw) * viewport.width
    const worldH = (anchorRect.height / ch) * viewport.height

    const originU = anchorRect.left / cw
    const originV = 1 - (anchorTopPx + anchorRect.height) / ch
    const scaleU = anchorRect.width / cw
    const scaleV = anchorRect.height / ch

    let deckOpacity = 0
    for (const entry of entries) {
      const rt = runtimes.current.get(entry.index)
      if (!rt) continue
      deckOpacity = Math.max(deckOpacity, parseFloat(rt.style.opacity) || 0)
    }

    const enter = clamp01(getDeckDwell(0))

    // Shared damped fluid/pointer tilt, sampled once at the anchor rect
    // center and applied on top of every card's base rotation.
    const centerU = originU + scaleU / 2
    const centerV = originV + scaleV / 2
    const flow = sampleFluidVelocityAt(centerU, centerV)
    const pointer = getPointerSnapshot()
    const dx = pointer.x - centerU
    const dy = pointer.y - centerV
    const dist = Math.hypot(dx, dy)
    const proximity = pointer.active
      ? Math.max(0, 1 - dist / POINTER_RADIUS)
      : 0

    const targetTiltX = THREE.MathUtils.clamp(
      flow.y * VELOCITY_TILT_GAIN + dy * proximity * POINTER_TILT_GAIN,
      -TILT_CLAMP,
      TILT_CLAMP,
    )
    const targetTiltY = THREE.MathUtils.clamp(
      -flow.x * VELOCITY_TILT_GAIN - dx * proximity * POINTER_TILT_GAIN,
      -TILT_CLAMP,
      TILT_CLAMP,
    )
    const dampK = 1 - Math.exp(-TILT_DAMP_RATE * delta)
    const tilt = tiltRef.current
    tilt.x += (targetTiltX - tilt.x) * dampK
    tilt.y += (targetTiltY - tilt.y) * dampK

    let slot = 0
    const zOrder: { mesh: THREE.Mesh; z: number }[] = []
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i]
      const rt = runtimes.current.get(entry.index)
      if (!rt) continue
      const deal = deals[i]

      const x = anchorX
      const y =
        anchorY +
        slot * SLOT_Y * worldH +
        deal * LIFT * worldH -
        enter * ENTER_DROP * worldH
      const z = slot * -SLOT_Z + deal * DEAL_Z
      const rotX = BASE_TILT_X + deal * DEAL_TILT + tilt.x
      const rotY = BASE_TILT_Y + tilt.y
      const rotZ = deal * DEAL_ROLL
      const s = 1 - slot * SLOT_SCALE
      // Fade completes well before |g| saturates so the dealt card is gone
      // while the incoming panel is still settling into its dwell.
      const opacity = deckOpacity * (1 - smoothstep(0.1, 0.65, deal))
      const uShade = 1 - Math.min(slot, 2) * SLOT_SHADE

      rt.mesh.position.set(x, y, z)
      rt.mesh.rotation.set(rotX, rotY, rotZ)
      rt.mesh.scale.set(worldW * s, worldH * s, worldW * DEPTH_RATIO)

      rt.material.uniforms.uScreenOrigin.value.set(originU, originV)
      rt.material.uniforms.uScreenScale.value.set(scaleU, scaleV)
      rt.material.uniforms.uVelocity.value = velocityTexture
      rt.material.uniforms.uOpacity.value = opacity
      rt.material.uniforms.uShade.value = uShade
      rt.edgeMaterial.opacity = opacity

      zOrder.push({ mesh: rt.mesh, z })
      slot += 1 - deal
    }

    // Painter's sort: paint order = renderOrder since depth test is off
    // everywhere. Keep the whole deck under FluidTextPlanes' renderOrder 2.
    zOrder.sort((a, b) => a.z - b.z)
    zOrder.forEach((item, rank) => {
      item.mesh.renderOrder = 1 + rank * 0.01
    })
  })

  return <group ref={groupRef} />
}
