import { EndianReader } from './reader.js'
import type { ObjectInfo } from './types.js'

export interface TypeTreeNode {
  level: number
  type: string
  name: string
  byteSize: number
  index: number
  typeFlags: number
  version: number
  metaFlag: number
}

export interface ParsedSerializedType {
  classId: number
  nodes: TypeTreeNode[]
}

export interface ParsedSerialized {
  version: number
  unityVersion: string
  platform: number
  dataOffset: number
  types: ParsedSerializedType[]
  objects: ObjectInfo[]
}

function readStrAt(buf: Buffer, off: number): string {
  const end = buf.indexOf(0, off)
  return end >= 0 ? buf.toString('utf-8', off, end) : ''
}

function resolveTypeString(buf: Buffer, value: number): string {
  if (value === 0) return ''
  const isOffset = (value & 0x80000000) === 0
  if (isOffset) return readStrAt(buf, value)
  const id = value & 0x7fffffff
  return COMMON_STRINGS[id] ?? `_${id}`
}

export function parseSerialized(data: Buffer): ParsedSerialized {
  const r = new EndianReader(data)
  r.bigEndian = true

  const metadataSize = r.readU32()
  const fileSize = r.readU32()
  const fileVersion = r.readU32()
  const dataOffset = r.readU32()
  const endianness = fileVersion >= 9 ? r.readU8() : 0
  if (fileVersion >= 9) r.skip(3)

  r.seek(fileVersion >= 9 ? 20 : 16)
  r.bigEndian = endianness !== 0

  const unityVersion = fileVersion >= 7 ? r.readStringNull() : ''
  const platform = fileVersion >= 8 ? r.readU32() : 0
  const enableTypeTree = fileVersion >= 13 ? r.readU8() !== 0 : true

  const typeCount = r.readU32()
  const types: ParsedSerializedType[] = []

  for (let i = 0; i < typeCount; i++) {
    const classId = r.readU32()
    if (fileVersion >= 16) r.skip(1)
    if (fileVersion >= 17) r.skip(2)
    if (fileVersion >= 13) {
      if (classId === 114) r.skip(16)
      r.skip(16)
    }

    let nodes: TypeTreeNode[] = []
    if (enableTypeTree) {
      if (fileVersion >= 12) {
        const nodeCount = r.readU32()
        const strBufSize = r.readU32()

        const rawNodes: {
          version: number
          level: number
          typeFlags: number
          typeStrOffset: number
          nameStrOffset: number
          byteSize: number
          index: number
          metaFlag: number
        }[] = []

        for (let j = 0; j < nodeCount; j++) {
          const n = {
            version: r.readU16(),
            level: r.readU8(),
            typeFlags: r.readU8(),
            typeStrOffset: r.readU32(),
            nameStrOffset: r.readU32(),
            byteSize: r.readU32(),
            index: r.readU32(),
            metaFlag: r.readU32(),
          }
          rawNodes.push(n)
          if (fileVersion >= 19) r.skip(8)
        }

        const strBuf = r.readBytes(strBufSize)

        nodes = rawNodes.map(n => ({
          level: n.level,
          type: resolveTypeString(strBuf, n.typeStrOffset),
          name: resolveTypeString(strBuf, n.nameStrOffset),
          byteSize: n.byteSize,
          index: n.index,
          typeFlags: n.typeFlags,
          version: n.version,
          metaFlag: n.metaFlag,
        }))
      } else {
        nodes = readOldTypeTree(r, 0)
      }
    }

    if (fileVersion >= 21) {
      const depCount = r.readU32()
      r.skip(depCount * 4)
    }

    types.push({ classId, nodes })
  }

  const objectCount = r.readU32()
  const objects: ObjectInfo[] = []

  for (let i = 0; i < objectCount; i++) {
    if (fileVersion >= 14) {
      const align = r.position % 4
      if (align !== 0) r.skip(4 - align)
    }
    const pathId = fileVersion >= 14 ? r.readU64() : BigInt(r.readU32())
    const byteStart = r.readU32()
    const byteSize = r.readU32()
    const typeId = r.readU32()
    if (fileVersion === 16) r.skip(1)
    // version 17 has NO extra bytes here
    // (script_type_index is only read for v11-16, not v17)

    objects.push({
      pathId,
      offset: byteStart + dataOffset,
      size: byteSize,
      typeIndex: typeId,
    })
  }

  return { version: fileVersion, unityVersion, platform, dataOffset, types, objects }
}

function readOldTypeTree(r: EndianReader, level: number): TypeTreeNode[] {
  const node: TypeTreeNode = {
    level,
    type: r.readStringNull(),
    name: r.readStringNull(),
    byteSize: r.readU32(),
    index: r.readU32(),
    typeFlags: r.readU32(),
    version: r.readU32(),
    metaFlag: r.readU32(),
  }
  const result: TypeTreeNode[] = [node]
  const count = r.readU32()
  for (let i = 0; i < count; i++) result.push(...readOldTypeTree(r, level + 1))
  return result
}

const COMMON_STRINGS: Record<number, string> = {
  0: 'UInt8',
  1: 'int',
  2: 'string',
  3: 'float',
  4: 'UInt16',
  5: 'bool',
  6: 'SInt8',
  7: 'char',
  8: 'double',
  9: 'SInt64',
  10: 'UInt64',
  11: 'SInt16',
  12: 'map',
  13: 'vector',
}
