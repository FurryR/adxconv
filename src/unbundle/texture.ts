import type { TypeTreeNode } from './serialized.js'
import {
  initialize as wasmInit,
  decode_bc4 as wasmDecodeBc4,
  decode_bc5 as wasmDecodeBc5,
  decode_bc7 as wasmDecodeBc7,
  decode_astc as wasmDecodeAstc,
  decode_atc_rgb4 as wasmDecodeAtcRgb4,
  decode_atc_rgba8 as wasmDecodeAtcRgba8,
  decode_etc1 as wasmDecodeEtc1,
  decode_etc2 as wasmDecodeEtc2,
  decode_etc2a1 as wasmDecodeEtc2a1,
  decode_etc2a8 as wasmDecodeEtc2a8,
  decode_eacr as wasmDecodeEacr,
  decode_eacr_signed as wasmDecodeEacrSigned,
  decode_eacrg as wasmDecodeEacrg,
  decode_eacrg_signed as wasmDecodeEacrgSigned,
  decode_pvrtc as wasmDecodePvrtc,
} from 'texture2ddecoder-wasm'

export interface TextureInfo {
  width: number
  height: number
  format: number
  data: Buffer
}

export function readTextureData(objData: Buffer, nodes: TypeTreeNode[], resS?: Buffer, resSStreamOffset?: number): TextureInfo | null {
  if (nodes.length === 0) return null
  const vals = new Map<string, number>()
  let imageData: Buffer | null = null
  walkFields(objData, nodes, vals, (buf: Buffer) => { imageData = buf })

  const width = vals.get('m_Width')
  const height = vals.get('m_Height')
  const texFmt = vals.get('m_TextureFormat') ?? -1
  const ciSize = vals.get('m_CompleteImageSize') ?? -1

  if (width == null || height == null || texFmt === -1) return null

  if (!imageData && resS && ciSize > 0) {
    const streamOff = vals.get('offset') ?? 0
    const streamSize = ciSize
    let offInResS = 0
    if (streamOff > 0 && resSStreamOffset != null && streamOff >= resSStreamOffset) {
      offInResS = streamOff - resSStreamOffset
    }
    const end = Math.min(offInResS + streamSize, resS.length)
    if (offInResS < resS.length) {
      imageData = resS.subarray(offInResS, end)
    }
  }

  return { width, height, format: texFmt, data: imageData ?? Buffer.alloc(0) }
}

function skipAlignedString(data: Buffer, off: number): number {
  if (off + 4 > data.length) return off
  const len = data.readInt32LE(off)
  off += 4
  if (len > 0 && len < 10000) {
    off += len
    if (off & 3) off += 4 - (off & 3)
  }
  return off
}

function read(
  data: Buffer, allNodes: TypeTreeNode[], start: number,
  parentLevel: number, vals: Map<string, number>,
  setImage: (buf: Buffer) => void, startOff = 0,
): { off: number; idx: number } {
  let off = startOff
  let i = start
  while (i < allNodes.length) {
    const n = allNodes[i]!
    if (n.level <= parentLevel) break
    const isUnresolved = n.name.startsWith('_') || n.name.startsWith('CMN')
    const nextLevel = n.level + 1
    const hasChildren = i + 1 < allNodes.length && allNodes[i + 1]!.level === nextLevel

    if (isUnresolved && hasChildren) {
      i++
      while (i < allNodes.length && allNodes[i]!.level > n.level) i++
      continue
    }

    if (!isUnresolved && n.level > parentLevel && n.byteSize === 0xFFFFFFFF && hasChildren) {
      if (off + 4 <= data.length) {
        const len = data.readInt32LE(off)
        off += 4
        if (len > 0 && len < 10000) {
          off += len
          if (off & 3) off += 4 - (off & 3)
        }
      }
      i++
      while (i < allNodes.length && allNodes[i]!.level > n.level) i++
      continue
    }

    if (hasChildren && ((n.typeFlags & 1) !== 0 || n.name === 'image data')) {
      if (off + 4 > data.length) { i++; continue }
      const arrayLen = data.readInt32LE(off)
      off += 4
      if (arrayLen > 0 && arrayLen <= 100 * 1024 * 1024) {
        if (n.name === 'image data') {
          setImage(data.subarray(off, off + arrayLen))
        }
        off += arrayLen
      }
      i++
      while (i < allNodes.length && allNodes[i]!.level >= nextLevel) i++
      continue
    }

    if (hasChildren) {
      i++
      const res = read(data, allNodes, i, n.level, vals, setImage, off)
      off = res.off
      i = res.idx
      continue
    }

    if (n.byteSize < 0) {
      i++
      continue
    }
    if (off + n.byteSize <= data.length) {
      if (n.byteSize === 4) {
        vals.set(n.name, data.readInt32LE(off))
      } else if (n.byteSize === 1) {
        vals.set(n.name, data.readUInt8(off))
      } else if (n.byteSize === 8) {
        vals.set(n.name, Number(data.readBigInt64LE(off)))
      }
      off += n.byteSize
      if (n.byteSize < 4 && off & 3) off = (off + 4) & ~3
    }
    i++
  }
  return { off, idx: i }
}

