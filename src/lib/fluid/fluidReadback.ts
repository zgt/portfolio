import * as THREE from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'

/**
 * CPU-side readback of the fluid solver's velocity field, downsampled to a
 * tiny grid. React-free module singleton (same pattern as FluidSolver):
 * PortfolioScene's FluidField calls initFluidReadback() alongside solver
 * creation and stepFluidReadback() once per frame after solver.step();
 * any consumer (e.g. MediaPlanes) calls sampleFluidVelocityAt() to read the
 * last decoded grid without touching the GPU.
 */

const GRID_W = 32
const GRID_H = 16

/**
 * Post-splat velocities (sim-grid units/sec) commonly reach the low hundreds
 * near a fresh splat center before dissipation/advection settle them — see
 * FluidSolver's splatForce (3800) and the ±1000 clamp in vorticityShader.
 * This gain maps that working range into the ±1 band the byte pack can hold
 * without excessive clipping; retune here if splatForce/dissipation change.
 */
const VELOCITY_GAIN = 1 / 200

const encodeVertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`

const encodeFragmentShader = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D uVelocity;
  uniform float uGain;
  void main() {
    vec2 v = texture2D(uVelocity, vUv).xy * uGain;
    vec2 enc = clamp(v * 0.5 + 0.5, 0.0, 1.0);
    gl_FragColor = vec4(enc, 0.0, 1.0);
  }
`

type Cell = { x: number; y: number }

let renderer: THREE.WebGLRenderer | null = null
let target: THREE.WebGLRenderTarget | null = null
let quad: FullScreenQuad | null = null
let material: THREE.ShaderMaterial | null = null
let pixelBuffer = new Uint8Array(GRID_W * GRID_H * 4)
let grid: Cell[] = []
let ready = false
let pending = false
let frame = 0

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t
}

function cellAt(gx: number, gy: number): Cell {
  const cx = Math.min(GRID_W - 1, Math.max(0, gx))
  const cy = Math.min(GRID_H - 1, Math.max(0, gy))
  return grid[cy * GRID_W + cx]
}

function decodeBuffer(buf: Uint8Array) {
  for (let i = 0; i < GRID_W * GRID_H; i++) {
    const r = buf[i * 4] / 255
    const g = buf[i * 4 + 1] / 255
    grid[i].x = (r * 2 - 1) / VELOCITY_GAIN
    grid[i].y = (g * 2 - 1) / VELOCITY_GAIN
  }
  ready = true
}

/** Create the downsample target/quad against the live renderer. Call once,
    alongside the solver's own construction; safe to call again on solver
    re-creation (resets state and re-allocates GPU resources). */
export function initFluidReadback(gl: THREE.WebGLRenderer) {
  disposeFluidReadback()
  renderer = gl
  target = new THREE.WebGLRenderTarget(GRID_W, GRID_H, {
    type: THREE.UnsignedByteType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
    depthBuffer: false,
    stencilBuffer: false,
    generateMipmaps: false,
  })
  quad = new FullScreenQuad(
    new THREE.ShaderMaterial({
      vertexShader: encodeVertexShader,
      fragmentShader: encodeFragmentShader,
      uniforms: { uVelocity: { value: null }, uGain: { value: VELOCITY_GAIN } },
      depthTest: false,
      depthWrite: false,
    }),
  )
  material = quad.material as THREE.ShaderMaterial
  grid = new Array(GRID_W * GRID_H)
  for (let i = 0; i < grid.length; i++) grid[i] = { x: 0, y: 0 }
  ready = false
  pending = false
  frame = 0
}

export function disposeFluidReadback() {
  target?.dispose()
  quad?.dispose()
  material?.dispose()
  renderer = null
  target = null
  quad = null
  material = null
  ready = false
  pending = false
}

/**
 * Downsample the solver's velocity texture and kick off a readback. Call
 * once per frame from PortfolioScene's useFrame, after solver.step(). Throttled
 * to every 2nd frame internally (the CPU consumer damps its output anyway);
 * no-ops before init, on static tier, or while a previous async read is
 * still pending.
 */
export function stepFluidReadback(velocityTexture: THREE.Texture) {
  if (!renderer || !target || !quad || !material) return
  frame += 1
  if (frame % 2 !== 0) return
  if (pending) return

  material.uniforms.uVelocity.value = velocityTexture
  const prevTarget = renderer.getRenderTarget()
  const prevAutoClear = renderer.autoClear
  renderer.autoClear = false
  renderer.setRenderTarget(target)
  quad.render(renderer)
  renderer.setRenderTarget(prevTarget)
  renderer.autoClear = prevAutoClear

  if (typeof renderer.readRenderTargetPixelsAsync === 'function') {
    pending = true
    // Async variant fills (and resolves with) the same buffer in place —
    // decode pixelBuffer directly rather than the resolved TypedArray union,
    // which doesn't statically narrow to Uint8Array.
    renderer
      .readRenderTargetPixelsAsync(target, 0, 0, GRID_W, GRID_H, pixelBuffer)
      .then(() => decodeBuffer(pixelBuffer))
      .catch(() => null)
      .finally(() => {
        pending = false
      })
  } else {
    renderer.readRenderTargetPixels(target, 0, 0, GRID_W, GRID_H, pixelBuffer)
    decodeBuffer(pixelBuffer)
  }
}

/**
 * Bilinear-sample the last-read velocity grid at a viewport UV (0..1, v up —
 * matches the solver's splat convention and usePointerInput's y flip).
 * Returns {0,0} safely before the first successful readback, on the static
 * tier, or during SSR (nothing above ever runs on the server).
 */
export function sampleFluidVelocityAt(u: number, v: number): { x: number; y: number } {
  if (!ready || grid.length === 0) return { x: 0, y: 0 }
  const fx = THREE.MathUtils.clamp(u, 0, 1) * (GRID_W - 1)
  const fy = THREE.MathUtils.clamp(v, 0, 1) * (GRID_H - 1)
  const x0 = Math.floor(fx)
  const y0 = Math.floor(fy)
  const x1 = Math.min(x0 + 1, GRID_W - 1)
  const y1 = Math.min(y0 + 1, GRID_H - 1)
  const tx = fx - x0
  const ty = fy - y0
  const c00 = cellAt(x0, y0)
  const c10 = cellAt(x1, y0)
  const c01 = cellAt(x0, y1)
  const c11 = cellAt(x1, y1)
  return {
    x: lerp(lerp(c00.x, c10.x, tx), lerp(c01.x, c11.x, tx), ty),
    y: lerp(lerp(c00.y, c10.y, tx), lerp(c01.y, c11.y, tx), ty),
  }
}
