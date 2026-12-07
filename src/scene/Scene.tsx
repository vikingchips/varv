import { OrbitHandles, Handle, HandleTarget } from '@react-three/handle'
import { useFrame, useThree } from '@react-three/fiber'
import { Fullscreen, Container } from '@react-three/uikit'
import { IfInSessionMode, useGetXRSpaceMatrix, useRequestXRAnchor, useXR, useXRStore } from '@react-three/xr'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Group, Matrix4, Quaternion, Vector3 } from 'three'
import type { Race } from '../data/loadRace.ts'
import { ClockDriver } from '../playback/clock.ts'
import { ControlBar, MAIN_WIDTH, MainPanel, SIDE_WIDTH, SidePanel } from '../ui/Dashboard.tsx'
import { Placement } from './Placement.tsx'
import { RaceModel } from './RaceModel.tsx'
import { SIZES, useView } from './view.ts'

/** World size of one uikit pixel for panels in the room (420 px ≈ 42 cm). */
const PANEL_PIXEL = 0.001

export function Scene({ race }: { race: Race }) {
  return (
    <>
      <ClockDriver />
      {import.meta.env.DEV && <DevExpose />}
      <ambientLight intensity={1.2} />
      <directionalLight position={[1, 3, 2]} intensity={1.6} />
      <IfInSessionMode deny={['immersive-ar', 'immersive-vr']}>
        <ScreenMode race={race} />
      </IfInSessionMode>
      <IfInSessionMode allow={['immersive-ar', 'immersive-vr']}>
        <XRMode race={race} />
      </IfInSessionMode>
    </>
  )
}

function ScreenMode({ race }: { race: Race }) {
  return (
    <>
      <color attach="background" args={['#0b0d12']} />
      <OrbitHandles />
      <RaceModel race={race} />
      <Fullscreen flexDirection="column" padding={16} gap={12} pointerEvents="none">
        <Container flexDirection="row" justifyContent="space-between" alignItems="flex-start" flexGrow={1} flexShrink={1} minHeight={0} pointerEvents="none">
          <MainPanel race={race} inXR={false} />
          <SidePanel race={race} />
        </Container>
        <Container flexDirection="row" justifyContent="center" flexShrink={0} pointerEvents="none">
          <ControlBar race={race} />
        </Container>
      </Fullscreen>
    </>
  )
}

