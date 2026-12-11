import { Accidental, Barline, Beam, Dot, Formatter, Renderer, Stave, StaveConnector, StaveNote, Voice } from 'vexflow'
import type { Score, ScoreEvent } from './score'
import { renderWave, type WaveParams } from './wave'

export const PAGE_FORMATS: Record<string, [number, number]> = {
  'A4 portrait': [794, 1123],
  'A4 landscape': [1123, 794],
  'A5 portrait': [559, 794],
  'Letter portrait': [816, 1056],
  'Poster 1414×2000': [1414, 2000],
  'Poster 2000×2828 (A1 ratio)': [2000, 2828],
}

export interface PosterParams {
  width: number
  height: number
  margin: number
  scale: number
  fit: boolean // ignore `scale`; shrink everything onto one page
  staffSpacing: number
  measuresPerLine: number
  staffGap: number
  systemGap: number
  staffLineWidth: number
  stemWidth: number
  background: string
  staffColor: string
  noteColor: string
  restColor: string
  keySignature: string
  showClef: boolean
  showTime: boolean
  showKey: boolean
  showBarlines: boolean
  showStaffLines: boolean
  showBeams: boolean
  showRests: boolean
  showBrace: boolean
  showLedger: boolean
  wave?: WaveParams // when on, the page is drawn as rays of notes instead of staves
}

export interface Page { systems: number[] } // indices of systems on this page

/** One line of music: measures [first, first + widths.length), each with its own width. */
interface System { first: number; widths: number[] }

interface Layout {
  contentW: number
  staffH: number
  stavePad: number
  systemH: number
  systems: System[]
}

/** Extra room per bar beyond VexFlow's tight minimum, so dense bars breathe. */
const NOTE_PAD_FACTOR = 1.15
const NOTE_PAD_FIXED = 12

function systemHeight(p: PosterParams) {
  const staffH = p.staffSpacing * 4
  const stavePad = p.staffSpacing * 2.5
  return { staffH, stavePad, systemH: stavePad + staffH + p.staffGap + staffH + stavePad }
}

// Minimum note-area width per measure, measured with VexFlow. Depends only on the score and key.
const minWidthCache = new WeakMap<Score, Map<string, number[]>>()
function measureMinWidths(score: Score, p: PosterParams): number[] {
  let byKey = minWidthCache.get(score)
  if (!byKey) minWidthCache.set(score, (byKey = new Map()))
  const hit = byKey.get(p.keySignature)
  if (hit) return hit
  const ticksPerWhole = score.ticksPerBeat * 4
  const numBeats = score.ticksPerMeasure / score.ticksPerBeat
  const widths = score.measures.map((m) => {
    const tv = new Voice({ numBeats, beatValue: 4 }).setMode(Voice.Mode.SOFT).addTickables(makeNotes(m.treble, 'treble', ticksPerWhole, p))
    const bv = new Voice({ numBeats, beatValue: 4 }).setMode(Voice.Mode.SOFT).addTickables(makeNotes(m.bass, 'bass', ticksPerWhole, p))
    Accidental.applyAccidentals([tv], p.keySignature)
    Accidental.applyAccidentals([bv], p.keySignature)
    const min = new Formatter().joinVoices([tv]).joinVoices([bv]).preCalculateMinTotalWidth([tv, bv])
    return min * NOTE_PAD_FACTOR + NOTE_PAD_FIXED
  })
  byKey.set(p.keySignature, widths)
  return widths
}

/** Width a stave spends on clef/key/time and padding, i.e. not available to notes. */
function staveOverhead(p: PosterParams, header: boolean, time: boolean): number {
  let worst = 0
  for (const clef of ['treble', 'bass'] as const) {
    const W = 1000
    const st = new Stave(0, 0, W, { spacingBetweenLinesPx: p.staffSpacing })
    if (header) {
      if (p.showClef) st.addClef(clef)
      if (p.showKey) st.addKeySignature(p.keySignature)
      if (time && p.showTime) st.addTimeSignature('4/4')
    }
    worst = Math.max(worst, W - (st.getNoteEndX() - st.getNoteStartX()))
  }
  return worst + p.staffSpacing // renderPage formats into (note area - staffSpacing)
}

