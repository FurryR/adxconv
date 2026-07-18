import type { Chart, Note, NoteSpecial } from '../ir/types.js'

const RESOLUTION = 384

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

const LEGACY_REMAP: Record<string, { kind: string; special: NoteSpecial }> = {
  XTP: { kind: 'TAP', special: 'ex' },
  XST: { kind: 'STR', special: 'ex' },
  BRK: { kind: 'TAP', special: 'break' },
  BST: { kind: 'STR', special: 'break' },
  XHO: { kind: 'HLD', special: 'ex' },
}

type FesPrefix = Record<string, NoteSpecial | 'connect'>
const FES_PREFIXES: FesPrefix = {
  EX: 'ex',
  BR: 'break',
  BX: 'break-ex',
  CN: 'connect',
}

function resolveKind(s: string): Note['kind'] {
  const k = MA2_KINDS[s]
  if (!k) throw new Error(`unknown note type: ${s}`)
  return k
}

export function noteFromLineFactory(_chart: Chart) {
  return function noteFromLine(line: string): Note {
    const fields = line.split('\t')
    let rawType = fields[0]!
    const bar = Number(fields[1])
    const tick = Number(fields[2]!)

    let special: NoteSpecial = 'none'
    let connecting = false

    if (rawType.length > 3) {
      const prefix = rawType.slice(0, 2)
      const mapped = FES_PREFIXES[prefix]
      if (mapped === 'connect') {
        connecting = true
      } else if (mapped) {
        special = mapped
      }
      rawType = rawType.slice(2)
    } else {
      const legacy = LEGACY_REMAP[rawType]
      if (legacy) {
        special = legacy.special
        rawType = legacy.kind
      }
    }

    const kind = resolveKind(rawType)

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
      case 'touch-tap': {
        note.key = Number(fields[3])
        note.keyGroup = fields[4]!
        note.firework = fields[5] === '1'
        note.touchSize = (fields[6] ?? 'M1') as 'M1' | 'L1'
        break
      }
      case 'touch-hold': {
        note.key = Number(fields[3])
        note.lastLength = Number(fields[4])
        note.keyGroup = fields[5]!
        note.firework = fields[6] === '1'
        note.touchSize = (fields[7] ?? 'M1') as 'M1' | 'L1'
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
}
