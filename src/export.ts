import { readFile, writeFile, mkdir, unlink, access } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'

import { createRequire } from 'node:module'
import JSZip from 'jszip'
import cliProgress from 'cli-progress'
import { parseMa2 } from './ma2/parser.js'
import { toSimai } from './simai/serializer.js'
import { parseAfs2, decryptHca, decryptUsmBuffer, extractVideoIvf } from './cri/index.js'
import { extractJacket } from './unbundle/index.js'
import type { Chart } from './ir/types.js'
import type { SongEntry, MusicIndex } from './indexer/types.js'
import { loadAll } from './indexer/loader.js'
import { buildIndex } from './indexer/indexer.js'

const require = createRequire(import.meta.url)
const { HCADecoder } = require('hca-decoder') as typeof import('hca-decoder')
const pkg = require('../package.json') as { version: string }

const MAIMAI_HCA_KEY = 0x7F4551499DF55E68n

const decoder = new HCADecoder()

async function loadIndex(streamingAssets: string): Promise<MusicIndex> {
  console.error('loading music data...')
  const data = await loadAll(streamingAssets)
  return await buildIndex(data)
}

function sanitizeFileName(name: string): string {
  return name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/\s+/g, ' ').trim() || 'unknown'
}

interface ChartInfo {
  typeId: number
  simai: string
  hasTouch: boolean
}

async function parseChartFile(streamingAssets: string, chartPath: string): Promise<{ typeId: number; chart: Chart; hasTouch: boolean } | undefined> {
  const fp = path.join(streamingAssets, chartPath)
  let text: string
  try { text = await readFile(fp, 'utf-8') } catch { return undefined }
  const chart = parseMa2(text)
  const hasTouch = chart.notes.some(n => n.kind === 'touch-tap' || n.kind === 'touch-hold')
  const typeMatch = chartPath.match(/_(\d+)(?:_L|_R)?\.ma2$/)
  const typeId = typeMatch ? parseInt(typeMatch[1]!, 10) : 0
  return { typeId, chart, hasTouch }
}

function buildMaidata(song: SongEntry, charts: ChartInfo[]): string {
  const isDx = charts.some(c => c.hasTouch)
  const out: string[] = []

  out.push(`&title=${song.name}${isDx ? '[DX]' : '[SD]'}`)
  out.push(`&wholebpm=${song.bpm}`)
  out.push(`&artist=${song.artistName}`)
  out.push(`&des=adxconv`)
  out.push(`&shortid=${song.id}`)
  out.push(`&genre=${song.genreName}`)
  out.push(`&genreid=${song.genreId}`)
  out.push(`&cabinet=${isDx ? 'DX' : 'SD'}`)
  out.push(`&version=maimai ${song.addVersionName}`)
  out.push(`&ChartConverter=FurryR`)
  out.push(`&ChartConvertTool=adxconv`)
  out.push(`&ChartConvertToolVersion=${pkg.version}`)
  out.push(`&smsg=Provided by @FurryR (https://github.com/FurryR)`)
  out.push('')

  for (let i = 1; i <= 6; i++) {
    const chartTypeId = i - 2
    const chart = charts.find(c => c.typeId === chartTypeId)
    const lv = chart ? song.difficulties.find(d => d.typeId === chartTypeId) : undefined
    if (chart && lv) {
      const lvStr = lv.levelDecimal > 0 ? `${lv.level}.${lv.levelDecimal}` : `${lv.level}`
      out.push(`&lv_${i}=${lvStr}`)
      out.push(`&des_${i}=${lv.notesDesigner || '-'}`)
      out.push('')
    } else {
      out.push(`&lv_${i}=`)
      out.push(`&des_${i}=`)
      out.push('')
    }
  }

  for (const chart of charts) {
    const idx = chart.typeId + 2
    out.push(`&inote_${idx}=`)
    out.push(chart.simai)
    out.push('')
  }

  return out.join('\n')
}

export function decodeHcaToWav(awbBuf: Buffer): Buffer {
  const result = parseAfs2(awbBuf)
  if (!result) throw new Error('Not a valid AWB file')
  const firstHca = result.files[0]
  if (!firstHca) throw new Error('No HCA data in AWB')
  decryptHca(firstHca, MAIMAI_HCA_KEY, result.info.key)
  return decoder.decodeToMemorySync(Buffer.from(firstHca))
}

