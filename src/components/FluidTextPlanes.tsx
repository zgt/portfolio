import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { getFluidActions } from '../lib/fluidBus'
import { sampleFluidVelocityAt } from '../lib/fluid/fluidReadback'
import { isIntroDone } from '../lib/sceneState'
import { getFluidTextEntries } from '../lib/textState'
import type { FluidTextEntry } from '../lib/textState'

const PLANE_Z = 0.001
// Same saturating-warp shape as MediaPlanes. At rest (flow = 0) the offset is
// exactly zero, so calm text is pixel-identical to the DOM render.
const REFRACT_STRENGTH = 0.035
/** Dispersion tap spread, as a fraction of the flow offset. The spread-only
    halo is recolored toward the accent green (raw R/B channel splitting
    reads as glitch, not water, on near-white glyphs). */
const SPREAD_STRENGTH = 0.45
/** Fringe tint — matches --accent in styles.css (WebGL can't read CSS
    variables); THREE.Color converts the sRGB hex to working space. */
const FRINGE_TINT = new THREE.Color('#8fd0a6')

// Per-glyph planes are an order of magnitude narrower than a paragraph plane,
// so the same UV-space refract lands far fewer pixels — compensate, and let
// the warp grow further as the glyph washes out.
const GLYPH_REFRACT = 0.06
/** Kept modest: the wash-out reads through drift/tumble; pushing the
    interior warp much past the base value mushes the glyph into blur. */
const GLYPH_REFRACT_FADE_BOOST = 1.2

// --- Per-glyph motion (hero name) -----------------------------------------
// Velocity readback units are raw solver velocity (working range low
// hundreds near a fresh splat); every consumer must saturate.
/** Saturation knee for whole-glyph drift: |v| around this feels "half strength". */
const FLOW_SAT = 26
/** Max at-rest sway, as a fraction of the font size. */
const REST_SWAY_RATIO = 0.16
/** Spring rate (1/s) pulling a glyph back to the flow-follow target. Scaled
    by opacity, so fading glyphs stop coming home. */
const REST_FOLLOW = 7
/** Wash-out advection: px/s of drift per velocity unit at full fade. */
const WASH_FLOW_GAIN = 3.0
/** Deterministic per-glyph scatter at full fade, × font size px/s — keeps the
    letters dispersing even when the field is calm mid-scroll. */
const WASH_SCATTER_RATIO = 1.3
const REST_ROT = 0.06
const WASH_ROT = 0.5
const ROT_FOLLOW = 5
/** Drift cap as a fraction of viewport height — the integration term is
    opacity-damped but unbounded in the limit; this keeps a slow scrub sane. */
const MAX_DRIFT_RATIO = 0.45
/** Clamp physics dt so a background-tab stall can't teleport glyphs. */
const MAX_GLYPH_DT = 1 / 30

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
  uniform float uSpread;
  uniform vec3 uTint;
  uniform float uOpacity;

  void main() {
    vec2 screenUv = uScreenOrigin + vUv * uScreenScale;
    vec2 flow = texture2D(uVelocity, screenUv).xy;
    float mag = length(flow);
    vec2 offset = flow * (uRefract / (mag + 60.0));

    // Dispersion taps: a short and a long sample along the same flow
    // offset. Their union widens the silhouette in the flow direction, so
    // the glyph visibly smears with the current.
    vec4 base = texture2D(uMap, vUv + offset);
    vec4 lead = texture2D(uMap, vUv + offset * (1.0 + uSpread));
    vec4 trail = texture2D(uMap, vUv + offset * (1.0 - uSpread));

    // Recolor the smear instead of channel-splitting it: where coverage
    // comes only from the spread taps (the halo beyond the base
    // silhouette), pull the fill toward the accent tint. Only the taps'
    // alpha is used — the transparent ground's black RGB never bleeds in —
    // and at rest all three taps coincide, so calm text stays exact.
    // The halo renders at reduced alpha so it reads as a faint wake behind
    // a crisp glyph — at full alpha the widened silhouette turns the letter
    // edge into a soft gradient and the whole glyph looks blurred in motion.
    float haloA = max(lead.a, trail.a) * 0.45;
    float a = max(base.a, haloA);
    float halo = a > 0.0 ? clamp((a - base.a) / a, 0.0, 1.0) : 0.0;
    vec3 color = mix(base.rgb, uTint, halo);

    gl_FragColor = vec4(color, a * uOpacity);
  }
