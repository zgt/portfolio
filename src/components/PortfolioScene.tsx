import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { FluidSolver } from '../lib/fluid/FluidSolver'
import {
  disposeFluidReadback,
  initFluidReadback,
  stepFluidReadback,
} from '../lib/fluid/fluidReadback'
import {
  TIER_CONFIG,
  detectQualityTier,
  type FluidTier,
} from '../lib/fluid/quality'
import { getFluidActions, registerFluidActions } from '../lib/fluidBus'
import { getReadiness, reportReadiness } from '../lib/loadProgress'
import { consumePointerDeltas, getPointerSnapshot } from '../lib/pointerState'
import {
  SECTION_KEYFRAMES,
  cloneKeyframe,
  isIntroDone,
  sampleSceneState,
} from '../lib/sceneState'
import type { SceneKeyframe } from '../lib/sceneState'
import { getScrollSnapshot } from '../lib/scrollState'
import { usePointerInput } from '../hooks/usePointerInput'
import FluidTextPlanes from './FluidTextPlanes'
import MediaPlanes from './MediaPlanes'

const displayVertexShader = /* glsl */ `
  void main() {
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`

const displayFragmentShader = /* glsl */ `
  precision highp float;

  uniform vec2 uResolution;
  uniform float uTime;
  uniform sampler2D uVelocity;
  uniform sampler2D uDisturbance;
  uniform vec2 uDisturbanceTexel;
  uniform float uFlowWarp;
  uniform float uGradWarp;
  uniform float uSwell;
  uniform vec3 uDeep;
  uniform vec3 uMid;
  uniform vec3 uBright;
  uniform float uEnergy;
  uniform int uDebug;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
    for (int i = 0; i < 6; i++) {
      v += a * noise(p);
      p = m * p;
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec2 uv = gl_FragCoord.xy / uResolution.xy;
    float aspect = uResolution.x / uResolution.y;

    vec2 flow = texture2D(uVelocity, uv).xy;
    float d = texture2D(uDisturbance, uv).x;

    if (uDebug == 1) {
      gl_FragColor = vec4(0.5 + flow * 0.02, 0.5, 1.0);
      return;
    }
    if (uDebug == 2) {
      gl_FragColor = vec4(vec3(d), 1.0);
      return;
    }

    // Gradient of the disturbance field: pushes the domain outward from
    // stirred regions so the warp reads as liquid, not smear.
    // Taps are clamped so runaway accumulation can never blow out the warp.
    float dl = clamp(texture2D(uDisturbance, uv - vec2(uDisturbanceTexel.x, 0.0)).x, 0.0, 1.5);
    float dr = clamp(texture2D(uDisturbance, uv + vec2(uDisturbanceTexel.x, 0.0)).x, 0.0, 1.5);
    float db = clamp(texture2D(uDisturbance, uv - vec2(0.0, uDisturbanceTexel.y)).x, 0.0, 1.5);
    float dtp = clamp(texture2D(uDisturbance, uv + vec2(0.0, uDisturbanceTexel.y)).x, 0.0, 1.5);
    vec2 grad = vec2(dr - dl, dtp - db) * 0.5;

    vec2 p = uv;
    p.x *= aspect;
    float t = uTime * 0.055;

    vec2 warp = flow * uFlowWarp + grad * uGradWarp * clamp(d, 0.0, 1.5);
    p += warp;

    vec2 q = vec2(fbm(p + vec2(0.0, t)), fbm(p + vec2(5.2, 1.3) + t));
    vec2 r = vec2(
      fbm(p + 3.0 * q + vec2(1.7, 9.2) + t * 1.15),
      fbm(p + 3.0 * q + vec2(8.3, 2.8))
    );
    float f = fbm(p + 2.6 * r);
    f += clamp(d, 0.0, 1.0) * uSwell;
    f = clamp(f, 0.0, 1.0);

    vec3 col = mix(uDeep, uMid, smoothstep(0.14, 0.60, f));
    col = mix(col, uBright, smoothstep(0.58, 0.96, f) * clamp(0.9 * uEnergy, 0.0, 1.0));
    col += vec3(0.02, 0.05, 0.03) * smoothstep(0.72, 1.0, length(r));
    col *= 1.0 - 0.34 * pow(distance(uv, vec2(0.5)), 1.5);
    col += (hash(uv * (uTime + 1.0)) - 0.5) * 0.018;

    gl_FragColor = vec4(col, 1.0);
  }
`

const AMBIENT_INTERVAL = 0.12
const AMBIENT_STRENGTH = 0.16
const IDLE_AFTER_SECONDS = 5
const READY_FRAME_COUNT = 12
/** Lenis velocity below this doesn't stir the fluid. */
const SCROLL_SPLAT_THRESHOLD = 3

function lerpColor(
  color: THREE.Color,
  target: [number, number, number],
  k: number,
) {
  color.r += (target[0] - color.r) * k
  color.g += (target[1] - color.g) * k
  color.b += (target[2] - color.b) * k
}

type DebugMode = 0 | 1 | 2

