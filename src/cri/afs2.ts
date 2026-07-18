export interface Afs2Info {
  fileCount: number;
  align: number;
  key: number;
  fileIds: number[];
}

export interface Afs2Result {
  files: Buffer[];
  info: Afs2Info;
}

export function parseAfs2(buffer: Buffer): Afs2Result | null {
  if (!buffer || buffer.length < 4) return null;
  let pos = 0;
  const magic = buffer.slice(pos, 4).toString(); pos += 4;
  if (magic !== 'AFS2') return null;
  pos += 1; // unknown1
  const sizeLen = buffer.readUInt8(pos); pos += 1;
  pos += 2; // unknown2, unknown3
  const fileCount = buffer.readUInt32LE(pos); pos += 4;
  const align = buffer.readUInt16LE(pos); pos += 2;
  const key = buffer.readUInt16LE(pos); pos += 2;

  const fileIds: number[] = [];
  for (let i = 0; i < fileCount; i++) {
    fileIds.push(buffer.readUInt16LE(pos)); pos += 2;
  }

  let start: number;
  if (sizeLen === 2) {
    start = buffer.readUInt16LE(pos); pos += 2;
  } else if (sizeLen === 4) {
    start = buffer.readUInt32LE(pos); pos += 4;
  } else {
    return null;
  }

  let mod = start % align;
  if (mod !== 0) start += align - mod;

  const files: Buffer[] = [];
  for (let i = 0; i < fileCount; i++) {
    let end: number;
    if (sizeLen === 2) {
      end = buffer.readUInt16LE(pos); pos += 2;
    } else if (sizeLen === 4) {
      end = buffer.readUInt32LE(pos); pos += 4;
    } else {
      return null;
    }
    files.push(buffer.subarray(start, end));
    start = end;
    mod = start % align;
    if (mod !== 0) start += align - mod;
  }

  return { files, info: { fileCount, align, key, fileIds } };
}