`

/** One WebGL plane per .name-char span, so each hero letter can ride the
    fluid on its own: sway toward the local flow at rest, and get advected
    away (drift + tumble + heavier smear) as its own staggered fade runs. */
type GlyphRuntime = {
  span: HTMLElement
  spanStyle: CSSStyleDeclaration
  /** Coarse pointers animate the .name-word wrappers instead of the chars;
      computed opacity doesn't inherit, so the product of both is the real
      fade regardless of tier. */
  wordStyle: CSSStyleDeclaration | null
  mesh: THREE.Mesh
  material: THREE.ShaderMaterial
  /** Accumulated drift in CSS px, y-up (solver/world orientation). */
  drift: { x: number; y: number }
  rot: number
  /** Deterministic unit-ish scatter direction (golden-angle by index) so
      wash-out disperses even in a calm field; x doubles as the tumble sign. */
  scatter: { x: number; y: number }
}

type TextRuntime = {
  id: string
  el: HTMLElement
  deferUntilIntro: boolean
  /** Live CSSStyleDeclaration — getComputedStyle's return value tracks the
      element automatically, no need to re-query per frame. */
  style: CSSStyleDeclaration
  /** Text color captured at runtime creation, before is-fluid-text makes
      the live computed color transparent — a re-raster after the twin is
      shown (resize; the contact mail's letter-spacing settle) would
      otherwise bake blank textures. */
  ink: string
  /** Per-glyph path (hero name) — null for plain paragraph entries. */
  glyphs: GlyphRuntime[] | null
  /** Single-plane path — null when glyphs is set. */
  mesh: THREE.Mesh | null
  material: THREE.ShaderMaterial | null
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

function makeTextMaterial(refract: number) {
  return new THREE.ShaderMaterial({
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
      uRefract: { value: refract },
      uSpread: { value: SPREAD_STRENGTH },
      uTint: { value: FRINGE_TINT },
      uOpacity: { value: 0 },
    },
  })
}

function disposeRuntime(rt: TextRuntime, group: THREE.Group | null) {
  if (rt.resizeTimer) window.clearTimeout(rt.resizeTimer)
  if (rt.mesh) {
    group?.remove(rt.mesh)
    rt.material?.uniforms.uMap.value?.dispose()
    rt.material?.dispose()
  }
  if (rt.glyphs) {
    for (const g of rt.glyphs) {
      group?.remove(g.mesh)
      g.material.uniforms.uMap.value?.dispose()
      g.material.dispose()
    }
  }
  rt.el.classList.remove('is-fluid-text')
}

/** Shared canvas setup for both raster paths: mirrors the source element's
    font (including variation settings — ctx.font can't express 'opsz', and
    Chromium resolves canvas-text variation settings from the canvas
    element's computed style, so the canvas must sit hidden in the DOM while
    drawing) and returns a scaled, translated 2D context. */
function makeGlyphCanvas(
  padW: number,
  padH: number,
  pad: number,
  cs: CSSStyleDeclaration,
  fontSpec: string,
  ink: string,
) {
  const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR)
  const scale = Math.min(dpr, MAX_TEXTURE_DIM / padW, MAX_TEXTURE_DIM / padH)
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(padW * scale))
  canvas.height = Math.max(1, Math.round(padH * scale))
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
    return null
  }
  ctx.scale(scale, scale)
  ctx.translate(pad, pad)
  ctx.font = fontSpec
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = ink
  if ('letterSpacing' in ctx) {
    ctx.letterSpacing = cs.letterSpacing
  }
  return { canvas, ctx }
}

function commitTexture(material: THREE.ShaderMaterial, canvas: HTMLCanvasElement) {
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.minFilter = THREE.LinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.generateMipmaps = false
  texture.needsUpdate = true
  const old = material.uniforms.uMap.value as THREE.Texture | null
  material.uniforms.uMap.value = texture
  old?.dispose()
}

async function loadEntryFont(rt: TextRuntime, fontSpec: string, text: string) {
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
  return token
}

/**
 * Per-glyph raster (hero name): each .name-char span gets its own small
 * texture so the glyph planes can translate/rotate independently without
 * dragging fragments of their neighbors along (a shared-atlas window padded
 * for descenders would overlap adjacent glyphs). Baseline math matches CSS
 * line layout exactly, as in the single-plane path. Callers must only
 * rasterize once the spans rest at layout position (post-reveal, transforms
 * at identity) — mid-intro rects would bake in the travel offsets.
 */
async function rasterizeGlyphs(rt: TextRuntime, rect: DOMRect) {
  if (rect.width < 1 || rect.height < 1 || !rt.glyphs) return
  const cs = getComputedStyle(rt.el)
  const text = rt.el.getAttribute('aria-label') ?? rt.el.textContent ?? ''
  const fontSizePx = parseFloat(cs.fontSize) || 16
  const lineHeightPx = parseFloat(cs.lineHeight) || fontSizePx * 1.2
  const fontSpec = `${cs.fontStyle} ${cs.fontWeight} ${fontSizePx}px ${cs.fontFamily}`

  const token = await loadEntryFont(rt, fontSpec, text)
  if (token !== rt.rasterToken) return

  const pad = fontSizePx * PAD_RATIO
  let fontAsc = 0
  let fontDesc = 0

  for (const g of rt.glyphs) {
    const spanRect = g.span.getBoundingClientRect()
    if (spanRect.width < 0.5 || spanRect.height < 0.5) continue
    const made = makeGlyphCanvas(
      spanRect.width + pad * 2,
      spanRect.height + pad * 2,
      pad,
      cs,
      fontSpec,
      rt.ink,
    )
    if (!made) continue
    const { canvas, ctx } = made
    if (fontAsc === 0) {
      const probe = ctx.measureText('Mg')
      fontAsc = probe.fontBoundingBoxAscent || fontSizePx * FALLBACK_ASCENT_RATIO
      fontDesc =
        probe.fontBoundingBoxDescent || fontSizePx * (1 - FALLBACK_ASCENT_RATIO)
    }
    // Half-leading places the first baseline exactly as CSS line layout
    // does; snapping the span's own top offset to a line index keeps the
    // math exact if the name ever wraps at narrow widths. Clamped at 0: a
    // span caught mid-dissolve (page reloaded inside a project's exit
    // window) sits above its line box and would otherwise round to -1.
    const firstBaseline = (lineHeightPx - (fontAsc + fontDesc)) / 2 + fontAsc
    const spanTop = spanRect.top - rect.top
    const lineIndex = Math.max(0, Math.round(spanTop / lineHeightPx))
    const baseline = firstBaseline + lineIndex * lineHeightPx - spanTop
    ctx.fillText(g.span.textContent ?? '', 0, baseline)
    canvas.remove()
    if (token !== rt.rasterToken) return
    commitTexture(g.material, canvas)
  }
  rt.textureReady = true
}

/**
 * Single-plane raster for paragraph entries: the element's text into one
 * high-DPI canvas. Async (waits on font loading) — guarded by rasterToken so
 * a superseded call (element resized again mid-flight, or the runtime was
 * disposed) never clobbers a newer texture.
 */
async function rasterizeEntry(rt: TextRuntime, entry: FluidTextEntry, rect: DOMRect) {
  if (rect.width < 1 || rect.height < 1 || !rt.material) return
  const el = entry.el
  const cs = getComputedStyle(el)
  const text = el.getAttribute('aria-label') ?? el.textContent ?? ''
  if (!text.trim()) return

  const fontSizePx = parseFloat(cs.fontSize) || 16
  const lineHeightPx = parseFloat(cs.lineHeight) || fontSizePx * 1.2
  const textAlign = cs.textAlign
  const fontSpec = `${cs.fontStyle} ${cs.fontWeight} ${fontSizePx}px ${cs.fontFamily}`

  const token = await loadEntryFont(rt, fontSpec, text)
  if (token !== rt.rasterToken) return

  // Bleed margin: the plane and UV mapping expand by the same pad in
  // useFrame, so the drawn glyphs still land pixel-identical on screen.
  const pad = fontSizePx * PAD_RATIO
  const made = makeGlyphCanvas(
    rect.width + pad * 2,
    rect.height + pad * 2,
    pad,
    cs,
    fontSpec,
    rt.ink,
  )
  if (!made) return
  const { canvas, ctx } = made

  // Place the first baseline exactly as CSS line layout does: half-leading
  // splits the difference between line-height and the font's bounding box,
  // and the baseline sits an ascent below that.
  const probe = ctx.measureText('Mg')
  const fontAsc =
    probe.fontBoundingBoxAscent || fontSizePx * FALLBACK_ASCENT_RATIO
  const fontDesc =
    probe.fontBoundingBoxDescent || fontSizePx * (1 - FALLBACK_ASCENT_RATIO)
  const firstBaseline = (lineHeightPx - (fontAsc + fontDesc)) / 2 + fontAsc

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

  // Pixels are in the backing store; the canvas no longer needs the DOM.
  canvas.remove()

  if (token !== rt.rasterToken) return
  commitTexture(rt.material, canvas)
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
        disposeRuntime(rt, group)
      }
      runtimes.current.clear()
      geometry.dispose()
    }
  }, [geometry])

  useFrame((state, delta) => {
    const group = groupRef.current
    if (!group) return
    const dt = Math.min(delta, MAX_GLYPH_DT)

    const entries = getFluidTextEntries()
    const liveIds = new Set(entries.map((entry) => entry.id))

    for (const [id, rt] of runtimes.current) {
      if (!liveIds.has(id)) {
        disposeRuntime(rt, group)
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
        const spans = Array.from(
          entry.el.querySelectorAll<HTMLElement>('.name-char'),
        )
        let glyphs: GlyphRuntime[] | null = null
        let mesh: THREE.Mesh | null = null
        let material: THREE.ShaderMaterial | null = null
        if (spans.length > 0) {
          glyphs = spans.map((span, i) => {
            const mat = makeTextMaterial(GLYPH_REFRACT)
            const m = new THREE.Mesh(geometry, mat)
            m.frustumCulled = false
            m.renderOrder = 2
            m.visible = false
            group.add(m)
            const angle = 2.399963 * (i + 1)
            return {
              span,
              spanStyle: getComputedStyle(span),
              wordStyle: span.closest('.name-word')
                ? getComputedStyle(span.closest('.name-word') as HTMLElement)
                : null,
              mesh: m,
              material: mat,
              drift: { x: 0, y: 0 },
              rot: 0,
              // Upward bias: the hero exit rises, and scroll-down splats
              // push the field up — scattering with it reads as one current.
              scatter: {
                x: Math.cos(angle),
                y: Math.abs(Math.sin(angle)) * 0.7 + 0.3,
              },
            }
          })
        } else {
          material = makeTextMaterial(REFRACT_STRENGTH)
          mesh = new THREE.Mesh(geometry, material)
          mesh.frustumCulled = false
          mesh.renderOrder = 2
          mesh.visible = false
          group.add(mesh)
        }
        rt = {
          id: entry.id,
          el: entry.el,
          deferUntilIntro: Boolean(entry.deferUntilIntro),
          style: getComputedStyle(entry.el),
          // Runtimes are created before canShow can ever flip is-fluid-text
          // on, so the computed color is still the real ink here.
          ink: getComputedStyle(entry.el).color,
          glyphs,
          mesh,
          material,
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
        if (rt.mesh) rt.mesh.visible = false
        if (rt.glyphs) for (const g of rt.glyphs) g.mesh.visible = false
        continue
      }

      // Deferred entries (the hero name) wait for `name-revealed`, which the
      // intro adds only after the M/C travelers land and the word slide
      // finishes — isIntroDone() flips at the earlier 'enter' label, while
      // the capitals are still mid-flight, and showing the full-name twin
      // then would double the M and C. A StrictMode remount clears the class
      // (and introDone) so the twin re-hides for the replayed intro.
      // Rasterizing is held back by the same gate: the per-glyph raster
      // measures span rects, which only match the resting layout once the
      // reveal's masks and travels have landed at identity.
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
        const raster = (r: DOMRect) =>
          rt.glyphs ? rasterizeGlyphs(rt, r) : rasterizeEntry(rt, entry, r)
        if (isFirstRaster) {
          void raster(rect)
        } else {
          if (rt.resizeTimer) window.clearTimeout(rt.resizeTimer)
          rt.resizeTimer = window.setTimeout(() => {
            rt.resizeTimer = null
            void raster(entry.el.getBoundingClientRect())
          }, RESIZE_DEBOUNCE_MS)
        }
      }

      const canShow = rt.textureReady && revealGatePassed
      if (canShow !== rt.shown) {
        rt.shown = canShow
        rt.el.classList.toggle('is-fluid-text', canShow)
      }

      // Same bleed pad as the raster — plane and texture must expand in
      // lockstep for the glyphs to stay aligned with the (invisible) DOM.
      const pad = padPxFor(rt.style)

      if (rt.glyphs) {
        const fontSizePx = parseFloat(rt.style.fontSize) || 16
        const maxDrift = ch * MAX_DRIFT_RATIO
        const restAmp = fontSizePx * REST_SWAY_RATIO
        const scatterAmp = fontSizePx * WASH_SCATTER_RATIO
        for (const g of rt.glyphs) {
          if (!canShow) {
            g.mesh.visible = false
            continue
          }
          const sRect = g.span.getBoundingClientRect()
          if (sRect.width === 0 || sRect.height === 0) {
            g.mesh.visible = false
            continue
          }
          // Opacity doesn't inherit through computed style; the char × word
          // product covers both animation tiers (chars on fine pointers,
          // word wrappers on coarse), and the anchor element's own opacity
          // carries the CSS enter ramp (project titles; 1 for the hero).
          const opacity = Math.min(
            (parseFloat(g.spanStyle.opacity) || 0) *
              (g.wordStyle ? parseFloat(g.wordStyle.opacity) || 0 : 1) *
              (parseFloat(rt.style.opacity) || 0),
            1,
          )
          const fade = 1 - opacity

          // Sample the field where the glyph currently is (drift included),
          // so a letter mid-sweep keeps reading the current that carries it.
          const centerU = (sRect.left + sRect.width / 2 + g.drift.x) / cw
          const centerV =
            1 - (sRect.top + sRect.height / 2 - g.drift.y) / ch
          const flow = sampleFluidVelocityAt(centerU, centerV)
          const mag = Math.hypot(flow.x, flow.y)
          const sat = mag / (mag + FLOW_SAT)
          const nx = mag > 1e-5 ? flow.x / mag : 0
          const ny = mag > 1e-5 ? flow.y / mag : 0

          // At rest: spring-follow toward the local flow, so cursor strokes
          // shove nearby letters and they swim back. The spring weakens with
          // opacity; a fading letter no longer comes home.
          const pull = (1 - Math.exp(-REST_FOLLOW * dt)) * opacity
          g.drift.x += (nx * sat * restAmp - g.drift.x) * pull
          g.drift.y += (ny * sat * restAmp - g.drift.y) * pull

          // Washing out: integrate the flow (true advection) plus this
          // glyph's own scatter direction, gaining as the fade deepens.
          if (fade > 0.001) {
            const wash = fade * fade
            g.drift.x += (flow.x * WASH_FLOW_GAIN + g.scatter.x * scatterAmp) * wash * dt
            g.drift.y += (flow.y * WASH_FLOW_GAIN + g.scatter.y * scatterAmp) * wash * dt
            const dLen = Math.hypot(g.drift.x, g.drift.y)
            if (dLen > maxDrift) {
              g.drift.x *= maxDrift / dLen
              g.drift.y *= maxDrift / dLen
            }
          }

          // Lean into the stream at rest; tumble in this glyph's own
          // direction as it washes away.
          const targetRot =
            -nx * sat * REST_ROT * opacity +
            g.scatter.x * WASH_ROT * fade * (0.3 + 0.7 * sat)
          g.rot += (targetRot - g.rot) * (1 - Math.exp(-ROT_FOLLOW * dt))

          const padW = sRect.width + pad * 2
          const padH = sRect.height + pad * 2
          const cx = sRect.left + sRect.width / 2 + g.drift.x
          const cy = sRect.top + sRect.height / 2 - g.drift.y
          g.mesh.position.set(
            (cx / cw - 0.5) * viewport.width,
            -(cy / ch - 0.5) * viewport.height,
            PLANE_Z,
          )
          g.mesh.scale.set(
            (padW / cw) * viewport.width,
            (padH / ch) * viewport.height,
            1,
          )
          g.mesh.rotation.z = g.rot

          // Velocity window at the displaced position, so the interior warp
          // reads the same water the glyph is floating in.
          g.material.uniforms.uScreenOrigin.value.set(
            (sRect.left + g.drift.x - pad) / cw,
            1 - (sRect.top - g.drift.y + sRect.height + pad) / ch,
          )
          g.material.uniforms.uScreenScale.value.set(padW / cw, padH / ch)
          g.material.uniforms.uVelocity.value = velocityTexture
          g.material.uniforms.uOpacity.value = opacity
          g.material.uniforms.uRefract.value =
            GLYPH_REFRACT * (1 + GLYPH_REFRACT_FADE_BOOST * fade)
          g.material.uniforms.uSpread.value = SPREAD_STRENGTH * (1 + fade)
          g.mesh.visible = true
        }
        continue
      }

      // Single-plane path (paragraph entries).
      if (!rt.mesh || !rt.material) continue
      const padW = rect.width + pad * 2
      const padH = rect.height + pad * 2

      const centerXpx = rect.left + rect.width / 2
      const centerYpx = rect.top + rect.height / 2
      rt.mesh.position.set(
        (centerXpx / cw - 0.5) * viewport.width,
        -(centerYpx / ch - 0.5) * viewport.height,
        PLANE_Z,
      )
      rt.mesh.scale.set(
        (padW / cw) * viewport.width,
        (padH / ch) * viewport.height,
        1,
      )

      rt.material.uniforms.uScreenOrigin.value.set(
        (rect.left - pad) / cw,
        1 - (rect.top + rect.height + pad) / ch,
      )
      rt.material.uniforms.uScreenScale.value.set(padW / cw, padH / ch)
      rt.material.uniforms.uVelocity.value = velocityTexture
      rt.material.uniforms.uOpacity.value = parseFloat(rt.style.opacity) || 0
      rt.mesh.visible = canShow
    }
  })

  return <group ref={groupRef} />
}
