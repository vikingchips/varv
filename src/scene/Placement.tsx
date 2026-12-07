// Placement mode in AR: a ring follows where the controller's (or hand's) ray
// meets a real surface (XR hit test) or, without hit-test results, the floor
// (y = 0 in the local-floor space). The trigger / a pinch places the model there.
import { useFrame } from '@react-three/fiber'
import { useGetXRSpaceMatrix, useXR, useXRHitTestSource } from '@react-three/xr'
import { useEffect, useMemo, useRef } from 'react'
import { Matrix4, Mesh, Quaternion, Vector3 } from 'three'

/** Ignore the select of the button press that started placement mode. */
const ARM_DELAY_MS = 400
const MAX_DISTANCE = 30

export function Placement({ onPlace }: { onPlace: (point: Vector3) => void }) {
  const states = useXR((s) => s.inputSourceStates)
  // Prefer the right hand side; controllers before hands.
  const state = useMemo(() => {
    const rank = (s: (typeof states)[number]) => (s.type === 'controller' ? 0 : 2) + (s.inputSource.handedness === 'right' ? 0 : 1)
    return [...states].filter((s) => s.type === 'controller' || s.type === 'hand').sort((a, b) => rank(a) - rank(b))[0]
  }, [states])
  return state ? <Cursor key={`${state.type}-${state.inputSource.handedness}`} inputSource={state.inputSource} onPlace={onPlace} /> : null
}

function Cursor({ inputSource, onPlace }: { inputSource: XRInputSource; onPlace: (point: Vector3) => void }) {
  const session = useXR((s) => s.session)
  const ring = useRef<Mesh>(null)
  const hitSource = useXRHitTestSource(inputSource.targetRaySpace)
  const getRayMatrix = useGetXRSpaceMatrix(inputSource.targetRaySpace)
  const point = useRef<Vector3 | null>(null)
  const tmp = useMemo(() => ({ m: new Matrix4(), o: new Vector3(), d: new Vector3(), q: new Quaternion(), s: new Vector3(), p: new Vector3() }), [])
  const onPlaceRef = useRef(onPlace)
  onPlaceRef.current = onPlace

  useFrame((_, __, frame: XRFrame | undefined) => {
    const r = ring.current
    if (!r) return
    let hit: Vector3 | null = null
    if (frame && hitSource) {
      const results = frame.getHitTestResults(hitSource.source)
      if (results.length > 0 && hitSource.getWorldMatrix(tmp.m, results[0])) hit = tmp.p.setFromMatrixPosition(tmp.m)
    }
    if (!hit && frame && getRayMatrix?.(tmp.m, frame)) {
      tmp.m.decompose(tmp.o, tmp.q, tmp.s)
      tmp.d.set(0, 0, -1).applyQuaternion(tmp.q)
      if (tmp.d.y < -0.02) {
        const t = -tmp.o.y / tmp.d.y
        if (t < MAX_DISTANCE) hit = tmp.p.copy(tmp.o).addScaledVector(tmp.d, t)
      }
    }
    r.visible = hit != null
    if (hit) {
      r.position.copy(hit)
      r.position.y += 0.003
      point.current = (point.current ?? new Vector3()).copy(hit)
    } else point.current = null
  })

  useEffect(() => {
    if (!session) return
    const armedAt = performance.now() + ARM_DELAY_MS
    const onSelect = (e: XRInputSourceEvent) => {
      if (performance.now() < armedAt || e.inputSource !== inputSource || !point.current) return
      onPlaceRef.current(point.current.clone())
    }
    session.addEventListener('select', onSelect)
    return () => session.removeEventListener('select', onSelect)
  }, [session, inputSource])

  return (
    <mesh ref={ring} rotation-x={-Math.PI / 2} visible={false} renderOrder={10} raycast={() => {}}>
      <ringGeometry args={[0.07, 0.1, 48]} />
      <meshBasicMaterial color="#ffd400" transparent opacity={0.9} depthTest={false} toneMapped={false} />
    </mesh>
  )
}
