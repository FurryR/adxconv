export type NoteSpecial = 'none' | 'break' | 'ex' | 'break-ex'

export type NoteKind =
  | 'tap'
  | 'slide-start'
  | 'touch-tap'
  | 'hold'
  | 'touch-hold'
  | 'si_'
  | 'sv_'
  | 'sf_'
  | 'scl'
  | 'scr'
  | 'sul'
  | 'sur'
  | 'sll'
  | 'slr'
  | 'sxl'
  | 'sxr'
  | 'ssl'
  | 'ssr'

export interface SlideSegment {
  kind: NoteKind
  endKey: number
  lastLength: number
}

export interface Note {
  kind: NoteKind
  bar: number
  tick: number
  key: number
  keyGroup?: string
  endKey?: number
  waitLength?: number
  lastLength?: number
  special: NoteSpecial
  connecting: boolean
  firework: boolean
  touchSize: 'M1' | 'L1'
  slideSegments?: SlideSegment[]
}

export interface BpmEvent {
  bar: number
  tick: number
  bpm: number
}

export interface MeasureEvent {
  bar: number
  tick: number
  quaver: number
  beats: number
}

export interface Chart {
  version: [number, number, number]
  fesMode: number
  resolution: number
  notes: Note[]
  bpmEvents: BpmEvent[]
  measureEvents: MeasureEvent[]
}
