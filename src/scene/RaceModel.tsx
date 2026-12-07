import { Handle, HandleTarget } from '@react-three/handle'
import { forwardRef, useMemo } from 'react'
import type { Group } from 'three'
import type { Race } from '../data/loadRace.ts'
import { useClock } from '../playback/clock.ts'
import { Cars } from './Cars.tsx'
import { Environment } from './Environment.tsx'
import { modelSpace } from './coords.ts'
import { basePlateGeometry, Track } from './Track.tsx'
import { useView } from './view.ts'

/**
 * The table model: base plate (grab it to move / rotate / scale with one or
 * two hands or controllers), the track and the cars.
 */
export const RaceModel = forwardRef<Group, { race: Race }>(function RaceModel({ race }, ref) {
  const ms = useMemo(() => modelSpace(race.track), [race])
  const plate = useMemo(() => basePlateGeometry(ms), [ms])
  const locked = useClock((s) => s.locked)
  // At floor sizes a dark plate would hide the real floor; keep it faint.
  const big = useView((s) => s.size !== 'table')

  return (
    <HandleTarget ref={ref}>
      <Handle
        targetRef="from-context"
        translate
        rotate={{ x: false, y: true, z: false }}
        scale={{ uniform: true, x: [0.1, 60], y: [0.1, 60], z: [0.1, 60] }}
        filter={() => !useClock.getState().locked}
      >
        <mesh geometry={plate} position-y={-0.0005}>
          <meshStandardMaterial color={locked ? '#0c0d10' : '#12151b'} roughness={0.95} transparent opacity={big ? 0.4 : 0.82} depthWrite={!big} />
        </mesh>
      </Handle>
      <Environment race={race} ms={ms} />
      <Track race={race} ms={ms} />
      <Cars race={race} ms={ms} />
    </HandleTarget>
  )
})