function FluidField({ tier }: { tier: Exclude<FluidTier, 'static'> }) {
  usePointerInput()
  const gl = useThree((state) => state.gl)
  const [debugMode] = useState<DebugMode>(() => {
    if (import.meta.env.PROD) return 0
    const param = new URLSearchParams(window.location.search).get('fluid')
    if (param === 'debug-velocity') return 1
    if (param === 'debug-disturbance') return 2
    return 0
  })

  const solverRef = useRef<FluidSolver | null>(null)
  const materialRef = useRef<THREE.ShaderMaterial>(null)
  const frameCount = useRef(0)
  const lastInputTime = useRef(0)
  const idleFrameToggle = useRef(false)
  const ambient = useRef({ last: 0, x: 0.5, y: 0.5 })
  const sceneSample = useRef<SceneKeyframe>(
    cloneKeyframe(SECTION_KEYFRAMES.hero),
  )
  // Coarse-pointer devices run the 'lowest' tier; halve the scroll stir there.
  const velocitySplatScale = tier === 'lowest' ? 0.5 : 1

  // Initial values only: R3F clones the uniforms prop into the material, so
  // per-frame updates must go through materialRef.current.uniforms, never
  // through this object.
  const uniforms = useMemo(
    () => ({
      uResolution: { value: new THREE.Vector2(1, 1) },
      uTime: { value: 0 },
      uVelocity: { value: null as THREE.Texture | null },
      uDisturbance: { value: null as THREE.Texture | null },
      uDisturbanceTexel: { value: new THREE.Vector2(1 / 256, 1 / 256) },
      uFlowWarp: { value: 0.0006 },
      uGradWarp: { value: 0.35 },
      uSwell: { value: 0.035 },
      uDeep: { value: new THREE.Color(0.02, 0.086, 0.056) },
      uMid: { value: new THREE.Color(0.086, 0.29, 0.18) },
      uBright: { value: new THREE.Color(0.3, 0.66, 0.44) },
      uEnergy: { value: 1 },
      uDebug: { value: debugMode },
    }),
    [debugMode],
  )

  useEffect(() => {
    const solver = new FluidSolver(gl, TIER_CONFIG[tier])
    solverRef.current = solver
    initFluidReadback(gl)
    registerFluidActions({
      splat: (x, y, dx, dy, radiusScale) => solver.splat(x, y, dx, dy, radiusScale),
      getVelocityTexture: () => solverRef.current?.velocityTexture ?? null,
    })
    reportReadiness('gl', 0.7)
    solver.warmup()
    reportReadiness('gl', 1)

    return () => {
      registerFluidActions(null)
      disposeFluidReadback()
      solver.dispose()
      solverRef.current = null
    }
  }, [gl, tier])

  useFrame(({ clock, gl: renderer }, delta) => {
    const solver = solverRef.current
    if (!solver || document.hidden) return
    const t = clock.getElapsedTime()

    const { dx, dy } = consumePointerDeltas()
    const pointer = getPointerSnapshot()
    if (Math.abs(dx) + Math.abs(dy) > 0.0001) {
      solver.splat(pointer.x, pointer.y, dx, dy)
      lastInputTime.current = t
    }

    // Ambient drift: a slow deterministic wander keeps the field faintly
    // alive at rest and on touch devices with no hover.
    const amb = ambient.current
    if (t - amb.last > AMBIENT_INTERVAL) {
      amb.last = t
      const nx = 0.5 + 0.34 * Math.sin(t * 0.21) + 0.11 * Math.sin(t * 0.53 + 1.7)
      const ny = 0.5 + 0.27 * Math.sin(t * 0.17 + 4.2) + 0.1 * Math.cos(t * 0.41)
      solver.splat(
        nx,
        ny,
        (nx - amb.x) * AMBIENT_STRENGTH,
        (ny - amb.y) * AMBIENT_STRENGTH,
        2.2,
      )
      amb.x = nx
      amb.y = ny
    }

    // Scroll-velocity splats: the field drags along with the page. Gated on
    // introDone so they never fight the loader's radial burst.
    const snap = getScrollSnapshot()
    if (isIntroDone() && Math.abs(snap.velocity) > SCROLL_SPLAT_THRESHOLD) {
      lastInputTime.current = t
      const dir = Math.sign(snap.velocity)
      const strength =
        Math.min(Math.abs(snap.velocity), 80) * 0.0005 * velocitySplatScale
      const sx = 0.5 + 0.3 * Math.sin(t * 0.7)
      solver.splat(sx, 0.5 - dir * 0.2, 0, dir * strength, 2.6)
      solver.splat(1 - sx, 0.5 + dir * 0.15, 0, dir * strength * 0.7, 2.1)
    }

    // After 5s without input, step every other frame; ambient keeps drifting.
    const idle = t - lastInputTime.current > IDLE_AFTER_SECONDS
    idleFrameToggle.current = !idleFrameToggle.current
    if (!idle || idleFrameToggle.current) {
      solver.step(delta)
    }
    stepFluidReadback(solver.velocityTexture)

    const mat = materialRef.current
    if (mat) {
      // Scroll scrubs the per-section target; the lerp adds weight.
      const sample = sampleSceneState(snap.scroll, sceneSample.current)
      const k = 1 - Math.exp(-6 * delta)
      lerpColor(mat.uniforms.uDeep.value, sample.deep, k)
      lerpColor(mat.uniforms.uMid.value, sample.mid, k)
      lerpColor(mat.uniforms.uBright.value, sample.bright, k)
      mat.uniforms.uFlowWarp.value +=
        (sample.flowWarp - mat.uniforms.uFlowWarp.value) * k
      mat.uniforms.uGradWarp.value +=
        (sample.gradWarp - mat.uniforms.uGradWarp.value) * k
      mat.uniforms.uSwell.value +=
        (sample.swell - mat.uniforms.uSwell.value) * k
      mat.uniforms.uEnergy.value +=
        (sample.energy - mat.uniforms.uEnergy.value) * k
      mat.uniforms.uVelocity.value = solver.velocityTexture
      mat.uniforms.uDisturbance.value = solver.disturbanceTexture
      mat.uniforms.uDisturbanceTexel.value.copy(solver.disturbanceTexelSize)
      renderer.getDrawingBufferSize(mat.uniforms.uResolution.value)
      mat.uniforms.uTime.value = t
    }

    if (frameCount.current < READY_FRAME_COUNT) {
      frameCount.current += 1
      reportReadiness('frames', frameCount.current / READY_FRAME_COUNT)
    }
  })

  return (
    <mesh frustumCulled={false}>
      <planeGeometry args={[2, 2]} />
      <shaderMaterial
        ref={materialRef}
        depthTest={false}
        depthWrite={false}
        fragmentShader={displayFragmentShader}
        uniforms={uniforms}
        vertexShader={displayVertexShader}
      />
    </mesh>
  )
}

