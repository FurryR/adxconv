import { readdir, access } from 'node:fs/promises'
import path from 'node:path'
import type {
  SongEntry, SongDifficulty,
  GenreGroup, VersionGroup, DifficultyGroup, LevelGroup,
  NameSortGroup, MusicIndex,
} from './types.js'
import type { LoadedData } from './loader.js'

const DIFFICULTY_NAMES = ['Basic', 'Advanced', 'Expert', 'Master', 'Re:Master']

interface FileIndex {
  /** cueId → root (e.g. "A000") that has the acb/awb pair */
  audioRoots: Map<number, string>
  /** movieId → root */
  movieRoots: Map<number, string>
  /** musicId → root that has the music/ dir */
  musicRoots: Map<number, string>
  /** jacketId → root that has the jacket .ab file */
  jacketRoots: Map<number, string>
}

async function scanFiles(basePath: string, roots: string[], musicIds: Set<number>): Promise<FileIndex> {
  const audioRoots = new Map<number, string>()
  const movieRoots = new Map<number, string>()
  const musicRoots = new Map<number, string>()
  const jacketRoots = new Map<number, string>()

  for (const root of roots) {
    const soundDir = path.join(basePath, root, 'SoundData')
    try {
      const entries = await readdir(soundDir, { withFileTypes: true })
      for (const e of entries) {
        if (!e.isFile()) continue
        const m = e.name.match(/^music(\d+)\.awb$/)
        if (m) audioRoots.set(parseInt(m[1]!, 10), root)
      }
    } catch { /* no SoundData */ }

    const movieDir = path.join(basePath, root, 'MovieData')
    try {
      const entries = await readdir(movieDir, { withFileTypes: true })
      for (const e of entries) {
        if (!e.isFile()) continue
        const m = e.name.match(/^(\d+)\.dat$/)
        if (m) movieRoots.set(parseInt(m[1]!, 10), root)
      }
    } catch { /* no MovieData */ }

    const musicDir = path.join(basePath, root, 'music')
    try {
      const entries = await readdir(musicDir, { withFileTypes: true })
      for (const e of entries) {
        if (!e.isDirectory() || !e.name.startsWith('music')) continue
        const id = parseInt(e.name.slice(5), 10)
        if (musicIds.has(id)) musicRoots.set(id, root)
      }
    } catch { /* no music */ }

    const jacketDir = path.join(basePath, root, 'AssetBundleImages', 'jacket')
    try {
      const entries = await readdir(jacketDir, { withFileTypes: true })
      for (const e of entries) {
        if (!e.isFile()) continue
        const m = e.name.match(/^ui_jacket_(\d+)\.ab$/)
        if (m) jacketRoots.set(parseInt(m[1]!, 10), root)
      }
    } catch { /* no jacket dir */ }
  }

  return { audioRoots, movieRoots, musicRoots, jacketRoots }
}

function jacketId(musicId: number): number {
  return musicId >= 10000 ? musicId % 10000 : musicId
}

