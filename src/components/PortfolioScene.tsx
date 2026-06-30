import { Canvas, useFrame } from '@react-three/fiber'
import { Float, MeshTransmissionMaterial } from '@react-three/drei'
import { useMemo, useRef } from 'react'
import * as THREE from 'three'
import { getScrollSnapshot } from '../lib/scrollState'

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max)
}

function ScrollRig() {
  const group = useRef<THREE.Group>(null)
  const ring = useRef<THREE.Mesh>(null)
  const strips = useRef<THREE.Group>(null)

  const stripGeometry = useMemo(() => new THREE.BoxGeometry(0.035, 3.2, 0.035), [])
  const stripMaterial = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: '#d8fff7',
        transparent: true,
        opacity: 0.22,
      }),
    [],
  )

  useFrame(({ camera, clock }) => {
    const { progress, velocity } = getScrollSnapshot()
    const speed = clamp(Math.abs(velocity) / 42, 0, 1)
    const elapsed = clock.getElapsedTime()

    camera.position.x = THREE.MathUtils.lerp(camera.position.x, (progress - 0.5) * 1.7, 0.065)
    camera.position.y = THREE.MathUtils.lerp(camera.position.y, 0.2 - progress * 0.9, 0.055)
    camera.lookAt(0, 0, 0)

    if (group.current) {
      group.current.rotation.x = THREE.MathUtils.lerp(group.current.rotation.x, progress * 1.45, 0.05)
      group.current.rotation.y = THREE.MathUtils.lerp(
        group.current.rotation.y,
        elapsed * 0.12 + progress * 2.8,
        0.055,
      )
      group.current.scale.setScalar(THREE.MathUtils.lerp(group.current.scale.x, 1 + speed * 0.18, 0.08))
    }

    if (ring.current) {
      ring.current.rotation.z = elapsed * 0.18 - progress * 2.2
    }

    if (strips.current) {
      strips.current.rotation.z = THREE.MathUtils.lerp(strips.current.rotation.z, progress * 3.6, 0.07)
      strips.current.position.y = THREE.MathUtils.lerp(strips.current.position.y, -progress * 0.8, 0.07)
    }
  })

  return (
    <group ref={group}>
      <Float floatIntensity={0.65} rotationIntensity={0.32} speed={1.2}>
        <mesh ref={ring} rotation={[0.8, 0.2, 0.6]}>
          <torusKnotGeometry args={[0.95, 0.12, 220, 18]} />
          <MeshTransmissionMaterial
            anisotropicBlur={0.18}
            chromaticAberration={0.18}
            distortion={0.42}
            distortionScale={0.38}
            roughness={0.16}
            thickness={0.45}
            transmission={0.94}
            color="#eafbf7"
          />
        </mesh>
      </Float>

      <group ref={strips}>
        {Array.from({ length: 18 }).map((_, index) => {
          const angle = (index / 18) * Math.PI * 2
          const radius = 1.9 + (index % 3) * 0.28

          return (
            <mesh
              key={index}
              geometry={stripGeometry}
              material={stripMaterial}
              position={[Math.cos(angle) * radius, Math.sin(angle) * radius, -0.55 - (index % 4) * 0.16]}
              rotation={[0, 0, angle + Math.PI / 2]}
              scale={[1, 0.42 + (index % 4) * 0.18, 1]}
            />
          )
        })}
      </group>
    </group>
  )
}

export default function PortfolioScene() {
  return (
    <div className="webgl-stage" aria-hidden="true">
      <Canvas
        camera={{ fov: 42, position: [0, 0.2, 5.6] }}
        dpr={[1, 1.8]}
        gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
      >
        <ambientLight intensity={1.2} />
        <directionalLight color="#ffffff" intensity={2.6} position={[2.5, 3.5, 4]} />
        <pointLight color="#7ff1d4" intensity={3.8} position={[-2.2, -1.2, 2]} />
        <ScrollRig />
      </Canvas>
    </div>
  )
}
