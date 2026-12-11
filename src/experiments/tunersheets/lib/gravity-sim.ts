import Matter from 'matter-js'

const { Engine, Bodies, Body, Composite, Sleeping } = Matter

/** Pure physics for gravity mode. No DOM: runs in a worker (or a test). */

export interface Part { x: number; y: number; w: number; h: number }

export interface PieceInput {
  parts: Part[] // collision boxes in page units, already perspective-scaled about (ox, oy)
  ox: number; oy: number // bounding-box centre on the page
  layer: number
  t0: number // release time in seconds
}

export interface SimInput {
  pieces: PieceInput[]
  left: number; right: number; floor: number // page bounds in page units
  layers: number
  gravity: number // page units / s²
  bounce: number
  tumble: number
  pileSigma: number // page units; landing points are spread around the centre line with this standard deviation
  seed: number
}

export interface SimOutput {
  fps: number
  frameCount: number
  /** frameCount × pieces × 3 (x, y, angle) */
  frames: Float32Array
  /** rest centroid of every piece (rotation pivot) */
  centroids: Float32Array
}

export const FPS = 60
const MAX_SECONDS = 12

export function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function simulate(input: SimInput, shouldStop: () => boolean = () => false): SimOutput {
  const { pieces, left, right, floor, layers, bounce, tumble, pileSigma, seed } = input
  const rand = mulberry32(seed)
  const centre = (left + right) / 2
  const engine = Engine.create({ enableSleeping: true, positionIterations: 4, velocityIterations: 3 })
  const world = engine.world
  engine.gravity.y = Math.max(1, input.gravity) / 1000 // matter's default scale (0.001) makes gravity.y = 1 ≈ 1000 units/s² at 60 fps
  engine.gravity.scale = 0.001

  const layerCategory = (k: number) => 1 << (k + 1)
  for (let k = 0; k < layers; k++) {
    const groundY = floor // one surface: every depth layer rests on the same ground at the foot of the page
    const cat = layerCategory(k)
    const filter = { category: cat, mask: cat }
    Composite.add(world, [
      Bodies.rectangle(centre, groundY + 50, right - left + 400, 100, { isStatic: true, friction: 0.9, collisionFilter: filter }),
      Bodies.rectangle(left - 50, groundY - 400, 100, 2000, { isStatic: true, collisionFilter: filter }),
      Bodies.rectangle(right + 50, groundY - 400, 100, 2000, { isStatic: true, collisionFilter: filter }),
    ])
  }

  const bodies = pieces.map((p) => {
    const body = Body.create({
      parts: p.parts.map((r) => Bodies.rectangle(r.x + r.w / 2, r.y + r.h / 2, Math.max(1.5, r.w), Math.max(1.5, r.h))),
      friction: 1, // sticky, so the heap keeps steep slopes instead of slumping flat
      frictionStatic: 3,
      restitution: bounce,
      density: 0.002,
      collisionFilter: { category: layerCategory(p.layer), mask: 0 }, // collides with nothing until released
      isSleeping: true,
    })
    Composite.add(world, body)
    return body
  })
  const centroids = new Float32Array(bodies.length * 2)
  bodies.forEach((b, i) => { centroids[i * 2] = b.position.x; centroids[i * 2 + 1] = b.position.y })

  // Every piece is thrown toward a landing point near the centre line. The points follow a bell
  // curve, so more notes land in the middle than at the edges and the heap peaks there.
  const aims = pieces.map(() => {
    const u = 1 - rand(), v = rand()
    const gauss = Math.max(-2.5, Math.min(2.5, Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)))
    return Math.max(left + 10, Math.min(right - 10, centre + gauss * pileSigma))
  })
  const gFrame = Math.max(1, input.gravity) / (FPS * FPS) // page units per frame²
  const AIR = 0.01 // matter's default frictionAir: fraction of velocity lost per frame

  const lastRelease = pieces.reduce((m, p) => Math.max(m, p.t0), 0)
  const maxFrames = Math.ceil((MAX_SECONDS + lastRelease) * FPS)
  const chunks: Float32Array[] = []
  const dt = 1000 / FPS
  let released = 0
  let frameCount = 0
  // A piece that has been nearly still for a moment while resting on something solid is frozen where it lies. Without this the
  // heap never quite rests: it jitters, creeps outward and slumps flat over a few seconds.
  const releasedAt = new Int32Array(pieces.length)
  const calm = new Uint8Array(pieces.length)
  let frozen = 0
  for (let f = 0; f < maxFrames; f++) {
    if (shouldStop()) break
    const now = f / FPS
    while (released < pieces.length && pieces[released].t0 <= now) {
      const b = bodies[released]
      b.collisionFilter.mask = layerCategory(pieces[released].layer)
      Sleeping.set(b, false)
      releasedAt[released] = f
      // sideways speed that carries it to its aim in the time it takes to fall to its ground (allowing for air drag)
      const n = Math.max(8, Math.sqrt((2 * Math.max(20, floor - b.position.y)) / gFrame))
      Body.setVelocity(b, { x: ((aims[released] - b.position.x) * AIR) / (1 - Math.pow(1 - AIR, n)), y: 0 })
      Body.setAngularVelocity(b, (rand() * 2 - 1) * 0.12 * tumble)
      released++
    }
    // gentle correction toward the aim while it is still falling
    for (let i = 0; i < released; i++) {
      const b = bodies[i]
      if (b.isStatic || b.isSleeping || b.velocity.y < 0.3) continue
      Body.applyForce(b, b.position, { x: (aims[i] - b.position.x) * b.mass * 0.00001, y: 0 })
    }
    Engine.update(engine, dt)
    // Freeze only what is held up: touching the ground, a wall, or a piece that is already frozen.
    // Support therefore always chains down to the floor, so nothing can be left hanging in the air.
    const held = new Set<number>()
    for (const pair of engine.pairs.list) {
      if (!pair.isActive) continue
      const A = pair.bodyA.parent, B = pair.bodyB.parent
      if (A.isStatic && !B.isStatic) held.add(B.id)
      else if (B.isStatic && !A.isStatic) held.add(A.id)
    }
    for (let i = 0; i < released; i++) {
      const b = bodies[i]
      if (b.isStatic || f - releasedAt[i] < 12) continue
      const still = held.has(b.id) && Math.hypot(b.velocity.x, b.velocity.y) < 0.5 && Math.abs(b.angularVelocity) < 0.012
      calm[i] = still ? calm[i] + 1 : 0
      if (calm[i] >= 8) { Body.setStatic(b, true); frozen++ }
    }
    const frame = new Float32Array(bodies.length * 3)
    bodies.forEach((b, i) => { frame[i * 3] = b.position.x; frame[i * 3 + 1] = b.position.y; frame[i * 3 + 2] = b.angle })
    chunks.push(frame)
    frameCount++
    if (released === pieces.length && f > 30 && (frozen === pieces.length || bodies.every((b) => b.isSleeping || b.isStatic))) break
  }

  const frames = new Float32Array(frameCount * bodies.length * 3)
  chunks.forEach((c, i) => frames.set(c, i * bodies.length * 3))
  return { fps: FPS, frameCount, frames, centroids }
}