export async function buildIndex(data: LoadedData): Promise<MusicIndex> {
  const { musics, genres, versions, difficulties, levels, nameSorts, sortPriority, roots, basePath } = data

  // Apply sort priority
  for (const [id, pri] of sortPriority) {
    const music = musics.get(id)
    if (music) music.priority = pri
  }

  const sortedSongs = [...musics.values()]
    .filter((m) => !m.disable)
    .sort((a, b) => a.priority - b.priority)

  const allMusicIds = new Set(sortedSongs.map((m) => m.id))
  const fileIndex = await scanFiles(basePath, roots, allMusicIds)

  const pad6 = (id: number) => String(id).padStart(6, '0')

  // Pre-scan actual .ma2 files per music directory (for Utage _L/_R detection)
  const musicMa2Files = new Map<number, Set<string>>()
  for (const [id, root] of fileIndex.musicRoots) {
    const dir = path.join(basePath, root, 'music', `music${pad6(id)}`)
    try {
      const files = await readdir(dir)
      const set = new Set(files.filter(f => f.endsWith('.ma2')))
      if (set.size > 0) musicMa2Files.set(id, set)
    } catch {}
  }

  const songs: SongEntry[] = []
  for (const m of sortedSongs) {
    const songDiffs: SongDifficulty[] = []
    const chartFiles: string[] = []
    for (let i = 0; i < m.notes.length && i < DIFFICULTY_NAMES.length; i++) {
      const n = m.notes[i]!
      if (!n.isEnable) continue
      const diff = difficulties.get(i)
      const level = levels.get(n.musicLevelID)
      songDiffs.push({
        type: diff?.genreName ?? DIFFICULTY_NAMES[i]!,
        typeId: i,
        level: n.level,
        levelDecimal: n.levelDecimal,
        levelValue: level?.value ?? 0,
        levelNum: level?.levelNum ?? '',
        musicLevelId: n.musicLevelID,
        maxNotes: n.maxNotes,
        notesDesigner: n.notesDesigner,
      })
      const musicRoot = fileIndex.musicRoots.get(m.id) ?? roots[0] ?? 'A000'
      const chartRel = `${musicRoot}/music/music${pad6(m.id)}/${n.path}`
      const ma2Files = musicMa2Files.get(m.id)
      if (ma2Files?.has(n.path)) {
        chartFiles.push(chartRel)
      } else {
        // Utage co-op charts may use _L.ma2 / _R.ma2
        const lPath = n.path.replace(/\.ma2$/, '_L.ma2')
        const rPath = n.path.replace(/\.ma2$/, '_R.ma2')
        const hasL = ma2Files?.has(lPath)
        const hasR = ma2Files?.has(rPath)
        if (hasL) chartFiles.push(chartRel.replace(/\.ma2$/, '_L.ma2'))
        if (hasR) chartFiles.push(chartRel.replace(/\.ma2$/, '_R.ma2'))
        if (!hasL && !hasR) chartFiles.push(chartRel)
      }
    }

    const files: SongEntry['files'] = { charts: chartFiles }
    const audioRoot = m.cueId >= 0 ? fileIndex.audioRoots.get(m.cueId) : undefined
    if (audioRoot) {
      files.acb = `${audioRoot}/SoundData/music${pad6(m.cueId)}.acb`
      files.awb = `${audioRoot}/SoundData/music${pad6(m.cueId)}.awb`
    }
    const movieRoot = m.movieId >= 0 ? fileIndex.movieRoots.get(m.movieId) : undefined
    if (movieRoot) {
      files.movie = `${movieRoot}/MovieData/${pad6(m.movieId)}.dat`
    }
    const jid = jacketId(m.id)
    const jacketRoot = fileIndex.jacketRoots.get(jid)
    if (jacketRoot) {
      files.jacket = `${jacketRoot}/AssetBundleImages/jacket/ui_jacket_${pad6(jid)}.ab`
      files.jacketSmall = `${jacketRoot}/AssetBundleImages/jacket_s/ui_jacket_${pad6(jid)}_s.ab`
    }

    songs.push({
      id: m.id,
      name: m.name,
      sortName: m.sortName,
      artistName: m.artistName,
      genreId: m.genreName.id,
      genreName: m.genreName.str,
      bpm: m.bpm,
      version: m.version,
      addVersionId: m.addVersion.id,
      addVersionName: m.addVersion.str,
      priority: m.priority,
      difficulties: songDiffs,
      files,
    })
  }

  const byGenre = buildGenreGroups(songs, genres)
  const byVersion = buildVersionGroups(songs, versions)
  const byDifficulty = buildDifficultyGroups(songs, difficulties)
  const byLevel = buildLevelGroups(songs, levels)
  const byNameSort = buildNameSortGroups(songs, nameSorts)

  return {
    generatedAt: new Date().toISOString(),
    songCount: songs.length,
    roots,
    songs,
    byGenre,
    byVersion,
    byDifficulty,
    byLevel,
    byNameSort,
  }
}

function buildGenreGroups(
  songs: SongEntry[], genres: Map<number, MusicGenre>,
): GenreGroup[] {
  const groups = new Map<number, GenreGroup>()
  for (const genre of genres.values()) {
    if (genre.disable) continue
    groups.set(genre.id, {
      id: genre.id,
      name: genre.name,
      genreName: genre.genreName,
      genreNameTwoLine: genre.genreNameTwoLine,
      color: genre.color,
      songIds: [],
    })
  }

  for (const song of songs) {
    if (song.genreId < 0) continue
    let group = groups.get(song.genreId)
    if (!group) {
      group = {
        id: song.genreId,
        name: '',
        genreName: song.genreName,
        genreNameTwoLine: song.genreName,
        color: { r: 128, g: 128, b: 128 },
        songIds: [],
      }
      groups.set(song.genreId, group)
    }
    group.songIds.push(song.id)
  }

  return [...groups.values()].sort((a, b) => a.id - b.id)
}

