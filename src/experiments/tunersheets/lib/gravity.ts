import type { PosterParams } from './pages'
import { effectiveScale } from './pages'
import type { Score } from './score'
import { mulberry32, type Part, type PieceInput, type SimInput, type SimOutput } from './gravity-sim'

/** Gravity mode: every note and beam falls off the staff and piles up at the foot of the page. */
export interface GravityParams {
  on: boolean
  gravity: number // px/s² in page pixels
  bounce: number // 0..1 restitution
  tumble: number // 0..1 initial spin given to falling bodies
  pileWidth: number // width of the heap as a fraction of the space between the margins (smaller = taller, tighter mound)
  depth: number // 0..1 perspective: far layers are drawn smaller (all rest on the same ground)
  pour: number // seconds over which notes are released in reading order (0 = all at once)
  seed: number
  time: number // 0 = sheet as written, 1 = pile fully settled
}

export interface GravitySim {
  /** seconds from first release to the last body at rest */
  duration: number
  /** pose every body at normalised time 0..1 */
  apply(time01: number): void
}

export interface GravityJob {
  /** resolves with the simulation, or null if cancelled */
  result: Promise<GravitySim | null>
  cancel(): void
}

const LAYERS = 4

interface Piece {
  els: SVGGElement[] // a note, or a beam followed by its notes
  ox: number; oy: number // bounding-box centre on the page (perspective scale pivots here)
  scale: number
  layer: number
  t0: number
  parts: Part[]
}

const rectOf = (el: SVGGraphicsElement): Part => { const b = el.getBBox(); return { x: b.x, y: b.y, w: b.width, h: b.height } }

const painted = (c: string) => !!c && c !== 'none' && c !== 'transparent' && !/^rgba\([^)]*,\s*0\)$/.test(c)
const LEAVES = 'path, rect, line, polygon, polyline, circle, ellipse, text'

/**
 * Does this mark draw anything? Read from computed style: hidden marks (rests, with Rests off) are
 * painted transparent through inherited style, and every note carries an opacity-0 hit box, so
 * attributes alone say "visible" for things nobody can see.
 */
function leafVisible(n: SVGElement) {
  const cs = getComputedStyle(n)
  if (Number(cs.opacity) === 0) return false
  return painted(cs.fill) || (painted(cs.stroke) && parseFloat(cs.strokeWidth) > 0)
}

/** Invisible pieces must not join the pile: they prop up the notes that land on them and leave holes. */
function isVisible(el: SVGGElement) {
  return Array.from(el.querySelectorAll<SVGElement>(LEAVES)).some(leafVisible)
}

let measure: CanvasRenderingContext2D | null = null
const inkCache = new Map<string, { l: number; r: number; a: number; d: number }>()

/**
 * The box a mark actually inks, in its own coordinates. Music glyphs are <text>, and getBBox() on text
 * returns the font's whole line box (160 units tall for a 10-unit notehead), so glyphs are measured
 * from the font's real outline instead.
 */
function localInk(n: SVGGraphicsElement): Part {
  if (n.tagName.toLowerCase() !== 'text') { const b = n.getBBox(); return { x: b.x, y: b.y, w: b.width, h: b.height } }
  const cs = getComputedStyle(n)
  const font = `${cs.fontSize} ${cs.fontFamily}`
  const key = `${font}|${n.textContent}`
  let m = inkCache.get(key)
  if (!m) {
    measure ??= document.createElement('canvas').getContext('2d')!
    measure.font = font
    const t = measure.measureText(n.textContent ?? '')
    m = { l: t.actualBoundingBoxLeft, r: t.actualBoundingBoxRight, a: t.actualBoundingBoxAscent, d: t.actualBoundingBoxDescent }
    if (m.l + m.r > 0 && document.fonts.check(font)) inkCache.set(key, m) // don't remember a fallback-font measurement
  }
  const x = Number(n.getAttribute('x') ?? 0), y = Number(n.getAttribute('y') ?? 0)
  return { x: x - m.l, y: y - m.a, w: m.l + m.r, h: m.a + m.d }
}

