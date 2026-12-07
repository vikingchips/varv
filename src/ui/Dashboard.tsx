// In-scene UI built with uikit, shared by screen mode (HUD) and AR (panels in the room).
import { signal } from '@preact/signals-core'
import { useFrame } from '@react-three/fiber'
import { Container, Text } from '@react-three/uikit'
import { Slider } from '@react-three/uikit-default'
import { Building2, ChevronLeft, ChevronRight, Lock, LockOpen, LogOut, MapPin, Pause, PanelsTopLeft, Play, RotateCcw, RotateCw } from '@react-three/uikit-lucide'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Telemetry } from '../../shared/format.ts'
import { loadTelemetry, type Race } from '../data/loadRace.ts'
import {
  formatClock,
  formatGap,
  leaderLapAt,
  leaderLapStarts,
  raceControlUntil,
  standingsAt,
  trackStatusAt,
  type StandingRow,
} from '../data/raceState.ts'
import { SPEEDS, useClock, useClockSample } from '../playback/clock.ts'
import { SIZES, useView, type ModelSize } from '../scene/view.ts'
import { fontFamilies } from './fonts.ts'
import { C, STATUS, TYRE } from './theme.ts'

export const MAIN_WIDTH = 420
export const SIDE_WIDTH = 320
export const CONTROL_BAR_WIDTH = 560

function Panel({ width, children, maxHeight }: { width: number; children: ReactNode; maxHeight?: `${number}%` }) {
  return (
    <Container
      width={width}
      maxHeight={maxHeight}
      flexShrink={maxHeight ? 1 : 0}
      flexDirection="column"
      padding={14}
      gap={10}
      backgroundColor={C.panel}
      borderRadius={14}
      borderWidth={1}
      borderColor={C.panelBorder}
      pointerEvents="auto"
      fontFamilies={fontFamilies}
      fontFamily="inter"
    >
      {children}
    </Container>
  )
}

function Button({ onClick, children, active, width }: { onClick: () => void; children: ReactNode; active?: boolean; width?: number }) {
  return (
    <Container
      height={36}
      minWidth={width ?? 36}
      paddingX={8}
      borderRadius={8}
      alignItems="center"
      justifyContent="center"
      gap={4}
      backgroundColor={active ? C.rowSelected : C.button}
      hover={{ backgroundColor: C.buttonHover }}
      cursor="pointer"
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
    >
      {children}
    </Container>
  )
}

// ---------- Main panel: header, standings, controls ----------

/**
 * Header, standings and (in AR) the controls. On a screen the controls are in
 * the separate ControlBar and the standings scroll when the window is low.
 */
