import * as THREE from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import type { FluidConfig } from './quality'
import {
  advectionShader,
  baseVertexShader,
  clearShader,
  curlShader,
  divergenceShader,
  gradientSubtractShader,
  pressureShader,
  splatShader,
  vorticityShader,
} from './shaders'

type DoubleFBO = {
  read: THREE.WebGLRenderTarget
  write: THREE.WebGLRenderTarget
  texelSize: THREE.Vector2
  swap: () => void
}

type SplatRequest = {
  x: number
  y: number
  dx: number
  dy: number
  radiusScale: number
}

const MAX_DT = 1 / 60
const MAX_SPLATS_PER_FRAME = 12

function createTarget(
  width: number,
  height: number,
  format: THREE.AnyPixelFormat,
) {
  return new THREE.WebGLRenderTarget(width, height, {
    type: THREE.HalfFloatType,
    format: format as THREE.PixelFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
    depthBuffer: false,
    stencilBuffer: false,
    generateMipmaps: false,
  })
}

function createDoubleFBO(
  width: number,
  height: number,
  format: THREE.AnyPixelFormat,
): DoubleFBO {
  const fbo = {
    read: createTarget(width, height, format),
    write: createTarget(width, height, format),
    texelSize: new THREE.Vector2(1 / width, 1 / height),
    swap() {
      const tmp = fbo.read
      fbo.read = fbo.write
      fbo.write = tmp
    },
  }
  return fbo
}

function material(fragmentShader: string, uniforms: Record<string, THREE.IUniform>) {
  return new THREE.RawShaderMaterial({
    vertexShader: baseVertexShader,
    fragmentShader,
    uniforms: { texelSize: { value: new THREE.Vector2() }, ...uniforms },
    depthTest: false,
    depthWrite: false,
  })
}

/**
 * React-free GPU fluid solver. All passes render into half-float FBOs via a
 * fullscreen quad; call step() once per frame from useFrame and read the
 * output textures. GL state (render target, autoClear) is restored on exit.
 */
export class FluidSolver {
  private renderer: THREE.WebGLRenderer
  private config: FluidConfig
  private quad: FullScreenQuad

  private velocity: DoubleFBO
  private pressure: DoubleFBO
  private disturbance: DoubleFBO
  private curl: THREE.WebGLRenderTarget
  private divergence: THREE.WebGLRenderTarget

  private splatMat: THREE.RawShaderMaterial
  private curlMat: THREE.RawShaderMaterial
  private vorticityMat: THREE.RawShaderMaterial
  private divergenceMat: THREE.RawShaderMaterial
  private clearMat: THREE.RawShaderMaterial
  private pressureMat: THREE.RawShaderMaterial
  private gradientMat: THREE.RawShaderMaterial
  private advectionMat: THREE.RawShaderMaterial

  private splatQueue: Array<SplatRequest> = []
  private aspect = 1
  private disposed = false
  private tmpSize = new THREE.Vector2()

  constructor(renderer: THREE.WebGLRenderer, config: FluidConfig) {
    this.renderer = renderer
    this.config = config
    this.quad = new FullScreenQuad()

    const size = renderer.getDrawingBufferSize(new THREE.Vector2())
    this.aspect = size.x / Math.max(size.y, 1)

    const sim = this.gridSize(config.simRes)
    const dist = this.gridSize(config.disturbanceRes)

    this.velocity = createDoubleFBO(sim.width, sim.height, THREE.RGFormat)
    this.pressure = createDoubleFBO(sim.width, sim.height, THREE.RedFormat)
    this.disturbance = createDoubleFBO(dist.width, dist.height, THREE.RedFormat)
    this.curl = createTarget(sim.width, sim.height, THREE.RedFormat)
    this.divergence = createTarget(sim.width, sim.height, THREE.RedFormat)

    this.splatMat = material(splatShader, {
      uTarget: { value: null },
      aspectRatio: { value: 1 },
      color: { value: new THREE.Vector3() },
      point: { value: new THREE.Vector2() },
      radius: { value: config.splatRadius },
    })
    this.curlMat = material(curlShader, { uVelocity: { value: null } })
    this.vorticityMat = material(vorticityShader, {
      uVelocity: { value: null },
      uCurl: { value: null },
      curl: { value: config.curlStrength },
      dt: { value: 0 },
    })
    this.divergenceMat = material(divergenceShader, {
      uVelocity: { value: null },
    })
    this.clearMat = material(clearShader, {
      uTexture: { value: null },
      value: { value: 0.8 },
    })
    this.pressureMat = material(pressureShader, {
      uPressure: { value: null },
      uDivergence: { value: null },
    })
    this.gradientMat = material(gradientSubtractShader, {
      uPressure: { value: null },
      uVelocity: { value: null },
    })
    this.advectionMat = material(advectionShader, {
      uVelocity: { value: null },
      uSource: { value: null },
      dt: { value: 0 },
      dissipation: { value: 0 },
    })

    this.clearAllTargets()
  }

