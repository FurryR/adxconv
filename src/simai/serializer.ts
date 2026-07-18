import type { Chart, Note, NoteSpecial, SlideSegment } from '../ir/types.js'
import { bpmAt } from '../ir/utils.js'

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b)
}

function durationStr(def: number, len: number): string {
  const d = gcd(def, len)
  return `[${def / d}:${len / d}]`
}

function slideSym(kind: Note['kind'], key: number): string {
  switch (kind) {
    case 'si_':
      return '-'
    case 'sv_':
      return 'v'
    case 'sf_':
      return 'w'
    case 'scl':
      return [0, 1, 6, 7].includes(key) ? '<' : '>'
    case 'scr':
      return [0, 1, 6, 7].includes(key) ? '>' : '<'
    case 'sul':
      return 'p'
    case 'sur':
      return 'q'
    case 'ssl':
      return 's'
    case 'ssr':
      return 'z'
    case 'sll':
      return 'V' + stringInflection(key, 1)
    case 'slr':
      return 'V' + stringInflection(key, 7)
    case 'sxl':
      return 'pp'
    case 'sxr':
      return 'qq'
    default:
      return '?'
  }
}

function stringInflection(key: number, bias: number): number {
  let p = key + 1
  if (bias < 5) p -= 2
  else p += 2
  while (p < 1) p += 8
  while (p > 8) p -= 8
  return p
}

function computeNotesPerBar(notes: Note[], resolution: number): number {
  let g = resolution
  let hasRealNote = false
  for (const n of notes) {
    if (n.kind === 'slide-start') continue
    hasRealNote = true
    g = gcd(g, n.tick)
  }
  if (!hasRealNote) return 0
  return resolution / g
}

function endTick(n: Note): number {
  return n.tick + (n.waitLength ?? 0) + (n.lastLength ?? 0)
}

function barEndTick(n: Note, resolution: number): { bar: number; tick: number } {
  const t = n.tick + (n.waitLength ?? 0) + (n.lastLength ?? 0)
  return { bar: n.bar + Math.floor(t / resolution), tick: t % resolution }
}

function slideEndKey(p: Note): number {
  const segs = p.slideSegments ?? []
  if (segs.length === 0) return p.endKey ?? 0
  return segs[segs.length - 1]!.endKey
}

function mergeConnectedSlides(allNotes: Note[], resolution: number): Note[] {
  const slideStarts = allNotes.filter((n) => n.kind === 'slide-start')
  const startMap = new Map<string, Note>()
  for (const n of slideStarts) startMap.set(`${n.bar}:${n.tick}:${n.key}`, n)

  const slides = allNotes.filter((n) => n.kind !== 'slide-start')
  const sorted = [...slides].sort((a, b) => a.bar - b.bar || a.tick - b.tick)

  const result: Note[] = [...slideStarts]
  const used = new Set<Note>()

  for (const n of sorted) {
    if (used.has(n)) continue
    if (!isSlideKind(n.kind) || !n.connecting || startMap.has(`${n.bar}:${n.tick}:${n.key}`)) {
      used.add(n)
      result.push(n)
      continue
    }
    const parentIdx = result.findLastIndex((p) =>
      isSlideKind(p.kind) &&
      slideEndKey(p) === n.key &&
      barEndTick(p, resolution).bar === n.bar &&
      barEndTick(p, resolution).tick === n.tick
    )
    if (parentIdx >= 0) {
      const parent = result[parentIdx]!
      parent.slideSegments ??= []
      parent.slideSegments.push({ kind: n.kind, endKey: n.endKey ?? 0, lastLength: n.lastLength ?? 0 })
      parent.lastLength = (parent.lastLength ?? 0) + (n.lastLength ?? 0)
    } else {
      result.push(n)
    }
    used.add(n)
  }

  return result
}

