import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'motion/react'
import { renderPage, type Page, type PosterParams } from '../lib/pages'
import { buildGravity, type GravityJob, type GravityParams, type GravitySim } from '../lib/gravity'
import type { Score } from '../lib/score'

interface PageViewProps {
  score: Score | null; poster: PosterParams; pages: Page[]; index: number; gravity: GravityParams
  onDuration?: (seconds: number) => void
}

/** One rendered page. Re-renders only when its inputs change; gravity `time` only re-poses the notes. */
export const PageView = memo(function PageView({ score, poster, pages, index, gravity, onDuration }: PageViewProps) {
  const host = useRef<HTMLDivElement>(null)
  const svgRef = useRef<SVGSVGElement | null>(null)
  const sim = useRef<GravitySim | null>(null)
  const timeRef = useRef(gravity.time)
  timeRef.current = gravity.time
  const { on, gravity: g, bounce, tumble, pileWidth, depth, pour, seed } = gravity

  // 1. Draw the sheet. Only when the music or page settings change.
  const [drawn, setDrawn] = useState(0)
  useLayoutEffect(() => {
    if (!host.current) return
    sim.current = null
    try { svgRef.current = renderPage(host.current, score, poster, pages, index) } catch (e) { console.error(e); svgRef.current = null }
    setDrawn((n) => n + 1)
  }, [score, poster, pages, index])

  // 2. Simulate on the drawn sheet. Measuring ignores transforms, so a re-run on the same SVG is fine.
  useLayoutEffect(() => {
    const svg = svgRef.current
    if (!svg) return
    sim.current = null
    if (!on) {
      svg.querySelectorAll<SVGGElement>('g.vf-stavenote[transform], g.vf-beam[transform]').forEach((el) => el.removeAttribute('transform'))
      return
    }
    // physics runs in a worker; the sheet keeps its last pose until the result lands
    const job: GravityJob = buildGravity(svg, score, poster, { on, gravity: g, bounce, tumble, pileWidth, depth, pour, seed, time: timeRef.current })
    job.result.then((s) => {
      if (!s) return
      sim.current = s
      s.apply(timeRef.current)
      onDuration?.(s.duration)
    })
    return () => job.cancel()
  }, [drawn, score, poster, on, g, bounce, tumble, pileWidth, depth, pour, seed, onDuration])

  // 3. Scrub.
  useLayoutEffect(() => { sim.current?.apply(gravity.time) }, [gravity.time])
  return <div ref={host} className="page" style={{ width: poster.width, height: poster.height, background: poster.background }} />
})

interface PagerProps {
  score: Score | null
  poster: PosterParams
  pages: Page[]
  page: number
  onPage: (n: number) => void
  gravity: GravityParams
  onDuration?: (seconds: number) => void
}

/** Shows one sheet at a time, centered, with prev/next controls and arrow-key navigation. */
export function Pager({ score, poster, pages, page, onPage, gravity, onDuration }: PagerProps) {
  const wrap = useRef<HTMLDivElement>(null)
  const [fit, setFit] = useState(1)
  const dir = useRef<1 | -1>(1)
  const prev = useRef(page)
  if (page !== prev.current) { dir.current = page > prev.current ? 1 : -1; prev.current = page }

  const W = poster.width, H = poster.height
  const total = pages.length
  const index = Math.min(Math.max(page, 0), Math.max(total - 1, 0))

  // scale a single sheet to fit the stage, leaving room for the panel on the right
  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => {
      const { width, height } = e.contentRect
      setFit(Math.min((width - 96 - 300) / W, (height - 120) / H, 1.5))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [W, H])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t?.tagName === 'INPUT' || t?.tagName === 'TEXTAREA' || t?.isContentEditable) return
      if (e.key === 'ArrowRight') onPage(Math.min(total - 1, index + 1))
      if (e.key === 'ArrowLeft') onPage(Math.max(0, index - 1))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [index, total, onPage])

  return (
    <div className="pager" ref={wrap}>
      <div className="pager-box" style={{ width: W * fit, height: H * fit }}>
        <AnimatePresence initial={false} custom={dir.current}>
          <motion.div
            key={index}
            className="pager-scale sheet"
            custom={dir.current}
            variants={{
              enter: (d: number) => ({ x: d * 40, opacity: 0 }),
              center: { x: 0, opacity: 1 },
              exit: (d: number) => ({ x: d * -40, opacity: 0 }),
            }}
            initial="enter"
            animate="center"
            exit="exit"
            transition={{ type: 'spring', visualDuration: 0.35, bounce: 0 }}
            style={{ scale: fit, width: W, height: H }}
          >
            {total > 0
              ? <PageView score={score} poster={poster} pages={pages} index={index} gravity={gravity} onDuration={onDuration} />
              : <div className="page blank" style={{ width: W, height: H }} />}
          </motion.div>
        </AnimatePresence>
      </div>
      {total > 1 && (
        <div className="pager-nav">
          <button disabled={index === 0} onClick={() => onPage(index - 1)}>←</button>
          <span>Page {index + 1} of {total}</span>
          <button disabled={index >= total - 1} onClick={() => onPage(index + 1)}>→</button>
        </div>
      )}
    </div>
  )
}