  /**
   * Render-target storage is undefined until first cleared; garbage (or NaN)
   * texels would poison every field through advection and the Jacobi solve,
   * silently swallowing all splats. Must run at creation and re-creation.
   */
  private clearAllTargets() {
    const renderer = this.renderer
    const prevTarget = renderer.getRenderTarget()
    const prevColor = new THREE.Color()
    renderer.getClearColor(prevColor)
    const prevAlpha = renderer.getClearAlpha()

    renderer.setClearColor(0x000000, 0)
    for (const rt of [
      this.velocity.read,
      this.velocity.write,
      this.pressure.read,
      this.pressure.write,
      this.disturbance.read,
      this.disturbance.write,
      this.curl,
      this.divergence,
    ]) {
      renderer.setRenderTarget(rt)
      renderer.clear(true, false, false)
    }

    renderer.setRenderTarget(prevTarget)
    renderer.setClearColor(prevColor, prevAlpha)
  }

  get velocityTexture() {
    return this.velocity.read.texture
  }

  get disturbanceTexture() {
    return this.disturbance.read.texture
  }

  get disturbanceTexelSize() {
    return this.disturbance.texelSize
  }

  /** Queue a splat. x/y and dx/dy are normalized (0..1 texcoords, y up). */
  splat(x: number, y: number, dx: number, dy: number, radiusScale = 1) {
    if (this.splatQueue.length >= MAX_SPLATS_PER_FRAME) return
    this.splatQueue.push({ x, y, dx, dy, radiusScale })
  }

  /** One warm step so every pass program compiles before the reveal. */
  warmup() {
    this.splat(0.5, 0.5, 0.002, 0.001)
    this.step(MAX_DT)
    if (import.meta.env.DEV) {
      const gl = this.renderer.getContext()
      const err = gl.getError()
      if (err !== gl.NO_ERROR) {
        console.warn(`[fluid] GL error after warmup: 0x${err.toString(16)}`)
      }
    }
  }

  step(dt: number) {
    if (this.disposed) return
    const clampedDt = Math.min(dt, MAX_DT)
    const renderer = this.renderer

    const prevTarget = renderer.getRenderTarget()
    const prevAutoClear = renderer.autoClear
    renderer.autoClear = false

    this.updateAspect()
    this.drainSplats()

    // Curl → vorticity confinement
    this.curlMat.uniforms.uVelocity.value = this.velocity.read.texture
    this.pass(this.curlMat, this.curl, this.velocity.texelSize)

    this.vorticityMat.uniforms.uVelocity.value = this.velocity.read.texture
    this.vorticityMat.uniforms.uCurl.value = this.curl.texture
    this.vorticityMat.uniforms.dt.value = clampedDt
    this.pass(this.vorticityMat, this.velocity.write, this.velocity.texelSize)
    this.velocity.swap()

    // Divergence → pressure solve → projection
    this.divergenceMat.uniforms.uVelocity.value = this.velocity.read.texture
    this.pass(this.divergenceMat, this.divergence, this.velocity.texelSize)

    this.clearMat.uniforms.uTexture.value = this.pressure.read.texture
    this.pass(this.clearMat, this.pressure.write, this.velocity.texelSize)
    this.pressure.swap()

    this.pressureMat.uniforms.uDivergence.value = this.divergence.texture
    for (let i = 0; i < this.config.pressureIterations; i++) {
      this.pressureMat.uniforms.uPressure.value = this.pressure.read.texture
      this.pass(this.pressureMat, this.pressure.write, this.velocity.texelSize)
      this.pressure.swap()
    }

    this.gradientMat.uniforms.uPressure.value = this.pressure.read.texture
    this.gradientMat.uniforms.uVelocity.value = this.velocity.read.texture
    this.pass(this.gradientMat, this.velocity.write, this.velocity.texelSize)
    this.velocity.swap()

    // Advect velocity, then the disturbance field
    this.advectionMat.uniforms.uVelocity.value = this.velocity.read.texture
    this.advectionMat.uniforms.uSource.value = this.velocity.read.texture
    this.advectionMat.uniforms.dt.value = clampedDt
    this.advectionMat.uniforms.dissipation.value =
      this.config.velocityDissipation
    this.pass(this.advectionMat, this.velocity.write, this.velocity.texelSize)
    this.velocity.swap()

    this.advectionMat.uniforms.uVelocity.value = this.velocity.read.texture
    this.advectionMat.uniforms.uSource.value = this.disturbance.read.texture
    this.advectionMat.uniforms.dissipation.value =
      this.config.disturbanceDissipation
    this.pass(this.advectionMat, this.disturbance.write, this.velocity.texelSize)
    this.disturbance.swap()

    renderer.setRenderTarget(prevTarget)
    renderer.autoClear = prevAutoClear
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    for (const fbo of [this.velocity, this.pressure, this.disturbance]) {
      fbo.read.dispose()
      fbo.write.dispose()
    }
    this.curl.dispose()
    this.divergence.dispose()
    for (const mat of [
      this.splatMat,
      this.curlMat,
      this.vorticityMat,
      this.divergenceMat,
      this.clearMat,
      this.pressureMat,
      this.gradientMat,
      this.advectionMat,
    ]) {
      mat.dispose()
    }
    this.quad.dispose()
  }

