import { Handle, HandleTarget } from '@react-three/handle'
import { forwardRef, useMemo } from 'react'
import type { Group } from 'three'
import type { Race } from '../data/loadRace.ts'
import { useClock } from '../playback/clock.ts'
import { Cars } from './Cars.tsx'
import { modelSpace } from './coords.ts'
import { basePlateGeometry, Track } from './Track.tsx'

/**
 * The table model: base plate (grab it to move / rotate / scale with one or
 * two hands or controllers), the track and the cars.
 */
export const RaceModel = forwardRef<Group, { race: Race }>(function RaceModel({ race }, ref) {
  const ms = useMemo(() => modelSpace(race.track), [race])
  const plate = useMemo(() => basePlateGeometry(ms), [ms])
  const locked = useClock((s) => s.locked)

  return (
    <HandleTarget ref={ref}>
      <Handle
        targetRef="from-context"
        translate
        rotate={{ x: false, y: true, z: false }}
        scale={{ uniform: true }}
        filter={() => !useClock.getState().locked}
      >
        <mesh geometry={plate} position-y={-0.0005}>
          <meshStandardMaterial color={locked ? '#0c0d10' : '#12151b'} roughness={0.95} transparent opacity={0.82} />
        </mesh>
      </Handle>
      <Track race={race} ms={ms} />
      <Cars race={race} ms={ms} />
    </HandleTarget>
  )
})
