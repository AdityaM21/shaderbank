import {
  BasicPitch,
  addPitchBendsToNoteEvents,
  noteFramesToTime,
  type NoteEventTime,
} from '@spotify/basic-pitch'
import { outputToNotesPoly } from './notes'

/** Raw model activations. Computed once per file; note extraction is derived from these. */
export interface Activations {
  frames: number[][]
  onsets: number[][]
  contours: number[][]
}

export interface NoteParams {
  onsetThreshold: number // 0..1, higher = fewer notes
  frameThreshold: number // 0..1, higher = shorter/fewer sustained notes
  minNoteLengthFrames: number // model frames (~11.6 ms each)
  inferOnsets: boolean
  melodiaTrick: boolean
  minMidi: number
  maxMidi: number
}

export const DEFAULT_NOTE_PARAMS: NoteParams = {
  onsetThreshold: 0.5,
  frameThreshold: 0.3,
  minNoteLengthFrames: 11,
  inferOnsets: true,
  melodiaTrick: true,
  minMidi: 21,
  maxMidi: 108,
}

let model: BasicPitch | null = null
function getModel() {
  if (!model) model = new BasicPitch(`${import.meta.env.BASE_URL}tunersheets/model/model.json`)
  return model
}

export async function runModel(samples: Float32Array, onProgress: (p: number) => void): Promise<Activations> {
  const frames: number[][] = []
  const onsets: number[][] = []
  const contours: number[][] = []
  await getModel().evaluateModel(
    samples,
    (f, o, c) => {
      frames.push(...f)
      onsets.push(...o)
      contours.push(...c)
    },
    onProgress,
  )
  return { frames, onsets, contours }
}

export interface PrecomputedTrack {
  name: string
  duration: number
  act: Activations
}

/** Load activations written by scripts/precompute-track.mjs — no audio decoding or model run. */
export async function loadPrecomputed(id: string): Promise<PrecomputedTrack> {
  const base = `${import.meta.env.BASE_URL}tunersheets/tracks/${id}`
  const [meta, bin] = await Promise.all([
    fetch(`${base}.json`).then((r) => { if (!r.ok) throw new Error(`missing ${id}.json`); return r.json() }),
    fetch(`${base}.bin`).then((r) => { if (!r.ok) throw new Error(`missing ${id}.bin`); return r.arrayBuffer() }),
  ])
  const bytes = new Uint8Array(bin)
  const n: number = meta.frames
  const dims: number[] = meta.dims
  let i = 0
  const take = (d: number) => {
    const rows: number[][] = new Array(n)
    for (let r = 0; r < n; r++) {
      const row = new Array<number>(d)
      for (let c = 0; c < d; c++) row[c] = bytes[i++] / 255
      rows[r] = row
    }
    return rows
  }
  const frames = take(dims[0])
  const onsets = take(dims[1])
  const contours = take(dims[2])
  return { name: meta.name, duration: meta.duration, act: { frames, onsets, contours } }
}

const midiToHz =(m: number) => 440 * Math.pow(2, (m - 69) / 12)

/** Cheap: turns activations into timed note events. Safe to call on every slider change. */
export function extractNotes(act: Activations, p: NoteParams): NoteEventTime[] {
  const events = outputToNotesPoly(
    act.frames,
    act.onsets,
    p.onsetThreshold,
    p.frameThreshold,
    p.minNoteLengthFrames,
    p.inferOnsets,
    midiToHz(p.maxMidi),
    midiToHz(p.minMidi),
    p.melodiaTrick,
  )
  return noteFramesToTime(addPitchBendsToNoteEvents(act.contours, events))
}

/** Rough tempo guess from the median inter-onset interval. Returns BPM in 60..200. */
export function estimateTempo(notes: NoteEventTime[]): number {
  const onsets = Array.from(new Set(notes.map((n) => Math.round(n.startTimeSeconds * 100) / 100))).sort((a, b) => a - b)
  const gaps = onsets.slice(1).map((t, i) => t - onsets[i]).filter((g) => g > 0.08 && g < 2)
  if (gaps.length < 4) return 100
  gaps.sort((a, b) => a - b)
  let bpm = 60 / gaps[Math.floor(gaps.length / 2)]
  while (bpm < 60) bpm *= 2
  while (bpm > 200) bpm /= 2
  return Math.round(bpm)
}
