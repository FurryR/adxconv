import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { parseXML, str, int, arr, bool } from './xml.js'
import type {
  MusicData, MusicGenre, MusicVersion, MusicDifficulty,
  MusicLevel, MusicNameSort, NotesData,
} from './types.js'

export interface LoadedData {
  musics: Map<number, MusicData>
  genres: Map<number, MusicGenre>
  versions: Map<number, MusicVersion>
  difficulties: Map<number, MusicDifficulty>
  levels: Map<number, MusicLevel>
  nameSorts: Map<number, MusicNameSort>
  sortPriority: Map<number, number>
  /** Asset root directories sorted by version (e.g. ['A000', 'A005']) */
  roots: string[]
  /** Absolute base path */
  basePath: string
}

async function scanAxxxDirs(assetsPath: string): Promise<string[]> {
  const dirs: string[] = []
  try {
    const entries = await readdir(assetsPath, { withFileTypes: true })
    for (const e of entries) {
      if (e.isDirectory() && /^A\d{3}$/.test(e.name)) {
        dirs.push(e.name)
      }
    }
  } catch { /* not found */ }
  dirs.sort()
  return dirs
}

export async function loadAll(assetsPath: string): Promise<LoadedData> {
  const roots = await scanAxxxDirs(assetsPath)

  const [musics, genres, versions, difficulties, levels, nameSorts, sortPriority] = await Promise.all([
    loadMergedMusics(assetsPath, roots),
    loadMergedData<MusicGenre>(assetsPath, roots, 'musicGenre', 'MusicGenre.xml', parseMusicGenre),
    loadMergedData<MusicVersion>(assetsPath, roots, 'musicVersion', 'MusicVersion.xml', parseMusicVersion),
    loadMergedData<MusicDifficulty>(assetsPath, roots, 'musicDifficulty', 'MusicDifficulty.xml', parseMusicDifficulty),
    loadMergedData<MusicLevel>(assetsPath, roots, 'musicLevel', 'MusicLevel.xml', parseMusicLevel),
    loadMergedData<MusicNameSort>(assetsPath, roots, 'musicNameSort', 'MusicNameSort.xml', parseMusicNameSort),
    loadMergedSortPriority(assetsPath, roots),
  ])

  return { musics, genres, versions, difficulties, levels, nameSorts, sortPriority, roots, basePath: assetsPath }
}

async function loadMergedMusics(assetsPath: string, roots: string[]): Promise<Map<number, MusicData>> {
  const map = new Map<number, MusicData>()
  for (const root of roots) {
    const musicDir = path.join(assetsPath, root, 'music')
    const dirs = await readdirSafe(musicDir)
    for (const entry of dirs) {
      if (!entry.isDirectory() || !entry.name.startsWith('music')) continue
      const musicId = parseInt(entry.name.slice(5), 10)
      if (isNaN(musicId)) continue
      const xmlPath = path.join(musicDir, entry.name, 'Music.xml')
      try {
        const xml = await readFile(xmlPath, 'utf-8')
        const music = parseMusicData(xml, musicId)
        if (music && !music.disable) map.set(musicId, music)
      } catch { /* no Music.xml in this root */ }
    }
  }
  return map
}

async function loadMergedData<T>(
  assetsPath: string, roots: string[], subdir: string, xmlName: string,
  parser: (xml: string) => T | null,
): Promise<Map<number, T>> {
  const map = new Map<number, T>()
  for (const root of roots) {
    const dir = path.join(assetsPath, root, subdir)
    const dirs = await readdirSafe(dir)
    for (const entry of dirs) {
      if (!entry.isDirectory()) continue
      const xmlPath = path.join(dir, entry.name, xmlName)
      try {
        const xml = await readFile(xmlPath, 'utf-8')
        const data = parser(xml)
        if (data) {
          const id = (data as any)?.id
          if (id != null && id >= 0) map.set(id, data as T)
        }
      } catch { /* skip */ }
    }
  }
  return map
}

async function loadMergedSortPriority(assetsPath: string, roots: string[]): Promise<Map<number, number>> {
  const map = new Map<number, number>()
  for (const root of roots) {
    const xmlPath = path.join(assetsPath, root, 'music', 'MusicSort.xml')
    try {
      const xml = await readFile(xmlPath, 'utf-8')
      const sortData = parseXML<{ SortList?: { StringID?: { id: string; str: string }[] } }>(xml)
      const list = sortData?.SortList?.StringID
      if (list) {
        list.forEach((item, idx) => {
          const id = parseInt(item.id, 10)
          if (!isNaN(id)) map.set(id, idx)
        })
      }
    } catch { /* no sort file in this root */ }
  }
  return map
}

async function readdirSafe(dir: string): Promise<import('node:fs').Dirent[]> {
  try { return await readdir(dir, { withFileTypes: true }) }
  catch { return [] }
}

