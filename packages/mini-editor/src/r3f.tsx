/** @jsxImportSource react */
// In-scene editing for React Three Fiber. Path anchors and tangent handles are drawn in the live
// scene and dragged directly; a small screen-space gizmo constrains moves to an axis or a plane.
// Put <TuneGizmos /> inside your <Canvas>. Renders nothing in production.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber'
import * as THREE from 'three'
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js'
import { Line2 } from 'three/examples/jsm/lines/Line2.js'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js'
import { anchorOf, handleOf, handleSigns, pathHandles, samplePath, type Vec } from './values'
import type { Store } from './store'

const g = globalThis as any
const getStore = (): Store | undefined => g.__MINI_EDITOR__
const AXIS_COLORS = ['#e5484d', '#2f9e5d', '#3e63dd']
const AXES = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)]
const TOP = 1000 // renderOrder for everything we draw: always on top, never inside meshes
const r3 = (v: number) => Number(v.toFixed(3))

function useStoreVersion(store: Store | undefined) {
  return useSyncExternalStore(
    (fn) => (store ? store.subscribe(fn) : () => {}),
    () => store?.version ?? 0,
    () => 0,
  )
}

export function TuneGizmos(props: { color?: string }) {
  return <Gizmos {...props} />
}

/**
 * The id being edited in the scene, or null. Use it to step the rest of the scene back while a
 * path is edited (the demo fades its posters). Always null in production.
 */
export function useSceneEdit(): string | null {
  const [store, setStore] = useState(getStore)
  useEffect(() => {
    if (store) return
    const t = setInterval(() => getStore() && setStore(getStore()), 200)
    return () => clearInterval(t)
  }, [store])
  const [id, setId] = useState<string | null>(() => store?.caps.scene ?? null)
  useEffect(() => {
    if (!store) return
    const on = () => setId(store.caps.scene ?? null)
    on()
    store.events.addEventListener('scene', on)
    return () => store.events.removeEventListener('scene', on)
  }, [store])
  return id
}

function Gizmos({ color = '#2563eb' }: { color?: string }) {
  const [store, setStore] = useState(getStore)
  useEffect(() => {
    if (store) return
    const t = setInterval(() => getStore() && setStore(getStore()), 200)
    return () => clearInterval(t)
  }, [store])
  useStoreVersion(store)
  const [, setScene] = useState(0)
  useEffect(() => {
    if (!store) return
    store.setCap('r3f', true)
    const on = () => setScene((n) => n + 1)
    store.events.addEventListener('scene', on)
    return () => store.events.removeEventListener('scene', on)
  }, [store])
  const camera = useThree((s) => s.camera)
  const controls = useThree((s) => s.controls) as any
  useEffect(() => {
    if (!store) return
    const onGrab = (e: Event) => {
      const id = (e as CustomEvent).detail
      const target = controls?.target as THREE.Vector3 | undefined
      const cur = store.entries.get(id)?.value
      store.set(id, {
        position: camera.position.toArray().map(r3),
        target: target ? target.toArray().map(r3) : cur?.target ?? [0, 0, 0],
        fov: (camera as THREE.PerspectiveCamera).fov ?? cur?.fov ?? 50,
      })
    }
    store.events.addEventListener('camera:grab', onGrab)
    return () => store.events.removeEventListener('camera:grab', onGrab)
  }, [store, camera, controls])
  if (!store || !store.selected) return null
  const e = store.entries.get(store.selected)
  if (!e) return null
  if (e.kind === 'path' && e.value[0] && anchorOf(e.value[0]).length === 3) return <PathGizmo store={store} id={e.id} color={color} />
  if (e.kind === 'transform') return <TransformGizmo store={store} id={e.id} />
  return null
}

// ---------- shared drag math

/** World units per screen pixel at `p`. */
function worldPerPx(camera: THREE.Camera, p: THREE.Vector3, heightPx: number) {
  const c = camera as THREE.PerspectiveCamera & THREE.OrthographicCamera
  if (c.isPerspectiveCamera) return (2 * c.position.distanceTo(p) * Math.tan((c.fov * Math.PI) / 360)) / heightPx
  return (c.top - c.bottom) / (c.zoom || 1) / heightPx
}