export function toSimai(chart: Chart, totalBars?: number): string {
  const resolution = chart.resolution

  const notes = mergeConnectedSlides(chart.notes, resolution)

  const bpmE = chart.bpmEvents

  const bars = new Map<number, Note[]>()
  let lastBar = 0
  for (const n of notes) {
    const list = bars.get(n.bar) ?? []
    list.push(n)
    bars.set(n.bar, list)
    if (n.bar > lastBar) lastBar = n.bar
  }

  const out: string[] = []
  let currentBpm = -1
  let currentN = 1

  const endBar = Math.max(lastBar, totalBars ? totalBars - 1 : -1)
  for (let bar = 0; bar <= endBar; bar++) {
    const notes = bars.get(bar) ?? []
    const nps = computeNotesPerBar(notes, resolution)
    const n = nps > 0 ? nps : 1
    const step = resolution / n
    const parts: string[] = []

    let barBpm = bpmAt(bar * resolution, bpmE)
    let prefix = ''
    if (barBpm !== currentBpm) {
      prefix = `(${barBpm})`
      currentBpm = barBpm
    }
    prefix += `{${n}}`
    currentN = n

    for (let t = 0; t < resolution; t += step) {
      const at = notes.filter((n) => n.tick === t)
      if (at.length === 0) {
        parts.push('')
        continue
      }
      const bpm = bpmAt(bar * resolution + t, bpmE)
      const slideStarts = at.filter((n) => n.kind === 'slide-start')
      const others = at.filter((n) => n.kind !== 'slide-start')
      const entries = others
        .map((n) => {
          const isSlide = isSlideKind(n.kind) && slideStarts.some((s) => s.key === n.key)
          let text: string
          if (isSlide) {
            const ss = slideStarts.find((s) => s.key === n.key)!
            const segs = n.slideSegments ?? []
            const sym0 = slideSym(n.kind, n.key)
            const end0 = (n.endKey ?? 0) + 1
            const key0 = (ss.key + 1) + specialSuffix(ss.special) + (ss.firework ? 'f' : '')
            let firstSeg = key0 + sym0 + end0
            let prevEndKey = n.endKey ?? 0
            for (const seg of segs) {
              const sym = slideSym(seg.kind, prevEndKey)
              firstSeg += sym + (seg.endKey + 1)
              prevEndKey = seg.endKey
            }
            const fullText = firstSeg
            const dur = durationStr(resolution, n.lastLength ?? 0)
            text = fullText + dur
          } else {
            text = serializeNote(n, bpm, resolution)
          }
          return { text, isSlide, key: n.key, sym: isSlide ? slideSym(n.kind, n.key) : '', endKey: n.endKey ?? 0, dur: isSlide ? durationStr(resolution, n.lastLength ?? 0) : '' }
        })
        .sort((a, b) => {
          if (a.isSlide !== b.isSlide) return a.isSlide ? 1 : -1
          return a.key - b.key
        })
      const nonSlides = entries.filter((e) => !e.isSlide).map((e) => e.text)
      const slideGroups = new Map<number, { text: string; sym: string; endKey: number; dur: string }[]>()
      for (const e of entries) {
        if (e.isSlide) {
          const g = slideGroups.get(e.key) ?? []
          g.push({ text: e.text, sym: e.sym, endKey: e.endKey, dur: e.dur })
          slideGroups.set(e.key, g)
        }
      }
      const slideSegs = [...slideGroups.values()].map((g) => {
        return g.map((s, i) => i === 0 ? s.text : s.sym + (s.endKey + 1) + s.dur).join('*')
      })
      const seg = [...nonSlides, ...slideSegs].filter(Boolean).join('/')
      parts.push(seg)
    }
    out.push(prefix + parts.join(',') + ',')
  }
  out.push('E')
  return out.join('\n')
}

function serializeNote(n: Note, bpm: number, def: number): string {
  if (n.kind === 'hold' || n.kind === 'touch-hold') {
    const key = n.kind === 'hold' ? String(n.key + 1) : (n.keyGroup ?? '') + (n.key + 1)
    const special = specialSuffix(n.special)
    const dur = durationStr(def, n.lastLength ?? 0)
    return key + special + 'h' + dur
  }

  if (isSlideKind(n.kind)) {
    const sym = slideSym(n.kind, n.key)
    const start = n.key + 1
    const end = (n.endKey ?? 0) + 1
    const dur = durationStr(def, n.lastLength ?? 0)
    return start + sym + end + dur
  }

  let out: string
  if (n.kind === 'touch-tap') {
    out = (n.keyGroup ?? '') + (n.key + 1)
  } else {
    out = String(n.key + 1)
  }

  if (n.firework) out += 'f'
  out += specialSuffix(n.special)
  return out
}

function isSlideKind(k: Note['kind']): boolean {
  return [
    'si_',
    'sv_',
    'sf_',
    'scl',
    'scr',
    'sul',
    'sur',
    'sll',
    'slr',
    'sxl',
    'sxr',
    'ssl',
    'ssr',
  ].includes(k)
}

function specialSuffix(s: NoteSpecial): string {
  switch (s) {
    case 'break':
      return 'b'
    case 'ex':
      return 'x'
    case 'break-ex':
      return 'bx'
    default:
      return ''
  }
}