let _Mp3Encoder: any = null
function getMp3Encoder() {
  if (!_Mp3Encoder) {
    const fs = require('node:fs')
    const code = fs.readFileSync(require.resolve('lamejs/lame.all.js'), 'utf-8')
    const fn = new Function(code + '; return lamejs;')
    _Mp3Encoder = fn().Mp3Encoder
  }
  return _Mp3Encoder
}

export function encodeMp3(wavBuf: Buffer): Buffer {
  // Parse WAV header
  const channels = wavBuf.readUInt16LE(22)
  const sampleRate = wavBuf.readUInt32LE(24)
  const bitsPerSample = wavBuf.readUInt16LE(34)
  let dataOffset = 44 // default, but scan for 'data' chunk
  for (let i = 12; i + 8 <= wavBuf.length; i++) {
    if (wavBuf.toString('ascii', i, i + 4) === 'data') {
      dataOffset = i + 8
      break
    }
  }
  const rawPcm = wavBuf.subarray(dataOffset)

  // Convert to Int16 samples
  const bytesPerSample = bitsPerSample / 8
  const totalSamples = Math.floor(rawPcm.length / bytesPerSample / channels) * 1152
  const usableLen = totalSamples * channels * bytesPerSample
  const pcmData = rawPcm.subarray(0, usableLen)

  const Mp3Encoder = getMp3Encoder()
  const encoder = new Mp3Encoder(channels, sampleRate, 128)
  const mp3Chunks: Buffer[] = []

  if (channels === 1) {
    const samples = new Int16Array(pcmData.buffer, pcmData.byteOffset, pcmData.byteLength / 2)
    for (let i = 0; i < samples.length; i += 1152) {
      const chunk = samples.subarray(i, i + 1152)
      const mp3 = encoder.encodeBuffer(chunk)
      if (mp3.length > 0) mp3Chunks.push(Buffer.from(mp3))
    }
  } else {
    const frameLen = 1152 * 2
    const samples = new Int16Array(pcmData.buffer, pcmData.byteOffset, pcmData.byteLength / 2)
    for (let i = 0; i < samples.length; i += frameLen) {
      const frame = samples.subarray(i, i + frameLen)
      const left  = new Int16Array(frame.length / 2)
      const right = new Int16Array(frame.length / 2)
      for (let s = 0; s < frame.length / 2; s++) {
        left[s] = frame[s * 2]
        right[s] = frame[s * 2 + 1]
      }
      const mp3 = encoder.encodeBuffer(left, right)
      if (mp3.length > 0) mp3Chunks.push(Buffer.from(mp3))
    }
  }

  const last = encoder.flush()
  if (last.length > 0) mp3Chunks.push(Buffer.from(last))
  return Buffer.concat(mp3Chunks)
}

export async function extractVideoToMp4(
  datPath: string,
  outputPath?: string,
  encoder?: { encoder: string; args: string[] },
): Promise<Buffer | undefined> {
  let buf: Buffer
  try { buf = await readFile(datPath) } catch { return undefined }
  if (buf.length < 500 * 1024) return undefined
  const decrypted = decryptUsmBuffer(buf, BigInt(MAIMAI_HCA_KEY))
  const ivf = extractVideoIvf(decrypted)
  if (ivf.length === 0) return undefined
  return await decodeIvfToMp4(ivf, outputPath, encoder)
}

function pickVideoEncoder(): { encoder: string; args: string[] } {
  const list = spawnSync('ffmpeg', ['-encoders'], { encoding: 'utf8', timeout: 5000 })
  const available = list.stdout + list.stderr

  if (available.includes('hevc_nvenc')) return { encoder: 'hevc_nvenc', args: ['-preset', 'p7', '-cq', '35', '-rc', 'vbr', '-b:v', '0', '-rc-lookahead', '32', '-spatial-aq', '1', '-aq-strength', '8', '-temporal-aq', '1', '-b_ref_mode', 'middle', '-tag:v', 'hvc1'] }
  return { encoder: 'libx265', args: ['-preset', 'veryslow', '-crf', '28', '-tag:v', 'hvc1'] }
}