function walkFields(
  data: Buffer,
  allNodes: TypeTreeNode[],
  vals: Map<string, number>,
  setImage: (buf: Buffer) => void,
): void {
  let off = 0
  const root = allNodes[0]!
  const hasMName = allNodes.some(n => n.name === 'm_Name')
  const hasHierarchy = allNodes.length > 1 && allNodes[1]!.level > root.level
  if (!hasMName && hasHierarchy && data.length >= 4) {
    off = skipAlignedString(data, 0)
  }
  read(data, allNodes, 1, root.level, vals, setImage, off)
}

let wasmReady = false
async function ensureWasm(): Promise<void> {
  if (!wasmReady) { await wasmInit(); wasmReady = true }
}

const fmtMap: Record<number, { decode: string; block: number }> = {
  // 4=RGBA32, 10=DXT1, 12=DXT5, 21=YUY2, 25=BC7, 26=BC4, 27=BC5
  // 28=DXT1Crunched, 29=DXT5Crunched
  // 30-33=PVRTC, 34-35=ETC/ATC
  // 41=EAC_R, 42=EAC_R_SIGNED, 43=EAC_RG, 44=EAC_RG_SIGNED
  // 45=ETC2_RGB, 46=ETC2_RGBA1, 47=ETC2_RGBA8
  // 48-53=ASTC_RGB_*, 54-59=ASTC_RGBA_*
  // 66-71=ASTC_HDR_*
}
function initFmtMap(): void {
  if (Object.keys(fmtMap).length > 0) return
  fmtMap[4] = { decode: 'raw', block: 0 }
  fmtMap[10] = { decode: 'dxt1', block: 0 }
  fmtMap[12] = { decode: 'dxt5', block: 0 }
  fmtMap[25] = { decode: 'bc7', block: 0 }
  fmtMap[26] = { decode: 'bc4', block: 0 }
  fmtMap[27] = { decode: 'bc5', block: 0 }
  fmtMap[28] = { decode: 'dxt1', block: 0 }
  fmtMap[29] = { decode: 'dxt5', block: 0 }
  fmtMap[30] = { decode: 'pvrtc_rgb2', block: 0 }
  fmtMap[31] = { decode: 'pvrtc_rgba2', block: 0 }
  fmtMap[32] = { decode: 'pvrtc_rgb4', block: 0 }
  fmtMap[33] = { decode: 'pvrtc_rgba4', block: 0 }
  fmtMap[34] = { decode: 'etc1', block: 0 }
  fmtMap[35] = { decode: 'atc_rgb4', block: 0 }
  fmtMap[36] = { decode: 'atc_rgba8', block: 0 }
  fmtMap[41] = { decode: 'eac_r', block: 0 }
  fmtMap[42] = { decode: 'eac_r_signed', block: 0 }
  fmtMap[43] = { decode: 'eac_rg', block: 0 }
  fmtMap[44] = { decode: 'eac_rg_signed', block: 0 }
  fmtMap[45] = { decode: 'etc2_rgb', block: 0 }
  fmtMap[46] = { decode: 'etc2_a1', block: 0 }
  fmtMap[47] = { decode: 'etc2_a8', block: 0 }
  for (let b = 4; b <= 12; b += b <= 6 ? 1 : b < 8 ? 2 : 2) {
    fmtMap[48 + (b - 4) * 2] = { decode: 'astc', block: b }     // ASTC_RGB_*
    fmtMap[49 + (b - 4) * 2] = { decode: 'astc', block: b }     // skip gap
  }
  for (let b = 4; b <= 12; b += b <= 6 ? 1 : b < 8 ? 2 : 2) {
    fmtMap[54 + (b - 4) * 2] = { decode: 'astc', block: b }     // ASTC_RGBA_*
  }
  for (let b = 4; b <= 12; b += b <= 6 ? 1 : b < 8 ? 2 : 2) {
    fmtMap[66 + (b - 4) * 2] = { decode: 'astc', block: b }     // ASTC_HDR_*
  }
}

