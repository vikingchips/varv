import { OrbitHandles, Handle, HandleTarget } from '@react-three/handle'
import { useFrame, useThree } from '@react-three/fiber'
import { Fullscreen, Container } from '@react-three/uikit'
import { IfInSessionMode, useXR, useXRStore } from '@react-three/xr'
import { useCallback, useRef } from 'react'
import { Group, Vector3 } from 'three'
import type { Race } from '../data/loadRace.ts'
import { ClockDriver } from '../playback/clock.ts'
import { MAIN_WIDTH, MainPanel, SIDE_WIDTH, SidePanel } from '../ui/Dashboard.tsx'
import { RaceModel } from './RaceModel.tsx'

/** World size of one uikit pixel for panels in the room (420 px ≈ 42 cm). */
const PANEL_PIXEL = 0.001

export function Scene({ race }: { race: Race }) {
  return (
    <>
      <ClockDriver />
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
      <Fullscreen flexDirection="row" justifyContent="space-between" alignItems="flex-start" padding={16} pointerEvents="none">
        <Container flexDirection="column" pointerEvents="none">
          <MainPanel race={race} inXR={false} />
        </Container>
        <Container flexDirection="column" pointerEvents="none">
          <SidePanel race={race} />
        </Container>
      </Fullscreen>
    </>
  )
}

function XRMode({ race }: { race: Race }) {
  const model = useRef<Group>(null)
  const panels = useRef<Group>(null)
  const placed = useRef(0)
  const camera = useThree((s) => s.camera)
  const store = useXRStore()
  const session = useXR((s) => s.session)

  // Place the model and the panels in front of the user a few frames after the
  // session starts (the head pose is not valid on the very first frames).
  useFrame(() => {
    if (placed.current > 20 || !model.current || !panels.current) return
    placed.current++
    if (placed.current < 20) return
    const head = new Vector3()
    camera.getWorldPosition(head)
    const fwd = new Vector3()
    camera.getWorldDirection(fwd)
    fwd.setY(0)
    if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1)
    fwd.normalize()
    const yaw = Math.atan2(-fwd.x, -fwd.z)
    // Model: ~75 cm ahead, ~45 cm below eye height (a table when seated, a low shelf when standing).
    model.current.position.copy(head).addScaledVector(fwd, 0.75).setY(Math.max(0.4, head.y - 0.45))
    model.current.rotation.set(0, yaw, 0)
    model.current.scale.setScalar(1)
    // Panels: to the left and right of the model, turned towards the user; top edge above eye height.
    panels.current.position.copy(head).addScaledVector(fwd, 0.95).setY(head.y + 0.2)
    panels.current.rotation.set(0, yaw, 0)
  })

  const recenter = useCallback(() => {
    placed.current = 19
  }, [])
  const exit = useCallback(() => void store.getState().session?.end(), [store])

  return (
    <>
      <RaceModel ref={model} race={race} />
      <group ref={panels}>
        <WorldPanel x={-0.68} angle={0.55} width={MAIN_WIDTH}>
          <MainPanel race={race} inXR={session != null} onRecenter={recenter} onExit={exit} />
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
