import { XMLParser } from 'fast-xml-parser'

const parser = new XMLParser({
  ignoreAttributes: true,
  ignoreDeclaration: true,
  parseTagValue: false,
  trimValues: true,
  isArray: (name) =>
    name === 'Notes' || name === 'StringID' || name === 'FixedOption',
})

export interface RawObj {
  [key: string]: string | number | boolean | RawObj | RawObj[] | undefined
}

export function parseXML<T = RawObj>(xml: string): T | null {
  const result = parser.parse(xml)
  const root = Object.values(result)[0] as T | undefined
  return root ?? null
}

export function str(
  obj: RawObj | null | undefined,
  ...keys: string[]
): string {
  if (!obj) return ''
  let cur: unknown = obj
  for (const k of keys) {
    if (cur == null || typeof cur !== 'object') return ''
    cur = (cur as RawObj)[k]
  }
  if (typeof cur === 'string') return cur
  if (typeof cur === 'number' || typeof cur === 'boolean') return String(cur)
  return ''
}

export function int(obj: RawObj | null | undefined, def = 0, ...keys: string[]): number {
  const v = str(obj, ...keys)
  if (!v) return def
  const n = parseInt(v, 10)
  return isNaN(n) ? def : n
}

export function arr(
  obj: RawObj | null | undefined,
  ...keys: string[]
): RawObj[] {
  if (!obj) return []
  let cur: unknown = obj
  for (const k of keys) {
    if (cur == null || typeof cur !== 'object') return []
    cur = (cur as RawObj)[k]
  }
  if (Array.isArray(cur)) return cur as RawObj[]
  if (cur && typeof cur === 'object') return [cur as RawObj]
  return []
}

export function bool(obj: RawObj | null | undefined, ...keys: string[]): boolean {
  return str(obj, ...keys) === 'true'
}
