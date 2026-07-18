import type { Chart, BpmEvent, MeasureEvent } from '../ir/types.js'
import { noteFromLineFactory } from './note-factory.js'

const IGNORE_PREFIXES = new Set([
  'COMPATIBLE_CODE',
  'T_REC_',
  'T_NUM_',
  'T_JUDGE_',
  'TTM_',
])

const HEADER_TYPES = new Set([
  'VERSION',
  'FES_MODE',
  'RESOLUTION',
  'CLK_DEF',
  'CLK',
  'BPM_DEF',
  'MET_DEF',
  'BPM',
  'MET',
])

export function parseMa2(text: string): Chart {
  const lines = text.split('\n').filter((l) => l.trim().length > 0)
  const chart: Chart = {
    version: [0, 0, 0],
    fesMode: 0,
    resolution: 384,
    notes: [],
    bpmEvents: [],
    measureEvents: [],
  }

  const makeNote = noteFromLineFactory(chart)

  for (const line of lines) {
    const type = line.split('\t')[0]!

    if (
      [...IGNORE_PREFIXES].some((p) => type.startsWith(p)) ||
      type === ''
    ) {
      continue
    }

    if (HEADER_TYPES.has(type)) {
      switch (type) {
        case 'VERSION': {
          const v = line.split('\t')[2]!
          const parts = v.split('.').map(Number)
          chart.version = [parts[0]!, parts[1]!, parts[2]!]
          break
        }
        case 'FES_MODE': {
          chart.fesMode = Number(line.split('\t')[1])
          break
        }
        case 'RESOLUTION': {
          chart.resolution = Number(line.split('\t')[1])
          break
        }
        case 'CLK_DEF': {
          const v = Number(line.split('\t')[1])
          if (v > 0) chart.resolution = v
          break
        }
        case 'BPM_DEF': {
          const bpmParts = line.split('\t').slice(1).map(Number)
          bpmParts.forEach((bpm, i) => {
            chart.bpmEvents.push({
              bar: 0,
              tick: i * (chart.resolution / 4),
              bpm,
            })
          })
          break
        }
        case 'MET_DEF': {
          const p = line.split('\t')
          chart.measureEvents.push({
            bar: 0,
            tick: 0,
            quaver: Number(p[1]),
            beats: Number(p[2]),
          })
          break
        }
        case 'BPM': {
          const p = line.split('\t')
          chart.bpmEvents.push({
            bar: Number(p[1]),
            tick: Number(p[2]),
            bpm: Number(p[3]),
          })
          break
        }
        case 'MET': {
          const p = line.split('\t')
          chart.measureEvents.push({
            bar: Number(p[1]),
            tick: Number(p[2]),
            quaver: Number(p[3]),
            beats: Number(p[4]),
          })
          break
        }
      }
    } else {
      chart.notes.push(makeNote(line))
    }
  }

  return chart
}