type Constraint = { kind: 'axis'; axis: THREE.Vector3 } | { kind: 'plane'; normal: THREE.Vector3 } | { kind: 'free' }

/** Pointer drag in world space under a constraint. Calls back with the new position. */
function useWorldDrag() {
  const { camera, gl } = useThree()
  const controls = useThree((s) => s.controls) as any
  const ray = useMemo(() => new THREE.Raycaster(), [])
  const hitOf = (r: THREE.Ray, origin: THREE.Vector3, c: Constraint): THREE.Vector3 | null => {
    if (c.kind === 'axis') {
      // closest point on the axis line to the ray
      const a = c.axis, w0 = origin.clone().sub(r.origin)
      const b = a.dot(r.direction), d = a.dot(w0), e = r.direction.dot(w0)
      const den = 1 - b * b
      if (Math.abs(den) < 1e-5) return null
      const s = (b * e - d) / den
      return origin.clone().addScaledVector(a, s)
    }
    const n = c.kind === 'plane' ? c.normal : camera.getWorldDirection(new THREE.Vector3())
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n, origin)
    return r.intersectPlane(plane, new THREE.Vector3())
  }
  return (e: ThreeEvent<PointerEvent>, origin: number[], c: Constraint, cb: { start?: () => void; move: (p: number[]) => void; end?: () => void }) => {
    e.stopPropagation()
    const o = new THREE.Vector3().fromArray(origin)
    const start = hitOf(e.ray, o, c)
    if (!start) return
    if (controls) controls.enabled = false
    cb.start?.()
    const el = gl.domElement
    const move = (ev: PointerEvent) => {
      const rect = el.getBoundingClientRect()
      ray.setFromCamera(new THREE.Vector2(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1), camera)
      const h = hitOf(ray.ray, o, c)
      if (!h) return
      const delta = h.sub(start)
      if (c.kind === 'axis') delta.copy(c.axis).multiplyScalar(delta.dot(c.axis))
      cb.move(o.clone().add(delta).toArray().map(r3))
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      if (controls) controls.enabled = true
      el.style.cursor = ''
      cb.end?.()
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }
}

const overlayMat = (color: string, opacity = 1) =>
  new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthTest: false, depthWrite: false, toneMapped: false, side: THREE.DoubleSide })

/** Keeps a group a constant size on screen. */
function useScreenScale(ref: React.RefObject<THREE.Object3D | null>, px: number) {
  const camera = useThree((s) => s.camera)
  const size = useThree((s) => s.size)
  const tmp = useMemo(() => new THREE.Vector3(), [])
  useFrame(() => {
    const o = ref.current
    if (!o) return
    o.getWorldPosition(tmp)
    o.scale.setScalar(worldPerPx(camera, tmp, size.height) * px)
  })
}

/**
 * A minimal translate gizmo: one arrow per axis, plane handles at a quarter of the axis, always on
 * top and a constant ~90px on screen. An axis that points at the camera fades out and stops picking.
 */
