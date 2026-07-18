import type { UsmKeys } from './types';
import { readFile, writeFile } from 'node:fs/promises';

const VIDEO_KEY_SIZE = 0x40;
const AUDIO_KEY_SIZE = 0x20;
const MIN_AUDIO_ENCRYPT_SIZE = 0x141;
const PACKET_HEADER_SIZE = 16;
const AUDIO_T = Buffer.from('URUC');

const PACKET_TYPE_VIDEO = Buffer.from('@SFV');
const PACKET_TYPE_AUDIO = Buffer.from('@SFA');
const PACKET_TYPE_ALPHA = Buffer.from('@ALP');

const PAYLOAD_TYPE_STREAM = 0;
const PAYLOAD_TYPE_HEADER = 1;

export function generateUsmKeys(cipherKey: bigint): UsmKeys {
  const cipherKeyBuf = Buffer.alloc(8);
  cipherKeyBuf.writeBigUInt64LE(cipherKey);

  const key = Buffer.alloc(0x20);
  key[0x00] = cipherKeyBuf[0]!;
  key[0x01] = cipherKeyBuf[1]!;
  key[0x02] = cipherKeyBuf[2]!;
  key[0x03] = (cipherKeyBuf[3]! - 0x34) & 0xFF;
  key[0x04] = (cipherKeyBuf[4]! + 0xF9) & 0xFF;
  key[0x05] = cipherKeyBuf[5]! ^ 0x13;
  key[0x06] = (cipherKeyBuf[6]! + 0x61) & 0xFF;
  key[0x07] = key[0x00]! ^ 0xFF;
  key[0x08] = (key[0x01]! + key[0x02]!) & 0xFF;
  key[0x09] = (key[0x01]! - key[0x07]!) & 0xFF;
  key[0x0A] = key[0x02]! ^ 0xFF;
  key[0x0B] = key[0x01]! ^ 0xFF;
  key[0x0C] = (key[0x0B]! + key[0x09]!) & 0xFF;
  key[0x0D] = (key[0x08]! - key[0x03]!) & 0xFF;
  key[0x0E] = key[0x0D]! ^ 0xFF;
  key[0x0F] = (key[0x0A]! - key[0x0B]!) & 0xFF;
  key[0x10] = (key[0x08]! - key[0x0F]!) & 0xFF;
  key[0x11] = key[0x10]! ^ key[0x07]!;
  key[0x12] = key[0x0F]! ^ 0xFF;
  key[0x13] = key[0x03]! ^ 0x10;
  key[0x14] = (key[0x04]! - 0x32) & 0xFF;
  key[0x15] = (key[0x05]! + 0xED) & 0xFF;
  key[0x16] = key[0x06]! ^ 0xF3;
  key[0x17] = (key[0x13]! - key[0x0F]!) & 0xFF;
  key[0x18] = (key[0x15]! + key[0x07]!) & 0xFF;
  key[0x19] = (0x21 - key[0x13]!) & 0xFF;
  key[0x1A] = key[0x14]! ^ key[0x17]!;
  key[0x1B] = (key[0x16]! + key[0x16]!) & 0xFF;
  key[0x1C] = (key[0x17]! + 0x44) & 0xFF;
  key[0x1D] = (key[0x03]! + key[0x04]!) & 0xFF;
  key[0x1E] = (key[0x05]! - key[0x16]!) & 0xFF;
  key[0x1F] = key[0x1D]! ^ key[0x13]!;

  const videoKey = Buffer.alloc(VIDEO_KEY_SIZE);
  const audioKey = Buffer.alloc(AUDIO_KEY_SIZE);

  for (let i = 0; i < 0x20; i++) {
    const ki = key[i]!;
    videoKey[i] = ki;
    videoKey[0x20 + i] = ki ^ 0xFF;
    audioKey[i] = (i % 2 !== 0) ? AUDIO_T[(i >> 1) % 4]! : ki ^ 0xFF;
  }

  return { videoKey, audioKey };
}

