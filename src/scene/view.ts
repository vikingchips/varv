// How the model is shown in AR: size preset, placement mode, and requests from
// the panel buttons to the scene (re-place the model, bring the panels).
import { create } from 'zustand'

export type ModelSize = 'table' | 'floor' | 'huge'

/** scale relative to the 0.8 m table model */
export const SIZES: Record<ModelSize, { label: string; scale: number }> = {
  table: { label: 'Bord', scale: 1 },
  floor: { label: 'Golv', scale: 5 }, // 4 m
  huge: { label: 'Enorm', scale: 25 }, // 20 m
}

interface ViewState {
  size: ModelSize
  placing: boolean
  /** incremented to place the model in front of the user at the current size */
  placeRequest: number
  /** incremented to bring the panels in front of the user */
  panelsRequest: number
  /** show buildings, grandstands, woods and water around the track */
  environment: boolean
  setEnvironment: (v: boolean) => void
  setSize: (size: ModelSize) => void
  setPlacing: (v: boolean) => void
  panelsHere: () => void
}

export const useView = create<ViewState>((set, get) => ({
  size: 'table',
  placing: false,
  placeRequest: 0,
  panelsRequest: 0,
  environment: true,
  setEnvironment: (environment) => set({ environment }),
  setSize: (size) => set({ size, placing: false, placeRequest: get().placeRequest + 1 }),
  setPlacing: (placing) => set({ placing }),
  panelsHere: () => set({ panelsRequest: get().panelsRequest + 1 }),
}))

if (import.meta.env.DEV) (window as unknown as { __view: typeof useView }).__view = useView