function Gizmo({ position, onStart, onMove, onEnd, size = 90 }: { position: number[]; onStart: () => void; onMove: (p: number[]) => void; onEnd: () => void; size?: number }) {
  const group = useRef<THREE.Group>(null)
  const camera = useThree((s) => s.camera)
  const gl = useThree((s) => s.gl)
  const drag = useWorldDrag()
  const [hover, setHover] = useState<string | null>(null)
  const mats = useMemo(() => AXIS_COLORS.map((c) => ({ arrow: overlayMat(c), plane: overlayMat(c, 0.4) })), [])
  const pick = useMemo(() => overlayMat('#000', 0), [])
  const facing = useRef([false, false, false])
  useScreenScale(group, size)
  const tmp = useMemo(() => new THREE.Vector3(), [])
  useFrame(() => {
    if (!group.current) return
    const view = tmp.copy(group.current.position).sub(camera.position).normalize()
    AXES.forEach((a, i) => {
      const d = Math.abs(a.dot(view))
      facing.current[i] = d > 0.97
      const k = d > 0.97 ? 0 : d > 0.9 ? (0.97 - d) / 0.07 : 1
      mats[i].arrow.opacity = k * (hover === `a${i}` ? 1 : 0.9)
      // the plane whose normal is this axis is seen edge-on when the axis is perpendicular to the view
      mats[i].plane.opacity = d < 0.2 ? 0 : (hover === `p${i}` ? 0.75 : 0.4) * Math.min(1, (d - 0.2) / 0.2)
    })
  })
  useEffect(() => () => mats.forEach((m) => (m.arrow.dispose(), m.plane.dispose())), [mats])
  const cursor = (h: string | null) => {
    setHover(h)
    gl.domElement.style.cursor = h ? 'grab' : ''
  }
  const begin = (e: ThreeEvent<PointerEvent>, c: Constraint, id: string) => {
    gl.domElement.style.cursor = 'grabbing'
    drag(e, position, c, { start: onStart, move: onMove, end: () => (onEnd(), cursor(null)) })
    void id
  }
  // rotations that point +Y geometry along each axis
  const rot: [number, number, number][] = [[0, 0, -Math.PI / 2], [0, 0, 0], [Math.PI / 2, 0, 0]]
  return (
    <group ref={group} position={position as any}>
      {AXES.map((a, i) => (
        <group key={i} rotation={rot[i]}>
          <mesh position={[0, 0.41, 0]} material={mats[i].arrow} renderOrder={TOP + 2}>
            <cylinderGeometry args={[0.018, 0.018, 0.82, 8]} />
          </mesh>
          <mesh position={[0, 0.91, 0]} material={mats[i].arrow} renderOrder={TOP + 2}>
            <coneGeometry args={[0.06, 0.2, 16]} />
          </mesh>
          <mesh
            position={[0, 0.55, 0]}
            material={pick}
            onPointerOver={(e) => !facing.current[i] && (e.stopPropagation(), cursor(`a${i}`))}
            onPointerOut={() => cursor(null)}
            onPointerDown={(e) => !facing.current[i] && begin(e, { kind: 'axis', axis: a }, `a${i}`)}
          >
            <cylinderGeometry args={[0.07, 0.07, 0.9, 6]} />
          </mesh>
        </group>
      ))}
      {[0, 1, 2].map((n) => {
        // plane handle for the plane whose normal is axis n, at a quarter of the axis length
        const [u, v] = [0, 1, 2].filter((k) => k !== n)
        const pos = [0, 0, 0]
        pos[u] = 0.25
        pos[v] = 0.25
        const r: [number, number, number] = n === 0 ? [0, Math.PI / 2, 0] : n === 1 ? [-Math.PI / 2, 0, 0] : [0, 0, 0]
        return (
          <mesh
            key={n}
            position={pos as any}
            rotation={r}
            material={mats[n].plane}
            renderOrder={TOP + 1}
            onPointerOver={(e) => (e.stopPropagation(), cursor(`p${n}`))}
            onPointerOut={() => cursor(null)}
            onPointerDown={(e) => begin(e, { kind: 'plane', normal: AXES[n] }, `p${n}`)}
          >
            <planeGeometry args={[0.16, 0.16]} />
          </mesh>
        )
      })}
    </group>
  )
}

// ---------- transform

/** three's TransformControls for rotate and scale (translate uses the minimal gizmo). */
function useTransformControls(store: Store, id: string, onChange: (o: THREE.Object3D) => void, mode: 'rotate' | 'scale' | null) {
  const { camera, gl, scene } = useThree()
  const controls = useThree((s) => s.controls) as any
  const proxy = useMemo(() => new THREE.Object3D(), [])
  const tc = useMemo(() => new TransformControls(camera, gl.domElement), [camera, gl])
  const cb = useRef(onChange)
  cb.current = onChange
  useEffect(() => {
    if (!mode) return
    scene.add(proxy)
    const helper = (tc as any).getHelper ? (tc as any).getHelper() : (tc as any)
    helper.traverse?.((o: any) => {
      o.renderOrder = TOP
      if (o.material) (o.material.depthTest = false), (o.material.depthWrite = false)
    })
    scene.add(helper)
    tc.attach(proxy)
    tc.setSize(0.8)
    tc.setMode(mode)
    const dragging = (ev: any) => {
      if (controls) controls.enabled = !ev.value
      if (ev.value) store.begin(id)
      else store.end()
    }
    const change = () => cb.current(proxy)
    tc.addEventListener('dragging-changed', dragging)
    tc.addEventListener('objectChange', change)
    return () => {
      tc.removeEventListener('dragging-changed', dragging)
      tc.removeEventListener('objectChange', change)
      tc.detach()
      scene.remove(helper)
      scene.remove(proxy)
      if (controls) controls.enabled = true
    }
  }, [tc, proxy, scene, controls, store, id, mode])
  useEffect(() => () => tc.dispose(), [tc])
  return proxy
}