declare global {
  interface Window {
    __mcReadiness?: () => number
    __mcPointer?: () => ReturnType<typeof getPointerSnapshot>
    __mcFluid?: typeof getFluidActions
    __mcScene?: () => SceneKeyframe
  }
}

function installDevHooks() {
  if (import.meta.env.PROD) return
  window.__mcReadiness = getReadiness
  window.__mcPointer = getPointerSnapshot
  window.__mcFluid = getFluidActions
  window.__mcScene = () =>
    sampleSceneState(
      getScrollSnapshot().scroll,
      cloneKeyframe(SECTION_KEYFRAMES.hero),
    )
}

function probeGL(): { hasColorBufferFloat: boolean; rendererString?: string } {
  try {
    const canvas = document.createElement('canvas')
    const gl = canvas.getContext('webgl2')
    if (!gl) return { hasColorBufferFloat: false }
    const hasColorBufferFloat = Boolean(
      gl.getExtension('EXT_color_buffer_float'),
    )
    const debugInfo = gl.getExtension('WEBGL_debug_renderer_info')
    const rendererString = debugInfo
      ? String(gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL))
      : undefined
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    return { hasColorBufferFloat, rendererString }
  } catch {
    return { hasColorBufferFloat: false }
  }
}

export default function PortfolioScene() {
  // Tier starts null on server and client alike (hydration-safe); until it
  // resolves, .webgl-stage's CSS gradient is the visual — same as the
  // 'static' tier fallback.
  const [tier, setTier] = useState<FluidTier | null>(null)

  useEffect(() => {
    installDevHooks()
    const override = new URLSearchParams(window.location.search).get('fluid')
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    const coarse = window.matchMedia('(pointer: coarse)')
    const probe = probeGL()

    const compute = () =>
      detectQualityTier({
        reducedMotion: reduced.matches,
        coarsePointer: coarse.matches,
        dpr: window.devicePixelRatio || 1,
        hasColorBufferFloat: probe.hasColorBufferFloat,
        rendererString: probe.rendererString,
        override,
      })

    setTier(compute())
    const onChange = () => setTier(compute())
    reduced.addEventListener('change', onChange)
    return () => reduced.removeEventListener('change', onChange)
  }, [])

  useEffect(() => {
    if (tier === 'static') {
      // Nothing to compile or render — unblock the loader immediately.
      reportReadiness('gl', 1)
      reportReadiness('frames', 1)
    }
  }, [tier])

  // Lets CSS hide DOM stand-ins (e.g. .project-media's fallback surface)
  // whose visuals are taken over by WebGL when the canvas is live.
  useEffect(() => {
    const active = tier !== null && tier !== 'static'
    if (active) document.documentElement.dataset.webgl = 'active'
    return () => {
      delete document.documentElement.dataset.webgl
    }
  }, [tier])

  return (
    <div className="webgl-stage" aria-hidden="true">
      {tier !== null && tier !== 'static' && (
        <Canvas
          dpr={[1, 2]}
          gl={{
            antialias: false,
            alpha: false,
            powerPreference: 'high-performance',
          }}
          onCreated={() => reportReadiness('gl', 0.4)}
        >
          <FluidField tier={tier} />
          <MediaPlanes />
          <FluidTextPlanes />
        </Canvas>
      )}
    </div>
  )
}
