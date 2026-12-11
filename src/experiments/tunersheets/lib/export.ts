import bravuraUrl from '@vexflow-fonts/bravura/bravura.otf?url'
import type { Font } from 'opentype.js'

const SVG_NS = 'http://www.w3.org/2000/svg'

function serialize(svg: SVGSVGElement) {
  const clone = svg.cloneNode(true) as SVGSVGElement
  clone.setAttribute('xmlns', SVG_NS)
  return new XMLSerializer().serializeToString(clone)
}

/** "Niki's Rhapsody — Tenderly.mp3" → "nikis-rhapsody-tenderly" */
export function fileSlug(name: string) {
  return name
    .replace(/\.[a-z0-9]{2,4}$/i, '')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/['’]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'score'
}

let bravura: Promise<Font> | null = null
function loadBravura(): Promise<Font> {
  bravura ??= Promise.all([import('opentype.js'), fetch(bravuraUrl).then((r) => r.arrayBuffer())])
    .then(([ot, buf]) => ot.parse(buf))
    .catch((e) => { bravura = null; throw e })
  return bravura
}

const toPx = (size: string | null) => {
  const m = /^([\d.]+)(pt|px)?$/.exec((size ?? '').trim())
  if (!m) return null
  return m[2] === 'pt' ? (Number(m[1]) * 4) / 3 : Number(m[1])
}

/**
 * VexFlow draws noteheads, clefs, rests, etc. as <text> in the Bravura music font. That font only
 * exists inside this page, so anywhere else (Figma, Illustrator, an <img>) the glyphs vanish.
 * Replace every glyph with its outline, in place. `data-glyph` keeps the codepoint for layering.
 */
export async function outlineGlyphs(svg: SVGSVGElement): Promise<void> {
  const texts = Array.from(svg.querySelectorAll('text'))
  if (!texts.length) return
  const font = await loadBravura()
  for (const t of texts) {
    const str = t.textContent ?? ''
    if (!str || Array.from(str).some((ch) => font.charToGlyph(ch).index === 0)) continue // not a Bravura glyph
    let size: number | null = null
    for (let el: Element | null = t; el && size === null; el = el.parentElement) size = toPx(el.getAttribute('font-size'))
    const d = font.getPath(str, Number(t.getAttribute('x') ?? 0), Number(t.getAttribute('y') ?? 0), size ?? 40).toPathData(2)
    const path = document.createElementNS(SVG_NS, 'path')
    for (const a of Array.from(t.attributes)) if (!/^(x|y|font-.*)$/.test(a.name)) path.setAttribute(a.name, a.value)
    path.setAttribute('d', d)
    path.setAttribute('data-glyph', str.codePointAt(0)!.toString(16))
    t.replaceWith(path)
  }
}

// Layers bottom → top. The name becomes the layer name in Figma / Illustrator.
const LAYERS = ['Staff lines', 'Barlines', 'Braces', 'Clefs', 'Key signatures', 'Time signatures', 'Ledger lines',
  'Stems', 'Beams', 'Flags', 'Noteheads', 'Accidentals', 'Dots', 'Rests', 'Other'] as const
type Layer = string // one of LAYERS, or a custom name from a `data-layer` ancestor (wave mode: one per ray)

function layerOf(el: Element): Layer {
  const custom = el.closest('[data-layer]')?.getAttribute('data-layer')
  if (custom) return custom
  const glyph = el.getAttribute('data-glyph')
  if (glyph) {
    const cp = parseInt(glyph, 16) // SMuFL ranges
    if (el.closest('.vf-keysignature')) return 'Key signatures'
    if (cp >= 0xe050 && cp <= 0xe07f) return 'Clefs'
    if (cp >= 0xe080 && cp <= 0xe09f) return 'Time signatures'
    if (cp >= 0xe0a0 && cp <= 0xe0ff) return 'Noteheads'
    if (cp >= 0xe1e7 && cp <= 0xe1e8) return 'Dots'
    if (cp >= 0xe240 && cp <= 0xe25f) return 'Flags'
    if (cp >= 0xe260 && cp <= 0xe2ff) return 'Accidentals'
    if (cp >= 0xe4e0 && cp <= 0xe4ff) return 'Rests'
    return 'Other'
  }
  if (el.closest('.vf-stem')) return 'Stems'
  if (el.closest('.vf-flag')) return 'Flags'
  if (el.closest('.vf-beam')) return 'Beams'
  if (el.closest('.vf-stavebarline')) return 'Barlines'
  if (el.closest('.vf-stave')) return 'Staff lines'
  if (el.closest('.vf-stavenote')) return 'Ledger lines'
  if (el.closest('.vf-dot')) return 'Dots'
  if (el.closest('.vf-clef')) return 'Clefs'
  if (el.closest('.vf-timesignature')) return 'Time signatures'
  if (el.closest('.vf-keysignature')) return 'Key signatures'
  if (el.parentElement instanceof SVGSVGElement) return el.tagName === 'path' ? 'Braces' : 'Barlines' // stave connectors
  return 'Other'
}

/** 'rgb(42, 42, 42)' → '#2a2a2a'; null for none / fully transparent. */
function paint(css: string): string | null {
  if (!css || css === 'none') return null
  const m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(css)
  if (!m) return css
  if (m[4] !== undefined && parseFloat(m[4]) === 0) return null
  return '#' + [m[1], m[2], m[3]].map((v) => Math.round(Number(v)).toString(16).padStart(2, '0')).join('')
}

const GEOMETRY = ['d', 'x', 'y', 'width', 'height', 'rx', 'ry', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'points']

/**
 * Rebuild a rendered page as a clean, design-tool-friendly SVG: no background, glyphs as outlines,
 * VexFlow's per-note nesting flattened into one named group per kind of mark (noteheads, stems,
 * beams, staff lines, …) so each can be hidden or restyled as a whole. `svg` must be attached to
 * the document (colours are read from computed style) and already run through outlineGlyphs.
 */
export function layeredSvg(svg: SVGSVGElement): SVGSVGElement {
  const out = document.createElementNS(SVG_NS, 'svg')
  out.setAttribute('xmlns', SVG_NS)
  for (const a of ['width', 'height', 'viewBox']) { const v = svg.getAttribute(a); if (v) out.setAttribute(a, v) }
  out.setAttribute('fill', 'none')
  const groups = new Map<Layer, SVGGElement>()

  for (const el of Array.from(svg.querySelectorAll<SVGGraphicsElement>('path, rect, line, polygon, polyline, circle, ellipse, text'))) {
    if (el.classList.contains('ts-bg')) continue
    const cs = getComputedStyle(el)
    let opacity = 1
    const transforms: string[] = []
    for (let n: Element | null = el; n && n !== svg; n = n.parentElement) {
      opacity *= Number(getComputedStyle(n).opacity)
      const tf = n.getAttribute('transform')
      if (tf) transforms.unshift(tf)
    }
    const strokeWidth = parseFloat(cs.strokeWidth) || 0
    const fill = paint(cs.fill)
    const stroke = strokeWidth > 0 ? paint(cs.stroke) : null
    if (opacity === 0 || (!fill && !stroke)) continue // hit-test boxes, hidden marks

    const leaf = document.createElementNS(SVG_NS, el.tagName.toLowerCase())
    for (const a of GEOMETRY) { const v = el.getAttribute(a); if (v !== null) leaf.setAttribute(a, v) }
    if (el.tagName.toLowerCase() === 'text') {
      leaf.textContent = el.textContent
      leaf.setAttribute('font-family', cs.fontFamily)
      leaf.setAttribute('font-size', cs.fontSize)
    }
    if (fill) leaf.setAttribute('fill', fill)
    if (stroke) {
      leaf.setAttribute('stroke', stroke)
      leaf.setAttribute('stroke-width', String(+strokeWidth.toFixed(3)))
      if (cs.strokeLinecap && cs.strokeLinecap !== 'butt') leaf.setAttribute('stroke-linecap', cs.strokeLinecap)
    }
    if (opacity < 1) leaf.setAttribute('opacity', String(+opacity.toFixed(3)))
    if (transforms.length) leaf.setAttribute('transform', transforms.join(' '))

    const layer = layerOf(el)
    let g = groups.get(layer)
    if (!g) { g = document.createElementNS(SVG_NS, 'g'); g.setAttribute('id', layer); groups.set(layer, g) }
    g.appendChild(leaf)
  }
  for (const name of LAYERS) { const g = groups.get(name); if (g) { out.appendChild(g); groups.delete(name) } }
  for (const g of groups.values()) out.appendChild(g) // custom layers, in drawing order
  return out
}

/**
 * Copy a page to the clipboard as layered SVG markup. `makeSvg` may be async; the clipboard write
 * itself starts synchronously so it stays inside the click's user activation (Safari requires this).
 */
export function copySvg(makeSvg: () => Promise<SVGSVGElement>): Promise<void> {
  const text = makeSvg().then(async (svg) => {
    await outlineGlyphs(svg)
    return new XMLSerializer().serializeToString(layeredSvg(svg))
  })
  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
    const blob = text.then((t) => new Blob([t], { type: 'text/plain' }))
    return navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })])
  }
  return text.then((t) => navigator.clipboard.writeText(t))
}

