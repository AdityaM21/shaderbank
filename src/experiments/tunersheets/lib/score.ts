import type { NoteEventTime } from '@spotify/basic-pitch'

export interface ScoreParams {
  bpm: number
  grid: 4 | 8 | 16 // smallest note value
  beatsPerMeasure: number
  splitMidi: number // notes below go to bass staff
  maxChord: number
  startSec: number
  endSec: number
}

export const DEFAULT_SCORE_PARAMS: ScoreParams = {
  bpm: 100,
  grid: 8,
  beatsPerMeasure: 4,
  splitMidi: 60,
  maxChord: 4,
  startSec: 0,
  endSec: 30,
}

/** One rhythmic event in a voice: a chord (midis) or a rest (empty), lasting `ticks` grid units. */
export interface ScoreEvent {
  ticks: number
  midis: number[]
}

export interface Measure {
  treble: ScoreEvent[]
  bass: ScoreEvent[]
}

export interface Score {
  measures: Measure[]
  ticksPerBeat: number
  ticksPerMeasure: number
  noteCount: number
}

export function buildScore(notes: NoteEventTime[], p: ScoreParams): Score {
  const ticksPerBeat = p.grid / 4
  const ticksPerMeasure = ticksPerBeat * p.beatsPerMeasure
  const secPerTick = 60 / p.bpm / ticksPerBeat

  const inRange = notes.filter((n) => n.startTimeSeconds >= p.startSec && n.startTimeSeconds < p.endSec)
  const q: QNote[] = inRange.map((n) => ({
    midi: n.pitchMidi,
    amp: n.amplitude,
    start: Math.round((n.startTimeSeconds - p.startSec) / secPerTick),
    dur: Math.max(1, Math.round(n.durationSeconds / secPerTick)),
  }))
  const totalTicks = q.length ? Math.max(...q.map((n) => n.start + n.dur)) : 0
  const measureCount = Math.max(1, Math.ceil(totalTicks / ticksPerMeasure))

  const treble = q.filter((n) => n.midi >= p.splitMidi)
  const bass = q.filter((n) => n.midi < p.splitMidi)

  const measures: Measure[] = []
  for (let m = 0; m < measureCount; m++) {
    const m0 = m * ticksPerMeasure
    measures.push({
      treble: buildVoice(treble, m0, ticksPerMeasure, p.maxChord),
      bass: buildVoice(bass, m0, ticksPerMeasure, p.maxChord),
    })
  }
  return { measures, ticksPerBeat, ticksPerMeasure, noteCount: q.length }
}

interface QNote { midi: number; amp: number; start: number; dur: number }

/** Chords at each onset, held until the next onset, the note end, or the bar line. */
function buildVoice(notes: QNote[], m0: number, len: number, maxChord: number): ScoreEvent[] {
  const m1 = m0 + len
  const byOnset = new Map<number, QNote[]>()
  for (const n of notes) {
    if (n.start >= m1 || n.start + n.dur <= m0) continue
    const at = Math.max(n.start, m0) // notes carried over from the previous bar restart here
    byOnset.set(at, [...(byOnset.get(at) ?? []), n])
  }
  const onsets = Array.from(byOnset.keys()).sort((a, b) => a - b)
  const events: ScoreEvent[] = []
  let cursor = m0
  for (let i = 0; i < onsets.length; i++) {
    const at = onsets[i]
    if (at > cursor) events.push(...rests(at - cursor))
    const group = byOnset.get(at)!.sort((a, b) => b.amp - a.amp).slice(0, maxChord)
    const next = i + 1 < onsets.length ? onsets[i + 1] : m1
    const end = Math.min(m1, next, Math.max(...group.map((n) => n.start + n.dur)))
    const dur = Math.max(1, end - at)
    const midis = Array.from(new Set(group.map((n) => n.midi))).sort((a, b) => a - b)
    events.push(...splitDurations(dur).map((ticks) => ({ ticks, midis })))
    cursor = at + dur
  }
  if (cursor < m1) events.push(...rests(m1 - cursor))
  return events
}

const rests = (ticks: number): ScoreEvent[] => splitDurations(ticks).map((t) => ({ ticks: t, midis: [] }))

/** Split a tick count into representable lengths: powers of two, dotted allowed. */
export function splitDurations(ticks: number): number[] {
  const out: number[] = []
  let left = ticks
  while (left > 0) {
    let v = 1
    while (v * 2 <= left) v *= 2
    if (v >= 2 && v + v / 2 <= left) v = v + v / 2
    out.push(v)
    left -= v
  }
  return out
}
