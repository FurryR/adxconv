export interface StringID {
  id: number
  str: string
}

export interface MusicData {
  id: number
  name: string
  sortName: string
  artistName: string
  genreName: StringID
  bpm: number
  version: number
  addVersion: StringID
  priority: number
  notes: NotesData[]
  disable: boolean
  cueId: number
  movieId: number
}

export interface NotesData {
  path: string
  level: number
  levelDecimal: number
  musicLevelID: number
  maxNotes: number
  isEnable: boolean
  notesDesigner: string
  notesType: number
}

export interface MusicGenre {
  id: number
  name: string
  genreName: string
  genreNameTwoLine: string
  color: { r: number; g: number; b: number }
  fileName: string
  priority: number
  disable: boolean
}

export interface MusicVersion {
  id: number
  name: string
  genreName: string
  genreNameTwoLine: string
  version: number
  color: { r: number; g: number; b: number }
  fileName: string
  priority: number
  disable: boolean
}

export interface MusicDifficulty {
  id: number
  name: string
  genreName: string
  genreNameTwoLine: string
  color: { r: number; g: number; b: number }
  subColor: { r: number; g: number; b: number }
  priority: number
  disable: boolean
}

export interface MusicLevel {
  id: number
  name: string
  genreName: string
  genreNameTwoLine: string
  value: number
  levelNum: string
  color: { r: number; g: number; b: number }
  fileName: string
  priority: number
  disable: boolean
}

export interface MusicNameSort {
  id: number
  name: string
  genreName: string
  genreNameTwoLine: string
  startChara: string
  endChara: string
  color: { r: number; g: number; b: number }
  fileName: string
  priority: number
  disable: boolean
}

export interface MusicGroup {
  id: number
  name: string
  musicIds: number[]
}

export interface SongEntry {
  id: number
  name: string
  sortName: string
  artistName: string
  genreId: number
  genreName: string
  bpm: number
  version: number
  addVersionId: number
  addVersionName: string
  priority: number
  difficulties: SongDifficulty[]
  /** Asset file paths, prefixed with the Axxx root (e.g. "A000/music/...") */
  files: SongFiles
}

export interface SongFiles {
  /** Chart .ma2 files: "{root}/music/music{id}/{file}" */
  charts: string[]
  /** Audio cue: "{root}/SoundData/music{cueId}.acb" */
  acb?: string
  /** Audio wave: "{root}/SoundData/music{cueId}.awb" */
  awb?: string
  /** Movie: "{root}/MovieData/{movieId}.dat" */
  movie?: string
  /** Jacket (Unity asset bundle): "{root}/AssetBundleImages/jacket/ui_jacket_{jacketId}.ab" */
  jacket?: string
  /** Small jacket: "{root}/AssetBundleImages/jacket_s/ui_jacket_{jacketId}_s.ab" */
  jacketSmall?: string
}

export interface SongDifficulty {
  type: string
  typeId: number
  level: number
  levelDecimal: number
  levelValue: number
  levelNum: string
  musicLevelId: number
  maxNotes: number
  notesDesigner: string
}

export interface GenreGroup {
  id: number
  name: string
  genreName: string
  genreNameTwoLine: string
  color: { r: number; g: number; b: number }
  songIds: number[]
}

export interface VersionGroup {
  id: number
  name: string
  version: number
  genreName: string
  color: { r: number; g: number; b: number }
  songIds: number[]
}

export interface DifficultyGroup {
  id: number
  name: string
  genreName: string
  color: { r: number; g: number; b: number }
  subColor: { r: number; g: number; b: number }
  songs: { songId: number; levelNum: string }[]
}

export interface LevelGroup {
  id: number
  value: number
  levelNum: string
  genreName: string
  color: { r: number; g: number; b: number }
  songIds: number[]
}

export interface NameSortGroup {
  id: number
  name: string
  genreName: string
  startChara: string
  endChara: string
  color: { r: number; g: number; b: number }
  songIds: number[]
}

export interface MusicIndex {
  generatedAt: string
  songCount: number
  /** Root paths scanned (e.g. A000, A005) */
  roots: string[]
  songs: SongEntry[]
  byGenre: GenreGroup[]
  byVersion: VersionGroup[]
  byDifficulty: DifficultyGroup[]
  byLevel: LevelGroup[]
  byNameSort: NameSortGroup[]
}