function buildVersionGroups(
  songs: SongEntry[], versions: Map<number, MusicVersion>,
): VersionGroup[] {
  const groups = new Map<number, VersionGroup>()
  for (const ver of versions.values()) {
    if (ver.disable) continue
    groups.set(ver.id, {
      id: ver.id,
      name: ver.name,
      version: ver.version,
      genreName: ver.genreName,
      color: ver.color,
      songIds: [],
    })
  }

  for (const song of songs) {
    if (song.addVersionId < 0) continue
    let group = groups.get(song.addVersionId)
    if (!group) {
      group = {
        id: song.addVersionId,
        name: '',
        version: 0,
        genreName: song.addVersionName,
        color: { r: 128, g: 128, b: 128 },
        songIds: [],
      }
      groups.set(song.addVersionId, group)
    }
    group.songIds.push(song.id)
  }

  return [...groups.values()].sort((a, b) => a.version - b.version)
}

function buildDifficultyGroups(
  songs: SongEntry[], difficulties: Map<number, MusicDifficulty>,
): DifficultyGroup[] {
  const groups: DifficultyGroup[] = []
  for (let i = 0; i < DIFFICULTY_NAMES.length; i++) {
    const diff = difficulties.get(i)
    const name = diff?.genreName ?? DIFFICULTY_NAMES[i]!
    groups.push({
      id: i,
      name,
      genreName: name,
      color: diff?.color ?? { r: 128, g: 128, b: 128 },
      subColor: diff?.subColor ?? { r: 128, g: 128, b: 128 },
      songs: [],
    })
  }

  for (const song of songs) {
    for (const d of song.difficulties) {
      const groupIdx = d.typeId
      if (groupIdx >= 0 && groupIdx < groups.length) {
        groups[groupIdx]!.songs.push({ songId: song.id, levelNum: d.levelNum })
      }
    }
  }

  return groups
}

function buildLevelGroups(
  songs: SongEntry[], levels: Map<number, MusicLevel>,
): LevelGroup[] {
  const groups = new Map<number, LevelGroup>()
  for (const level of levels.values()) {
    if (level.disable) continue
    groups.set(level.id, {
      id: level.id,
      value: level.value,
      levelNum: level.levelNum,
      genreName: level.genreName,
      color: level.color,
      songIds: [],
    })
  }

  for (const song of songs) {
    const seen = new Set<number>()
    for (const d of song.difficulties) {
      if (seen.has(d.musicLevelId)) continue
      seen.add(d.musicLevelId)
      let group = groups.get(d.musicLevelId)
      if (!group) {
        group = {
          id: d.musicLevelId,
          value: d.levelValue,
          levelNum: d.levelNum,
          genreName: `Lv.${d.levelNum}`,
          color: { r: 128, g: 128, b: 128 },
          songIds: [],
        }
        groups.set(d.musicLevelId, group)
      }
      if (!group.songIds.includes(song.id)) {
        group.songIds.push(song.id)
      }
    }
  }

  return [...groups.values()].sort((a, b) => a.value - b.value)
}

function buildNameSortGroups(
  songs: SongEntry[], nameSorts: Map<number, MusicNameSort>,
): NameSortGroup[] {
  const sortedDefs = [...nameSorts.values()]
    .filter((ns) => !ns.disable)
    .sort((a, b) => a.priority - b.priority)

  const ranges: { start: number; end: number; group: NameSortGroup }[] = []
  for (const ns of sortedDefs) {
    const start = ns.startChara.codePointAt(0) ?? 0
    const end = ns.endChara.codePointAt(0) ?? 0x10FFFF
    ranges.push({
      start,
      end,
      group: {
        id: ns.id,
        name: ns.name,
        genreName: ns.genreName,
        startChara: ns.startChara,
        endChara: ns.endChara,
        color: ns.color,
        songIds: [],
      },
    })
  }

  for (const song of songs) {
    const firstChar = (song.sortName || song.name).charAt(0).toUpperCase()
    const code = firstChar.codePointAt(0) ?? 0
    let assigned = false
    for (const r of ranges) {
      if (code >= r.start && code <= r.end) {
        r.group.songIds.push(song.id)
        assigned = true
        break
      }
    }
    if (!assigned && ranges.length > 0) {
      ranges[ranges.length - 1]!.group.songIds.push(song.id)
    }
  }

  return ranges.map((r) => r.group)
}