function XRMode({ race }: { race: Race }) {
  const anchorGroup = useRef<Group>(null)
  const model = useRef<Group>(null)
  const panels = useRef<Group>(null)
  const camera = useThree((s) => s.camera)
  const store = useXRStore()
  const session = useXR((s) => s.session)
  const requestAnchor = useRequestXRAnchor()
  const [anchor, setAnchor] = useState<XRAnchor | undefined>()
  const getAnchorMatrix = useGetXRSpaceMatrix(anchor?.anchorSpace)
  const adoptAnchor = useRef(false)
  const placeSeq = useRef(0)
  const placing = useView((s) => s.placing)
  const placeRequest = useView((s) => s.placeRequest)
  const panelsRequest = useView((s) => s.panelsRequest)
  // Frames to wait before the automatic placements (the head pose is not valid on the very first frames).
  const pending = useRef({ model: 20, panels: 20 })
  const tmp = useMemo(() => ({ head: new Vector3(), fwd: new Vector3(), m: new Matrix4(), q: new Quaternion() }), [])

  useEffect(() => {
    if (placeRequest > 0) pending.current.model = 1
  }, [placeRequest])
  useEffect(() => {
    if (panelsRequest > 0) pending.current.panels = 1
  }, [panelsRequest])
  // Delete the anchor when it is replaced or the session ends.
  useEffect(() => () => anchor?.delete(), [anchor])

  const headPose = () => {
    camera.getWorldPosition(tmp.head)
    camera.getWorldDirection(tmp.fwd)
    tmp.fwd.setY(0)
    if (tmp.fwd.lengthSq() < 1e-6) tmp.fwd.set(0, 0, -1)
    tmp.fwd.normalize()
    return { head: tmp.head, fwd: tmp.fwd, yaw: Math.atan2(-tmp.fwd.x, -tmp.fwd.z) }
  }

  /** Put the model at a world position, turned by yaw, at the current size, and anchor it there. */
  const placeModel = useCallback(
    (position: Vector3, yaw: number) => {
      const m = model.current
      const g = anchorGroup.current
      if (!m || !g) return
      const seq = ++placeSeq.current
      setAnchor(undefined)
      g.matrix.identity()
      g.updateMatrixWorld(true)
      m.position.copy(position)
      m.rotation.set(0, yaw, 0)
      m.scale.setScalar(SIZES[useView.getState().size].scale)
      // An anchor keeps the model fixed in the room when tracking corrects itself; without one it stays in world space.
      requestAnchor({ relativeTo: 'world', worldPosition: position.clone(), worldQuaternion: new Quaternion().setFromEuler(m.rotation) })
        .then((a) => {
          if (!a) return
          if (seq !== placeSeq.current) return void a.delete()
          adoptAnchor.current = true
          setAnchor(a)
        })
        .catch(() => {})
    },
    [requestAnchor],
  )

  useFrame((_, __, frame: XRFrame | undefined) => {
    const g = anchorGroup.current
    const m = model.current
    if (!g || !m) return
    if (anchor && getAnchorMatrix && getAnchorMatrix(tmp.m, frame)) {
      if (adoptAnchor.current) {
        // Re-express the model relative to the anchor so it does not move when the anchor takes over.
        adoptAnchor.current = false
        m.updateMatrixWorld(true)
        const world = m.matrixWorld.clone()
        g.matrix.copy(tmp.m)
        g.updateMatrixWorld(true)
        world.premultiply(g.matrixWorld.clone().invert()).decompose(m.position, m.quaternion, m.scale)
      } else g.matrix.copy(tmp.m)
    }

    const p = pending.current
    if (p.model > 0 && --p.model === 0) {
      const { head, fwd, yaw } = headPose()
      const size = useView.getState().size
      const pos = head.clone()
      if (size === 'table') pos.addScaledVector(fwd, 0.75).setY(Math.max(0.4, head.y - 0.45)) // a table when seated, a low shelf when standing
      else if (size === 'floor') pos.addScaledVector(fwd, 2.6).setY(0)
      else pos.addScaledVector(fwd, 2).setY(0) // 20 m: you stand inside the track
      placeModel(pos, yaw)
    }
    if (p.panels > 0 && --p.panels === 0 && panels.current) {
      const { head, fwd, yaw } = headPose()
      // To the left and right of the view direction, turned towards the user; top edge above eye height.
      panels.current.position.copy(head).addScaledVector(fwd, 0.95).setY(head.y + 0.2)
      panels.current.rotation.set(0, yaw, 0)
    }
  })

  const onPlace = useCallback(
    (point: Vector3) => {
      camera.getWorldPosition(tmp.head)
      const dx = point.x - tmp.head.x
      const dz = point.z - tmp.head.z
      placeModel(point, Math.atan2(-dx, -dz))
      useView.getState().setPlacing(false)
    },
    [camera, placeModel, tmp],
  )

  const exit = useCallback(() => void store.getState().session?.end(), [store])

  return (
    <>
      <group ref={anchorGroup} matrixAutoUpdate={false}>
        <RaceModel ref={model} race={race} />
      </group>
      {placing && <Placement onPlace={onPlace} />}
      <group ref={panels}>
        <WorldPanel x={-0.68} angle={0.55} width={MAIN_WIDTH}>
          <MainPanel race={race} inXR={session != null} onExit={exit} />
        </WorldPanel>
        <WorldPanel x={0.66} angle={-0.55} width={SIDE_WIDTH}>
          <SidePanel race={race} />
        </WorldPanel>
      </group>
    </>
  )
}

/** A uikit panel in the room, hanging from a grab bar used to move it. */
function WorldPanel({ x, angle, width, children }: { x: number; angle: number; width: number; children: React.ReactNode }) {
  return (
    <HandleTarget>
      <group position={[x, 0, 0]} rotation={[0, angle, 0]}>
        <group>
          <Container pixelSize={PANEL_PIXEL} anchorY="top" flexDirection="column" alignItems="center" gap={8}>
            {children}
          </Container>
        </group>
        <Handle targetRef="from-context" scale={false} rotate={{ x: false, y: true, z: false }}>
          <mesh position={[0, 0.03, 0]}>
            <boxGeometry args={[width * PANEL_PIXEL * 0.35, 0.012, 0.012]} />
            <meshStandardMaterial color="#c9ced8" roughness={0.4} />
          </mesh>
        </Handle>
      </group>
    </HandleTarget>
  )
}

/** Dev only: exposes the three.js state to the browser tests (tests/e2e). */
function DevExpose() {
  const state = useThree()
  ;(window as unknown as { __three: typeof state }).__three = state
  return null
}
