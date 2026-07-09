import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { getFluidActions } from '../lib/fluidBus'
import { isIntroDone } from '../lib/sceneState'
import { getFluidTextEntries } from '../lib/textState'
import type { FluidTextEntry } from '../lib/textState'

const PLANE_Z = 0.001
// Same saturating-warp shape as MediaPlanes, tuned down: legibility matters
// more for glyphs than for a photo, so both the displacement ceiling and the
// chroma split are smaller. At rest (flow = 0) the offset is exactly zero,
// so calm text is pixel-identical to the DOM render.
const REFRACT_STRENGTH = 0.01
const CHROMA_STRENGTH = 0.25

const MAX_DPR = 2
const MAX_TEXTURE_DIM = 4096
const RESIZE_DEBOUNCE_MS = 200
/** Fallback ascent-to-font-size ratio for browsers without
    fontBoundingBoxAscent — the real metrics come from measureText below. */
const FALLBACK_ASCENT_RATIO = 0.82
/** Canvas + plane bleed around the element's rect, as a fraction of the font
    size. Descenders (y, g) and italic overhang extend past the CSS content
    box — the DOM shows them via overflow, so the texture needs the margin
    too or they clip at the plane's edge. */
const PAD_RATIO = 0.35

function padPxFor(style: CSSStyleDeclaration) {
  return (parseFloat(style.fontSize) || 16) * PAD_RATIO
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
    vec2 offset = flow * (uRefract / (mag + 140.0));
    vec2 rOff = offset * (1.0 + uChroma);
    vec2 bOff = offset * (1.0 - uChroma);

    vec4 base = texture2D(uMap, vUv + offset);
    vec4 rSample = texture2D(uMap, vUv + rOff);
    vec4 bSample = texture2D(uMap, vUv + bOff);

    // Alpha-weighted channel split: the canvas is colored glyphs on a
    // transparent ground, so blindly taking rSample.r/bSample.b (as
    // MediaPlanes does for photos) would pull in the fully-transparent
    // background's black RGB at every edge. Mixing each channel toward its
    // own sample only in proportion to that sample's own alpha keeps solid
    // fill exact and confines the fringe to the glyph's silhouette.
    float a = max(base.a, max(rSample.a, bSample.a));
    float r = a > 0.0 ? mix(base.r, rSample.r, rSample.a / a) : base.r;
    float b = a > 0.0 ? mix(base.b, bSample.b, bSample.a / a) : base.b;

    gl_FragColor = vec4(r, base.g, b, a * uOpacity);
  }