function TransformGizmo({ store, id }: { store: Store; id: string }) {
  const [mode, setMode] = useState<'translate' | 'rotate' | 'scale'>('translate')
  const proxy = useTransformControls(
    store,
    id,
    (o) => store.set(id, { ...store.entries.get(id)!.value, rotation: [o.rotation.x, o.rotation.y, o.rotation.z].map(r3), scale: o.scale.toArray().map(r3) }),
    mode === 'translate' ? null : mode,
  )
  const v = store.entries.get(id)!.value
  proxy.position.fromArray(v.position)
  proxy.rotation.set(v.rotation[0], v.rotation[1], v.rotation[2])
  proxy.scale.fromArray(v.scale)
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const t = e.composedPath()[0] as HTMLElement
      if (t?.tagName === 'INPUT' || t?.tagName === 'TEXTAREA') return
      if (e.key === 'w') setMode('translate')
      if (e.key === 'e') setMode('rotate')
      if (e.key === 'r') setMode('scale')
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [])
  if (mode !== 'translate') return null
  return (
    <Gizmo
      position={[...v.position]}
      onStart={() => store.begin(id)}
      onMove={(p) => store.set(id, { ...store.entries.get(id)!.value, position: p })}
      onEnd={() => store.end()}
    />
  )
}

// ---------- path

function fatLine(color: string, width: number, opacity: number, order: number) {
  const m = new LineMaterial({ color, linewidth: width, transparent: true, opacity, depthTest: false, depthWrite: false, worldUnits: false })
  const l = new Line2(new LineGeometry(), m)
  l.renderOrder = order
  l.frustumCulled = false
  return l
}

function PathGizmo({ store, id, color }: { store: Store; id: string; color: string }) {
  const e = store.entries.get(id)!
  // Fresh copies per render so R3F sees new props (the store mutates the value in place).
  const raw = (e.value as number[][]).map((p) => p.slice())
  const closed = (e.value as any).closed === true
  const anchors = raw.map(anchorOf)
  const handles = pathHandles(raw, closed)
  const sel = Math.min(store.point, raw.length - 1)
  const drag = useWorldDrag()
  const scene = store.caps.scene === id
  const size = useThree((s) => s.size)

  // The curve: a 2px screen-space line over a soft white halo, so it reads over any poster.
  const halo = useMemo(() => fatLine('#ffffff', 7, 0.8, TOP), [])
  const line = useMemo(() => fatLine(color, 2, 1, TOP + 1), [color])
  const stems = useMemo(() => fatLine(color, 1.25, 0.85, TOP + 2), [color])
  useEffect(() => {
    const N = Math.max(96, raw.length * 40)
    const arr: number[] = []
    const tmp = { point: [0, 0, 0], tangent: [0, 0, 0] }
    const path = Object.assign(raw, closed ? { closed } : {})
    for (let i = 0; i <= N; i++) {
      samplePath(path as Vec[], i / N, tmp)
      arr.push(...tmp.point)
    }
    for (const l of [halo, line]) {
      l.geometry.dispose()
      l.geometry = new LineGeometry().setPositions(arr)
    }
    const a = anchors[sel], h = handles[sel]
    if (a && h) {
      const ends = handleSigns(sel, raw.length, closed)
      const from = ends.includes(-1) ? a.map((v, d) => v - h[d]) : a
      const to = ends.includes(1) ? a.map((v, d) => v + h[d]) : a
      stems.geometry.dispose()
      stems.geometry = new LineGeometry().setPositions([...from, ...to])
    }
  })
  useFrame(() => {
    for (const l of [halo, line, stems]) l.material.resolution.set(size.width, size.height)
  })
  useEffect(() => () => [halo, line, stems].forEach((l) => (l.geometry.dispose(), l.material.dispose())), [halo, line, stems])

  const setPoint = (i: number, pt: number[]) => {
    const cur = (store.entries.get(id)!.value as number[][]).map((p) => p.slice())
    cur[i] = pt
    store.set(id, cur)
  }
  const moveAnchor = (i: number, p: number[]) => {
    const h = handleOf((store.entries.get(id)!.value as number[][])[i])
    setPoint(i, h ? [...p, ...h] : p)
  }
  const moveHandle = (i: number, sign: 1 | -1, p: number[]) => {
    const a = anchorOf((store.entries.get(id)!.value as number[][])[i])
    setPoint(i, [...a, ...p.map((v, d) => r3((v - a[d]) * sign))])
  }
  const a = anchors[sel], h = handles[sel]
  return (
    <group>
      {scene && <Ground anchors={anchors} />}
      <primitive object={halo} />
      <primitive object={line} />
      {anchors.map((p, i) => (
        <Dot
          key={i}
          position={p}
          active={i === sel}
          color={color}
          onDown={(ev) => {
            store.select(id, i)
            drag(ev, p, { kind: 'free' }, { start: () => store.begin(id), move: (np) => moveAnchor(i, np), end: () => store.end() })
          }}
        />
      ))}
      {a && h && (
        <>
          <primitive object={stems} />
          {handleSigns(sel, raw.length, closed).map((s) => {
            const at = a.map((v, d) => v + h[d] * s)
            return (
              <Dot
                key={s}
                square
                position={at}
                active={!!handleOf(raw[sel])}
                color={color}
                onDown={(ev) => drag(ev, at, { kind: 'free' }, { start: () => store.begin(id), move: (np) => moveHandle(sel, s, np), end: () => store.end() })}
                onDouble={() => setPoint(sel, a)}
              />
            )
          })}
          <Gizmo position={a} size={scene ? 84 : 72} onStart={() => store.begin(id)} onMove={(p) => moveAnchor(sel, p)} onEnd={() => store.end()} />
        </>
      )}
    </group>
  )
}

