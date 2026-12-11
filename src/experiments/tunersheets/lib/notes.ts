/** Same shape as basic-pitch's NoteEvent (not exported from its index). */
export interface NoteEvent {
  startFrame: number
  durationFrames: number
  pitchMidi: number
  amplitude: number
  pitchBends?: number[]
}

// Port of basic-pitch's outputToNotesPoly (esm/toMidi.js) with identical output, but:
//  - it never mutates the caller's frames/onsets (the original zero-fills them in place,
//    so narrowing the pitch range permanently erased data from the cached activations);
//  - the "melodia trick" finds each next global maximum with a lazy max-heap instead of
//    rescanning the whole frames×88 matrix per note (7 s → tens of ms on a 2-minute track).

const MIDI_OFFSET = 21
const MAX_FREQ_IDX = 87
const hzToMidi = (hz: number) => 12 * (Math.log2(hz) - Math.log2(440.0)) + 69

/** Index normalisation used by Array.prototype.fill for a relative start/end. */
function fillIndex(rel: number, len: number) {
  const r = Math.trunc(rel)
  return r < 0 ? Math.max(len + r, 0) : Math.min(r, len)
}

export function outputToNotesPoly(
  framesIn: number[][],
  onsetsIn: number[][],
  onsetThresh = 0.5,
  frameThresh = 0.3,
  minNoteLen = 5,
  inferOnsets = true,
  maxFreq: number | null = null,
  minFreq: number | null = null,
  melodiaTrick = true,
  energyTolerance = 11,
): NoteEvent[] {
  const nFrames = framesIn.length
  if (!nFrames) return []
  const C = framesIn[0].length
  const at = (r: number, c: number) => r * C + c

  const frames = new Float64Array(nFrames * C)
  const onsets = new Float64Array(nFrames * C)
  for (let r = 0; r < nFrames; r++) {
    const fr = framesIn[r], on = onsetsIn[r]
    for (let c = 0; c < C; c++) { frames[at(r, c)] = fr[c]; onsets[at(r, c)] = on[c] }
  }

  // constrainFrequency
  if (maxFreq) {
    const from = fillIndex(hzToMidi(maxFreq) - MIDI_OFFSET, C)
    for (let r = 0; r < nFrames; r++) for (let c = from; c < C; c++) { onsets[at(r, c)] = 0; frames[at(r, c)] = 0 }
  }
  if (minFreq) {
    const to = fillIndex(hzToMidi(minFreq) - MIDI_OFFSET, C)
    for (let r = 0; r < nFrames; r++) for (let c = 0; c < to; c++) { onsets[at(r, c)] = 0; frames[at(r, c)] = 0 }
  }

  // getInferredOnsets (nDiff = 2)
  let inferred = onsets
  if (inferOnsets) {
    const nDiff = 2
    const diff = new Float64Array(nFrames * C)
    let frameDiffMax = 0
    for (let r = 0; r < nFrames; r++) {
      for (let c = 0; c < C; c++) {
        let v = Infinity
        for (let n = 1; n <= nDiff; n++) v = Math.min(v, frames[at(r, c)] - (r < n ? 0 : frames[at(r - n, c)]))
        v = r < nDiff ? 0 : Math.max(v, 0)
        diff[at(r, c)] = v
        frameDiffMax = Math.max(frameDiffMax, v)
      }
    }
    let onsetMax = 0
    for (let i = 0; i < onsets.length; i++) onsetMax = Math.max(onsetMax, onsets[i])
    inferred = new Float64Array(nFrames * C)
    for (let i = 0; i < inferred.length; i++) inferred[i] = Math.max(onsets[i], (onsetMax * diff[i]) / frameDiffMax)
  }

  // argRelMax (order 1) along time, then threshold
  const starts: number[] = []
  const freqs: number[] = []
  for (let r = 0; r < nFrames; r++) {
    for (let c = 0; c < C; c++) {
      const v = inferred[at(r, c)]
      const isPeak = (r === 0 || v > inferred[at(r - 1, c)]) && (r === nFrames - 1 || v > inferred[at(r + 1, c)])
      if (isPeak && v > onsetThresh) { starts.push(r); freqs.push(c) }
    }
  }
  starts.reverse()
  freqs.reverse()

  const remaining = frames.slice()
  const amplitudeOf = (f: number, from: number, to: number) => {
    let sum = 0
    for (let j = from; j < to; j++) sum += frames[at(j, f)]
    return sum / (to - from)
  }
  const clear = (i: number, f: number) => {
    remaining[at(i, f)] = 0
    if (f < MAX_FREQ_IDX) remaining[at(i, f + 1)] = 0
    if (f > 0) remaining[at(i, f - 1)] = 0
  }

  const noteEvents: NoteEvent[] = []
  for (let idx = 0; idx < starts.length; idx++) {
    const start = starts[idx], f = freqs[idx]
    if (start >= nFrames - 1) continue
    let i = start + 1
    let k = 0
    while (i < nFrames - 1 && k < energyTolerance) {
      if (remaining[at(i, f)] < frameThresh) k += 1
      else k = 0
      i += 1
    }
    i -= k
    if (i - start <= minNoteLen) continue
    for (let j = start; j < i; j++) clear(j, f)
    noteEvents.push({ startFrame: start, durationFrames: i - start, pitchMidi: f + MIDI_OFFSET, amplitude: amplitudeOf(f, start, i) })
  }

  if (melodiaTrick) {
    // Original picks: largest value; ties → earliest frame; within a frame ties → latest pitch,
    // except that cell [0][0] wins a tie in frame 0 (its reduce starts from [0, 0]).
    const heap = new MaxHeap(C)
    for (let i = 0; i < remaining.length; i++) if (remaining[i] > frameThresh) heap.push(i, remaining[i])
    for (;;) {
      let top = -1
      while (heap.size) {
        const [cell, v] = heap.pop()
        if (remaining[cell] === v) { top = cell; break } // stale entries were zeroed since push
      }
      if (top < 0) break
      const iMid = Math.floor(top / C), f = top % C
      remaining[top] = 0
      let i = iMid + 1
      let k = 0
      while (i < nFrames - 1 && k < energyTolerance) {
        if (remaining[at(i, f)] < frameThresh) k += 1
        else k = 0
        clear(i, f)
        i += 1
      }
      const iEnd = i - 1 - k
      i = iMid - 1
      k = 0
      while (i > 0 && k < energyTolerance) {
        if (remaining[at(i, f)] < frameThresh) k += 1
        else k = 0
        clear(i, f)
        i -= 1
      }
      const iStart = i + 1 + k
      if (iEnd - iStart <= minNoteLen) continue
      noteEvents.push({ startFrame: iStart, durationFrames: iEnd - iStart, pitchMidi: f + MIDI_OFFSET, amplitude: amplitudeOf(f, iStart, iEnd) })
    }
  }
  return noteEvents
}

