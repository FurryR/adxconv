export interface HcaInfo {
  magic: number;
  version: number;
  dataOffset: number;
  channelCount: number;
  samplingRate: number;
  blockCount: number;
  muteHeader: number;
  muteFooter: number;
  blockSize: number;
  r01: number;
  r02: number;
  compdec: number;
  athType: number;
  ciphType: number;
  ciphPos: number;
  volume: number;
  vbr?: { r1: number; r2: number };
  loop?: { start: number; end: number; count: number };
  awbKey?: number;
}

export interface UsmKeys {
  videoKey: Buffer;
  audioKey: Buffer;
}
