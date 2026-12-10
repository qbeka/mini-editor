import { useEffect, useMemo, useRef } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { OrbitControls } from '@react-three/drei'
import * as THREE from 'three'
import { samplePath, type Camera, type Vec } from '@qbeka/mini-editor'
import { TuneGizmos, useSceneEdit } from '@qbeka/mini-editor/r3f'
import { now, FILM } from '../clock'
import { posterTextures } from './posters'

export interface CarouselValues {
  path: Vec[]
  speed: number
  count: number
  size: number
  camera: Camera
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** A poster that reads the same from both sides: the back face samples a mirrored copy of the texture. */
function posterMaterials(map: THREE.Texture) {
  const back = map.clone()
  back.wrapS = THREE.RepeatWrapping
  back.repeat.x = -1
  back.offset.x = 1
  back.needsUpdate = true
  return [
    new THREE.MeshBasicMaterial({ map, side: THREE.FrontSide, transparent: true, toneMapped: false }),
    new THREE.MeshBasicMaterial({ map: back, side: THREE.BackSide, transparent: true, toneMapped: false }),
  ]
}

function Cards({ v }: { v: CarouselValues }) {
  const textures = useMemo(() => posterTextures(24), [])
  const mats = useMemo(() => Array.from({ length: 128 }, (_, i) => posterMaterials(textures[i % textures.length])), [textures])
  const group = useRef<THREE.Group>(null)
  const vals = useRef(v)
  vals.current = v
  const geo = useMemo(() => {
    const g = new THREE.PlaneGeometry(1, 1.3333)
    return g
  }, [])
  const tmp = useMemo(() => ({ point: [0, 0, 0], tangent: [0, 0, 0] }), [])
  const look = useMemo(() => new THREE.Vector3(), [])
  // While a path is edited in the scene the posters step back so the curve is the subject.
  const editing = useSceneEdit() !== null
  const dim = useRef(1)
  useFrame((_, dt) => {
    const target = editing ? 0.3 : 1
    dim.current += (target - dim.current) * (1 - Math.exp(-(FILM ? 1 / 60 : Math.min(dt, 0.05)) * 14))
    const g = group.current
    if (!g) return
    if (g.children.length) (window as any).__carouselDrawn = true
    const { path, speed, size } = vals.current
    const n = g.children.length
    const off = (now() / 1000) * speed
    for (let i = 0; i < n; i++) {
      const m = g.children[i] as THREE.Mesh
      const t = (((i / n + off) % 1) + 1) % 1
      samplePath(path, t, tmp)
      m.position.set(tmp.point[0], tmp.point[1] + 0.6667 * size, tmp.point[2])
      look.set(tmp.point[0] + tmp.tangent[0], tmp.point[1] + 0.6667 * size + tmp.tangent[1], tmp.point[2] + tmp.tangent[2])
      m.lookAt(look)
      const fade = smooth(0, 0.06, t) * (1 - smooth(0.94, 1, t))
      m.scale.setScalar(size * (0.35 + 0.65 * fade))
      ;(m.material as THREE.MeshBasicMaterial).opacity = fade * dim.current
      ;((m.children[0] as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = fade * dim.current
    }
  })
  return (
    <group ref={group}>
      {Array.from({ length: Math.round(v.count) }, (_, i) => (
        <mesh key={i} geometry={geo} renderOrder={i} material={mats[i % mats.length][0]}>
          <mesh geometry={geo} renderOrder={i} material={mats[i % mats.length][1]} />
        </mesh>
      ))}
    </group>
  )
}

/** Lets the film script place its cursor on scene points. */
function ExposeProjector() {
  const camera = useThree((s) => s.camera)
  const gl = useThree((s) => s.gl)
  useEffect(() => {
    const v = new THREE.Vector3()
    ;(window as any).__demoProject = (p: number[]) => {
      v.set(p[0], p[1], p[2]).project(camera)
      const r = gl.domElement.getBoundingClientRect()
      return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height]
    }
  }, [camera, gl])
  return null
}

function CameraRig({ cam, controls }: { cam: Camera; controls: boolean }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera
  const ctrl = useThree((s) => s.controls) as any
  const key = JSON.stringify(cam)
  useEffect(() => {
    camera.position.set(cam.position[0], cam.position[1], cam.position[2])
    camera.fov = cam.fov
    camera.updateProjectionMatrix()
    if (ctrl?.target) {
      ctrl.target.set(cam.target[0], cam.target[1], cam.target[2])
      ctrl.update()
    } else camera.lookAt(cam.target[0], cam.target[1], cam.target[2])
  }, [key, ctrl])
  // Lets the home tour move the view without touching the tuned camera.
  useEffect(() => {
    if (!controls) return
    const w = window as any
    w.__demoView = (position: number[], target: number[]) => {
      camera.position.set(position[0], position[1], position[2])
      if (ctrl?.target) {
        ctrl.target.set(target[0], target[1], target[2])
        ctrl.update()
      } else camera.lookAt(target[0], target[1], target[2])
    }
    w.__demoView.get = () => (ctrl?.target ? { position: camera.position.toArray(), target: ctrl.target.toArray() } : null)
    return () => void delete w.__demoView
  }, [camera, ctrl, controls])
  return controls ? <OrbitControls makeDefault enableDamping dampingFactor={0.12} /> : null
}

export function Carousel({ v, editable = false, className }: { v: CarouselValues; editable?: boolean; className?: string }) {
  return (
    <Canvas
      className={className}
      dpr={[1, 2]}
      gl={{ antialias: true, alpha: true }}
      camera={{ position: v.camera.position as any, fov: v.camera.fov, near: 0.1, far: 200 }}
      style={{ position: 'absolute', inset: 0 }}
    >
      <CameraRig cam={v.camera} controls={editable} />
      <Cards v={v} />
      {editable && <TuneGizmos />}
      {editable && <ExposeProjector />}
    </Canvas>
  )
}
