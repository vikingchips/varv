// Playback clock. Scene objects read `useClock.getState().t` inside useFrame
// (no React re-render); UI reads it through useClockSample() a few times per second.
import { useFrame } from '@react-three/fiber'
import { useEffect, useRef, useState } from 'react'
import { create } from 'zustand'

export const SPEEDS = [0.5, 1, 2, 5, 10, 30] as const

interface ClockState {
  t: number
  min: number
  max: number
  playing: boolean
  speed: number
  selected: number | null // driver number
  locked: boolean
  setRange: (min: number, max: number, start: number) => void
  seek: (t: number) => void
  nudge: (dt: number) => void
  toggle: () => void
  setSpeed: (s: number) => void
  select: (driver: number | null) => void
  setLocked: (v: boolean) => void
  advance: (delta: number) => void
}

export const useClock = create<ClockState>((set, get) => ({
  t: 0,
  min: 0,
  max: 0,
  playing: false,
  speed: 1,
  selected: null,
  locked: false,
  setRange: (min, max, start) => set({ min, max, t: start, playing: false }),
  seek: (t) => set({ t: Math.min(get().max, Math.max(get().min, t)) }),
  nudge: (dt) => get().seek(get().t + dt),
  toggle: () => set({ playing: !get().playing }),
  setSpeed: (speed) => set({ speed }),
  select: (selected) => set({ selected: get().selected === selected ? null : selected }),
  setLocked: (locked) => set({ locked }),
  advance: (delta) => {
    const s = get()
    if (!s.playing) return
    const t = s.t + delta * s.speed
    if (t >= s.max) set({ t: s.max, playing: false })
    else set({ t })
  },
}))

// Lets browser tests drive playback.
if (import.meta.env.DEV) (window as unknown as { __clock: typeof useClock }).__clock = useClock

/** Drives the clock from the render loop. Mount once inside the Canvas. */
export function ClockDriver() {
  const advance = useClock((s) => s.advance)
  // Clamp delta so a stalled frame (headset taken off) does not jump the race.
  useFrame((_, delta) => advance(Math.min(delta, 0.1)))
  return null
}

/** Re-render at most `hz` times per second with the current clock time. */
export function useClockSample(hz = 4): number {
  const [t, setT] = useState(() => useClock.getState().t)
  const last = useRef(t)
  useEffect(() => {
    const emit = (v: number) => {
      if (v === last.current) return
      last.current = v
      setT(v)
    }
    const id = setInterval(() => emit(useClock.getState().t), 1000 / hz)
    // Seeks show immediately instead of waiting for the next tick.
    const unsub = useClock.subscribe((s) => {
      if (Math.abs(s.t - last.current) > 2 && !s.playing) emit(s.t)
    })
    return () => {
      clearInterval(id)
      unsub()
    }
  }, [hz])
  return t
}
