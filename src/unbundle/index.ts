import lz4 from 'lz4js'
import lzma from 'lzma'
import { EndianReader } from './reader.js'
import { parseSerialized } from './serialized.js'
import { readTextureData, decodeTexture, type TextureInfo } from './texture.js'
import { encodePng } from './png.js'
import type { ObjectInfo } from './types.js'

export { parseSerialized } from './serialized.js'
export { readTextureData, decodeTexture } from './texture.js'
export { encodePng } from './png.js'

function decompressLZ4(src: Buffer, uncompSize: number): Buffer {
  const out = new Uint8Array(uncompSize)
  const written = lz4.decompressBlock(new Uint8Array(src), out, 0, src.length, 0)
  if (written !== uncompSize) throw new Error(`LZ4 wrote ${written}, expected ${uncompSize}`)
  return Buffer.from(out)
}

function decompressLZMA(src: Buffer, uncompSize: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const props = src.subarray(0, 5)
    const sizeBuf = Buffer.alloc(8)
    sizeBuf.writeBigUInt64LE(BigInt(uncompSize), 0)
    const lzmaFile = Buffer.concat([props, sizeBuf, src.subarray(5)])
    lzma.decompress(Array.from(lzmaFile), (result: number[], err?: string) => {
      if (err) reject(new Error(err))
      else resolve(Buffer.from(result))
    })
  })
}

export interface ExtractedFile {
  path: string
  data: Buffer
  streamOffset: number
}

export async function extractBundle(r: EndianReader): Promise<ExtractedFile[]> {
  r.bigEndian = true

  const signature = r.readStringNull()
  r.readU32()
  r.readStringNull()
  r.readStringNull()

  const size = Number(r.readU64())
  const compressedBlocksInfoSize = r.readU32()
  const uncompressedBlocksInfoSize = r.readU32()
  const flags = r.readU32()

  if (signature !== 'UnityFS') throw new Error(`Unsupported bundle: ${signature}`)

  const compressionType = flags & 0x3f
  const blocksAtEnd = !!(flags & 0x80)

  let blocksInfoCompressed: Buffer
  if (blocksAtEnd) {
    const saved = r.position
    r.seek(r.length - compressedBlocksInfoSize)
    blocksInfoCompressed = r.readBytes(compressedBlocksInfoSize)
    r.seek(saved)
  } else {
    blocksInfoCompressed = r.readBytes(compressedBlocksInfoSize)
  }

  let blocksInfo: Buffer
  if (compressionType === 0) {
    blocksInfo = blocksInfoCompressed
  } else if (compressionType >= 2) {
    try {
      blocksInfo = decompressLZ4(blocksInfoCompressed, uncompressedBlocksInfoSize)
    } catch {
      blocksInfo = blocksInfoCompressed
    }
  } else {
    try {
      blocksInfo = await decompressLZMA(blocksInfoCompressed, uncompressedBlocksInfoSize)
    } catch {
      blocksInfo = blocksInfoCompressed
    }
  }
  // Fallback: if decompression produced all-zeros or no CAB string, try raw
  const hasCAB = blocksInfo.includes('CAB-')
  if (blocksInfo.length > 0 && blocksInfo.every(b => b === 0) && !hasCAB) {
    blocksInfo = blocksInfoCompressed
  }

  const bi = new EndianReader(blocksInfo)
  bi.bigEndian = true
  bi.skip(16)
  
  const blockCount = bi.readU32()
  const storageBlocks: { uncompressedSize: number; compressedSize: number; flags: number }[] = []
  for (let i = 0; i < blockCount; i++) {
    storageBlocks.push({
      uncompressedSize: bi.readU32(),
      compressedSize: bi.readU32(),
      flags: bi.readU16(),
    })
  }

  const nodeCount = bi.readU32()
  const nodes: { offset: number; size: number; path: string }[] = []
  for (let i = 0; i < nodeCount; i++) {
    const offset = Number(bi.readU64())
    const size = Number(bi.readU64())
    bi.readU32() // flags
    const path = bi.readStringNull()
    nodes.push({ offset, size, path })
  }

  const totalUncompressed = storageBlocks.reduce((s, b) => s + b.uncompressedSize, 0)
  const blocksStream = Buffer.alloc(totalUncompressed)
  let writeOff = 0

  for (const block of storageBlocks) {
    const blkCompression = block.flags & 0x3f
    const compressedData = r.readBytes(block.compressedSize)

    const decompressed = blkCompression === 0
      ? compressedData
      : blkCompression >= 2
        ? decompressLZ4(compressedData, block.uncompressedSize)
        : await decompressLZMA(compressedData, block.uncompressedSize)

    decompressed.copy(blocksStream, writeOff)
    writeOff += decompressed.length
  }

  return nodes.map(node => ({
    path: node.path,
    data: blocksStream.subarray(node.offset, node.offset + node.size),
    streamOffset: node.offset,
  }))
}

export async function extractJacket(filePath: string): Promise<Buffer> {
  const r = EndianReader.fromFile(filePath)
  const files = await extractBundle(r)

  const assets = files.find(f => !f.path.endsWith('.resS'))
  if (!assets) throw new Error('No serialized file found')
  const resFile = files.find(f => f.path.endsWith('.resS'))

  const parsed = parseSerialized(assets.data)
  let assetType = parsed.types.find(t => t.classId === 28)
  let assetObj = parsed.objects.find(o => {
    const t = parsed.types[o.typeIndex]
    return t && t.classId === 28
  })

  if (!assetType || !assetObj) {
    assetType = parsed.types.find(t => t.classId === 213)
    assetObj = parsed.objects.find(o => {
      const t = parsed.types[o.typeIndex]
      return t && t.classId === 213
    })
  }

  let objData: Buffer | undefined
  let texInfo: TextureInfo | null | undefined

  if (assetType && assetObj) {
    objData = assets.data.subarray(assetObj.offset, assetObj.offset + assetObj.size)
    texInfo = readTextureData(objData, assetType.nodes, resFile?.data, resFile?.streamOffset)
  }

  if (!texInfo || texInfo.data.length === 0) {
    throw new Error('Failed to read Texture2D data')
  }

  const rgba = await decodeTexture(texInfo.width, texInfo.height, texInfo.format, texInfo.data)
  if (!rgba) throw new Error(`Unsupported texture format: ${texInfo.format}`)

  return await encodePng(rgba, texInfo.width, texInfo.height)
}