/** Break measures into lines no wider than contentW (at most measuresPerLine each) and size every bar. */
function buildSystems(score: Score | null, p: PosterParams, contentW: number): System[] {
  if (!score || !score.measures.length) return []
  const min = measureMinWidths(score, p)
  const plain = staveOverhead(p, false, false)
  const head = staveOverhead(p, true, false)
  const headTime = staveOverhead(p, true, true)
  const base = contentW / p.measuresPerLine
  const systems: System[] = []
  let i = 0
  while (i < min.length) {
    const req: number[] = []
    let sum = 0
    while (i + req.length < min.length && req.length < p.measuresPerLine) {
      const over = req.length ? plain : systems.length === 0 ? headTime : head
      const r = min[i + req.length] + over
      if (req.length && sum + r > contentW) break
      req.push(r)
      sum += r
    }
    systems.push({ first: i, widths: req })
    i += req.length
  }
  systems.forEach((sys, k) => { sys.widths = distribute(sys.widths, contentW, base, k === systems.length - 1) })
  return systems
}

/** Give every bar at least its required width; sparse bars grow toward an even share, then fill the line. */
function distribute(req: number[], contentW: number, base: number, isLast: boolean): number[] {
  const total = req.reduce((a, b) => a + b, 0)
  const slack = contentW - total
  if (slack <= 0) return req.map((r) => (r * contentW) / total) // a single bar wider than the line
  const extra = req.map((r) => Math.max(0, base - r))
  const extraSum = extra.reduce((a, b) => a + b, 0)
  if (extraSum >= slack) return req.map((r, i) => r + (extra[i] * slack) / extraSum)
  if (isLast) return req.map((r, i) => r + extra[i]) // don't stretch a short final line
  const left = slack - extraSum
  return req.map((r, i) => r + extra[i] + (left * r) / total)
}

function systemsHeight(n: number, p: PosterParams) {
  return n * systemHeight(p).systemH + Math.max(0, n - 1) * p.systemGap
}

/** Scale in use: the slider, or in fit mode the largest scale that puts every system on one page. */
export function effectiveScale(score: Score | null, p: PosterParams): number {
  if (p.wave?.on) return 1 // wave mode draws in page pixels
  if (!p.fit) return p.scale
  const availW = p.width - 2 * p.margin
  const availH = p.height - 2 * p.margin
  const fits = (s: number) => {
    const contentW = availW / s
    const systems = buildSystems(score, p, contentW)
    return systemsHeight(Math.max(1, systems.length), p) * s <= availH
  }
  let lo = 0.02
  let hi = Math.max(lo, availH / systemHeight(p).systemH)
  if (fits(hi)) return hi
  for (let k = 0; k < 30; k++) {
    const mid = (lo + hi) / 2
    if (fits(mid)) lo = mid
    else hi = mid
  }
  return lo
}

function layoutOf(score: Score | null, p: PosterParams): Layout {
  const contentW = (p.width - 2 * p.margin) / effectiveScale(score, p)
  return { contentW, ...systemHeight(p), systems: buildSystems(score, p, contentW) }
}

/** Split systems into pages. */
export function paginate(score: Score | null, p: PosterParams): Page[] {
  if (p.wave?.on) return [{ systems: [] }]
  const L = layoutOf(score, p)
  if (p.fit) return [{ systems: L.systems.map((_, i) => i) }]
  const usable = (p.height - 2 * p.margin) / p.scale
  const pages: Page[] = []
  let cur: number[] = []
  let used = 0
  for (let s = 0; s < L.systems.length; s++) {
    const need = (cur.length ? p.systemGap : 0) + L.systemH
    if (cur.length && used + need > usable) {
      pages.push({ systems: cur })
      cur = []
      used = 0
    }
    used += (cur.length ? p.systemGap : 0) + L.systemH
    cur.push(s)
  }
  pages.push({ systems: cur })
  return pages
}

const FLAT_KEYS = new Set(['F', 'Bb', 'Eb', 'Ab', 'Db', 'Gb', 'Cb', 'Dm', 'Gm', 'Cm', 'Fm', 'Bbm', 'Ebm', 'Abm'])
const SHARP_NAMES = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b']
const FLAT_NAMES = ['c', 'db', 'd', 'eb', 'e', 'f', 'gb', 'g', 'ab', 'a', 'bb', 'b']
const midiToKey = (midi: number, flats: boolean) => `${(flats ? FLAT_NAMES : SHARP_NAMES)[midi % 12]}/${Math.floor(midi / 12) - 1}`