export async function rasterize(svg: SVGSVGElement, scale: number, background: string): Promise<Blob> {
  await outlineGlyphs(svg) // an SVG drawn through <img> can't see the page's Bravura font
  const w = svg.width.baseVal.value
  const h = svg.height.baseVal.value
  const url = URL.createObjectURL(new Blob([serialize(svg)], { type: 'image/svg+xml' }))
  try {
    const img = new Image()
    await new Promise<void>((res, rej) => {
      img.onload = () => res()
      img.onerror = () => rej(new Error('SVG rasterization failed'))
      img.src = url
    })
    const c = document.createElement('canvas')
    c.width = Math.round(w * scale)
    c.height = Math.round(h * scale)
    const ctx = c.getContext('2d')!
    ctx.fillStyle = background
    ctx.fillRect(0, 0, c.width, c.height)
    ctx.drawImage(img, 0, 0, c.width, c.height)
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'))
    if (!blob) throw new Error('PNG encoding failed')
    return blob
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Where exported files go: a folder the user picked, or plain downloads where folders aren't supported. */
export interface ExportTarget {
  label: string // folder name, or "Downloads"
  save(name: string, blob: Blob): Promise<void>
}

type DirPicker = (opts?: { id?: string; mode?: 'read' | 'readwrite'; startIn?: string }) => Promise<FileSystemDirectoryHandle>

/** Ask for a folder. Must be called straight from a click. Resolves null if the user cancels. */
export async function pickExportFolder(): Promise<ExportTarget | null> {
  const picker = (window as unknown as { showDirectoryPicker?: DirPicker }).showDirectoryPicker
  if (!picker) return { label: 'Downloads', save: async (name, blob) => download(blob, name) }
  let dir: FileSystemDirectoryHandle
  try {
    dir = await picker({ id: 'tunersheets-export', mode: 'readwrite', startIn: 'pictures' })
  } catch (e) {
    if ((e as Error).name === 'AbortError') return null
    throw e
  }
  return {
    label: dir.name,
    save: async (name, blob) => {
      const file = await dir.getFileHandle(name, { create: true })
      const w = await file.createWritable()
      await w.write(blob)
      await w.close()
    },
  }
}

function download(blob: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
