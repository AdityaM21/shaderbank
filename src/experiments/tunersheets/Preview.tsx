import { useEffect, useRef } from 'react'
import { paginate, renderPage, type PosterParams } from './lib/pages'
import type { Score, ScoreEvent } from './lib/score'

// Gallery-only: a static card thumbnail. Not part of the original app.

const ev = (ticks: number, ...midis: number[]): ScoreEvent => ({ ticks, midis })

/** Four bars in C, eighth-note grid (1 tick = an eighth), in the shape lib/score.ts emits. */
const PHRASE: Score = {
  ticksPerBeat: 2,
  ticksPerMeasure: 8,
  noteCount: 34,
  measures: [
    { treble: [ev(2, 64, 72), ev(1, 67), ev(1, 72), ev(2, 76), ev(1, 74), ev(1, 72)], bass: [ev(4, 48, 55), ev(4, 52, 55)] },
    { treble: [ev(3, 69, 77), ev(1, 76), ev(2, 72), ev(2, 69)], bass: [ev(2, 41), ev(2, 48), ev(4, 45, 53)] },
    { treble: [ev(1, 67), ev(1, 71), ev(1, 74), ev(1, 79), ev(2, 77), ev(2, 74)], bass: [ev(4, 43, 50), ev(2, 47), ev(2, 43)] },
    { treble: [ev(2, 76), ev(2, 72), ev(4, 64, 67, 72)], bass: [ev(2, 48), ev(2, 43), ev(4, 36, 48)] },
  ],
}

// The app's default Page panel values, on a small landscape sheet.
const POSTER: PosterParams = {
  width: 480, height: 300, margin: 22, scale: 0.72, fit: false,
  staffSpacing: 10, measuresPerLine: 2, staffGap: 33, systemGap: 29,
  staffLineWidth: 1, stemWidth: 1.5,
  background: '#ffffff', staffColor: '#b8b8b8', noteColor: '#2a2a2a', restColor: '#9a9a9a',
  keySignature: 'C',
  showClef: true, showTime: false, showKey: true, showBarlines: false, showStaffLines: true,
  showBeams: false, showRests: false, showBrace: true, showLedger: false,
}

export default function Preview() {
  const host = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let live = true
    const draw = () => {
      const el = host.current
      if (!live || !el) return
      try {
        const svg = renderPage(el, PHRASE, POSTER, paginate(PHRASE, POSTER), 0)
        svg.style.width = '100%' // the viewBox keeps the drawing in proportion
        svg.style.height = '100%'
      } catch (e) { console.error(e) }
    }
    // VexFlow lays out with glyph metrics, so wait for its music font before drawing.
    document.fonts.load('30px Bravura').then(draw, draw)
    return () => { live = false }
  }, [])

  return (
    <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center',
      background: 'radial-gradient(ellipse at center, #1c1c1c 0%, #0f0f0f 75%)' }}>
      <div ref={host} className="page" style={{ width: '80%', aspectRatio: `${POSTER.width} / ${POSTER.height}`, background: POSTER.background,
        borderRadius: 2, boxShadow: '0 12px 32px rgba(0,0,0,.6), 0 1px 4px rgba(0,0,0,.4)' }} />
    </div>
  )
}