export function MainPanel({ race, inXR, onExit }: { race: Race; inXR: boolean; onExit?: () => void }) {
  const t = useClockSample(4)
  const { manifest, timing } = race
  const rows = useMemo(() => standingsAt(manifest, timing, t), [manifest, timing, t])
  const status = trackStatusAt(timing, t)
  const lap = Math.min(manifest.totalLaps, leaderLapAt(rows))
  const banner = STATUS[status.status]
  const [mode, setMode] = useState<'interval' | 'leader'>('interval')

  return (
    <Panel width={MAIN_WIDTH} maxHeight={inXR ? undefined : '100%'}>
      <Container flexDirection="row" justifyContent="space-between" alignItems="flex-end" flexShrink={0}>
        <Container flexDirection="column" flexShrink={1}>
          <Text fontSize={17} fontWeight="bold" color={C.text}>
            {`${manifest.name} ${manifest.year}`}
          </Text>
          <Text fontSize={12} color={C.muted}>
            {`${manifest.circuit} · ${formatClock(t - manifest.raceStart)}`}
          </Text>
        </Container>
        <Container flexDirection="column" alignItems="flex-end" flexShrink={0}>
          <Text fontSize={11} color={C.muted}>
            VARV
          </Text>
          <Text fontSize={22} fontWeight="bold" color={C.text}>
            {`${lap}/${manifest.totalLaps}`}
          </Text>
        </Container>
      </Container>

      {banner && (
        <Container backgroundColor={banner.bg} borderRadius={6} paddingY={5} justifyContent="center">
          <Text fontSize={13} fontWeight="bold" color={banner.fg}>
            {banner.label}
          </Text>
        </Container>
      )}

      <Container flexDirection="row" justifyContent="space-between" alignItems="center">
        <Text fontSize={11} color={C.muted}>
          STÄLLNING
        </Text>
        <Container
          flexDirection="row"
          gap={4}
          cursor="pointer"
          onClick={(e) => {
            e.stopPropagation()
            setMode(mode === 'interval' ? 'leader' : 'interval')
          }}
        >
          <Text fontSize={11} color={mode === 'interval' ? C.text : C.muted}>
            INTERVALL
          </Text>
          <Text fontSize={11} color={C.muted}>
            /
          </Text>
          <Text fontSize={11} color={mode === 'leader' ? C.text : C.muted}>
            TILL LEDAREN
          </Text>
        </Container>
      </Container>

      <Container flexDirection="column" gap={2} flexShrink={1} overflow="scroll" scrollbarWidth={inXR ? 0 : 6} scrollbarColor={C.panelBorder}>
        {rows.map((r, i) => (
          <StandingLine key={r.driver.number} row={r} first={i === 0} mode={mode} />
        ))}
      </Container>

      {inXR && <Controls race={race} inXR onExit={onExit} />}
      {inXR && <ViewControls race={race} />}
    </Panel>
  )
}

function StandingLine({ row, first, mode }: { row: StandingRow; first: boolean; mode: 'interval' | 'leader' }) {
  const selected = useClock((s) => s.selected === row.driver.number)
  const select = useClock((s) => s.select)
  const tyre = row.tyre ? (TYRE[row.tyre.compound] ?? TYRE.UNKNOWN) : null
  const gapText = row.retired ? 'UTE' : first ? 'Ledare' : formatGap(mode === 'interval' ? row.interval : row.gap)
  return (
    <Container
      flexDirection="row"
      alignItems="center"
      height={22}
      flexShrink={0}
      gap={8}
      paddingX={6}
      borderRadius={5}
      backgroundColor={selected ? C.rowSelected : C.row}
      hover={{ backgroundColor: C.buttonHover }}
      cursor="pointer"
      opacity={row.retired ? 0.45 : 1}
      onClick={(e) => {
        e.stopPropagation()
        select(row.driver.number)
      }}
    >
      <Text width={20} fontSize={13} fontWeight="bold" color={C.text} textAlign="right">
        {row.retired ? '–' : String(row.position)}
      </Text>
      <Container width={4} height={14} borderRadius={2} backgroundColor={row.driver.color} />
      <Text width={42} fontSize={13} fontWeight="bold" color={C.text}>
        {row.driver.code}
      </Text>
      <Text flexGrow={1} fontSize={13} color={first ? C.muted : C.text} textAlign="right">
        {gapText}
      </Text>
      <Container width={34} height={16} alignItems="center" justifyContent="center">
        {row.inPit && !row.retired ? (
          <Container backgroundColor="#e10600" borderRadius={3} paddingX={4}>
            <Text fontSize={10} fontWeight="bold" color="#fff">
              PIT
            </Text>
          </Container>
        ) : null}
      </Container>
      {tyre ? (
        <Container flexDirection="row" alignItems="center" gap={4} width={46}>
          <Container width={16} height={16} borderRadius={8} borderWidth={2} borderColor={tyre.color} alignItems="center" justifyContent="center">
            <Text fontSize={9} fontWeight="bold" color={tyre.color}>
              {tyre.letter}
            </Text>
          </Container>
          <Text fontSize={11} color={C.muted}>
            {String(row.tyre!.age)}
          </Text>
        </Container>
      ) : (
        <Container width={46} />
      )}
      <Text width={14} fontSize={11} color={C.muted} textAlign="right">
        {row.pitStops > 0 ? String(row.pitStops) : ''}
      </Text>
    </Container>
  )
}

