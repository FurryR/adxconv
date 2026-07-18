import { readFileSync } from 'node:fs'

export class EndianReader {
  private view: DataView
  private offset = 0
  bigEndian = false

  constructor(public buf: Buffer) {
    this.view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  }

  get length() { return this.buf.length }
  get position() { return this.offset }
  get remaining() { return this.length - this.offset }

  seek(pos: number) { this.offset = pos }
  skip(n: number) { this.offset += n }
  align() { this.offset = (this.offset + 3) & ~3 }

  readU8(): number {
    return this.buf[this.offset++]!
  }

  readU16(): number {
    const v = this.bigEndian
      ? (this.buf[this.offset]! << 8) | this.buf[this.offset + 1]!
      : this.buf[this.offset]! | (this.buf[this.offset + 1]! << 8)
    this.offset += 2
    return v
  }

  readI16(): number {
    const v = this.readU16()
    return v & 0x8000 ? v - 0x10000 : v
  }

  readU32(): number {
    const v = this.bigEndian
      ? ((this.buf[this.offset]! << 24) | (this.buf[this.offset + 1]! << 16) |
         (this.buf[this.offset + 2]! << 8) | this.buf[this.offset + 3]!)
      : (this.buf[this.offset]! | (this.buf[this.offset + 1]! << 8) |
         (this.buf[this.offset + 2]! << 16) | (this.buf[this.offset + 3]! << 24))
    this.offset += 4
    return v >>> 0
  }

  readU64(): bigint {
    const lo = this.readU32()
    const hi = this.readU32()
    return this.bigEndian
      ? (BigInt(lo) << 32n) | BigInt(hi)
      : (BigInt(hi) << 32n) | BigInt(lo)
  }

  readBytes(n: number): Buffer {
    const slice = this.buf.subarray(this.offset, this.offset + n)
    this.offset += n
    return slice instanceof Buffer ? slice : Buffer.from(slice)
  }

  readStringNull(): string {
    const start = this.offset
    while (this.offset < this.length && this.buf[this.offset] !== 0) this.offset++
    const s = this.buf.toString('utf-8', start, this.offset)
    if (this.offset < this.length) this.offset++
    return s
  }

  readString(len: number): string {
    const s = this.buf.toString('utf-8', this.offset, this.offset + len)
    this.offset += len
    return s
  }

  readAlignedString(): string {
    const len = this.readU32()
    if (len <= 0) return ''
    const s = this.buf.toString('utf-8', this.offset, this.offset + len).replace(/\0+$/, '')
    this.offset += len
    const mod = len & 3
    if (mod !== 0) this.skip(4 - mod)
    return s
  }

  static fromFile(path: string): EndianReader {
    return new EndianReader(readFileSync(path))
  }
}