function durationOf(ticks: number, ticksPerWhole: number): { duration: string; dots: number } {
  let base = ticks, dots = 0
  if (ticks % 3 === 0 && ticks >= 3) { base = (ticks / 3) * 2; dots = 1 }
  const map: Record<number, string> = { 1: 'w', 2: 'h', 4: 'q', 8: '8', 16: '16', 32: '32' }
  return { duration: map[ticksPerWhole / base] ?? '16', dots }
}

function makeNotes(events: ScoreEvent[], clef: 'treble' | 'bass', ticksPerWhole: number, p: PosterParams): StaveNote[] {
  const flats = FLAT_KEYS.has(p.keySignature)
  return events.map((ev) => {
    const { duration, dots } = durationOf(ev.ticks, ticksPerWhole)
    const isRest = ev.midis.length === 0
    const note = new StaveNote({
      keys: isRest ? [clef === 'treble' ? 'b/4' : 'd/3'] : ev.midis.map((m) => midiToKey(m, flats)),
      duration: isRest ? `${duration}r` : duration,
      clef,
      autoStem: !isRest,
    })
    if (dots) Dot.buildAndAttach([note], { all: true })
    if (isRest) {
      const c = p.showRests ? p.restColor : 'transparent'
      note.setStyle({ fillStyle: c, strokeStyle: c })
    } else {
      note.setStyle({ fillStyle: p.noteColor, strokeStyle: p.noteColor })
      note.setStemStyle({ strokeStyle: p.noteColor, lineWidth: p.stemWidth })
      note.setFlagStyle({ fillStyle: p.noteColor, strokeStyle: p.noteColor })
      const l = p.showLedger ? p.staffColor : 'transparent'
      note.setLedgerLineStyle({ strokeStyle: l, lineWidth: p.staffLineWidth })
    }
    return note
  })
}

