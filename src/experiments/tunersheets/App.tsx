import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useDialKit, useDialKitController } from 'dialkit' // DialRoot is rendered by the gallery's Viewer
import { decodeAudioFile, type DecodedAudio } from './lib/audio'
import { extractNotes, estimateTempo, loadPrecomputed, runModel, type Activations } from './lib/transcribe'
import { buildScore } from './lib/score'
import { copySvg, fileSlug, pickExportFolder, rasterize } from './lib/export'
import { PAGE_FORMATS, paginate, renderPage, type PosterParams } from './lib/pages'
import { Pager } from './components/Pager'
import { applyGravity, type GravityParams } from './lib/gravity'
import type { WaveParams } from './lib/wave'

const DEFAULT_TRACK = 'nikis-rhapsody'
type Mode = 'sheet' | 'wave'

const KEYS =['C', 'G', 'D', 'A', 'E', 'B', 'F#', 'F', 'Bb', 'Eb', 'Ab', 'Db', 'Gb', 'Am', 'Em', 'Bm', 'Dm', 'Gm', 'Cm', 'Fm']

export function App() {
  const [audio, setAudio] = useState<DecodedAudio | null>(null)
  const [act, setAct] = useState<Activations | null>(null)
  const [progress, setProgress] = useState<number | null>(null)
  const [status, setStatus] = useState('Drop an audio file to begin')
  const [over, setOver] = useState(false)
  const [page, setPage] = useState(0)
  const fileInput = useRef<HTMLInputElement>(null)
  const offscreen = useRef<HTMLDivElement>(null)

  // Sheet = staves and pages; Wave = rays of notes. Wave's controls sit first in the panel and open with the mode.
  const [mode, setMode] = useState<Mode>(() => {
    try { return localStorage.getItem('ts-mode') === 'wave' ? 'wave' : 'sheet' } catch { return 'sheet' }
  })
  const wvc = useDialKitController('Wave', {
    origin: { x: [0.39, 0, 1, 0.005], y: [0.72, 0, 1, 0.005] },
    fan: { direction: [-80, -180, 180, 1], spread: [360, 10, 360, 1], rays: [31, 1, 48, 1] },
    reach: { inner: [0, 0, 600, 1], outer: [1760, 100, 3000, 10] },
    notes: {
      size: [21, 10, 160, 1],
      grow: [1.3, 0, 3, 0.05],
      spacing: [1.25, 0.6, 6, 0.05],
      stagger: [1, 0, 1, 0.05],
      accidentals: false,
    },
    melody: { motif: [4, 1, 16, 1], songOffset: [0, 0, 400, 1], pitch: [0, 0, 12, 0.1] },
    wobble: { amount: [0, 0, 80, 1], length: [220, 30, 1000, 5] },
    rotation: { followRay: true, tilt: [0, -180, 180, 1], spin: [18, -90, 90, 1] },
  }, { id: 'ts-wave', persist: true, defaultCollapsed: true })
  const wv = wvc.values
  useEffect(() => {
    wvc.setOpen(mode === 'wave')
    try { localStorage.setItem('ts-mode', mode) } catch { /* private window */ }
    setPage(0)
  }, [mode]) // eslint-disable-line react-hooks/exhaustive-deps
  const wave: WaveParams = useMemo(() => ({
    on: mode === 'wave',
    originX: wv.origin.x, originY: wv.origin.y,
    direction: wv.fan.direction, spread: wv.fan.spread, rays: wv.fan.rays,
    inner: wv.reach.inner, reach: wv.reach.outer,
    noteSize: wv.notes.size, grow: wv.notes.grow, spacing: wv.notes.spacing, stagger: wv.notes.stagger, accidentals: wv.notes.accidentals,
    motif: wv.melody.motif, songOffset: wv.melody.songOffset, pitch: wv.melody.pitch,
    wobble: wv.wobble.amount, wobbleLength: wv.wobble.length,
    followRay: wv.rotation.followRay, tilt: wv.rotation.tilt, spin: wv.rotation.spin,
  }), [wv, mode])

  const tr = useDialKit('Transcription', {
    onsetThreshold: [0.5, 0.05, 0.95, 0.01],
    frameThreshold: [0.3, 0.05, 0.95, 0.01],
    minNoteLength: [11, 1, 60, 1],
    inferOnsets: true,
    melodiaTrick: true,
    pitchRange: { low: [21, 21, 108, 1], high: [108, 21, 108, 1] },
  }, { id: 'ts-transcription', persist: true })

  const sc = useDialKitController('Score', {
    bpm: [100, 40, 220, 1],
    estimateTempo: { type: 'action', label: 'Estimate tempo from onsets' },
    grid: { type: 'select', options: [{ value: '4', label: 'Quarter' }, { value: '8', label: 'Eighth' }, { value: '16', label: 'Sixteenth' }], default: '8' },
    beatsPerBar: { type: 'select', options: ['2', '3', '4', '6'], default: '4' },
    key: { type: 'select', options: KEYS, default: 'C' },
    splitPoint: [60, 36, 84, 1],
    maxChord: [4, 1, 8, 1],
    region: { start: [0, 0, 600, 0.5], length: [30, 2, 600, 0.5] },
  }, {
    id: 'ts-score',
    persist: true,
    onAction: (path) => {
      if (path === 'estimateTempo' && act) {
        const v = sc.getValues()
        const notes = extractNotes(act, noteParamsFrom(tr))
        const bpm = estimateTempo(notes.filter((n) => n.startTimeSeconds >= v.region.start && n.startTimeSeconds < v.region.start + v.region.length))
        sc.setValue('bpm', bpm)
        setStatus(`Estimated ${bpm} BPM`)
      }
    },
  })

  const po = useDialKitController('Page', {
    format: { type: 'select', options: Object.keys(PAGE_FORMATS), default: 'A4 portrait' },
    layout: { type: 'select', options: [{ value: 'book', label: 'Pages — paginate' }, { value: 'fit', label: 'Poster — fit on one page' }], default: 'book' },
    margin: [40, 0, 400, 1],
    scale: [0.67, 0.25, 3, 0.01],
    staffSpacing: [10, 4, 30, 0.5],
    measuresPerLine: [6, 1, 12, 1],
    staffGap: [33, 0, 300, 1],
    systemGap: [29, 0, 300, 1],
    lines: { staffLineWidth: [1, 0.25, 8, 0.25], stemWidth: [1.5, 0.25, 8, 0.25] },
    colors: {
      background: { type: 'color', default: '#ffffff' },
      staff: { type: 'color', default: '#b8b8b8' },
      notes: { type: 'color', default: '#2a2a2a' },
      rests: { type: 'color', default: '#9a9a9a' },
    },
    show: {
      clef: true, time: false, key: true, barlines: false, staffLines: true,
      beams: false, rests: false, brace: true, ledger: false,
    },
  }, { id: 'ts-page-light', persist: true })

  const raf = useRef<number | null>(null)
  const simDuration = useRef(3)
  const onDuration = useCallback((d: number) => { simDuration.current = d }, [])
  const stopDrop = useCallback(() => { if (raf.current !== null) cancelAnimationFrame(raf.current); raf.current = null }, [])

  const gr = useDialKitController('Gravity', {
    on: false,
    time: [0, 0, 1, 0.001],
    drop: { type: 'action', label: 'Drop' },
    reset: { type: 'action', label: 'Reset' },
    gravity: [2000, 200, 8000, 10],
    bounce: [0.2, 0, 0.9, 0.01],
    tumble: [0.6, 0, 1, 0.01],
    pileWidth: [0.28, 0.05, 1.5, 0.01],
    depth: [0.6, 0, 1, 0.01],
    pour: [1.5, 0, 8, 0.1],
    seed: [1, 1, 999, 1],
  }, {
    id: 'ts-gravity',
    persist: true,
    onAction: (path) => {
      stopDrop()
      if (path === 'reset') { gr.setValue('time', 0); return }
      if (path === 'drop') {
        gr.setValue('on', true)
        gr.setValue('time', 0)
        const t0 = performance.now()
        const tick = (now: number) => {
          const t = Math.min(1, (now - t0) / 1000 / simDuration.current)
          gr.setValue('time', t)
          raf.current = t < 1 ? requestAnimationFrame(tick) : null
        }
        raf.current = requestAnimationFrame(tick)
      }
    },
  })
  const gravity: GravityParams = gr.values
  useEffect(() => stopDrop, [stopDrop])

  const ex = useDialKitController('Export', {
    copySvg: { type: 'action', label: 'Copy SVG — this page' },
    resolution: { type: 'select', options: [{ value: '1', label: '1×' }, { value: '2', label: '2×' }, { value: '3', label: '3×' }, { value: '4', label: '4×' }], default: '2' },
    pngPage: { type: 'action', label: 'Save PNG — this page…' },
    pngAll: { type: 'action', label: 'Save PNGs — all pages…' },
  }, {
    id: 'ts-export',
    onAction: async (path) => {
      const host = offscreen.current
      if (!host || !score || !pages.length) { flash('Nothing to export yet'); return }
      const current = Math.min(Math.max(page, 0), pages.length - 1)
      const render = async (i: number) => {
        const svg = renderPage(host, score, poster, pages, i)
        await applyGravity(svg, score, poster, gravity)
        return svg
      }

      if (path === 'copySvg') {
        try {
          await copySvg(() => render(current))
          flash(`Copied page ${current + 1} as SVG. Paste into Figma, Illustrator or a text editor.`)
        } catch (e) {
          flash(`Couldn't copy: ${(e as Error).message}`)
        } finally {
          host.innerHTML = ''
        }
        return
      }

      // Ask for the folder first, while we still have the click's user activation.
      let target
      try {
        target = await pickExportFolder()
      } catch (e) {
        flash(`Couldn't open folder: ${(e as Error).message}`)
        return
      }
      if (!target) return // cancelled
      const indices = path === 'pngAll' ? pages.map((_, i) => i) : [current]
      const scale = Number(ex.getValues().resolution)
      const base = fileSlug(audio?.name ?? 'score')
      try {
        for (const [n, i] of indices.entries()) {
          flash(indices.length > 1 ? `Saving page ${n + 1} of ${indices.length}…` : `Saving page ${i + 1}…`, 0)
          const blob = await rasterize(await render(i), scale, poster.background)
          const g = (wave.on ? '-wave' : '') + (gravity.on ? `-gravity${Math.round(gravity.time * 100)}` : '')
          await target.save(`${base}-p${String(i + 1).padStart(2, '0')}${g}@${scale}x.png`, blob)
          if (target.label === 'Downloads') await new Promise((r) => setTimeout(r, 250)) // browsers drop rapid sequential downloads
        }
        flash(indices.length > 1
          ? `Saved ${indices.length} PNGs to ${target.label}`
          : `Saved page ${indices[0] + 1} as PNG to ${target.label}`)
      } catch (e) {
        flash(`Export failed: ${(e as Error).message}`)
      } finally {
        host.innerHTML = ''
      }
    },
  })

  const [notice, setNotice] = useState<string | null>(null)
  const noticeTimer = useRef<number | undefined>(undefined)
  const flash = useCallback((msg: string, ms = 4000) => {
    window.clearTimeout(noticeTimer.current)
    setNotice(msg)
    if (ms) noticeTimer.current = window.setTimeout(() => setNotice(null), ms)
  }, [])

  const load = useCallback(async (file: File) => {
    try {
      setStatus(`Decoding ${file.name}…`)
      setAct(null)
      setPage(0)
      const decoded = await decodeAudioFile(file)
      setAudio(decoded)
      setStatus(`Transcribing ${file.name}…`)
      setProgress(0)
      const a = await runModel(decoded.samples, (p) => setProgress(p))
      setAct(a)
      setProgress(null)
      setStatus(`${file.name} · ${decoded.duration.toFixed(1)}s`)
      sc.setValue('region.length', Math.ceil(decoded.duration))
    } catch (e) {
      setProgress(null)
      setStatus(`Failed: ${(e as Error).message}`)
    }
  }, [sc])

  // Default track: precomputed activations, so nothing to upload and no model run.
  const loadedDefault = useRef(false)
  useEffect(() => {
    if (loadedDefault.current) return
    loadedDefault.current = true
    setStatus(`Loading ${DEFAULT_TRACK}…`)
    loadPrecomputed(DEFAULT_TRACK)
      .then((t) => {
        setAudio((cur) => cur ?? { name: t.name, samples: new Float32Array(0), duration: t.duration, sampleRate: 22050 })
        setAct((cur) => cur ?? t.act)
        setStatus(`${t.name} · ${t.duration.toFixed(1)}s`)
      })
      .catch((e) => setStatus(`Couldn't load the default track (${(e as Error).message}). Drop an audio file to begin.`))
  }, [])

  useEffect(() => {
    const prevent = (e: DragEvent) => e.preventDefault()
    window.addEventListener('dragover', prevent)
    window.addEventListener('drop', prevent)
    return () => { window.removeEventListener('dragover', prevent); window.removeEventListener('drop', prevent) }
  }, [])

  const notes = useMemo(() => (act ? extractNotes(act, noteParamsFrom(tr)) : []), [act, tr])
  const s = sc.values
  const score = useMemo(() => (act ? buildScore(notes, {
    bpm: s.bpm,
    grid: Number(s.grid) as 4 | 8 | 16,
    beatsPerMeasure: Number(s.beatsPerBar),
    splitMidi: s.splitPoint,
    maxChord: s.maxChord,
    startSec: s.region.start,
    endSec: s.region.start + s.region.length,
  }) : null), [act, notes, s])

  const p = po.values
  const [w, h] = PAGE_FORMATS[p.format] ?? PAGE_FORMATS['A4 portrait']
  const poster: PosterParams = useMemo(() => ({
    width: w, height: h, margin: p.margin, scale: p.scale, fit: p.layout === 'fit',
    staffSpacing: p.staffSpacing, measuresPerLine: p.measuresPerLine,
    staffGap: p.staffGap, systemGap: p.systemGap,
    staffLineWidth: p.lines.staffLineWidth, stemWidth: p.lines.stemWidth,
    background: p.colors.background, staffColor: p.colors.staff, noteColor: p.colors.notes, restColor: p.colors.rests,
    keySignature: s.key,
    showClef: p.show.clef, showTime: p.show.time, showKey: p.show.key, showBarlines: p.show.barlines,
    showStaffLines: p.show.staffLines, showBeams: p.show.beams, showRests: p.show.rests, showBrace: p.show.brace, showLedger: p.show.ledger,
    wave,
  }), [p, w, h, s.key, wave])

  const pages = useMemo(() => paginate(score, poster), [score, poster])
  useEffect(() => { setPage((cur) => Math.min(cur, Math.max(pages.length - 1, 0))) }, [pages.length])

  return (
    <div className="app">
      <div className="hud">
        <div className="hud-head">
          <h1>TunerSheets</h1>
          <button onClick={() => fileInput.current?.click()}>Open audio…</button>
          <input ref={fileInput} type="file" accept="audio/*" hidden onChange={(e) => e.target.files?.[0] && load(e.target.files[0])} />
        </div>
        <div className="mode" role="tablist" aria-label="Mode">
          {(['sheet', 'wave'] as const).map((m) => (
            <button key={m} role="tab" aria-selected={mode === m} className={mode === m ? 'active' : ''} onClick={() => setMode(m)}>
              {m === 'sheet' ? 'Sheet' : 'Wave'}
            </button>
          ))}
        </div>
        <div className="hud-body">
          <div className="status">{status}</div>
          {score && (
            <div className="meta">
              <span>{score.noteCount} notes</span>
              <span>{score.measures.length} bars</span>
              <span>{pages.length} {pages.length === 1 ? 'page' : 'pages'}</span>
            </div>
          )}
          {notice && <div className="notice" role="status">{notice}</div>}
          {progress !== null && <div className="progress"><div style={{ width: `${Math.round(progress * 100)}%` }} /></div>}
        </div>
      </div>
      <div
        className="stage"
        onDragEnter={() => setOver(true)}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { setOver(false); const f = e.dataTransfer.files?.[0]; if (f) load(f) }}
      >
        {act ? (
          <Pager score={score} poster={poster} pages={pages} page={page} onPage={setPage} gravity={gravity} onDuration={onDuration} />
        ) : (
          <div className={`drop${over ? ' over' : ''}`}>
            <div>
              <div>Drop an audio file here</div>
              <div style={{ marginTop: 8 }}>Transcribed right in your browser. Nothing leaves your machine.</div>
            </div>
          </div>
        )}
      </div>
      <div ref={offscreen} className="offscreen" />
    </div>
  )
}

function noteParamsFrom(tr: { onsetThreshold: number; frameThreshold: number; minNoteLength: number; inferOnsets: boolean; melodiaTrick: boolean; pitchRange: { low: number; high: number } }) {
  return {
    onsetThreshold: tr.onsetThreshold,
    frameThreshold: tr.frameThreshold,
    minNoteLengthFrames: tr.minNoteLength,
    inferOnsets: tr.inferOnsets,
    melodiaTrick: tr.melodiaTrick,
    minMidi: Math.min(tr.pitchRange.low, tr.pitchRange.high),
    maxMidi: Math.max(tr.pitchRange.low, tr.pitchRange.high),
  }
}