export async function decodeTexture(w: number, h: number, fmt: number, data: Buffer): Promise<Buffer | null> {
  initFmtMap()
  const mapping = fmtMap[fmt]
  if (!mapping) return null
  await ensureWasm()
  switch (mapping.decode) {
    case 'raw': return flipVertically(data.subarray(0, w * h * 4), w, h)
    case 'dxt1': return flipVertically(decodeDXT1(w, h, data), w, h)
    case 'dxt5': return flipVertically(decodeDXT5(w, h, data), w, h)
    case 'bc7': return await decodeWasm(w, h, data, wasmDecodeBc7)
    case 'bc4': return await decodeWasm(w, h, data, wasmDecodeBc4)
    case 'bc5': return await decodeWasm(w, h, data, wasmDecodeBc5)
    case 'astc': return await decodeWasmWithBlock(w, h, mapping.block, mapping.block, data, wasmDecodeAstc)
    case 'atc_rgb4': return await decodeWasm(w, h, data, wasmDecodeAtcRgb4)
    case 'atc_rgba8': return await decodeWasm(w, h, data, wasmDecodeAtcRgba8)
    case 'etc1': return await decodeWasm(w, h, data, wasmDecodeEtc1)
    case 'etc2_rgb': return await decodeWasm(w, h, data, wasmDecodeEtc2)
    case 'etc2_a1': return await decodeWasm(w, h, data, wasmDecodeEtc2a1)
    case 'etc2_a8': return await decodeWasm(w, h, data, wasmDecodeEtc2a8)
    case 'eac_r': return await decodeWasm(w, h, data, wasmDecodeEacr)
    case 'eac_r_signed': return await decodeWasm(w, h, data, wasmDecodeEacrSigned)
    case 'eac_rg': return await decodeWasm(w, h, data, wasmDecodeEacrg)
    case 'eac_rg_signed': return await decodeWasm(w, h, data, wasmDecodeEacrgSigned)
    case 'pvrtc_rgb2': return await decodePvrtcWasm(w, h, data, false)
    case 'pvrtc_rgba2': return await decodePvrtcWasm(w, h, data, true)
    case 'pvrtc_rgb4': return await decodePvrtcWasm(w, h, data, false)
    case 'pvrtc_rgba4': return await decodePvrtcWasm(w, h, data, true)
    default: return null
  }
}

function decodeWasm(w: number, h: number, data: Buffer, fn: (d: Uint8Array, w1: number, h1: number) => Promise<Uint8Array | null>): Promise<Buffer | null> {
  return fn(new Uint8Array(data), w, h).then(r => {
    if (!r) return null
    // WASM decoders return BGRA — convert to RGBA
    const out = Buffer.alloc(r.length)
    for (let i = 0; i < r.length; i += 4) {
      out[i] = r[i + 2]; out[i + 1] = r[i + 1]; out[i + 2] = r[i]; out[i + 3] = r[i + 3]
    }
    return flipVertically(out, w, h)
  })
}

function decodeWasmWithBlock(w: number, h: number, bw: number, bh: number, data: Buffer, fn: (d: Uint8Array, w1: number, h1: number, bw: number, bh: number) => Promise<Uint8Array | null>): Promise<Buffer | null> {
  return fn(new Uint8Array(data), w, h, bw, bh).then(r => {
    if (!r) return null
    const out = Buffer.alloc(r.length)
    for (let i = 0; i < r.length; i += 4) {
      out[i] = r[i + 2]; out[i + 1] = r[i + 1]; out[i + 2] = r[i]; out[i + 3] = r[i + 3]
    }
    return flipVertically(out, w, h)
  })
}

function decodePvrtcWasm(w: number, h: number, data: Buffer, is2bpp: boolean): Promise<Buffer | null> {
  return decodeWasm(w, h, data, (d, w1, h1) => wasmDecodePvrtc(d, w1, h1, is2bpp))
}

function flipVertically(buf: Buffer, w: number, h: number): Buffer {
  const out = Buffer.alloc(buf.length)
  for (let y = 0; y < h; y++) {
    const srcOff = y * w * 4
    const dstOff = (h - 1 - y) * w * 4
    buf.copy(out, dstOff, srcOff, srcOff + w * 4)
  }
  return out
}