function parseMusicData(xml: string, musicId: number): MusicData | null {
  const md = parseXML<{
    name?: { id?: string; str?: string }
    sortName?: string
    artistName?: { id?: string; str?: string }
    genreName?: { id?: string; str?: string }
    bpm?: string
    version?: string
    AddVersion?: { id?: string; str?: string }
    cueName?: { id?: string; str?: string }
    movieName?: { id?: string; str?: string }
    disable?: string
    notesData?: { Notes?: any }
  }>(xml)
  if (!md) return null

  const notes: NotesData[] = []
  const notesArr = arr(md as any, 'notesData', 'Notes')
  for (const n of notesArr) {
    notes.push({
      path: str(n, 'file', 'path'),
      level: int(n, 0, 'level'),
      levelDecimal: int(n, 0, 'levelDecimal'),
      musicLevelID: int(n, 0, 'musicLevelID'),
      maxNotes: int(n, 0, 'maxNotes'),
      isEnable: bool(n, 'isEnable'),
      notesDesigner: str(n, 'notesDesigner', 'str'),
      notesType: int(n, 0, 'notesType'),
    })
  }

  return {
    id: musicId,
    name: str(md as any, 'name', 'str'),
    sortName: str(md as any, 'sortName'),
    artistName: str(md as any, 'artistName', 'str'),
    genreName: {
      id: int(md as any, -1, 'genreName', 'id'),
      str: str(md as any, 'genreName', 'str'),
    },
    bpm: int(md as any, 0, 'bpm'),
    version: int(md as any, 0, 'version'),
    addVersion: {
      id: int(md as any, -1, 'AddVersion', 'id'),
      str: str(md as any, 'AddVersion', 'str'),
    },
    cueId: int(md as any, -1, 'cueName', 'id'),
    movieId: int(md as any, -1, 'movieName', 'id'),
    priority: 0,
    notes,
    disable: bool(md as any, 'disable'),
  }
}

function parseColor(obj: any): { r: number; g: number; b: number } {
  if (!obj) return { r: 0, g: 0, b: 0 }
  return {
    r: int(obj, 0, 'R'),
    g: int(obj, 0, 'G'),
    b: int(obj, 0, 'B'),
  }
}

function parseMusicGenre(xml: string): MusicGenre | null {
  const d = parseXML<{
    name?: { id?: string; str?: string }
    genreName?: string; genreNameTwoLine?: string
    Color?: any; FileName?: string; priority?: string; disable?: string
  }>(xml)
  if (!d) return null
  return {
    id: int(d as any, -1, 'name', 'id'),
    name: str(d as any, 'name', 'str'),
    genreName: str(d as any, 'genreName'),
    genreNameTwoLine: str(d as any, 'genreNameTwoLine'),
    color: parseColor(d.Color),
    fileName: str(d as any, 'FileName'),
    priority: int(d as any, 0, 'priority'),
    disable: bool(d as any, 'disable'),
  }
}

function parseMusicVersion(xml: string): MusicVersion | null {
  const d = parseXML<{
    name?: { id?: string; str?: string }
    genreName?: string; genreNameTwoLine?: string; version?: string
    Color?: any; FileName?: string; priority?: string; disable?: string
  }>(xml)
  if (!d) return null
  return {
    id: int(d as any, -1, 'name', 'id'),
    name: str(d as any, 'name', 'str'),
    genreName: str(d as any, 'genreName'),
    genreNameTwoLine: str(d as any, 'genreNameTwoLine'),
    version: int(d as any, 0, 'version'),
    color: parseColor(d.Color),
    fileName: str(d as any, 'FileName'),
    priority: int(d as any, 0, 'priority'),
    disable: bool(d as any, 'disable'),
  }
}

function parseMusicDifficulty(xml: string): MusicDifficulty | null {
  const d = parseXML<{
    name?: { id?: string; str?: string }
    genreName?: string; genreNameTwoLine?: string
    Color?: any; SubColor?: any; priority?: string; disable?: string
  }>(xml)
  if (!d) return null
  return {
    id: int(d as any, -1, 'name', 'id'),
    name: str(d as any, 'name', 'str'),
    genreName: str(d as any, 'genreName'),
    genreNameTwoLine: str(d as any, 'genreNameTwoLine'),
    color: parseColor(d.Color),
    subColor: parseColor(d.SubColor),
    priority: int(d as any, 0, 'priority'),
    disable: bool(d as any, 'disable'),
  }
}

function parseMusicLevel(xml: string): MusicLevel | null {
  const d = parseXML<{
    name?: { id?: string; str?: string }
    genreName?: string; genreNameTwoLine?: string
    value?: string; levelNum?: string
    Color?: any; FileName?: string; priority?: string; disable?: string
  }>(xml)
  if (!d) return null
  return {
    id: int(d as any, -1, 'name', 'id'),
    name: str(d as any, 'name', 'str'),
    genreName: str(d as any, 'genreName'),
    genreNameTwoLine: str(d as any, 'genreNameTwoLine'),
    value: int(d as any, 0, 'value'),
    levelNum: str(d as any, 'levelNum'),
    color: parseColor(d.Color),
    fileName: str(d as any, 'FileName'),
    priority: int(d as any, 0, 'priority'),
    disable: bool(d as any, 'disable'),
  }
}

function parseMusicNameSort(xml: string): MusicNameSort | null {
  const d = parseXML<{
    name?: { id?: string; str?: string }
    genreName?: string; genreNameTwoLine?: string
    startChara?: string; endChara?: string
    Color?: any; FileName?: string; priority?: string; disable?: string
  }>(xml)
  if (!d) return null
  return {
    id: int(d as any, -1, 'name', 'id'),
    name: str(d as any, 'name', 'str'),
    genreName: str(d as any, 'genreName'),
    genreNameTwoLine: str(d as any, 'genreNameTwoLine'),
    startChara: str(d as any, 'startChara'),
    endChara: str(d as any, 'endChara'),
    color: parseColor(d.Color),
    fileName: str(d as any, 'FileName'),
    priority: int(d as any, 0, 'priority'),
    disable: bool(d as any, 'disable'),
  }
}

/** Resolve the first existing file across Axxx roots (highest version wins). */
export async function resolveFile(
  basePath: string, roots: string[], relativePath: string,
): Promise<string | undefined> {
  for (let i = roots.length - 1; i >= 0; i--) {
    const p = path.join(basePath, roots[i]!, relativePath)
    try {
      await readFile(p)
      return p
    } catch { /* try next root */ }
  }
  return undefined
}