/** Timeline and playback buttons as a bar of their own at the bottom of the screen (screen mode). */
export function ControlBar({ race }: { race: Race }) {
  return (
    <Panel width={CONTROL_BAR_WIDTH}>
      <Controls race={race} inXR={false} />
    </Panel>
  )
}

/** Shows / hides the buildings around the track (only for races that have them). */
function EnvironmentButton({ race }: { race: Race }) {
  const on = useView((s) => s.environment)
  if (!race.manifest.environment) return null
  return (
    <Button onClick={() => useView.getState().setEnvironment(!on)} active={on}>
      <Building2 width={18} height={18} color={C.text} />
      <Text fontSize={13} color={C.text}>
        Omgivning
      </Text>
    </Button>
  )
}

/** AR only: model size presets, placement mode, bring the panels. */
function ViewControls({ race }: { race: Race }) {
  const size = useView((s) => s.size)
  const placing = useView((s) => s.placing)
  const { setSize, setPlacing, panelsHere } = useView.getState()
  const icon = { width: 18, height: 18, color: C.text }
  return (
    <Container flexDirection="column" gap={6}>
      <Text fontSize={11} color={C.muted}>
        {placing ? 'SIKTA PÅ GOLV ELLER BORD OCH TRYCK AVTRYCKAREN / NYP' : 'STORLEK OCH PLACERING'}
      </Text>
      <Container flexDirection="row" gap={6} justifyContent="center" flexWrap="wrap">
        {(Object.keys(SIZES) as ModelSize[]).map((k) => (
          <Button key={k} onClick={() => setSize(k)} active={size === k} width={60}>
            <Text fontSize={13} fontWeight="bold" color={C.text}>
              {SIZES[k].label}
            </Text>
          </Button>
        ))}
        <Button onClick={() => setPlacing(!placing)} active={placing}>
          <MapPin {...icon} />
          <Text fontSize={13} color={C.text}>
            Placera
          </Text>
        </Button>
        <Button onClick={panelsHere}>
          <PanelsTopLeft {...icon} />
          <Text fontSize={13} color={C.text}>
            Panelerna hit
          </Text>
        </Button>
        <EnvironmentButton race={race} />
      </Container>
    </Container>
  )
}

function Controls({ race, inXR, onExit }: { race: Race; inXR: boolean; onExit?: () => void }) {
  const { playing, speed, locked, toggle, nudge, seek, setSpeed, setLocked, min, max } = useClock()
  const t = useClockSample(4)
  const laps = useMemo(() => leaderLapStarts(race.manifest, race.timing), [race])
  const periods = useMemo(() => statusPeriods(race, min, max), [race, min, max])
  const icon = { width: 18, height: 18, color: C.text }

  const jumpLap = (dir: -1 | 1) => {
    // Lap boundaries of the leader; going back from just after a boundary goes to the previous one.
    const cur = laps.findLastIndex((s) => s <= t + 0.5)
    const target = dir < 0 ? laps[Math.max(0, t - (laps[cur] ?? 0) < 3 ? cur - 1 : cur)] : laps[cur + 1]
    if (target != null) seek(target)
    else if (dir < 0) seek(race.manifest.raceStart)
  }
  const nextSpeed = () => setSpeed(SPEEDS[(SPEEDS.indexOf(speed as (typeof SPEEDS)[number]) + 1) % SPEEDS.length])

  return (
    <Container flexDirection="column" gap={8} marginTop={4}>
      <Container flexDirection="column" gap={3}>
        <Slider value={t} min={min} max={max} step={1} onValueChange={(v) => seek(v)} width="100%" />
        <Container height={5} positionType="relative" borderRadius={2} backgroundColor="rgba(255,255,255,0.06)">
          {periods.map((p, i) => (
            <Container
              key={i}
              positionType="absolute"
              positionLeft={`${p.from * 100}%`}
              width={`${Math.max(0.6, (p.to - p.from) * 100)}%`}
              height={5}
              borderRadius={2}
              backgroundColor={p.color}
            />
          ))}
        </Container>
      </Container>
      <Container flexDirection="row" gap={6} justifyContent="center" flexWrap="wrap">
        <Button onClick={() => jumpLap(-1)}>
          <ChevronLeft {...icon} />
        </Button>
        <Button onClick={() => nudge(-10)}>
          <RotateCcw {...icon} />
        </Button>
        <Button onClick={toggle} width={52} active={playing}>
          {playing ? <Pause {...icon} /> : <Play {...icon} />}
        </Button>
        <Button onClick={() => nudge(10)}>
          <RotateCw {...icon} />
        </Button>
        <Button onClick={() => jumpLap(1)}>
          <ChevronRight {...icon} />
        </Button>
        <Button onClick={nextSpeed} width={52}>
          <Text fontSize={14} fontWeight="bold" color={C.text}>
            {`${speed}×`}
          </Text>
        </Button>
        {!inXR && <EnvironmentButton race={race} />}
        <Button onClick={() => setLocked(!locked)} active={locked}>
          {locked ? <Lock {...icon} /> : <LockOpen {...icon} />}
        </Button>
        {inXR && onExit && (
          <Button onClick={onExit}>
            <LogOut {...icon} />
          </Button>
        )}
      </Container>
    </Container>
  )
}

