import type { Note, NoteSpecial, Chart } from './types.js'
import type { BpmEvent } from './types.js'

const RESOLUTION = 384

export function tickStamp(n: { bar: number; tick: number }): number {
  return n.bar * RESOLUTION + n.tick
}

export function bpmAt(tick: number, events: BpmEvent[]): number {
  let bpm = events[0]?.bpm ?? 120
  for (const e of events) {
    if (e.bar * RESOLUTION + e.tick <= tick) bpm = e.bpm
    else break
  }
  return bpm
}

export function tickToSeconds(tick: number, events: BpmEvent[]): number {
  if (tick === 0 || events.length === 0) return 0
  let bpm = events[0]!.bpm
  let prevTick = 0
  let sec = 0
  for (const e of events) {
    const et = e.bar * RESOLUTION + e.tick
    if (et >= tick) break
    sec += (et - prevTick) * (60 / bpm) * (4 / RESOLUTION)
    bpm = e.bpm
    prevTick = et
  }
  sec += (tick - prevTick) * (60 / bpm) * (4 / RESOLUTION)
  return sec
}

export function noteFromLine(line: string, chart: Chart): Note {
  const fields = line.split('\t')
  const rawType = fields[0]!
  const bar = Number(fields[1])
  const tick = Number(fields[2]!)
  let type = rawType
  let special: NoteSpecial = 'none'
  let connecting = false

  if (rawType.length > 3) {
    const prefix = rawType.slice(0, 2)
    type = rawType.slice(2)
    switch (prefix) {
      case 'EX':
        special = 'ex'
        break
      case 'BR':
        special = 'break'
        break
      case 'BX':
        special = 'break-ex'
        break
      case 'CN':
        connecting = true
        break
    }
  } else {
    switch (type) {
      case 'XTP':
        type = 'TAP'
        special = 'ex'
        break
      case 'XST':
        type = 'STR'
        special = 'ex'
        break
      case 'BRK':
        type = 'TAP'
        special = 'break'
        break
      case 'BST':
        type = 'STR'
        special = 'break'
        break
      case 'XHO':
        type = 'HLD'
        special = 'ex'
        break
    }
  }

  const kind = ma2Kind(type)
  const note: Note = {
    kind,
    bar,
    tick,
    key: 0,
    special,
    connecting,
    firework: false,
    touchSize: 'M1',
  }

  switch (kind) {
    case 'touch-tap':
    case 'touch-hold': {
      const ki = Number(fields[3])
      const grp = fields[4]!
      note.key = ki
      note.keyGroup = grp
      note.firework = fields[5] === '1'
      note.touchSize = (fields[6] ?? 'M1') as 'M1' | 'L1'
      if (kind === 'touch-hold') {
        note.lastLength = Number(fields[4])
        note.keyGroup = fields[5]!
        note.firework = fields[6] === '1'
        note.touchSize = (fields[7] ?? 'M1') as 'M1' | 'L1'
      }
      break
    }
    case 'hold': {
      note.key = Number(fields[3])
      note.lastLength = Number(fields[4])
      break
    }
    case 'si_':
    case 'sv_':
    case 'sf_':
    case 'scl':
    case 'scr':
    case 'sul':
    case 'sur':
    case 'sll':
    case 'slr':
    case 'sxl':
    case 'sxr':
    case 'ssl':
    case 'ssr': {
      note.key = Number(fields[3])
      note.waitLength = Number(fields[4])
      note.lastLength = Number(fields[5])
      note.endKey = Number(fields[6])
      break
    }
    default: {
      note.key = Number(fields[3])
      break
    }
  }

  if (note.tick >= RESOLUTION) {
    note.tick -= RESOLUTION
    note.bar++
  }

  return note
}

const MA2_KINDS: Record<string, Note['kind']> = {
  TAP: 'tap',
  STR: 'slide-start',
  TTP: 'touch-tap',
  HLD: 'hold',
  THO: 'touch-hold',
  SI_: 'si_',
  SV_: 'sv_',
  SF_: 'sf_',
  SCL: 'scl',
  SCR: 'scr',
  SUL: 'sul',
  SUR: 'sur',
  SLL: 'sll',
  SLR: 'slr',
  SXL: 'sxl',
  SXR: 'sxr',
  SSL: 'ssl',
  SSR: 'ssr',
}

function ma2Kind(s: string): Note['kind'] {
  const k = MA2_KINDS[s]
  if (!k) throw new Error(`unknown MA2 type: ${s}`)
  return k
}
