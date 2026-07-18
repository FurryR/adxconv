declare module 'lzma' {
  export function decompress(data: number[], callback: (result: number[], error?: string) => void): void
}