`

type TextRuntime = {
  id: string
  el: HTMLElement
  deferUntilIntro: boolean
  mesh: THREE.Mesh
  material: THREE.ShaderMaterial
  /** Live CSSStyleDeclaration — getComputedStyle's return value tracks the
      element automatically, no need to re-query per frame. */
  style: CSSStyleDeclaration
  /** Per-char/per-word fade targets (hero name only — heroTl in
      useScrollChoreography animates autoAlpha on `.name-char`/`.name-word`,
      never on the container). Empty for plain elements, which fall back to
      `style.opacity`, the same as MediaPlanes does for its anchors. */
  fadeStyles: CSSStyleDeclaration[]
  textureReady: boolean
  shown: boolean
  rasterToken: number
  resizeTimer: number | null
  lastWidth: number
  lastHeight: number
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
) {
  const words = text.split(/\s+/).filter(Boolean)
  if (words.length === 0) return ['']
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

function sampleOpacity(rt: TextRuntime): number {
  if (rt.fadeStyles.length > 0) {
    let sum = 0
    for (const style of rt.fadeStyles) sum += parseFloat(style.opacity) || 0
    return sum / rt.fadeStyles.length
  }
  return parseFloat(rt.style.opacity) || 0
}

/**
 * Rasterizes entry.el's text into a high-DPI canvas and swaps it into the
 * runtime's material. Async (waits on font loading) — guarded by rasterToken
 * so a superseded call (element resized again mid-flight, or the runtime was
 * disposed) never clobbers a newer texture.
 */
async function rasterizeEntry(rt: TextRuntime, entry: FluidTextEntry, rect: DOMRect) {
  if (rect.width < 1 || rect.height < 1) return
  const el = entry.el
  const cs = getComputedStyle(el)
  // The hero name's visible DOM is built from per-character spans with no
  // literal space between words (spacing is CSS margin, not a text node);
  // its aria-label carries the real, space-separated string instead.
  const text = el.getAttribute('aria-label') ?? el.textContent ?? ''
  if (!text.trim()) return

  const fontStyle = cs.fontStyle
  const fontWeight = cs.fontWeight
  const fontSizePx = parseFloat(cs.fontSize) || 16
  const fontFamily = cs.fontFamily
  const lineHeightPx = parseFloat(cs.lineHeight) || fontSizePx * 1.2
  const letterSpacing = cs.letterSpacing
  const color = cs.color
  const textAlign = cs.textAlign
  const fontSpec = `${fontStyle} ${fontWeight} ${fontSizePx}px ${fontFamily}`

  const token = ++rt.rasterToken
  if ('fonts' in document) {
    try {
      await document.fonts.ready
      await document.fonts.load(fontSpec, text)
    } catch {
      // Offline / blocked webfont — fall through and rasterize with
      // whatever font resolves (matches watchFonts' never-deadlock stance).
    }
  }
  if (token !== rt.rasterToken) return

  // Bleed margin: the plane and UV mapping expand by the same pad in
  // useFrame, so the drawn glyphs still land pixel-identical on screen.
  const pad = fontSizePx * PAD_RATIO
  const padW = rect.width + pad * 2
  const padH = rect.height + pad * 2

  const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR)
  const scale = Math.min(dpr, MAX_TEXTURE_DIM / padW, MAX_TEXTURE_DIM / padH)
  const texW = Math.max(1, Math.round(padW * scale))
  const texH = Math.max(1, Math.round(padH * scale))

  const canvas = document.createElement('canvas')
  canvas.width = texW
  canvas.height = texH
  // ctx.font can't express font-variation-settings (Newsreader's 'opsz' 72
  // display cut has visibly different glyph proportions than the default
  // optical size). Chromium resolves canvas-text variation settings from the
  // canvas element's computed style, so mirror the source element's and keep
  // the canvas attached (hidden) while drawing so the style actually applies.
  if (cs.fontVariationSettings && cs.fontVariationSettings !== 'normal') {
    canvas.style.fontVariationSettings = cs.fontVariationSettings
  }
  canvas.style.position = 'fixed'
  canvas.style.visibility = 'hidden'
  canvas.style.pointerEvents = 'none'
  document.body.appendChild(canvas)
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    canvas.remove()
    return
  }

  ctx.scale(scale, scale)
  ctx.translate(pad, pad)
  ctx.font = fontSpec
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = color
  if ('letterSpacing' in ctx) {
    ctx.letterSpacing = letterSpacing
  }

  // Place the first baseline exactly as CSS line layout does: half-leading
  // splits the difference between line-height and the font's bounding box,
  // and the baseline sits an ascent below that. The old 0.82-of-font-size
  // approximation ran ~8px low at hero sizes (Newsreader's real ascent
  // ratio is ~0.74) — a visible drop when the twin swaps in over the DOM.
  const probe = ctx.measureText('Mg')
  const fontAsc =
    probe.fontBoundingBoxAscent || fontSizePx * FALLBACK_ASCENT_RATIO
  const fontDesc =
    probe.fontBoundingBoxDescent || fontSizePx * (1 - FALLBACK_ASCENT_RATIO)
  const firstBaseline = (lineHeightPx - (fontAsc + fontDesc)) / 2 + fontAsc
  const glyphSpans = Array.from(el.querySelectorAll<HTMLElement>('.name-char'))
  if (glyphSpans.length > 0) {
    // Per-glyph path (hero name): the DOM lays out one span per character
    // with CSS-margin word gaps, so a plain-string raster with a real space
    // and re-measured centering lands a few px off — visible as a size pop
    // when the twin swaps in. Drawing each glyph at its measured span
    // position makes the twin pixel-identical. Callers must only rasterize
    // once those spans rest at layout position (post-reveal, transforms at
    // identity) — mid-intro rects would bake in the travel offsets.
    for (const span of glyphSpans) {
      const spanRect = span.getBoundingClientRect()
      ctx.fillText(
        span.textContent ?? '',
        spanRect.left - rect.left,
        firstBaseline,
      )
    }
  } else {
    const lines = wrapLines(ctx, text, rect.width)
    let y = firstBaseline
    for (const line of lines) {
      const lineWidth = ctx.measureText(line).width
      let x = 0
      if (textAlign === 'center') x = (rect.width - lineWidth) / 2
      else if (textAlign === 'right' || textAlign === 'end')
        x = rect.width - lineWidth
      ctx.fillText(line, x, y)
      y += lineHeightPx
    }
  }

  // Pixels are in the backing store; the canvas no longer needs the DOM.
  canvas.remove()

  if (token !== rt.rasterToken) return

  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.minFilter = THREE.LinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.generateMipmaps = false
  texture.needsUpdate = true

  const old = rt.material.uniforms.uMap.value as THREE.Texture | null
  rt.material.uniforms.uMap.value = texture
  old?.dispose()
  rt.textureReady = true
}

export default function FluidTextPlanes() {
  const groupRef = useRef<THREE.Group>(null)
  const runtimes = useRef(new Map<string, TextRuntime>())
  const geometry = useMemo(() => new THREE.PlaneGeometry(1, 1), [])

  useEffect(() => {
    const group = groupRef.current
    return () => {
      for (const rt of runtimes.current.values()) {
        if (rt.resizeTimer) window.clearTimeout(rt.resizeTimer)
        group?.remove(rt.mesh)
        rt.material.uniforms.uMap.value?.dispose()
        rt.material.dispose()
        rt.el.classList.remove('is-fluid-text')
      }
      runtimes.current.clear()
      geometry.dispose()
    }
  }, [geometry])

  useFrame((state) => {
    const group = groupRef.current
    if (!group) return

    const entries = getFluidTextEntries()
    const liveIds = new Set(entries.map((entry) => entry.id))

    for (const [id, rt] of runtimes.current) {
      if (!liveIds.has(id)) {
        if (rt.resizeTimer) window.clearTimeout(rt.resizeTimer)
        group.remove(rt.mesh)
        rt.material.uniforms.uMap.value?.dispose()
        rt.material.dispose()
        rt.el.classList.remove('is-fluid-text')
        runtimes.current.delete(id)
      }
    }

    const { width: cw, height: ch } = state.size
    if (cw === 0 || ch === 0 || entries.length === 0) return

    const viewport = state.viewport
    const velocityTexture = getFluidActions()?.getVelocityTexture() ?? null

    for (const entry of entries) {
      let rt = runtimes.current.get(entry.id)
      if (!rt) {
        const material = new THREE.ShaderMaterial({
          vertexShader,
          fragmentShader,
          transparent: true,
          depthTest: false,
          depthWrite: false,
          uniforms: {
            uMap: { value: null },
            uVelocity: { value: null },
            uScreenOrigin: { value: new THREE.Vector2() },
            uScreenScale: { value: new THREE.Vector2(1, 1) },
            uRefract: { value: REFRACT_STRENGTH },
            uChroma: { value: CHROMA_STRENGTH },
            uOpacity: { value: 0 },
          },
        })
        const mesh = new THREE.Mesh(geometry, material)
        mesh.frustumCulled = false
        mesh.renderOrder = 2
        mesh.visible = false
        group.add(mesh)
        // Mirror useScrollChoreography's tier split exactly: the hero
        // scroll-out animates .name-word on coarse pointers, .name-char
        // otherwise — averaging both tiers would leave a residual ghost
        // (the un-animated tier holds opacity 1).
        const fadeSelector = window.matchMedia('(pointer: coarse)').matches
          ? '.name-word'
          : '.name-char'
        const fadeStyles = Array.from(
          entry.el.querySelectorAll<HTMLElement>(fadeSelector),
        ).map((fe) => getComputedStyle(fe))
        rt = {
          id: entry.id,
          el: entry.el,
          deferUntilIntro: Boolean(entry.deferUntilIntro),
          mesh,
          material,
          style: getComputedStyle(entry.el),
          fadeStyles,
          textureReady: false,
          shown: false,
          rasterToken: 0,
          resizeTimer: null,
          lastWidth: 0,
          lastHeight: 0,
        }
        runtimes.current.set(entry.id, rt)
      }

      const rect = entry.el.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) {
        rt.mesh.visible = false
        continue
      }

      // Deferred entries (the hero name) wait for `name-revealed`, which the
      // intro adds only after the M/C travelers land and the word slide
      // finishes — isIntroDone() flips at the earlier 'enter' label, while
      // the capitals are still mid-flight, and showing the full-name twin
      // then would double the M and C. The replay rewind removes the class
      // (and introDone) so the twin hides for the encore too. Rasterizing is
      // held back by the same gate: the per-glyph raster measures span
      // rects, which only match the resting layout once the reveal's masks
      // and travels have landed at identity.
      const revealGatePassed =
        !rt.deferUntilIntro ||
        (isIntroDone() && rt.el.classList.contains('name-revealed'))

      const dimsChanged =
        revealGatePassed &&
        (Math.abs(rect.width - rt.lastWidth) > 0.5 ||
          Math.abs(rect.height - rt.lastHeight) > 0.5)
      if (dimsChanged) {
        const isFirstRaster = rt.lastWidth === 0 && rt.lastHeight === 0
        rt.lastWidth = rect.width
        rt.lastHeight = rect.height
        if (isFirstRaster) {
          void rasterizeEntry(rt, entry, rect)
        } else {
          if (rt.resizeTimer) window.clearTimeout(rt.resizeTimer)
          rt.resizeTimer = window.setTimeout(() => {
            rt.resizeTimer = null
            void rasterizeEntry(rt, entry, entry.el.getBoundingClientRect())
          }, RESIZE_DEBOUNCE_MS)
        }
      }

      // Same bleed pad as rasterizeEntry — plane and texture must expand in
      // lockstep for the glyphs to stay aligned with the (invisible) DOM.
      const pad = padPxFor(rt.style)
      const padW = rect.width + pad * 2
      const padH = rect.height + pad * 2

      const centerXpx = rect.left + rect.width / 2
      const centerYpx = rect.top + rect.height / 2
      const worldX = (centerXpx / cw - 0.5) * viewport.width
      const worldY = -(centerYpx / ch - 0.5) * viewport.height
      const worldW = (padW / cw) * viewport.width
      const worldH = (padH / ch) * viewport.height

      rt.mesh.position.set(worldX, worldY, PLANE_Z)
      rt.mesh.scale.set(worldW, worldH, 1)

      const originU = (rect.left - pad) / cw
      const originV = 1 - (rect.top + rect.height + pad) / ch
      const scaleU = padW / cw
      const scaleV = padH / ch
      rt.material.uniforms.uScreenOrigin.value.set(originU, originV)
      rt.material.uniforms.uScreenScale.value.set(scaleU, scaleV)
      rt.material.uniforms.uVelocity.value = velocityTexture
      rt.material.uniforms.uOpacity.value = sampleOpacity(rt)

      const canShow = rt.textureReady && revealGatePassed
      if (canShow !== rt.shown) {
        rt.shown = canShow
        rt.el.classList.toggle('is-fluid-text', canShow)
      }
      rt.mesh.visible = canShow
    }
  })

  return <group ref={groupRef} />
}