function statusPeriods(race: Race, min: number, max: number) {
  const span = Math.max(1, max - min)
  const out: { from: number; to: number; color: string }[] = []
  const ts = race.timing.trackStatus
  ts.forEach((s, i) => {
    const color = s.status.startsWith('SC') || s.status.startsWith('VSC') ? '#ff9a00' : s.status === 'RED' ? '#ff2a2a' : null
    if (!color) return
    const end = ts[i + 1]?.t ?? max
    out.push({ from: (s.t - min) / span, to: (end - min) / span, color })
  })
  return out.filter((p) => p.to > 0 && p.from < 1).map((p) => ({ ...p, from: Math.max(0, p.from), to: Math.min(1, p.to) }))
}

// ---------- Side panel: telemetry + race control ----------

export function SidePanel({ race }: { race: Race }) {
  const selected = useClock((s) => s.selected)
  return (
    <Panel width={SIDE_WIDTH}>
      {selected != null ? <TelemetryView race={race} driverNumber={selected} /> : <Text fontSize={13} color={C.muted}>Välj en förare i listan eller tryck på en bil för telemetri.</Text>}
      <Container height={1} backgroundColor={C.panelBorder} />
      <RaceControlFeed race={race} />
      {race.manifest.environment && (
        <Text fontSize={10} color={C.muted}>
          Byggnader och miljö © OpenStreetMap contributors
        </Text>
      )}
    </Panel>
  )
}