function decodeIvfToMp4(
  ivfBuf: Buffer,
  outputPath?: string,
  encoder?: { encoder: string; args: string[] },
): Promise<Buffer | undefined> {
  const tag = randomUUID()
  const tmpIvf = path.join('/tmp', `adxconv_${tag}.ivf`)
  const tmpMp4 = outputPath ?? path.join('/tmp', `adxconv_${tag}.mp4`)
  return (async () => {
    await writeFile(tmpIvf, ivfBuf)
    try {
      const { encoder: encName, args: encArgs } = encoder ?? pickVideoEncoder()
      const ffmpeg = spawn('ffmpeg', [
        '-i', tmpIvf,
        '-c:v', encName,
        ...encArgs,
        '-pix_fmt', 'yuv420p',
        '-an',
        '-y',
        tmpMp4,
      ])
      let err = ''
      ffmpeg.stderr.on('data', (d: Buffer) => { err += d.toString() })
      const code = await new Promise<number>(resolve => {
        ffmpeg.on('close', resolve)
        ffmpeg.on('error', () => resolve(1))
      })
      if (code !== 0) {
        throw new Error(`ffmpeg exited with code ${code}: ${err.slice(-500)}`)
      }
      if (!outputPath) {
        const buf = await readFile(tmpMp4)
        await unlink(tmpMp4).catch(() => {})
        return buf
      }
      return undefined
    } finally {
      await unlink(tmpIvf).catch(() => {})
    }
  })()
}

export async function extractJacketPng(abPath: string): Promise<Buffer | undefined> {
  try {
    return await extractJacket(abPath)
  } catch {
    return undefined
  }
}

export async function createZip(files: { name: string; data: Buffer }[]): Promise<Buffer> {
  const zip = new JSZip()
  for (const f of files) {
    zip.file(f.name, f.data)
  }
  return Buffer.from(await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 9 } }))
}

export async function exportSingle(
  streamingAssets: string,
  songId: number,
  options: { bga?: boolean } = {},
): Promise<Buffer> {
  const idx = await loadIndex(streamingAssets)
  const song = idx.songs.find(s => s.id === songId)
  if (!song) throw new Error(`Song ID ${songId} not found in index`)

  const rawCharts: Awaited<ReturnType<typeof parseChartFile>>[] = []
  for (const chartPath of song.files.charts) {
    const raw = await parseChartFile(streamingAssets, chartPath)
    if (raw) rawCharts.push(raw)
  }
  rawCharts.sort((a, b) => a.typeId - b.typeId)
  if (rawCharts.length === 0) throw new Error('No parseable charts found')

  const rawMax = rawCharts.reduce((m, r) => Math.max(m, r.chart.notes.reduce((bm, n) => Math.max(bm, n.bar), 0) + 1), 0)
  const maxBars = rawMax > 0 ? rawMax + 2 : 0
  const chartInfos: ChartInfo[] = rawCharts.map(r => ({ typeId: r.typeId, simai: toSimai(r.chart, maxBars), hasTouch: r.hasTouch }))
  const maidata = buildMaidata(song, chartInfos)

  const zipFiles: { name: string; data: Buffer }[] = [
    { name: 'maidata.txt', data: Buffer.from(maidata, 'utf-8') },
  ]

  if (song.files.awb) {
    const awbPath = path.join(streamingAssets, song.files.awb)
    try {
      const awbBuf = await readFile(awbPath)
      const wavBuf = decodeHcaToWav(awbBuf)
      const mp3Buf = encodeMp3(wavBuf)
      zipFiles.push({ name: 'track.mp3', data: mp3Buf })
    } catch (e) {
      console.error(`  [warn] audio extraction failed: ${e}`)
    }
  }

  // bg.png is always extracted (independent of --bga)
  if (song.files.jacket) {
    const jacketPath = path.join(streamingAssets, song.files.jacket)
    try {
      const png = await extractJacketPng(jacketPath)
      if (png && png.length > 0) {
        zipFiles.push({ name: 'bg.png', data: png })
      }
    } catch (e) {
      console.error(`  [warn] jacket extraction failed: ${e}`)
    }
  }

  if (options.bga) {
    if (song.files.movie) {
      const datPath = path.join(streamingAssets, song.files.movie)
      try {
        const mp4Buf = await extractVideoToMp4(datPath)
        if (mp4Buf && mp4Buf.length > 100) {
          zipFiles.push({ name: 'pv.mp4', data: mp4Buf })
        } else {
          console.error(`  [warn] no video data in .dat`)
        }
      } catch (e) {
        console.error(`  [warn] video extraction failed: ${e}`)
      }
    }
  }

  return await createZip(zipFiles)
}

