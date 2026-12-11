import type { PosterParams } from './pages'
import type { Score } from './score'

/**
 * Wave mode: no staff. Rays fan out from one point (an ear, a speaker…) like sound made visible.
 * Each ray carries a short motif of real notes from the song, repeated as it travels outward;
 * every ray gets a different slice of the song. Notes turn a little more with each step.
 */
export interface WaveParams {
  on: boolean
  originX: number // 0..1 across the page
  originY: number // 0..1 down the page
  direction: number // degrees, 0 = up, clockwise; the middle of the fan
  spread: number // degrees covered by the fan; 360 = all the way round
  rays: number
  inner: number // px from the origin to the first note
  reach: number // px from the origin to the last note
  noteSize: number // px; roughly the height of a note with its stem
  grow: number // 0 = constant size; 1 = twice as big at full reach
  spacing: number // distance between notes on a ray, in note sizes
  stagger: number // 0 = notes line up in rings (ripples); 0.5 = alternate rays offset half a step
  motif: number // notes in the repeating pattern of one ray
  songOffset: number // which note of the song the first ray starts on
  pitch: number // px sideways per semitone: the motif's melody bends the ray
  wobble: number // px of sine wave laid over the ray
  wobbleLength: number // px per wobble cycle
  followRay: boolean // stems point outward along the ray (off = every note upright)
  tilt: number // degrees added to every note
  spin: number // extra degrees per step outward
  accidentals: boolean
}

const NS = 'http://www.w3.org/2000/svg'

// SMuFL "individual notes": precomposed head + stem + flag. Origin = left edge of the head, on its centre line.
const GLYPH = {
  halfUp: '', halfDown: '',
  quarterUp: '', quarterDown: '',
  eighthUp: '', eighthDown: '',
  sixteenthUp: '', sixteenthDown: '',
  sharp: '',
}
const HEAD_HALF_WIDTH = 0.148 // em; rotate about the centre of the notehead
const SHARP_OFFSET = -0.3 // em, left of the head
const SHARP_PCS = new Set([1, 3, 6, 8, 10])

interface SongNote { midi: number; beats: number }

/** The song as one line of notes: each chord's top note, in playing order, both hands interleaved by bar. */
function songLine(score: Score): SongNote[] {
  const out: SongNote[] = []
  for (const m of score.measures) {
    for (const voice of [m.treble, m.bass]) {
      for (const ev of voice) {
        if (!ev.midis.length) continue
        out.push({ midi: ev.midis[ev.midis.length - 1], beats: ev.ticks / score.ticksPerBeat })
      }
    }
  }
  return out
}

// Stem-up only: the stem-down flags curl back onto the head and stop reading as notes once rotated.
function glyphFor(n: SongNote): string {
  if (n.beats >= 2) return GLYPH.halfUp
  if (n.beats >= 1) return GLYPH.quarterUp
  if (n.beats >= 0.5) return GLYPH.eighthUp
  return GLYPH.sixteenthUp
}

const r2 = (v: number) => Math.round(v * 100) / 100

export function renderWave(el: HTMLElement, score: Score | null, p: PosterParams, w: WaveParams): SVGSVGElement {
  el.innerHTML = ''
  const svg = document.createElementNS(NS, 'svg')
  svg.setAttribute('width', String(p.width))
  svg.setAttribute('height', String(p.height))
  svg.setAttribute('viewBox', `0 0 ${p.width} ${p.height}`)
  svg.style.width = `${p.width}px`
  svg.style.height = `${p.height}px`
  el.appendChild(svg)

  const bg = document.createElementNS(NS, 'rect')
  bg.setAttribute('width', String(p.width))
  bg.setAttribute('height', String(p.height))
  bg.setAttribute('fill', p.background)
  bg.classList.add('ts-bg')
  svg.appendChild(bg)

  const song = score ? songLine(score) : []
  if (!song.length) return svg

  const rays = Math.max(1, Math.round(w.rays))
  const full = w.spread >= 359.5
  const stepDeg = rays === 1 ? 360 : full ? 360 / rays : w.spread / (rays - 1)
  const firstDeg = full || rays === 1 ? w.direction : w.direction - w.spread / 2
  // neighbouring rays must be at least a note apart where they start, or the centre turns to mush
  const gapRad = (Math.min(stepDeg, 360) * Math.PI) / 180
  const inner = Math.max(w.inner, rays > 1 ? (w.noteSize * 1.1) / gapRad : 0)
  const reach = Math.max(inner + 1, w.reach)
  const motifLen = Math.max(1, Math.round(w.motif))
  const ox = w.originX * p.width
  const oy = w.originY * p.height
  const mk = (ch: string, size: number, x = 0) => {
    const t = document.createElementNS(NS, 'text')
    t.setAttribute('font-family', 'Bravura')
    t.setAttribute('font-size', `${r2(size)}px`)
    t.setAttribute('x', String(r2(x)))
    t.setAttribute('y', '0')
    t.setAttribute('fill', p.noteColor)
    t.setAttribute('stroke', 'none')
    t.textContent = ch
    return t
  }

  for (let k = 0; k < rays; k++) {
    const deg = firstDeg + k * stepDeg - 90 // SVG angle: 0 = right, clockwise
    const a = (deg * Math.PI) / 180
    const dx = Math.cos(a), dy = Math.sin(a)
    const start = (((Math.round(w.songOffset) + k * motifLen) % song.length) + song.length) % song.length
    const motif = Array.from({ length: motifLen }, (_, j) => song[(start + j) % song.length])
    const mean = motif.reduce((s, n) => s + n.midi, 0) / motif.length
    const layer = `Ray ${String(k + 1).padStart(2, '0')}`

    let r = inner + (k % 2 ? w.stagger * w.noteSize * w.spacing : 0)
    for (let j = 0; r <= reach; j++) {
      const size = w.noteSize * (1 + (w.grow * (r - inner)) / (reach - inner))
      const note = motif[j % motifLen]
      const side = (note.midi - mean) * w.pitch + (w.wobble ? w.wobble * Math.sin((2 * Math.PI * r) / Math.max(1, w.wobbleLength) + k * 1.7) : 0)
      const x = ox + dx * r - dy * side
      const y = oy + dy * r + dx * side
      if (x > -size && x < p.width + size && y > -size && y < p.height + size) {
        const rot = (w.followRay ? deg + 90 : 0) + w.tilt + w.spin * j
        // outer group: one falling body for gravity mode, one named layer for export
        const piece = document.createElementNS(NS, 'g')
        piece.setAttribute('class', 'vf-stavenote')
        piece.setAttribute('data-layer', layer)
        const pose = document.createElementNS(NS, 'g')
        pose.setAttribute('transform', `translate(${r2(x)} ${r2(y)}) rotate(${r2(rot)}) translate(${r2(-HEAD_HALF_WIDTH * size)} 0)`)
        if (w.accidentals && SHARP_PCS.has(note.midi % 12)) pose.appendChild(mk(GLYPH.sharp, size, SHARP_OFFSET * size))
        pose.appendChild(mk(glyphFor(note), size))
        piece.appendChild(pose)
        svg.appendChild(piece)
      }
      r += size * w.spacing
    }
  }
  return svg
}