const GROUND_VS = /* glsl */ `
varying vec3 vW;
void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }
`
const GROUND_FS = /* glsl */ `
uniform vec3 uCenter; uniform float uRadius; uniform float uStep;
varying vec3 vW;
float grid(vec2 p, float step, float w) {
  vec2 c = p / step; vec2 d = fwidth(c);
  vec2 l = abs(fract(c - 0.5) - 0.5) / d;
  return 1.0 - min(min(l.x, l.y) / w, 1.0);
}
void main() {
  vec2 p = vW.xz;
  float fade = 1.0 - smoothstep(uRadius * 0.3, uRadius, length(p - uCenter.xz));
  vec2 d = fwidth(p);
  // fade a level out where its cells get too small on screen (grazing angles, far away)
  float px = max(d.x, d.y);
  float minor = grid(p, uStep, 1.0) * 0.13 * (1.0 - smoothstep(0.08, 0.25, px / uStep));
  float major = grid(p, uStep * 5.0, 1.0) * 0.22 * (1.0 - smoothstep(0.08, 0.25, px / (uStep * 5.0)));
  float ax = 1.0 - min(abs(p.y) / d.y / 1.5, 1.0); // x axis runs along z = 0
  float az = 1.0 - min(abs(p.x) / d.x / 1.5, 1.0); // z axis runs along x = 0
  vec3 col = vec3(0.07);
  float a = max(minor, major);
  col = mix(col, vec3(0.898, 0.282, 0.302), ax); a = max(a, ax * 0.4);
  col = mix(col, vec3(0.243, 0.388, 0.867), az); a = max(a, az * 0.4);
  gl_FragColor = vec4(col, a * fade);
}
`

/**
 * Scene-mode ground: a fading grid half a unit under the lowest anchor, the world X and Z axes, and
 * a dashed drop line from every anchor with a small foot mark, so depth reads at a glance.
 */