/** Render one page into `el` as an SVG. Returns the SVG element. */
export function renderPage(el: HTMLElement, score: Score | null, p: PosterParams, pages: Page[], pageIndex: number): SVGSVGElement {
  if (p.wave?.on) return renderWave(el, score, p, p.wave)
  el.innerHTML = ''
  const L = layoutOf(score, p)
  const page = pages[pageIndex] ?? { systems: [] }
  const s = effectiveScale(score, p)
  const renderer = new Renderer(el as HTMLDivElement, Renderer.Backends.SVG)
  renderer.resize(p.width, p.height)
  const ctx = renderer.getContext()
  ctx.scale(s, s) // sets the viewBox, so everything after is in unscaled units
  ctx.setFillStyle(p.background)
  ctx.fillRect(0, 0, p.width / s, p.height / s)
  el.querySelector('svg > rect')?.classList.add('ts-bg') // export strips this for SVG
  // don't let the background colour leak into marks that set no fill of their own (beams did)
  ctx.setFillStyle(p.noteColor)
  ctx.setStrokeStyle(p.noteColor)

  const x0 = p.margin / s
  let y = p.margin / s
  if (p.fit) {
    // width-limited fit leaves slack below; center the block vertically inside the margins
    const n = page.systems.length
    const block = n * L.systemH + Math.max(0, n - 1) * p.systemGap
    y += Math.max(0, (p.height - 2 * p.margin) / s - block) / 2
  }

  const measures = score?.measures ?? []
  const ticksPerWhole = score ? score.ticksPerBeat * 4 : 4
  const numBeats = score ? score.ticksPerMeasure / score.ticksPerBeat : 4
  const timeSpec = `${numBeats}/4`
  const staffStyle = { strokeStyle: p.showStaffLines ? p.staffColor : 'transparent', lineWidth: p.staffLineWidth }
  const barColor = p.showBarlines ? p.staffColor : 'transparent'
  const barStyle = { fillStyle: barColor, strokeStyle: barColor, lineWidth: p.staffLineWidth } // barlines are filled rects
  const lastSystem = L.systems.length - 1

  for (const sys of page.systems) {
    const yTreble = y + L.stavePad
    const yBass = yTreble + L.staffH + p.staffGap
    const system = L.systems[sys]
    if (!system) continue
    const slice = measures.slice(system.first, system.first + system.widths.length)
    const staves: [Stave, Stave][] = []
    let x = x0

    slice.forEach((m, i) => {
      const mw = system.widths[i]
      const mk = (yy: number, clef: 'treble' | 'bass') => {
        const st = new Stave(x, yy - p.staffSpacing * 2, mw, { spacingBetweenLinesPx: p.staffSpacing })
        st.setStyle(staffStyle)
        if (i === 0) {
          if (p.showClef) st.addClef(clef)
          if (p.showKey) st.addKeySignature(p.keySignature)
          if (p.showTime && sys === 0) st.addTimeSignature(timeSpec)
        }
        st.setBegBarType(i === 0 ? Barline.type.NONE : Barline.type.SINGLE)
        st.setEndBarType(sys === lastSystem && i === slice.length - 1 ? Barline.type.END : Barline.type.SINGLE)
        st.getModifiers().forEach((mod) => {
          if (mod.getCategory() === 'Barline') mod.setStyle(barStyle)
          else mod.setStyle({ fillStyle: p.staffColor, strokeStyle: p.staffColor })
        })
        st.setContext(ctx).drawWithStyle()
        return st
      }
      const treble = mk(yTreble, 'treble')
      const bass = mk(yBass, 'bass')
      staves.push([treble, bass])

      const tNotes = makeNotes(m.treble, 'treble', ticksPerWhole, p)
      const bNotes = makeNotes(m.bass, 'bass', ticksPerWhole, p)
      const tv = new Voice({ numBeats, beatValue: 4 }).setMode(Voice.Mode.SOFT).addTickables(tNotes)
      const bv = new Voice({ numBeats, beatValue: 4 }).setMode(Voice.Mode.SOFT).addTickables(bNotes)
      Accidental.applyAccidentals([tv], p.keySignature)
      Accidental.applyAccidentals([bv], p.keySignature)
      for (const v of [tv, bv]) v.getTickables().forEach((n) => n.getModifiers().forEach((mod) => mod.setStyle({ fillStyle: p.noteColor, strokeStyle: p.noteColor })))
      const beams = p.showBeams ? [...Beam.generateBeams(tNotes), ...Beam.generateBeams(bNotes)] : []
      const avail = treble.getNoteEndX() - treble.getNoteStartX() - p.staffSpacing
      new Formatter().joinVoices([tv]).joinVoices([bv]).format([tv, bv], Math.max(20, avail))
      tv.draw(ctx, treble)
      bv.draw(ctx, bass)
      for (const b of beams) {
        b.setStyle({ fillStyle: p.noteColor, strokeStyle: p.noteColor })
        b.setContext(ctx).drawWithStyle()
        // gravity mode moves a beam and its notes as one piece; remember which notes belong to it
        const ids = b.getNotes().map((n) => n.getSVGElement()?.id).filter(Boolean)
        b.getSVGElement()?.setAttribute('data-notes', ids.join(' '))
      }
      x += mw
    })

    if (staves.length) {
      const [t0, b0] = staves[0]
      if (p.showBrace) {
        const brace = new StaveConnector(t0, b0).setType(StaveConnector.type.BRACE)
        brace.setStyle({ fillStyle: p.staffColor, strokeStyle: p.staffColor })
        brace.setContext(ctx).drawWithStyle()
      }
      if (p.showBarlines) {
        const left = new StaveConnector(t0, b0).setType(StaveConnector.type.SINGLE_LEFT)
        left.setStyle({ fillStyle: p.staffColor, strokeStyle: p.staffColor, lineWidth: p.staffLineWidth })
        left.setContext(ctx).drawWithStyle()
        const [tl, bl] = staves[staves.length - 1]
        const right = new StaveConnector(tl, bl).setType(sys === lastSystem ? StaveConnector.type.BOLD_DOUBLE_RIGHT : StaveConnector.type.SINGLE_RIGHT)
        right.setStyle({ fillStyle: p.staffColor, strokeStyle: p.staffColor, lineWidth: p.staffLineWidth })
        right.setContext(ctx).drawWithStyle()
      }
    }
    y += L.systemH + p.systemGap
  }
  return el.querySelector('svg') as SVGSVGElement
}