  private gridSize(res: number) {
    let aspect = this.aspect
    if (aspect < 1) aspect = 1 / aspect
    const min = Math.round(res)
    const max = Math.round(res * aspect)
    return this.aspect >= 1
      ? { width: max, height: min }
      : { width: min, height: max }
  }

  private updateAspect() {
    const size = this.renderer.getDrawingBufferSize(this.tmpSize)
    this.aspect = size.x / Math.max(size.y, 1)

    // Recreate grids when the window aspect actually changes the grid dims
    // (resize/orientation). Field state resets; ambient drift restirs it.
    const sim = this.gridSize(this.config.simRes)
    if (
      sim.width !== this.velocity.read.width ||
      sim.height !== this.velocity.read.height
    ) {
      if (import.meta.env.DEV) {
        console.warn(
          `[fluid] grid resize ${this.velocity.read.width}x${this.velocity.read.height} -> ${sim.width}x${sim.height}`,
        )
      }
      const dist = this.gridSize(this.config.disturbanceRes)
      for (const fbo of [this.velocity, this.pressure, this.disturbance]) {
        fbo.read.dispose()
        fbo.write.dispose()
      }
      this.curl.dispose()
      this.divergence.dispose()
      this.velocity = createDoubleFBO(sim.width, sim.height, THREE.RGFormat)
      this.pressure = createDoubleFBO(sim.width, sim.height, THREE.RedFormat)
      this.disturbance = createDoubleFBO(
        dist.width,
        dist.height,
        THREE.RedFormat,
      )
      this.curl = createTarget(sim.width, sim.height, THREE.RedFormat)
      this.divergence = createTarget(sim.width, sim.height, THREE.RedFormat)
      this.clearAllTargets()
    }
  }

  private drainSplats() {
    const splats = this.splatQueue
    if (splats.length === 0) return
    const { splatForce, splatRadius } = this.config

    for (const s of splats) {
      const radius = splatRadius * s.radiusScale * (this.aspect > 1 ? this.aspect : 1)

      // Velocity impulse
      this.splatMat.uniforms.uTarget.value = this.velocity.read.texture
      this.splatMat.uniforms.aspectRatio.value = this.aspect
      this.splatMat.uniforms.point.value.set(s.x, s.y)
      this.splatMat.uniforms.color.value.set(
        s.dx * splatForce,
        s.dy * splatForce,
        0,
      )
      this.splatMat.uniforms.radius.value = radius
      this.pass(this.splatMat, this.velocity.write, this.velocity.texelSize)
      this.velocity.swap()

      // Disturbance deposit, scaled by stroke speed
      const amount = Math.min(Math.hypot(s.dx, s.dy) * 40, 1) * 0.22
      this.splatMat.uniforms.uTarget.value = this.disturbance.read.texture
      this.splatMat.uniforms.color.value.set(amount, 0, 0)
      this.splatMat.uniforms.radius.value = radius * 1.4
      this.pass(this.splatMat, this.disturbance.write, this.disturbance.texelSize)
      this.disturbance.swap()
    }
    splats.length = 0
  }

  private pass(
    mat: THREE.RawShaderMaterial,
    target: THREE.WebGLRenderTarget,
    texelSize: THREE.Vector2,
  ) {
    mat.uniforms.texelSize.value.copy(texelSize)
    this.quad.material = mat
    this.renderer.setRenderTarget(target)
    this.quad.render(this.renderer)
  }
}
