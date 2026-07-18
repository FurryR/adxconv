export interface BundleHeader {
  signature: string
  version: number
  unityVersion: string
  unityRevision: string
  size: number
  compressedBlocksInfoSize: number
  uncompressedBlocksInfoSize: number
  flags: number
}

export interface StorageBlock {
  uncompressedSize: number
  compressedSize: number
  flags: number
}

export interface DirectoryEntry {
  offset: number
  size: number
  flags: number
  path: string
}

export interface ObjectInfo {
  pathId: bigint
  offset: number
  size: number
  typeIndex: number
}
