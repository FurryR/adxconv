import { readFileSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { parseMa2 } from './ma2/parser.js'
import { toSimai } from './simai/serializer.js'
import { parseAfs2, decryptHca, decryptUsmFile } from './cri/index.js'
import { loadAll, buildIndex } from './indexer/index.js'
import { extractJacket } from './unbundle/index.js'
import { exportSingle, exportAll } from './export.js'

const require = createRequire(import.meta.url)
const { HCADecoder } = require('hca-decoder') as typeof import('hca-decoder')

const MAIMAI_HCA_KEY = 0x7F4551499DF55E68n

async function main() {
  const args = process.argv.slice(2)
  const command = args[0]

  if (!command || command === '--help') {
    console.error(`usage:
  adxconv <file.ma2>                        convert .ma2 to simai
  adxconv awb2hcas <file.awb>               extract HCA files from AWB
  adxconv awb2wav <file.awb>                extract HCA files from AWB and decode to WAV
  adxconv hca2wav <file.hca>                decrypt and decode HCA to WAV
  adxconv decrypt-usm <file.dat>            decrypt USM video
  adxconv extract <file.ab> [out.png]       extract jacket image from Unity asset bundle
  adxconv index <streamingassets> [out]     generate music index JSON
  adxconv export <streamingassets> <id> <out.adx> [--bga]
                                            export single song as .adx for testing
  adxconv exportAll <streamingassets> <outdir> [--skip-existing]
                                            batch export all songs to organized folders`)
    process.exit(1)
  }

  const decoder = new HCADecoder()

  if (command === 'awb2hcas') {
    const input = args[1]
    if (!input) { console.error('usage: adxconv awb2hcas <file.awb>'); process.exit(1) }
    const buf = await readFile(input)
    const result = parseAfs2(buf)
    if (!result) throw new Error('Not a valid AWB file')
    for (let i = 0; i < result.files.length; i++) {
      const hca = result.files[i]!
      decryptHca(hca, MAIMAI_HCA_KEY, result.info.key)
      const name = `${input}.${i + 1}.hca`
      await writeFile(name, Buffer.from(hca))
      console.error(`wrote ${name}`)
    }
    return
  }

  if (command === 'awb2wav') {
    const input = args[1]
    if (!input) { console.error('usage: adxconv awb2wav <file.awb>'); process.exit(1) }
    const buf = await readFile(input)
    const result = parseAfs2(buf)
    if (!result) throw new Error('Not a valid AWB file')
    const parsed = path.parse(input)
    for (let i = 0; i < result.files.length; i++) {
      const hca = result.files[i]!
      decryptHca(hca, MAIMAI_HCA_KEY, result.info.key)
      const wavName = `${parsed.name}.${i + 1}.wav`
      const wavPath = path.join(parsed.dir, wavName)
      decoder.decodeToWaveFileSync(Buffer.from(hca), wavPath)
      console.error(`wrote ${wavPath}`)
    }
    return
  }

  if (command === 'hca2wav') {
    const input = args[1]
    if (!input) { console.error('usage: adxconv hca2wav <file.hca>'); process.exit(1) }
    const buf = await readFile(input)
    const parsed = path.parse(input)
    const wavPath = path.join(parsed.dir, parsed.name + '.wav')
    decoder.decodeToWaveFileSync(buf, wavPath)
    console.error(`wrote ${wavPath}`)
    return
  }

  if (command === 'extract') {
    const input = args[1]
    if (!input) { console.error('usage: adxconv extract <file.ab> [output.png]'); process.exit(1) }
    const output = args[2] || 'output.png'
    const png = await extractJacket(input)
    await writeFile(output, png)
    console.error(`wrote ${output} (${png.length} bytes)`)
    return
  }

  if (command === 'index') {
    const input = args[1]
    if (!input) { console.error('usage: adxconv index <streamingassets_path> [output.json]'); process.exit(1) }
    const output = args[2] || 'music-index.json'
    console.error('loading music data...')
    const data = await loadAll(input)
    console.error(`loaded ${data.musics.size} songs, ${data.genres.size} genres, ${data.versions.size} versions`)
    const index = await buildIndex(data)
    const json = JSON.stringify(index, null, 2)
    await writeFile(output, json)
    console.error(`wrote ${output} (${index.songCount} songs, roots: ${index.roots.join(', ')})`)
    return
  }

  if (command === 'export') {
    const streamingAssets = args[1]!
    const idStr = args[2]
    const outputFile = args[3]
    const bga = args.includes('--bga')
    if (!streamingAssets || !idStr || !outputFile) {
      console.error('usage: adxconv export <streamingassets> <id> <out.adx> [--bga]')
      process.exit(1)
    }
    const id = parseInt(idStr, 10)
    if (isNaN(id)) { console.error('invalid song id'); process.exit(1) }
    const buf = await exportSingle(streamingAssets, id, { bga })
    await writeFile(outputFile, buf)
    console.error(`wrote ${outputFile} (${buf.length} bytes)`)
    return
  }

  if (command === 'exportAll') {
    const streamingAssets = args[1]
    const outputDir = args[2]
    const skipExisting = args.includes('--skip-existing')
    if (!streamingAssets || !outputDir) {
      console.error('usage: adxconv exportAll <streamingassets> <outdir> [--skip-existing]')
      process.exit(1)
    }
    await exportAll(streamingAssets, outputDir, skipExisting)
    return
  }

  const text = readFileSync(command, 'utf-8')
  const chart = parseMa2(text)
  const simai = toSimai(chart)
  process.stdout.write(simai)
}

main().catch(e => { console.error(e); process.exit(1) })
