import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { sampleFluidVelocityAt } from '../lib/fluid/fluidReadback'
import { getFluidActions } from '../lib/fluidBus'
import { getMediaEntries } from '../lib/mediaState'
import type { MediaEntry } from '../lib/mediaState'
import { getPointerSnapshot } from '../lib/pointerState'

const PLANE_Z = 0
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
  }
`

type PlaneRuntime = {
  mesh: THREE.Mesh
  material: THREE.ShaderMaterial
  activeTexture: THREE.Texture
  /** Live computed style of the anchor element (choreography opacity). */
  style: CSSStyleDeclaration
  imageUrl?: string
  loadingImage: boolean
  rotX: number
  rotY: number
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
  const fontSize = entry.title.length > 16 ? 68 : 88
  ctx.font = `400 ${fontSize}px "Newsreader", Georgia, serif`
  const lineHeight = fontSize * 1.08
  const lines = wrapLines(ctx, entry.title, TEX_WIDTH - 88)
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
    () => {},
  )
}

export default function MediaPlanes() {
  const groupRef = useRef<THREE.Group>(null)
  const runtimes = useRef(new Map<number, PlaneRuntime>())
  const geometry = useMemo(() => new THREE.PlaneGeometry(1, 1), [])

  useEffect(() => {
    const group = groupRef.current
    return () => {
      for (const rt of runtimes.current.values()) {
        group?.remove(rt.mesh)
        rt.material.dispose()
        rt.activeTexture.dispose()
      }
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
        group.remove(rt.mesh)
        rt.material.dispose()
        rt.activeTexture.dispose()
        runtimes.current.delete(index)
      }
    }

    const { width: cw, height: ch } = state.size
    if (cw === 0 || ch === 0 || entries.length === 0) return

    const viewport = state.viewport
    const velocityTexture = getFluidActions()?.getVelocityTexture() ?? null
    const pointer = getPointerSnapshot()
    const dampK = 1 - Math.exp(-TILT_DAMP_RATE * delta)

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
          },
        })
        const mesh = new THREE.Mesh(geometry, material)
        mesh.frustumCulled = false
        mesh.renderOrder = 1
        group.add(mesh)
        rt = {
          mesh,
          material,
          activeTexture: placeholder,
          style: getComputedStyle(entry.el),
          imageUrl: undefined,
          loadingImage: false,
          rotX: 0,
          rotY: 0,
        }
        runtimes.current.set(entry.index, rt)
      }

      if (entry.image && entry.image !== rt.imageUrl && !rt.loadingImage) {
        rt.imageUrl = entry.image
        rt.loadingImage = true
        const target = rt
        loadImageTexture(entry.image, (texture) => {
          target.material.uniforms.uMap.value = texture
          target.activeTexture.dispose()
          target.activeTexture = texture
          target.loadingImage = false
        })
      }

      const rect = entry.el.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) continue

      const centerXpx = rect.left + rect.width / 2
      const centerYpx = rect.top + rect.height / 2
      const worldX = (centerXpx / cw - 0.5) * viewport.width
      const worldY = -(centerYpx / ch - 0.5) * viewport.height
      const worldW = (rect.width / cw) * viewport.width
      const worldH = (rect.height / ch) * viewport.height

      rt.mesh.position.set(worldX, worldY, PLANE_Z)
      rt.mesh.scale.set(worldW, worldH, 1)

      const originU = rect.left / cw
      const originV = 1 - (rect.top + rect.height) / ch
      const scaleU = rect.width / cw
      const scaleV = rect.height / ch
      rt.material.uniforms.uScreenOrigin.value.set(originU, originV)
      rt.material.uniforms.uScreenScale.value.set(scaleU, scaleV)
      rt.material.uniforms.uVelocity.value = velocityTexture
      rt.material.uniforms.uOpacity.value = parseFloat(rt.style.opacity) || 0

      const centerU = originU + scaleU / 2
      const centerV = originV + scaleV / 2
      const flow = sampleFluidVelocityAt(centerU, centerV)

      const dx = pointer.x - centerU
      const dy = pointer.y - centerV
      const dist = Math.hypot(dx, dy)
      const proximity = pointer.active
        ? Math.max(0, 1 - dist / POINTER_RADIUS)
        : 0

      const targetRotX = THREE.MathUtils.clamp(
        flow.y * VELOCITY_TILT_GAIN + dy * proximity * POINTER_TILT_GAIN,
        -TILT_CLAMP,
        TILT_CLAMP,
      )
      const targetRotY = THREE.MathUtils.clamp(
        -flow.x * VELOCITY_TILT_GAIN - dx * proximity * POINTER_TILT_GAIN,
        -TILT_CLAMP,
        TILT_CLAMP,
      )

      rt.rotX += (targetRotX - rt.rotX) * dampK
      rt.rotY += (targetRotY - rt.rotY) * dampK
      rt.mesh.rotation.x = rt.rotX
      rt.mesh.rotation.y = rt.rotY
    }
  })

  return <group ref={groupRef} />
}