/** Binary max-heap of matrix cells ordered by (value desc, frame asc, pitch desc; cell 0 first in frame 0). */
class MaxHeap {
  private cells: number[] = []
  private vals: number[] = []
  private C: number
  constructor(pitches: number) { this.C = pitches }
  get size() { return this.cells.length }
  private before(a: number, b: number) {
    const va = this.vals[a], vb = this.vals[b]
    if (va !== vb) return va > vb
    const ca = this.cells[a], cb = this.cells[b]
    const ra = Math.floor(ca / this.C), rb = Math.floor(cb / this.C)
    if (ra !== rb) return ra < rb
    const pa = ca === 0 ? this.C : ca % this.C, pb = cb === 0 ? this.C : cb % this.C
    return pa > pb
  }
  private swap(a: number, b: number) {
    ;[this.cells[a], this.cells[b]] = [this.cells[b], this.cells[a]]
    ;[this.vals[a], this.vals[b]] = [this.vals[b], this.vals[a]]
  }
  push(cell: number, v: number) {
    this.cells.push(cell)
    this.vals.push(v)
    let i = this.cells.length - 1
    while (i > 0) {
      const p = (i - 1) >> 1
      if (!this.before(i, p)) break
      this.swap(i, p)
      i = p
    }
  }
  pop(): [number, number] {
    const out: [number, number] = [this.cells[0], this.vals[0]]
    const lastC = this.cells.pop()!, lastV = this.vals.pop()!
    if (this.cells.length) {
      this.cells[0] = lastC
      this.vals[0] = lastV
      let i = 0
      for (;;) {
        const l = 2 * i + 1, r = l + 1
        let m = i
        if (l < this.cells.length && this.before(l, m)) m = l
        if (r < this.cells.length && this.before(r, m)) m = r
        if (m === i) break
        this.swap(i, m)
        i = m
      }
    }
    return out
  }
}