function TelemetryView({ race, driverNumber }: { race: Race; driverNumber: number }) {
  const driver = race.manifest.drivers.find((d) => d.number === driverNumber)!
  const [tel, setTel] = useState<Telemetry | null | undefined>(undefined)
  useEffect(() => {
    let alive = true
    setTel(undefined)
    loadTelemetry(race, driverNumber).then((v) => alive && setTel(v))
    return () => {
      alive = false
    }
  }, [race, driverNumber])

  const s = useMemo(
    () => ({
      speed: signal('–'),
      gear: signal('–'),
      rpm: signal('–'),
      rpmPct: signal('0%'),
      throttle: signal('0%'),
      brake: signal('0%'),
      drsBg: signal<string>(C.button),
      drsFg: signal<string>(C.muted),
    }),
    [],
  )

  useFrame(() => {
    if (!tel) return
    const i = Math.round(useClock.getState().t / race.manifest.dt)
    if (i < 0 || i >= race.manifest.samples) return
    s.speed.value = String(tel.speed[i])
    s.gear.value = tel.gear[i] === 0 ? 'N' : String(tel.gear[i])
    s.rpm.value = String(tel.rpm[i])
    s.rpmPct.value = `${Math.min(100, (tel.rpm[i] / 13000) * 100).toFixed(0)}%`
    s.throttle.value = `${tel.throttle[i]}%`
    s.brake.value = `${tel.brake[i] > 0 ? 100 : 0}%`
    s.drsBg.value = tel.drs[i] === 2 ? '#2fd36b' : tel.drs[i] === 1 ? 'rgba(47,211,107,0.25)' : C.button
    s.drsFg.value = tel.drs[i] === 2 ? '#0b1a10' : tel.drs[i] === 1 ? '#2fd36b' : C.muted
  })

  return (
    <Container flexDirection="column" gap={10}>
      <Container flexDirection="row" alignItems="center" gap={8}>
        <Container width={5} height={22} borderRadius={2} backgroundColor={driver.color} />
        <Container flexDirection="column" flexShrink={1}>
          <Text fontSize={16} fontWeight="bold" color={C.text}>
            {driver.name}
          </Text>
          <Text fontSize={11} color={C.muted}>
            {`#${driver.number} · ${driver.team}`}
          </Text>
        </Container>
      </Container>
      {tel === undefined ? (
        <Text fontSize={12} color={C.muted}>
          Laddar telemetri…
        </Text>
      ) : tel === null ? (
        <Text fontSize={12} color={C.muted}>
          Ingen telemetri för den här föraren.
        </Text>
      ) : (
        <Container flexDirection="column" gap={8}>
          <Container flexDirection="row" alignItems="flex-end" gap={14}>
            <Container flexDirection="column">
              <Text fontSize={34} fontWeight="bold" color={C.text}>
                {s.speed}
              </Text>
              <Text fontSize={11} color={C.muted}>
                KM/H
              </Text>
            </Container>
            <Container flexDirection="column" alignItems="center">
              <Text fontSize={34} fontWeight="bold" color={C.text}>
                {s.gear}
              </Text>
              <Text fontSize={11} color={C.muted}>
                VÄXEL
              </Text>
            </Container>
            <Container flexGrow={1} flexDirection="column" alignItems="flex-end" gap={4}>
              <Container paddingX={8} paddingY={3} borderRadius={4} backgroundColor={s.drsBg}>
                <Text fontSize={12} fontWeight="bold" color={s.drsFg}>
                  DRS
                </Text>
              </Container>
              <Text fontSize={11} color={C.muted}>
                {s.rpm}
              </Text>
            </Container>
          </Container>
          <Bar label="VARVTAL" value={s.rpmPct} color="#7aa7ff" />
          <Bar label="GAS" value={s.throttle} color="#2fd36b" />
          <Bar label="BROMS" value={s.brake} color="#ff3b3b" />
        </Container>
      )}
    </Container>
  )
}

function Bar({ label, value, color }: { label: string; value: ReturnType<typeof signal<string>>; color: string }) {
  return (
    <Container flexDirection="row" alignItems="center" gap={8}>
      <Text width={58} fontSize={10} color={C.muted}>
        {label}
      </Text>
      <Container flexGrow={1} height={8} borderRadius={4} backgroundColor="rgba(255,255,255,0.08)">
        <Container width={value as never} height={8} borderRadius={4} backgroundColor={color} />
      </Container>
    </Container>
  )
}

function RaceControlFeed({ race }: { race: Race }) {
  const t = useClockSample(2)
  const msgs = useMemo(() => raceControlUntil(race.timing, t, 4), [race, t])
  return (
    <Container flexDirection="column" gap={6}>
      <Text fontSize={11} color={C.muted}>
        RACE CONTROL
      </Text>
      {msgs.length === 0 && (
        <Text fontSize={12} color={C.muted}>
          Inga meddelanden än.
        </Text>
      )}
      {msgs.map((m, i) => (
        <Container key={`${m.t}-${i}`} flexDirection="row" gap={8}>
          <Text width={30} fontSize={11} color={C.muted} flexShrink={0}>
            {m.lap != null ? `V${m.lap}` : ''}
          </Text>
          <Text fontSize={12} color={i === 0 ? C.text : C.muted} flexShrink={1}>
            {m.message}
          </Text>
        </Container>
      ))}
    </Container>
  )
}