function decodeDXT1(w: number, h: number, data: Buffer): Buffer {
  const out = Buffer.alloc(w * h * 4)
  for (let y = 0; y < h; y += 4) {
    for (let x = 0; x < w; x += 4) {
      const bi = ((y >> 2) * Math.max(1, (w + 3) >> 2) + (x >> 2)) * 8
      if (bi + 8 > data.length) continue
      const c0 = data.readUInt16LE(bi)
      const c1 = data.readUInt16LE(bi + 2)
      const bits = data.readUInt32LE(bi + 4)
      const [r0, g0, b0] = unpack565(c0)
      const [r1, g1, b1] = unpack565(c1)
      const useAlpha = c0 <= c1
      const cols = useAlpha
        ? [[r0, g0, b0, 255], [r1, g1, b1, 255], [lerp(r0, r1, 0.5), lerp(g0, g1, 0.5), lerp(b0, b1, 0.5), 255], [0, 0, 0, 0]]
        : [[r0, g0, b0, 255], [r1, g1, b1, 255], [lerp(r0, r1, 2 / 3), lerp(g0, g1, 2 / 3), lerp(b0, b1, 2 / 3), 255], [lerp(r0, r1, 1 / 3), lerp(g0, g1, 1 / 3), lerp(b0, b1, 1 / 3), 255]]
      for (let py = 0; py < 4; py++) {
        for (let px = 0; px < 4; px++) {
          const idx = (bits >> (2 * (py * 4 + px))) & 3
          if (x + px < w && y + py < h) {
            const o = ((y + py) * w + x + px) * 4
            out[o] = cols[idx]![0]!; out[o + 1] = cols[idx]![1]!
            out[o + 2] = cols[idx]![2]!; out[o + 3] = cols[idx]![3]!
          }
        }
      }
    }
  }
  return out
}

function decodeDXT5(w: number, h: number, data: Buffer): Buffer {
  const out = Buffer.alloc(w * h * 4)
  for (let y = 0; y < h; y += 4) {
    for (let x = 0; x < w; x += 4) {
      const bi = ((y >> 2) * Math.max(1, (w + 3) >> 2) + (x >> 2)) * 16
      if (bi + 16 > data.length) continue
      const a0 = data[bi]!; const a1 = data[bi + 1]!
      const abits = Number(data.readBigUInt64LE(bi) >> 16n)
      const c0 = data.readUInt16LE(bi + 8); const c1 = data.readUInt16LE(bi + 10)
      const bits = data.readUInt32LE(bi + 12)
      const [r0, g0, b0] = unpack565(c0); const [r1, g1, b1] = unpack565(c1)
      const cols = [[r0, g0, b0, 255], [r1, g1, b1, 255],
        [lerp(r0, r1, 2 / 3), lerp(g0, g1, 2 / 3), lerp(b0, b1, 2 / 3), 255],
        [lerp(r0, r1, 1 / 3), lerp(g0, g1, 1 / 3), lerp(b0, b1, 1 / 3), 255]]
      const as = a0 > a1
        ? [a0, a1, ...Array.from({length: 6}, (_, i) => ((7 - i) * a0 + (i + 1) * a1) / 7 | 0)]
        : [a0, a1, ...Array.from({length: 4}, (_, i) => ((5 - i) * a0 + (i + 1) * a1) / 5 | 0), 0, 255]
      for (let py = 0; py < 4; py++) {
        for (let px = 0; px < 4; px++) {
          const ai = (abits >> (3 * (py * 4 + px))) & 7
          const ci = (bits >> (2 * (py * 4 + px))) & 3
          if (x + px < w && y + py < h) {
            const o = ((y + py) * w + x + px) * 4
            out[o] = cols[ci]![0]!; out[o + 1] = cols[ci]![1]!
            out[o + 2] = cols[ci]![2]!; out[o + 3] = as[ai]!
          }
        }
      }
    }
  }
  return out
}

function unpack565(v: number): [number, number, number] {
  return [(v >> 11) * 255 / 31 | 0, ((v >> 5) & 0x3f) * 255 / 63 | 0, (v & 0x1f) * 255 / 31 | 0]
}

function lerp(a: number, b: number, t: number): number {
  return (a + (b - a) * t) | 0
}