async function processSong(
  streamingAssets: string, song: SongEntry, genreDir: string, videoEncoder: { encoder: string; args: string[] },
): Promise<{ isDx: boolean; folderName: string; warnings?: string[] } | { error: string }> {
  const warnings: string[] = []

  const rawCharts: { chartPath: string; typeId: number; chart: Chart; hasTouch: boolean }[] = []
  for (const chartPath of song.files.charts) {
    const raw = await parseChartFile(streamingAssets, chartPath)
    if (raw) {
      rawCharts.push({ ...raw, chartPath })
    } else {
      warnings.push(`chart not found: ${chartPath}`)
    }
  }
  if (rawCharts.length === 0) return { error: 'no charts' }
  const isUtage = song.files.charts.length <= 2

  const rawMax = rawCharts.reduce((m, r) => Math.max(m, r.chart.notes.reduce((bm, n) => Math.max(bm, n.bar), 0) + 1), 0)
  const maxBars = rawMax > 0 ? rawMax + 2 : 0

  rawCharts.sort((a, b) => a.typeId - b.typeId)

  const safeName = sanitizeFileName(song.name)
  const isDx = rawCharts.some(c => c.hasTouch)
  const folderName = isDx ? `${song.id}_${safeName}_DX` : `${song.id}_${safeName}`
  const songDir = path.join(genreDir, folderName)
  await mkdir(songDir, { recursive: true })

  if (isUtage && rawCharts.length === 2) {
    for (const side of ['L', 'R'] as const) {
      const sideChart = rawCharts.find(c => c.chartPath.endsWith(`_${side}.ma2`))
      if (!sideChart) continue
      const infos = [{ typeId: sideChart.typeId, simai: toSimai(sideChart.chart, maxBars), hasTouch: sideChart.hasTouch }]
      const maidata = buildMaidata(song, infos)
      await writeZip(streamingAssets, song, songDir, `chart_${side}.adx`, maidata, warnings)
    }
  } else {
    const chartInfos = rawCharts.map(r => ({ typeId: r.typeId, simai: toSimai(r.chart, maxBars), hasTouch: r.hasTouch }))
    const maidata = buildMaidata(song, chartInfos)
    await writeZip(streamingAssets, song, songDir, 'chart.adx', maidata, warnings)
  }

  if (song.files.movie) {
    const datPath = path.join(streamingAssets, song.files.movie)
    const pvPath = path.join(songDir, 'pv.mp4')
    try {
      await extractVideoToMp4(datPath, pvPath, videoEncoder)
    } catch (e) {
      warnings.push(`video extraction failed: ${e}`)
    }
  }

  return { isDx, folderName, warnings: warnings.length > 0 ? warnings : undefined }
}

async function writeZip(
  streamingAssets: string, song: SongEntry, songDir: string, adxName: string, maidata: string, warnings: string[],
): Promise<void> {
  const zipFiles: { name: string; data: Buffer }[] = [
    { name: 'maidata.txt', data: Buffer.from(maidata, 'utf-8') },
  ]

  if (song.files.awb) {
    const awbPath = path.join(streamingAssets, song.files.awb)
    try {
      const awbBuf = await readFile(awbPath)
      const wavBuf = decodeHcaToWav(awbBuf)
      const mp3Buf = encodeMp3(wavBuf)
      zipFiles.push({ name: 'track.mp3', data: mp3Buf })
    } catch (e) {
      warnings.push(`audio extraction failed: ${e}`)
    }
  }

  if (song.files.jacket) {
    const jacketPath = path.join(streamingAssets, song.files.jacket)
    try {
      const png = await extractJacketPng(jacketPath)
      if (png && png.length > 0) {
        zipFiles.push({ name: 'bg.png', data: png })
      }
    } catch {}
  }

  try {
    const zipBuf = await createZip(zipFiles)
    await writeFile(path.join(songDir, adxName), zipBuf)
  } catch (e) {
    warnings.push(`zip creation failed: ${e}`)
  }
}

function formatVersion(ver: number): string {
  return `${Math.floor(ver / 100)}.${String(ver % 100).padStart(2, '0')}`
}

function writeManifest(dir: string, name: string, levelIds: string[]): Promise<void> {
  return writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ name, levelIds }, null, 2), 'utf-8')
}