function videoMask(payload: Buffer, videoKey: Buffer): void {
  if (payload.length <= 0x240) return;

  const bodySize = payload.length - 0x40;
  const qwordCount = bodySize >> 3;

  const data = new BigUint64Array(qwordCount);
  for (let i = 0; i < qwordCount; i++) {
    data[i] = payload.readBigUInt64LE(0x40 + i * 8);
  }

  const vm2_r = [
    videoKey.readBigUInt64LE(0x20),
    videoKey.readBigUInt64LE(0x28),
    videoKey.readBigUInt64LE(0x30),
    videoKey.readBigUInt64LE(0x38),
  ];
  const vm2 = [...vm2_r];
  let mi = 0;

  for (let i = 32; i < qwordCount; i++) {
    data[i] = data[i]! ^ vm2[mi]!;
    vm2[mi] = data[i]! ^ vm2_r[mi]!;
    mi = (mi + 1) & 3;
  }

  const vm1_r = [
    videoKey.readBigUInt64LE(0x00),
    videoKey.readBigUInt64LE(0x08),
    videoKey.readBigUInt64LE(0x10),
    videoKey.readBigUInt64LE(0x18),
  ];
  const vm1 = [...vm1_r];
  mi = 0;

  for (let i = 0; i < 32; i++) {
    vm1[mi] = vm1[mi]! ^ data[i + 32]!;
    data[i] = data[i]! ^ vm1[mi]!;
    mi = (mi + 1) & 3;
  }

  for (let i = 0; i < qwordCount; i++) {
    payload.writeBigUInt64LE(data[i]!, 0x40 + i * 8);
  }
}

function decryptAudioPacket(packet: Buffer, audioKey: Buffer): void {
  if (packet.length < MIN_AUDIO_ENCRYPT_SIZE) return;

  for (let i = 0x140; i < packet.length; i++) {
    packet[i] = packet[i]! ^ audioKey[i % 0x20]!;
  }
}

export async function decryptUsmFile(inputPath: string, outputPath: string, key: bigint): Promise<void> {
  const data = await readFile(inputPath);
  const output = Buffer.alloc(data.length);
  data.copy(output);

  const { videoKey, audioKey } = generateUsmKeys(key);

  let offset = 0;
  while (offset + PACKET_HEADER_SIZE <= data.length) {
    const packetType = data.subarray(offset, offset + 4);
    const size = data.readUInt32BE(offset + 4);
    const payloadOffset = data[offset + 9]!;
    const paddingSize = data.readUInt16BE(offset + 10);
    const payloadType = data[offset + 15]!;
    const chunkSize = size + 8;

    const isVideo = packetType.equals(PACKET_TYPE_VIDEO) || packetType.equals(PACKET_TYPE_ALPHA);
    const isAudio = packetType.equals(PACKET_TYPE_AUDIO);

    if ((payloadType === PAYLOAD_TYPE_STREAM || payloadType === PAYLOAD_TYPE_HEADER) && (isVideo || isAudio)) {
      const chunkStart = offset + 8;
      const headerLen = payloadOffset - 8;

      if (isVideo && payloadType === PAYLOAD_TYPE_STREAM) {
        const payloadSize = size - payloadOffset - paddingSize;
        const payloadBuf = output.subarray(chunkStart + headerLen, chunkStart + headerLen + payloadSize);
        videoMask(payloadBuf, videoKey);
      } else if (isAudio && payloadType === PAYLOAD_TYPE_STREAM) {
        const payloadSize = size - payloadOffset - paddingSize;
        const payloadBuf = output.subarray(chunkStart + headerLen, chunkStart + headerLen + payloadSize);
        decryptAudioPacket(payloadBuf, audioKey);
      }
    }

    offset += chunkSize + paddingSize;
  }

  await writeFile(outputPath, output);
}

