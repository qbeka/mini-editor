import { useMemo, useRef } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { OrbitControls } from '@react-three/drei'
import * as THREE from 'three'
import { tune, transform, camera, uniforms, path, samplePath, type Camera } from '@qbeka/mini-editor'
import { TuneGizmos } from '@qbeka/mini-editor/r3f'

const vertex = /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`
const fragment = /* glsl */ `
uniform float uAmount; uniform vec3 uTint; uniform float uScale; varying vec2 vUv;
void main() {
  float d = distance(vUv, vec2(0.5));
  float rings = 0.5 + 0.5 * sin(d * uScale * 6.2831);
  vec3 c = mix(vec3(0.965, 0.96, 0.945), uTint, rings * uAmount);
  gl_FragColor = vec4(c, 1.0);
}`

function Floor() {
  // Mutated in place while tuning, so the material reads new values every frame.
  const u = tune('floor.uniforms', uniforms({ uAmount: 0.35, uTint: [0.15, 0.39, 0.92], uScale: 6 }))
  const mat = useMemo(() => new THREE.ShaderMaterial({ uniforms: u, vertexShader: vertex, fragmentShader: fragment }), [])
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} material={mat}>
      <planeGeometry args={[12, 12]} />
    </mesh>
  )
}

function Logo() {
  const t = tune('logo.transform', transform({ position: [0, 1, 0], rotation: [0, 0.6, 0], scale: [1, 1, 1] }))
  const color = tune('logo.color', '#141414')
  return (
    <mesh {...t}>
      <torusKnotGeometry args={[0.6, 0.2, 160, 24]} />
      <meshStandardMaterial color={color} roughness={0.35} metalness={0.1} />
    </mesh>
  )
}

function Orbiter() {
  const ref = useRef<THREE.Mesh>(null)
  useFrame(({ clock }) => {
    // Read where it is used: a frame loop sees every edit with no re-render.
    const route = tune('orbiter.path', path([[-2.5, 0.4, 1.5], [-1, 2.2, -1.5], [1.6, 1.4, -1.8], [2.6, 0.5, 1.2]], { closed: true }))
    const speed = tune('orbiter.speed', 0.12, { min: 0, max: 1 })
    const { point } = samplePath(route, clock.elapsedTime * speed)
    ref.current?.position.set(point[0], point[1], point[2])
  })
  return (
    <mesh ref={ref}>
      <sphereGeometry args={[0.14, 32, 16]} />
      <meshStandardMaterial color="#2563eb" />
    </mesh>
  )
}

function Rig() {
  const cam = tune('scene.camera', camera({ position: [4, 3, 6], target: [0, 0.8, 0], fov: 40 }))
  return <CameraFrom cam={cam} />
}

function CameraFrom({ cam }: { cam: Camera }) {
  const { camera: c, controls } = useThree() as any
  useMemo(() => {
    c.position.set(...cam.position)
    c.fov = cam.fov
    c.updateProjectionMatrix()
    controls?.target.set(...cam.target)
    controls?.update()
  }, [JSON.stringify(cam), controls])
  return null
}

export function App() {
  const bg = tune('scene.bg', '#f6f5f1')
  return (
    <Canvas style={{ height: '100vh', background: bg }} camera={{ position: [4, 3, 6], fov: 40 }} dpr={[1, 2]}>
      <ambientLight intensity={0.7} />
      <directionalLight position={[3, 5, 2]} intensity={1.6} />
      <OrbitControls makeDefault target={[0, 0.8, 0]} />
      <Floor />
      <Logo />
      <Orbiter />
      <Rig />
      <TuneGizmos />
    </Canvas>
  )
}