export async function exportAll(streamingAssets: string, outputDir: string, skipExisting = false): Promise<void> {
  const idx = await loadIndex(streamingAssets)
  await mkdir(outputDir, { recursive: true })

  const genreFolders = idx.byGenre.filter(g => g.songIds.length > 0)
  const videoEncoder = pickVideoEncoder()
  const totalSongs = genreFolders.reduce((s, g) => s + g.songIds.length, 0)
  const dxSet = new Set<number>()

  const bar = new cliProgress.SingleBar({
    format: '{bar} {value}/{total} ({percentage}%) | {song} | ETA: {eta_formatted}',
    barCompleteChar: '#',
    barIncompleteChar: '-',
    hideCursor: true,
  })
  bar.start(totalSongs, 0, { song: '' })
  let completed = 0

  for (const genre of genreFolders) {
    const genreDir = path.join(outputDir, genre.name)
    await mkdir(genreDir, { recursive: true })
    console.error(`[genre] ${genre.name} (${genre.songIds.length} songs)`)

    for (const songId of genre.songIds) {
      const song = idx.songs.find(s => s.id === songId)
      if (!song) continue

      if (skipExisting) {
        const safeName = sanitizeFileName(song.name)
        const sdDir = path.join(genreDir, `${song.id}_${safeName}`)
        const dxDir = path.join(genreDir, `${song.id}_${safeName}_DX`)
        const sdOk = await access(sdDir).then(() => true).catch(() => false)
        const dxOk = await access(dxDir).then(() => true).catch(() => false)
        if (sdOk || dxOk) {
          completed++
          bar.update(completed, { song: `${song.id}_${safeName}` })
          if (dxOk) dxSet.add(song.id)
          continue
        }
      }

      const result = await processSong(streamingAssets, song, genreDir, videoEncoder)

      completed++

      if ('error' in result) {
        bar.update(completed, { song: `[FAIL] ${song.id}_${sanitizeFileName(song.name)}: ${result.error}` })
        bar.stop()
        console.log(`  FAIL: ${song.id}_${sanitizeFileName(song.name)} — ${result.error}`)
        bar.start(totalSongs, completed, { song: '' })
      } else {
        if (result.isDx) dxSet.add(song.id)
        if (result.warnings) {
          bar.update(completed, { song: `${result.folderName} [warn]` })
        } else {
          bar.update(completed, { song: result.folderName })
        }
      }
    }
  }

  bar.stop()

  // --- collections ---
  const collectionsDir = path.join(outputDir, 'collections')
  await mkdir(collectionsDir, { recursive: true })

  const allLevelIds = (ids: number[]) => ids.map(String)

  // Genre collections (rename "maimai" → "Original")
  const genreNameAlias: Record<string, string> = { maimai: 'Original' }
  for (const genre of genreFolders) {
    const name = genreNameAlias[genre.name] ?? genre.name
    const groupDir = path.join(collectionsDir, name)
    await mkdir(groupDir, { recursive: true })
    await writeManifest(groupDir, name, allLevelIds(genre.songIds))
  }

  // 宴会場 (generate if missing)
  if (!genreFolders.some(g => g.name === '宴会場')) {
    const utageDir = path.join(collectionsDir, '宴会場')
    await mkdir(utageDir, { recursive: true })
    await writeManifest(utageDir, '宴会場', [])
  }

  // Game version collections
  const versionGroups = new Map<number, number[]>()
  for (const song of idx.songs) {
    if (song.version <= 0) continue
    let list = versionGroups.get(song.version)
    if (!list) { list = []; versionGroups.set(song.version, list) }
    list.push(song.id)
  }
  for (const [ver, songIds] of [...versionGroups.entries()].sort((a, b) => a[0] - b[0])) {
    const name = formatVersion(ver)
    const groupDir = path.join(collectionsDir, name)
    await mkdir(groupDir, { recursive: true })
    await writeManifest(groupDir, name, allLevelIds(songIds))
  }

  // Add version collections
  const addVersionSongs = new Map<string, number[]>()
  for (const song of idx.songs) {
    if (!song.addVersionName) continue
    let list = addVersionSongs.get(song.addVersionName)
    if (!list) { list = []; addVersionSongs.set(song.addVersionName, list) }
    list.push(song.id)
  }
  const seenVersion = new Set<string>()
  for (const vg of idx.byVersion) {
    const name = vg.genreName
    if (seenVersion.has(name)) continue
    seenVersion.add(name)
    const ids = addVersionSongs.get(name)
    if (!ids) continue
    const groupDir = path.join(collectionsDir, name)
    await mkdir(groupDir, { recursive: true })
    await writeManifest(groupDir, name, allLevelIds(ids))
  }

  // DX / SD
  const dxDir = path.join(collectionsDir, 'DX')
  await mkdir(dxDir, { recursive: true })
  await writeManifest(dxDir, 'DX', [...dxSet].map(String))

  const sdDir = path.join(collectionsDir, 'SD')
  await mkdir(sdDir, { recursive: true })
  await writeManifest(sdDir, 'SD', idx.songs.filter(s => !dxSet.has(s.id)).map(s => String(s.id)))

  console.error(`done: ${outputDir}`)
}