/** A mark's ink box in the coordinates of the piece it belongs to (so the piece's own gravity pose is ignored). */
function inkIn(piece: SVGGElement, n: SVGGraphicsElement): Part {
  const r = localInk(n)
  const a = piece.getScreenCTM(), c = n.getScreenCTM()
  if (!a || !c) return r
  const m = a.inverse().multiply(c)
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const [px, py] of [[r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h], [r.x + r.w, r.y + r.h]]) {
    const X = m.a * px + m.c * py + m.e, Y = m.b * px + m.d * py + m.f
    x0 = Math.min(x0, X); y0 = Math.min(y0, Y); x1 = Math.max(x1, X); y1 = Math.max(y1, Y)
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

const MIN_THICKNESS = 1.5 // stems are zero-width lines; give them a body

/** Collision shapes for a falling piece: one box per visible mark (each head, stem, flag, accidental, beam). */
function partsOf(els: SVGGElement[]): Part[] {
  const parts: Part[] = []
  for (const el of els) {
    for (const n of Array.from(el.querySelectorAll<SVGGraphicsElement>(LEAVES))) {
      if (!leafVisible(n)) continue
      const r = inkIn(el, n)
      if (!(r.w >= 0 && r.h >= 0) || (r.w === 0 && r.h === 0)) continue
      if (r.w < MIN_THICKNESS) { r.x -= (MIN_THICKNESS - r.w) / 2; r.w = MIN_THICKNESS }
      if (r.h < MIN_THICKNESS) { r.y -= (MIN_THICKNESS - r.h) / 2; r.h = MIN_THICKNESS }
      parts.push(r)
    }
  }
  return parts
}

/** Group every falling element into pieces: each beam with its notes, then any note left on its own, in reading order. */
function piecesOf(svg: SVGSVGElement): SVGGElement[][] {
  const notes = Array.from(svg.querySelectorAll<SVGGElement>('g.vf-stavenote')).filter(isVisible)
  const beams = Array.from(svg.querySelectorAll<SVGGElement>('g.vf-beam')).filter(isVisible)
  const taken = new Set<SVGGElement>()
  const pieces: SVGGElement[][] = []
  for (const beam of beams) {
    const members = (beam.getAttribute('data-notes') ?? '').split(' ').filter(Boolean)
      .map((id) => svg.querySelector<SVGGElement>(`#${CSS.escape(id)}`)).filter((n): n is SVGGElement => !!n && !taken.has(n))
    members.forEach((n) => taken.add(n))
    pieces.push([beam, ...members])
  }
  for (const n of notes) if (!taken.has(n)) pieces.push([n])
  const order = (p: SVGGElement[]) => { const r = rectOf(p[p.length - 1]); return [Math.round(r.y / 80), r.x] }
  return pieces.sort((a, b) => { const [ay, ax] = order(a), [by, bx] = order(b); return ay - by || ax - bx })
}

/** Measure the page and describe the simulation. Runs on the main thread (needs getBBox); cheap. */
function describe(svg: SVGSVGElement, score: Score | null, p: PosterParams, g: GravityParams): { pieces: Piece[]; input: SimInput } {
  const s = effectiveScale(score, p)
  const rand = mulberry32(g.seed * 7919)
  const left = p.margin / s
  const right = (p.width - p.margin) / s
  const floor = (p.height - p.margin) / s
  const groups = piecesOf(svg)
  const pieces: Piece[] = []
  groups.forEach((els, i) => {
    const layer = Math.min(LAYERS - 1, Math.floor(rand() * LAYERS))
    const t = layer / (LAYERS - 1)
    const scale = 1 - t * 0.25 * g.depth
    const raw = partsOf(els)
    if (!raw.length) return
    // pivot of the perspective scale: centre of what is actually inked
    const x0 = Math.min(...raw.map((r) => r.x)), x1 = Math.max(...raw.map((r) => r.x + r.w))
    const y0 = Math.min(...raw.map((r) => r.y)), y1 = Math.max(...raw.map((r) => r.y + r.h))
    const ox = (x0 + x1) / 2, oy = (y0 + y1) / 2
    const parts = raw.map((r) => ({ x: ox + (r.x - ox) * scale, y: oy + (r.y - oy) * scale, w: r.w * scale, h: r.h * scale }))
    pieces.push({ els, ox, oy, scale, layer, t0: g.pour * (i / groups.length), parts })
  })
  const input: SimInput = {
    pieces: pieces.map<PieceInput>(({ parts, ox, oy, layer, t0 }) => ({ parts, ox, oy, layer, t0 })),
    left, right, floor,
    layers: LAYERS,
    gravity: Math.max(1, g.gravity / s),
    bounce: g.bounce, tumble: g.tumble, pileSigma: (g.pileWidth * (right - left)) / 4, seed: g.seed,
  }
  return { pieces, input }
}

function poser(svg: SVGSVGElement, pieces: Piece[], out: SimOutput): GravitySim {
  // Far layers draw first so near notes overlap them.
  for (const t of [...pieces].sort((a, b) => a.scale - b.scale)) for (const el of t.els) svg.appendChild(el)
  const n = pieces.length
  const duration = out.frameCount / out.fps
  const apply = (time01: number) => {
    const fi = Math.min(out.frameCount - 1, Math.floor(Math.max(0, Math.min(1, time01)) * out.frameCount))
    const base = fi * n * 3
    pieces.forEach((t, i) => {
      const cx = out.centroids[i * 2], cy = out.centroids[i * 2 + 1]
      const persp = t.scale === 1 ? '' : ` translate(${t.ox.toFixed(2)} ${t.oy.toFixed(2)}) scale(${t.scale.toFixed(3)}) translate(${(-t.ox).toFixed(2)} ${(-t.oy).toFixed(2)})`
      let tf: string | null
      if (time01 <= 0 || t.t0 > fi / out.fps) tf = persp.trim() || null
      else {
        const x = out.frames[base + i * 3], y = out.frames[base + i * 3 + 1], a = (out.frames[base + i * 3 + 2] * 180) / Math.PI
        // page point -> perspective scale about the box centre -> rotate about the rest centroid -> move with the body
        tf = `translate(${(x - cx).toFixed(2)} ${(y - cy).toFixed(2)}) rotate(${a.toFixed(2)} ${cx.toFixed(2)} ${cy.toFixed(2)})${persp}`
      }
      for (const el of t.els) { if (tf) el.setAttribute('transform', tf); else el.removeAttribute('transform') }
    })
  }
  return { duration, apply }
}

/** Measure the page, then simulate in a worker so the UI never blocks. Cancel to drop a stale run. */
export function buildGravity(svg: SVGSVGElement, score: Score | null, p: PosterParams, g: GravityParams): GravityJob {
  const started = performance.now()
  const { pieces, input } = describe(svg, score, p, g)
  if (!pieces.length) return { result: Promise.resolve({ duration: 0.25, apply: () => {} }), cancel: () => {} }
  const worker = new Worker(new URL('./gravity.worker.ts', import.meta.url), { type: 'module' })
  let done = false
  const result = new Promise<GravitySim | null>((resolve) => {
    worker.onmessage = (e: MessageEvent<{ out: SimOutput }>) => {
      done = true
      worker.terminate()
      const out = e.data.out
      console.debug(`[gravity] ${pieces.length} pieces, ${out.frameCount} frames, ${(performance.now() - started).toFixed(0)} ms`)
      resolve(poser(svg, pieces, out))
    }
    worker.onerror = (err) => { console.error(err); done = true; worker.terminate(); resolve(null) }
    worker.postMessage({ id: 1, input })
  })
  return { result, cancel: () => { if (!done) { done = true; worker.terminate() } } }
}

/** One-shot: simulate and pose at `g.time`. Used for export. */
export async function applyGravity(svg: SVGSVGElement, score: Score | null, p: PosterParams, g: GravityParams) {
  if (!g.on) return
  const sim = await buildGravity(svg, score, p, g).result
  sim?.apply(g.time)
}