function Ground({ anchors }: { anchors: number[][] }) {
  const lo = anchors.reduce((m, p) => [Math.min(m[0], p[0]), Math.min(m[1], p[1]), Math.min(m[2], p[2])], [Infinity, Infinity, Infinity])
  const hi = anchors.reduce((m, p) => [Math.max(m[0], p[0]), Math.max(m[1], p[1]), Math.max(m[2], p[2])], [-Infinity, -Infinity, -Infinity])
  const y = lo[1] - 0.5
  const cx = (lo[0] + hi[0]) / 2, cz = (lo[2] + hi[2]) / 2
  const ext = Math.max(hi[0] - lo[0], hi[2] - lo[2], 4)
  const radius = ext * 0.6 + 1.5
  const step = ext > 30 ? 2 : ext > 12 ? 1 : 0.5
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: GROUND_VS,
        fragmentShader: GROUND_FS,
        uniforms: { uCenter: { value: new THREE.Vector3() }, uRadius: { value: 10 }, uStep: { value: 1 } },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        extensions: { derivatives: true } as any,
      }),
    [],
  )
  mat.uniforms.uCenter.value.set(cx, y, cz)
  mat.uniforms.uRadius.value = radius
  mat.uniforms.uStep.value = step
  const drops = useMemo(() => {
    const l = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineDashedMaterial({ color: '#111111', dashSize: 0.12, gapSize: 0.1, transparent: true, opacity: 0.45, depthTest: false, depthWrite: false }))
    l.renderOrder = TOP - 1
    l.frustumCulled = false
    return l
  }, [])
  const feet = useMemo(() => overlayMat('#111111', 0.28), [])
  useEffect(() => {
    drops.geometry.dispose()
    drops.geometry = new THREE.BufferGeometry().setFromPoints(anchors.flatMap((p) => [new THREE.Vector3(p[0], p[1], p[2]), new THREE.Vector3(p[0], y, p[2])]))
    drops.computeLineDistances()
  })
  useEffect(() => () => (mat.dispose(), drops.geometry.dispose(), feet.dispose()), [mat, drops, feet])
  return (
    <group>
      <mesh position={[cx, y, cz]} rotation-x={-Math.PI / 2} material={mat} renderOrder={-1}>
        <planeGeometry args={[radius * 2, radius * 2]} />
      </mesh>
      <primitive object={drops} />
      {anchors.map((p, i) => (
        <mesh key={i} position={[p[0], y + 0.001, p[2]]} rotation-x={-Math.PI / 2} material={feet} renderOrder={TOP - 1}>
          <ringGeometry args={[0.045, 0.07, 24]} />
        </mesh>
      ))}
    </group>
  )
}

/** An anchor (round) or tangent handle (square), constant size on screen, drawn on top. */
function Dot({ position, active, color, square, onDown, onDouble }: { position: number[]; active: boolean; color: string; square?: boolean; onDown: (e: ThreeEvent<PointerEvent>) => void; onDouble?: () => void }) {
  const ref = useRef<THREE.Group>(null)
  const gl = useThree((s) => s.gl)
  const camera = useThree((s) => s.camera)
  const [hover, setHover] = useState(false)
  useScreenScale(ref, square ? 5 : active ? 7.5 : 6.5)
  useFrame(() => ref.current?.quaternion.copy(camera.quaternion))
  const fill = useMemo(() => overlayMat('#ffffff'), [])
  const ring = useMemo(() => overlayMat(color), [color])
  const hit = useMemo(() => overlayMat('#000', 0), [])
  const halo = useMemo(() => overlayMat('#ffffff', 0.9), [])
  fill.color.set(active ? color : '#ffffff')
  return (
    <group
      ref={ref}
      position={position as any}
      onPointerOver={(e) => (e.stopPropagation(), setHover(true), (gl.domElement.style.cursor = 'grab'))}
      onPointerOut={() => (setHover(false), (gl.domElement.style.cursor = ''))}
      onPointerDown={onDown}
      onDoubleClick={(e) => (e.stopPropagation(), onDouble?.())}
    >
      <mesh material={halo} renderOrder={TOP + 2} scale={hover ? 1.5 : 1.32}>
        {square ? <planeGeometry args={[2, 2]} /> : <circleGeometry args={[1, 32]} />}
      </mesh>
      <mesh material={ring} renderOrder={TOP + 3} scale={hover ? 1.18 : 1}>
        {square ? <planeGeometry args={[2, 2]} /> : <circleGeometry args={[1, 24]} />}
      </mesh>
      <mesh material={fill} renderOrder={TOP + 4} scale={hover ? 0.72 : 0.6}>
        {square ? <planeGeometry args={[2, 2]} /> : <circleGeometry args={[1, 24]} />}
      </mesh>
      <mesh material={hit}>
        <circleGeometry args={[2.2, 12]} />
      </mesh>
    </group>
  )
}
