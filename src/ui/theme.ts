import type { TrackStatus } from '../../shared/format.ts'

export const C = {
  panel: 'rgba(14,16,21,0.92)',
  panelBorder: 'rgba(255,255,255,0.08)',
  row: 'rgba(255,255,255,0.035)',
  rowSelected: 'rgba(255,255,255,0.16)',
  text: '#f1f3f6',
  muted: '#8d96a5',
  button: 'rgba(255,255,255,0.08)',
  buttonHover: 'rgba(255,255,255,0.18)',
  accent: '#e10600',
}

export const TYRE: Record<string, { color: string; letter: string }> = {
  SOFT: { color: '#ff3b3b', letter: 'S' },
  MEDIUM: { color: '#ffd12e', letter: 'M' },
  HARD: { color: '#f2f2f2', letter: 'H' },
  INTERMEDIATE: { color: '#3ec84b', letter: 'I' },
  WET: { color: '#2f8cff', letter: 'W' },
  UNKNOWN: { color: '#7a7f88', letter: '?' },
}

export const STATUS: Record<TrackStatus, { label: string; bg: string; fg: string } | null> = {
  GREEN: null,
  YELLOW: { label: 'GUL FLAGGA', bg: '#ffd400', fg: '#111' },
  SC: { label: 'SAFETY CAR', bg: '#ff9a00', fg: '#111' },
  SC_ENDING: { label: 'SAFETY CAR IN DETTA VARV', bg: '#ff9a00', fg: '#111' },
  VSC: { label: 'VIRTUELL SAFETY CAR', bg: '#ff9a00', fg: '#111' },
  VSC_ENDING: { label: 'VSC AVSLUTAS', bg: '#ff9a00', fg: '#111' },
  RED: { label: 'RÖD FLAGGA', bg: '#ff2a2a', fg: '#fff' },
  CHEQUERED: { label: 'MÅLGÅNG', bg: '#ffffff', fg: '#111' },
}