export function decryptUsmBuffer(buffer: Buffer, key: bigint): Buffer {
  const output = Buffer.alloc(buffer.length);
  buffer.copy(output);

  const { videoKey, audioKey } = generateUsmKeys(key);

  const HEADER_SIZE = 32; // full USM chunk header: 8 (marker+size) + 24 (sub-header)

  let offset = 0;

  while (offset + HEADER_SIZE <= buffer.length) {
    // Skip CRID wrapper blocks inline — USM data follows each 8-byte CRID header.
    // The file can have multiple CRID blocks (e.g. song 488 has two), laid out as:
    //   [CRID(size)][USM chunks][CRID(size)][USM chunks]
    if (buffer.length >= offset + 8 && buffer.toString('ascii', offset, offset + 4) === 'CRID') {
      const cridBlockSize = buffer.readUInt32BE(offset + 4);
      offset += 8 + cridBlockSize;
      continue;
    }

    const rawSize = buffer.readUInt32BE(offset + 4);
    if (rawSize === 0 || rawSize > buffer.length - offset) break;
    const rawOffset = buffer[offset + 9]!; // from chunk start; includes the 0x18 sub-header
    const padding = buffer.readUInt16BE(offset + 10);
    const payloadType = buffer[offset + 15]!;
    const adjustedOffset = rawOffset - 0x18; // relative to start of data after 32-byte header
    const adjustedSize = rawSize - 0x18;     // bytes after the 32-byte header

    const packetType = buffer.subarray(offset, offset + 4);
    const isVideo = packetType.equals(PACKET_TYPE_VIDEO) || packetType.equals(PACKET_TYPE_ALPHA);
    const isAudio = packetType.equals(PACKET_TYPE_AUDIO);

    if ((payloadType === PAYLOAD_TYPE_STREAM || payloadType === PAYLOAD_TYPE_HEADER) && (isVideo || isAudio)) {
      const payloadDataStart = offset + HEADER_SIZE + adjustedOffset;
      const payloadSize = adjustedSize - adjustedOffset - padding;

      if (isVideo && payloadType === PAYLOAD_TYPE_STREAM) {
        // Apply videoMask to the full chunk data INCLUDING padding, matching PyCriCodecs.
        // PyCriCodecs reads rawSize-0x18 bytes from after the 32-byte header (videoMask applied
        // before stripping padding). Stripping padding first causes misaligned qword boundaries:
        // the last 0-7 bytes of each frame are left in encrypted form.
        const fullPayloadSize = adjustedSize - adjustedOffset;
        const payloadBuf = output.subarray(payloadDataStart, payloadDataStart + fullPayloadSize);
        videoMask(payloadBuf, videoKey);
      } else if (isAudio && payloadType === PAYLOAD_TYPE_STREAM) {
        const payloadBuf = output.subarray(payloadDataStart, payloadDataStart + payloadSize);
        decryptAudioPacket(payloadBuf, audioKey);
      }
    }

    // Total chunk = 32-byte header + (rawSize - 24) bytes of following data
    offset += HEADER_SIZE + adjustedSize;
  }

  return output;
}

export function extractVideoIvf(decrypted: Buffer): Buffer {
  const HEADER_SIZE = 32;
  let offset = 0;

  // Skip CRID wrapper
  if (decrypted.length >= 8 && decrypted.toString('ascii', 0, 4) === 'CRID') {
    const sz = decrypted.readUInt32BE(4);
    offset = 8 + sz;
  }

  const chunks: Buffer[] = [];
  while (offset + HEADER_SIZE <= decrypted.length) {
    const marker = decrypted.toString('ascii', offset, offset + 4);
    const rawSize = decrypted.readUInt32BE(offset + 4);
    if (rawSize === 0) break;
    if (marker === '@SFV') {
      const payloadType = decrypted[offset + 15]!;
      if (payloadType === PAYLOAD_TYPE_STREAM) {
        const rawOffset = decrypted[offset + 9]!;
        const padding = decrypted.readUInt16BE(offset + 10);
        const payloadStart = offset + HEADER_SIZE + (rawOffset - 0x18);
        const payloadSize = (rawSize - 0x18) - (rawOffset - 0x18) - padding;
        chunks.push(decrypted.subarray(payloadStart, payloadStart + payloadSize));
      }
    }
    offset += HEADER_SIZE + (rawSize - 0x18);
  }

  return Buffer.concat(chunks);
}
