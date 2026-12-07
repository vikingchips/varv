import { setPreferredColorScheme } from '@pmndrs/uikit'
import { Canvas } from '@react-three/fiber'
import { createXRStore, noEvents, PointerEvents, XR } from '@react-three/xr'
import { Suspense, useEffect, useState } from 'react'
import { useStore } from 'zustand'
import { youtubeLink, type RaceIndex } from '../shared/format.ts'
import { loadIndex, loadRace, type Race } from './data/loadRace.ts'
import { useClock } from './playback/clock.ts'
import { Scene } from './scene/Scene.tsx'

setPreferredColorScheme('dark')

const CLICK_MS = 1500

const xrStore = createXRStore({
  // Our own "Starta AR" button starts the session; no browser-offered VR session.
  offerSession: false,
  // Controller layouts and models from our own site, not the jsDelivr CDN: without
  // a layout @pmndrs/xr creates no controller and so no pointer.
  baseAssetPath: new URL('xr-profiles/', location.origin + import.meta.env.BASE_URL).href,
  defaultControllerProfileId: 'meta-quest-touch-plus',
  // Real surfaces for placing the model, and anchors to keep it fixed in the room.
  hitTest: true,
  anchors: true,
  // A press only counts as a click if released within clickThresholdMs (default 300 ms);
  // a calm trigger pull or pinch is often slower, and then nothing happened.
  hand: { touchPointer: { clickThresholdMs: CLICK_MS }, rayPointer: { clickThresholdMs: CLICK_MS }, grabPointer: { clickThresholdMs: CLICK_MS } },
  controller: { teleportPointer: false, rayPointer: { clickThresholdMs: CLICK_MS }, grabPointer: { clickThresholdMs: CLICK_MS } },
})

// Lets the browser tests (tests/e2e) drive the emulator.
if (import.meta.env.DEV) (window as unknown as { __xr: typeof xrStore }).__xr = xrStore

function useHashRoute(): [string | null, (id: string | null) => void] {
  const read = () => decodeURIComponent(location.hash.replace(/^#\/?/, '')) || null
  const [id, setId] = useState(read)
  useEffect(() => {
    const on = () => setId(read())
    addEventListener('hashchange', on)
    return () => removeEventListener('hashchange', on)
  }, [])
  return [id, (v) => (location.hash = v ? `/${encodeURIComponent(v)}` : '')]
}

export function App() {
  const [raceId, setRaceId] = useHashRoute()
  return raceId ? <RaceView id={raceId} onBack={() => setRaceId(null)} /> : <StartPage onPick={setRaceId} />
}

function StartPage({ onPick }: { onPick: (id: string) => void }) {
  const [index, setIndex] = useState<RaceIndex | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    loadIndex().then(setIndex, (e) => setError(String(e)))
  }, [])
  return (
    <main className="start">
      <h1>
        F1 <span>AR</span>
      </h1>
      <p className="lead">Välj ett race. Det öppnas först på skärmen; tryck sedan på ”Starta AR” i headsetet.</p>
      {error && <p className="error">Kunde inte läsa racelistan: {error}</p>}
      {!index && !error && <p className="muted">Laddar…</p>}
      {index && index.races.length === 0 && <p className="muted">Inga race ännu. Kör npm run fetch-race.</p>}
      <ul className="races">
        {index?.races.map((r) => (
          <li key={r.id}>
            <button onClick={() => onPick(r.id)}>
              <strong>{r.name}</strong>
              <span>
                {r.year} · runda {r.round} · {r.circuit}
              </span>
            </button>
            <a className="yt" href={youtubeLink(r)} target="_blank" rel="noreferrer">
              ▶ YouTube
            </a>
          </li>
        ))}
      </ul>
      <p className="muted small">Data: OpenF1 (inofficiell). Byggnader och miljö runt banorna: © OpenStreetMap contributors (ODbL).</p>
    </main>
  )
}

function RaceView({ id, onBack }: { id: string; onBack: () => void }) {
  const [race, setRace] = useState<Race | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [arSupported, setArSupported] = useState(false)
  const inSession = useStore(xrStore, (s) => s.session != null)

  useEffect(() => {
    let alive = true
    setRace(null)
    loadRace(id).then(
      (r) => {
        if (!alive) return
        const { raceStart, raceEnd } = r.manifest
        useClock.getState().setRange(Math.max(0, raceStart - 90), raceEnd + 90, Math.max(0, raceStart - 5))
        useClock.getState().select(null)
        setRace(r)
      },
      (e) => alive && setError(String(e)),
    )
    return () => {
      alive = false
    }
  }, [id])

  useEffect(() => {
    navigator.xr?.isSessionSupported('immersive-ar').then(setArSupported, () => setArSupported(false))
  }, [])

  if (error)
    return (
      <main className="start">
        <p className="error">Kunde inte ladda racet: {error}</p>
        <button className="link" onClick={onBack}>
          ← Tillbaka
        </button>
      </main>
    )

  return (
    <div className="race">
      {!inSession && (
        <header className="bar">
          <button className="link" onClick={onBack}>
            ← Race
          </button>
          <span className="title">{race ? `${race.manifest.name} ${race.manifest.year}` : 'Laddar…'}</span>
          {race && (
            <a className="link yt" href={youtubeLink(race.manifest)} target="_blank" rel="noreferrer">
              ▶ Se på YouTube
            </a>
          )}
          <button className="primary" disabled={!race} onClick={() => xrStore.enterAR()} title={arSupported ? '' : 'AR stöds inte i den här webbläsaren (emulatorn används på localhost)'}>
            Starta AR
          </button>
        </header>
      )}
      <Canvas events={noEvents} camera={{ position: [0, 1.0, 1.2], fov: 45, near: 0.01, far: 50 }} style={{ touchAction: 'none' }} gl={{ antialias: true }}>
        <PointerEvents />
        <XR store={xrStore}>
          <Suspense fallback={null}>{race && <Scene race={race} />}</Suspense>
        </XR>
      </Canvas>
    </div>
  )
}
