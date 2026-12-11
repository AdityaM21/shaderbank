import * as THREE from "three/webgpu";
import {
  Fn,
  If,
  Loop,
  Return,
  abs,
  atan,
  atomicAdd,
  atomicLoad,
  atomicStore,
  cameraViewMatrix,
  clamp,
  dot,
  float,
  floor,
  hash,
  mx_noise_float,
  instanceIndex,
  instancedArray,
  int,
  length,
  max,
  mix,
  normalize,
  positionLocal,
  select,
  sign,
  smoothstep,
  sqrt,
  step,
  uint,
  uniform,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
  vertexIndex,
} from "three/tsl";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { captureFrame } from "../../lib/captureFrame.js";

// The ground is a square of side 2 * HALF, covered by a GRID x GRID heightfield
// of sand. Grains never collide with each other: they land on the heightfield,
// add to it, and from then on ride its surface.
export const GRID = 768;
const CELLS = GRID * GRID;
export const HALF = 5;
export const CELL = (2 * HALF) / GRID;
export const MAX_GRAINS = 1000000;

// Grain state, kept in position.w.
const FLYING = 0;
const RESTING = 1;

// Slumping looks at 16 neighbours. With only the nearest 8, slopes settle into
// octagons; the knight's-move cells round them off.
const NEIGHBOURS = [];
for (let dy = -2; dy <= 2; dy++) {
  for (let dx = -2; dx <= 2; dx++) {
    const reach = Math.hypot(dx, dy);
    if (reach > 0 && reach < 2.5 && reach !== 2) NEIGHBOURS.push([dx, dy]);
  }
}
// Cells this close to the edge keep their height and take no grains, so
// every neighbour read is in range.
const MARGIN = 2;

const FOV = 35;
// The camera looks straight down from the height at which the ground just
// fills the wider side of the frame.
function topView(aspect) {
  const half = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
  return (HALF * 0.97) / (half * Math.max(aspect, 1));
}

export async function createSand({ mount, liveRef, preview = false }) {
  if (!navigator.gpu) throw new Error("WebGPU is not available in this browser.");

  const renderer = new THREE.WebGPURenderer({
    antialias: false,
    alpha: false,
    powerPreference: "high-performance",
  });
  await renderer.init();
  if (renderer.backend.isWebGPUBackend !== true) {
    renderer.dispose();
    throw new Error("WebGPU is not available in this browser.");
  }

  const canvas = renderer.domElement;
  canvas.style.cssText = "display:block;width:100%;height:100%";
  mount.appendChild(canvas);

  // ---------------------------------------------------------------- state

  // position: xyz + state. motion: velocity while flying; while resting,
  // w holds the seconds since the grain landed.
  const position = instancedArray(MAX_GRAINS, "vec4");
  const motion = instancedArray(MAX_GRAINS, "vec4");
  const heightA = instancedArray(CELLS, "float");
  const heightB = instancedArray(CELLS, "float");
  const light = instancedArray(CELLS, "float");
  // 1 where the wind is allowed to dig: it strips sand there and nowhere else.
  const scour = instancedArray(CELLS, "float");
  // Emboss mode: the relief of two pieces of artwork, in height units. The
  // surface shows one, then a drift of sand buries it and uncovers the other.
  // The landscape as it was laid down: dunes and ripples, before any effect.
  const base = instancedArray(CELLS, "float");
  const stampA = instancedArray(CELLS, "float");
  const stampB = instancedArray(CELLS, "float");
  // Grains landed (+) or lifted by wind (-) per cell this frame.
  const deposit = instancedArray(CELLS, "int").toAtomic();

  const u = {
    dt: uniform(0),
    seed: uniform(0, "uint"),
    count: uniform(0, "uint"),
    scouring: uniform(0),
    time: uniform(0),
    stampFlip: uniform(0),
    stampProgress: uniform(0),
    bedDepth: uniform(0.5),
    driftHeight: uniform(0.1),
    radial: uniform(1),
    clearing: uniform(1.8),
    // Half-extents of the sheet of sand that is shown: the frame's shape.
    sheet: uniform(new THREE.Vector2(HALF, HALF)),
    // Blow mode: the level the wind digs down to, and how uneven that is.
    digDepth: uniform(0.04),
    embossDepth: uniform(-0.05),
    flatten: uniform(0),
    floorBrightness: uniform(1),
    gravity: uniform(9.8),
    grainHeight: uniform(0.012),
    tanRepose: uniform(0.65),
    relaxRate: uniform(0.1),
    slideSpeed: uniform(1.5),
    rollDistance: uniform(3),
    wind: uniform(0),
    windVelocity: uniform(new THREE.Vector2()),
    windDirection: uniform(new THREE.Vector2(1, 0)),
    erosion: uniform(0.5),
    hop: uniform(1.2),
    tanShadow: uniform(0.27),
    stickOnSand: uniform(0.6),
    stickOnBare: uniform(0.4),
    lightDirection: uniform(new THREE.Vector3(0, 1, 0)),
    ambient: uniform(0.06),
    relief: uniform(1),
    shadowSoftness: uniform(0.06),
    size: uniform(0.03),
    elongation: uniform(2.4),
    sizeVariance: uniform(0.3),
    sand: uniform(new THREE.Color()),
    accent: uniform(new THREE.Color()),
    accentAmount: uniform(0.12),
    ground: uniform(new THREE.Color()),
    surfaceBrightness: uniform(0.5),
    // The key light (sun or moon) and the fill that reaches into its shade.
    keyLight: uniform(new THREE.Color(1, 1, 1)),
    fillLight: uniform(new THREE.Color(0, 0, 0)),
  };

  // ------------------------------------------------------------- helpers

  const cellIndex = (xz) => {
    const c = clamp(floor(xz.add(HALF).div(CELL)), MARGIN, GRID - 1 - MARGIN);
    return uint(c.y).mul(uint(GRID)).add(uint(c.x));
  };

  // Bilinear read of a grid buffer at a ground position.
  const sample = (buffer, xz) => {
    const g = clamp(xz.add(HALF).div(CELL).sub(0.5), 0, GRID - 1.001).toVar();
    const corner = floor(g).toVar();
    const f = g.sub(corner).toVar();
    const base = uint(corner.y).mul(uint(GRID)).add(uint(corner.x)).toVar();
    const low = mix(buffer.element(base), buffer.element(base.add(uint(1))), f.x);
    const high = mix(
      buffer.element(base.add(uint(GRID))),
      buffer.element(base.add(uint(GRID + 1))),
      f.x,
    );
    return mix(low, high, f.y);
  };

  // 1 where higher sand upwind shelters this spot from the wind. Sheltered
  // sand is never lifted and always catches what lands on it, which is what
  // builds the steep lee face of a dune.
  const sheltered = (xz) => {
    const here = sample(heightA, xz).toVar();
    const steepest = float(0).toVar();
    Loop(10, ({ i }) => {
      const reach = float(i).add(1).mul(0.08).toVar();
      const upwind = sample(heightA, xz.sub(u.windDirection.mul(reach)));
      steepest.assign(max(steepest, upwind.sub(here).div(reach)));
    });
    return step(u.tanShadow, steepest);
  };

  const cellX = () => instanceIndex.sub(instanceIndex.div(uint(GRID)).mul(uint(GRID)));
  const cellY = () => instanceIndex.div(uint(GRID));
  const onBorder = () => {
    const x = cellX().toVar();
    const y = cellY().toVar();
    const low = uint(MARGIN);
    const high = uint(GRID - 1 - MARGIN);
    return x.lessThan(low).or(x.greaterThan(high)).or(y.lessThan(low)).or(y.greaterThan(high));
  };

  // ------------------------------------------------------------- kernels

  const updateGrains = Fn(() => {
    If(instanceIndex.greaterThanEqual(u.count), () => {
      Return();
    });

    const p = position.element(instanceIndex);
    const m = motion.element(instanceIndex);
    const state = p.w.toVar();
    const random = (k) => hash(instanceIndex.add(u.seed).add(uint(k * 1000003)));

    If(state.lessThan(RESTING - 0.5), () => {
        const velocity = m.xyz.toVar();
        const push = u.windVelocity.sub(velocity.xz).mul(u.wind.mul(1.5).mul(u.dt));
        velocity.assign(
          vec3(
            velocity.x.add(push.x),
            velocity.y.sub(u.gravity.mul(u.dt)),
            velocity.z.add(push.y),
          ),
        );
        const next = p.xyz.add(velocity.mul(u.dt)).toVar();

        If(max(abs(next.x), abs(next.z)).greaterThan(HALF - CELL * MARGIN), () => {
          // Past the edge: come back in on the far side, so the field
          // keeps its grains.
          const span = (HALF - CELL * MARGIN) * 1.995;
          const limit = HALF - CELL * MARGIN;
          p.assign(
            vec4(
              next.x.sub(sign(next.x).mul(step(limit, abs(next.x))).mul(span)),
              next.y,
              next.z.sub(sign(next.z).mul(step(limit, abs(next.z))).mul(span)),
              FLYING,
            ),
          );
          m.assign(vec4(velocity, 0));
        }).Else(() => {
          const ground = sample(heightA, next.xz).toVar();
          If(next.y.lessThanEqual(ground), () => {
            // Without wind every grain stays where it lands. With wind it
            // may bounce on, more readily off bare ground than off sand.
            const stick = float(1).toVar();
            If(u.wind.greaterThan(0.5), () => {
              const onSand = select(
                ground.greaterThan(u.grainHeight),
                u.stickOnSand,
                u.stickOnBare,
              );
              stick.assign(select(sheltered(next.xz).greaterThan(0.5), float(1), onSand));
              // Nothing settles where the wind is digging.
              stick.mulAssign(float(1).sub(u.scouring.mul(step(0.5, sample(scour, next.xz)))));
            });
            If(random(8).lessThan(stick), () => {
              // Sand the wind has dug out is carried off, not piled up.
              atomicAdd(deposit.element(cellIndex(next.xz)), int(float(1).sub(u.scouring)));
              p.assign(vec4(next.x, ground, next.z, RESTING));
              m.assign(vec4(0));
            }).Else(() => {
              p.assign(vec4(next.x, ground.add(0.01), next.z, FLYING));
              m.assign(
                vec4(
                  mix(velocity.x, u.windVelocity.x, 0.5),
                  u.hop.mul(random(9).add(0.5)),
                  mix(velocity.z, u.windVelocity.y, 0.5),
                  0,
                ),
              );
            });
          }).Else(() => {
            p.assign(vec4(next, FLYING));
            m.assign(vec4(velocity, 0));
          });
        });
      })
      .Else(() => {
        const age = m.w.add(u.dt).toVar();
        const xz = p.xz.toVar();
        // A grain that has just landed rolls downhill for a random stretch
        // before it settles.
        const gradient = vec2(
          sample(heightA, xz.add(vec2(CELL, 0))).sub(sample(heightA, xz.sub(vec2(CELL, 0)))),
          sample(heightA, xz.add(vec2(0, CELL))).sub(sample(heightA, xz.sub(vec2(0, CELL)))),
        )
          .div(2 * CELL)
          .toVar();
        const slope = length(gradient).toVar();
        const rollTime = u.rollDistance
          .div(max(u.slideSpeed, 0.01))
          .mul(hash(instanceIndex.add(uint(17))));
        If(age.lessThan(rollTime).and(slope.greaterThan(0.25)), () => {
          const distance = u.slideSpeed.mul(u.dt).mul(random(10).mul(0.6).add(0.7));
          xz.subAssign(gradient.div(slope).mul(distance));
        });

        const ground = sample(heightA, xz).toVar();
        const lifted = float(0).toVar();
        // When scouring, sand is only lifted inside the marked shape, and
        // the hollow's own rim gives no shelter.
        const digging = sample(scour, xz);
        const chance = u.erosion.mul(u.dt).mul(mix(float(1), digging, u.scouring));
        // The wind only digs a shallow, uneven hollow, never down to the base.
        const uneven = mx_noise_float(vec3(xz.mul(5), 2.9)).mul(0.5).add(0.5);
        const floorLevel = max(
          u.grainHeight.mul(0.5),
          sample(base, xz).sub(u.digDepth.mul(uneven.mul(0.8).add(0.6))).mul(u.scouring),
        );
        const exposed = u.wind
          .greaterThan(0.5)
          .and(ground.greaterThan(floorLevel))
          .and(random(11).lessThan(chance));
        If(exposed, () => {
          If(sheltered(xz).mul(float(1).sub(u.scouring)).lessThan(0.5), () => {
            atomicAdd(deposit.element(cellIndex(xz)), int(-1));
            p.assign(vec4(xz.x, ground.add(0.02), xz.y, FLYING));
            m.assign(
              vec4(
                u.windVelocity.x.mul(0.5),
                u.hop.mul(random(12).add(0.5)),
                u.windVelocity.y.mul(0.5),
                0,
              ),
            );
            lifted.assign(1);
          });
        });
        If(lifted.lessThan(0.5), () => {
          p.assign(vec4(xz.x, ground, xz.y, RESTING));
          m.assign(vec4(0, 0, 0, age));
        });
      });
  })().compute(MAX_GRAINS);

  // Fold this frame's landings and lift-offs into the heightfield. The rim
  // keeps the height it was given, so the layer does not drain off the edge.
  const applyDeposit = Fn(() => {
    If(instanceIndex.greaterThanEqual(uint(CELLS)), () => {
      Return();
    });
    const grains = float(atomicLoad(deposit.element(instanceIndex)));
    const height = max(heightA.element(instanceIndex).add(grains.mul(u.grainHeight)), 0);
    heightA
      .element(instanceIndex)
      .assign(select(onBorder(), heightA.element(instanceIndex), height));
    atomicStore(deposit.element(instanceIndex), int(0));
  })().compute(CELLS);

  // One slumping step: wherever the drop to a neighbour is steeper than the
  // angle of repose, part of the excess moves downhill. Each pair of cells
  // computes the same transfer from both sides, so sand is conserved.
  const relax = (source, target) =>
    Fn(() => {
      If(instanceIndex.greaterThanEqual(uint(CELLS)), () => {
        Return();
      });
      If(onBorder(), () => {
        target.element(instanceIndex).assign(source.element(instanceIndex));
      }).Else(() => {
        const height = source.element(instanceIndex).toVar();
        const change = float(0).toVar();
        for (const [dx, dy] of NEIGHBOURS) {
          const offset = dy * GRID + dx;
          const neighbour =
            offset > 0 ? instanceIndex.add(uint(offset)) : instanceIndex.sub(uint(-offset));
          const reach = Math.hypot(dx, dy);
          const drop = height.sub(source.element(neighbour)).toVar();
          const excess = max(abs(drop).sub(u.tanRepose.mul(reach * CELL)), 0);
          change.subAssign(sign(drop).mul(excess).mul(u.relaxRate).div(reach));
        }
        target.element(instanceIndex).assign(height.add(change));
      });
    })().compute(CELLS);
  const relaxAB = relax(heightA, heightB);
  const relaxBA = relax(heightB, heightA);

  // Light reaching each cell: slope facing the key light, cut by any sand
  // standing between the cell and the light.
  const shade = Fn(() => {
    If(instanceIndex.greaterThanEqual(uint(CELLS)), () => {
      Return();
    });
    const xz = vec2(float(cellX()).add(0.5), float(cellY()).add(0.5))
      .mul(CELL)
      .sub(HALF)
      .toVar();
    const here = sample(heightA, xz).toVar();
    const east = sample(heightA, xz.add(vec2(CELL, 0)));
    const west = sample(heightA, xz.sub(vec2(CELL, 0)));
    const south = sample(heightA, xz.add(vec2(0, CELL)));
    const north = sample(heightA, xz.sub(vec2(0, CELL)));
    // Slopes are exaggerated for lighting only, so low dunes still read.
    const normal = normalize(
      vec3(
        west.sub(east).div(2 * CELL).mul(u.relief),
        1,
        north.sub(south).div(2 * CELL).mul(u.relief),
      ),
    );
    const facing = max(dot(normal, u.lightDirection), 0);

    const flat = max(length(u.lightDirection.xz), 0.001).toVar();
    const heading = u.lightDirection.xz.div(flat).toVar();
    const rise = u.lightDirection.y.div(flat).toVar();
    const blocked = float(0).toVar();
    Loop(40, ({ i }) => {
      const reach = float(i).add(1).mul(0.03).toVar();
      const ray = here.add(reach.mul(rise)).add(0.01);
      blocked.assign(max(blocked, sample(heightA, xz.add(heading.mul(reach))).sub(ray)));
    });
    const lit = float(1).sub(smoothstep(0, u.shadowSoftness, blocked));

    light.element(instanceIndex).assign(mix(u.ambient, 1, facing.mul(lit)));
  })().compute(CELLS);

  // Emboss mode writes the surface outright every frame: the landscape, the
  // artwork pressed flat into it, and a travelling drift that swallows one
  // artwork and leaves the other behind it.
  const composeEmboss = Fn(() => {
    If(instanceIndex.greaterThanEqual(uint(CELLS)), () => {
      Return();
    });
    const xz = vec2(float(cellX()).add(0.5), float(cellY()).add(0.5))
      .mul(CELL)
      .sub(HALF)
      .toVar();
    // How far the drift has got at this spot: 0 ahead of it, 1 behind.
    const along = xz.dot(u.windDirection).div(2 * HALF).add(0.5);
    const ragged = mx_noise_float(vec3(xz.mul(0.9), 3.7)).mul(0.14);
    const reach = u.stampProgress.mul(2.1).sub(along).sub(ragged).sub(0.2).toVar();
    const buried = smoothstep(0, 0.3, reach);
    const uncovered = smoothstep(0.3, 0.6, reach);

    const a = stampA.element(instanceIndex);
    const b = stampB.element(instanceIndex);
    const leaving = mix(a, b, u.stampFlip);
    const arriving = mix(b, a, u.stampFlip);
    // Where the artwork shows, the sand is pressed dead flat at one level:
    // no swell, no ripple, no loose grain.
    const pressed = leaving.mul(float(1).sub(buried)).add(arriving.mul(uncovered)).toVar();
    const drift = buried.sub(uncovered).mul(u.driftHeight);
    const loose = base.element(instanceIndex);
    const height = mix(loose, u.bedDepth.add(u.embossDepth), pressed).add(drift);
    scour.element(instanceIndex).assign(pressed);
    heightA.element(instanceIndex).assign(height);
    heightB.element(instanceIndex).assign(height);
  })().compute(CELLS);

  const clearGrid = Fn(() => {
    If(instanceIndex.greaterThanEqual(uint(CELLS)), () => {
      Return();
    });
    heightA.element(instanceIndex).assign(0);
    heightB.element(instanceIndex).assign(0);
    light.element(instanceIndex).assign(1);
    scour.element(instanceIndex).assign(0);
    stampA.element(instanceIndex).assign(0);
    stampB.element(instanceIndex).assign(0);
    atomicStore(deposit.element(instanceIndex), int(0));
  })().compute(CELLS);

  // Lay every grain at rest somewhere on the surface, already settled.
  const scatterGrains = Fn(() => {
    const random = (k) => hash(instanceIndex.add(u.seed).add(uint(k * 1000003)));
    const reach = (HALF - CELL * MARGIN) * 2;
    const xz = vec2(random(1), random(2)).sub(0.5).mul(reach).toVar();
    position.element(instanceIndex).assign(vec4(xz.x, sample(heightA, xz), xz.y, RESTING));
    motion.element(instanceIndex).assign(vec4(0, 0, 0, 1000));
  })().compute(MAX_GRAINS);

  // --------------------------------------------------------------- scene

  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#000000");

  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 100);
  const controls = new OrbitControls(camera, canvas);
  const resetView = () => {
    camera.position.set(0, topView(camera.aspect), 0.001);
    controls.target.set(0, 0, 0);
    controls.update();
  };
  resetView();

  // Grains: opaque capsules. Flying ones point along their motion on screen,
  // resting ones lie at a random angle.
  const grain = position.element(instanceIndex);
  const grainMotion = motion.element(instanceIndex);
  const resting = grain.w.greaterThan(RESTING - 0.5);
  const cellOfGrain = cellIndex(grain.xz);
  const heading = cameraViewMatrix.mul(vec4(grainMotion.xyz, 0)).xy;
  const grainSize = u.size.mul(
    hash(instanceIndex.add(uint(3))).sub(0.5).mul(u.sizeVariance).mul(2).add(1),
  );

  // Shade is not black: it takes a colour of its own.
  const lit = (amount) => mix(u.fillLight, u.keyLight, amount);
  const lightOnGrain = varying(lit(light.element(cellOfGrain)));
  // The second colour gathers in patches, as it does in the reference clip,
  // so some regions carry several times the average share and others none.
  const patch = mx_noise_float(vec3(grain.xz.mul(0.45), 0)).mul(0.5).add(0.5);
  const share = u.accentAmount.mul(smoothstep(0.42, 0.72, patch).mul(3.2).add(0.15));
  const isAccent = step(float(1).sub(share), hash(instanceIndex.add(uint(7))));
  const tint = varying(
    mix(u.sand, u.accent, isAccent).mul(hash(instanceIndex.add(uint(13))).mul(0.4).add(0.8)),
  );

  // Distance from the capsule's core line, 1 at its edge.
  const across = uv().sub(0.5).mul(2).mul(vec2(u.elongation, 1));
  const fromCore = length(vec2(max(abs(across.x).sub(u.elongation.sub(1)), 0), across.y));
  const roundness = sqrt(max(float(1).sub(fromCore.mul(fromCore)), 0));

  const grainMaterial = new THREE.SpriteNodeMaterial();
  grainMaterial.positionNode = grain.xyz.add(vec3(0, grainSize.mul(0.35), 0));
  // Pressed sand is smooth: no loose grains lie on it.
  const onPressed = resting
    .and(scour.element(cellOfGrain).mul(u.flatten).greaterThan(0.5))
    .or(abs(grain.x).greaterThan(u.sheet.x))
    .or(abs(grain.z).greaterThan(u.sheet.y));
  grainMaterial.scaleNode = vec2(grainSize.mul(u.elongation), grainSize).mul(
    select(onPressed, float(0), float(1)),
  );
  grainMaterial.rotationNode = select(
    resting,
    hash(instanceIndex.add(uint(5))).mul(Math.PI),
    atan(heading.y, heading.x),
  );
  grainMaterial.colorNode = tint.mul(lightOnGrain).mul(mix(0.65, 1, roundness));
  grainMaterial.opacityNode = step(fromCore, 1);
  grainMaterial.alphaTest = 0.5;
  grainMaterial.transparent = false;
  grainMaterial.depthWrite = true;

  const grains = new THREE.Sprite(grainMaterial);
  grains.count = 0;
  grains.frustumCulled = false;
  scene.add(grains);

  // The surface under the grains, so gaps between them read as sand in
  // shade and not as holes. Its vertices sit on the cell centres.
  const surfaceGeometry = new THREE.PlaneGeometry(
    2 * HALF - CELL,
    2 * HALF - CELL,
    GRID - 1,
    GRID - 1,
  );
  surfaceGeometry.rotateX(-Math.PI / 2);
  const surfaceHeight = heightA.element(vertexIndex);
  const covered = smoothstep(0, u.grainHeight.mul(3), surfaceHeight);
  const lightOnSurface = light.element(vertexIndex);
  const surfaceMaterial = new THREE.MeshBasicNodeMaterial();
  // Sand outside the sheet is folded onto its edge, so only the sheet shows.
  surfaceMaterial.positionNode = vec3(
    clamp(positionLocal.x, u.sheet.x.negate(), u.sheet.x),
    surfaceHeight.sub(0.004),
    clamp(positionLocal.z, u.sheet.y.negate(), u.sheet.y),
  );
  const pressedSurface = varying(scour.element(vertexIndex).mul(u.flatten));
  // Fine speckle, so sand seen between the grains is not a smooth sheet.
  const fleck = floor(positionLocal.xz.add(HALF).mul(260));
  const speckle = hash(uint(fleck.x).mul(uint(9173)).add(uint(fleck.y))).mul(0.5).add(0.75);
  surfaceMaterial.colorNode = varying(
    mix(u.ground, u.sand.mul(u.surfaceBrightness), covered).mul(lit(lightOnSurface)),
  ).mul(mix(1, speckle, covered.mul(float(1).sub(pressedSurface))))
    .mul(mix(float(1), u.floorBrightness, pressedSurface));
  const surface = new THREE.Mesh(surfaceGeometry, surfaceMaterial);
  surface.frustumCulled = false;
  scene.add(surface);

  // ---------------------------------------------------------------- loop

  renderer.compute(clearGrid);

  const clock = new THREE.Clock();
  let seed = 1;
  let embossClock = 0;
  let size = [0, 0, 0];

  // The sand is shown as a sheet of fixed proportions, fitted inside the
  // mount. A card preview just fills its card.
  const layout = (dpr, frame) => {
    const aspect = preview ? mount.clientWidth / mount.clientHeight : frame.width / frame.height;
    const height = Math.round(Math.min(mount.clientHeight, mount.clientWidth / aspect));
    const width = Math.round(height * aspect);
    if (!width || !height) return false;
    if (size[0] !== width || size[1] !== height || size[2] !== dpr) {
      size = [width, height, dpr];
      canvas.style.cssText =
        `display:block;position:absolute;width:${width}px;height:${height}px;` +
        `left:${(mount.clientWidth - width) / 2}px;top:${(mount.clientHeight - height) / 2}px`;
      renderer.setPixelRatio(dpr);
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      const fit = HALF * 0.97;
      u.sheet.value.set(fit * Math.min(1, camera.aspect), fit * Math.min(1, 1 / camera.aspect));
      resetView();
    }
    return true;
  };

  const sky = { azimuth: 0, elevation: 45, ambient: 0 };
  const scratch = new THREE.Color();
  let eased = false;
  let realDt = 0;
  const applyParams = (p, dt) => {
    const count = Math.min(MAX_GRAINS, Math.round(preview ? p.grains.count * 0.4 : p.grains.count));
    grains.count = count;
    u.count.value = count;
    u.dt.value = dt;
    seed = (seed + 0x9e3779b1) >>> 0;
    u.seed.value = seed;

    u.scouring.value = p.mode === "Blow" ? 1 : 0;
    u.digDepth.value = p.blow.dig;
    // One grain adds a fixed volume, so its height depends on the cell area.
    u.grainHeight.value = p.sand.grainVolume / (CELL * CELL);

    u.gravity.value = p.sand.gravity;
    u.tanRepose.value = Math.tan(THREE.MathUtils.degToRad(p.sand.reposeAngle));
    u.relaxRate.value = p.sand.slumpRate;
    u.slideSpeed.value = p.sand.rollSpeed;
    u.rollDistance.value = p.sand.rollDistance;

    const heading = THREE.MathUtils.degToRad(p.wind.direction);
    u.wind.value = p.wind.enabled ? 1 : 0;
    u.windDirection.value.set(Math.cos(heading), Math.sin(heading));
    u.windVelocity.value.copy(u.windDirection.value).multiplyScalar(p.wind.strength);
    u.erosion.value = p.wind.erosion;
    u.hop.value = p.wind.hop;
    u.tanShadow.value = Math.tan(THREE.MathUtils.degToRad(p.wind.shelterAngle));
    u.stickOnSand.value = p.wind.stickOnSand;
    u.stickOnBare.value = p.wind.stickOnBare;

    // The light glides to wherever it is set, so a change of hour is a
    // sunrise or a moonrise and not a cut.
    const ease = eased ? 1 - Math.exp(-realDt * 2.2) : 1;
    eased = true;
    sky.azimuth += (p.light.azimuth - sky.azimuth) * ease;
    sky.elevation += (p.light.elevation - sky.elevation) * ease;
    sky.ambient += (p.light.ambient - sky.ambient) * ease;
    u.keyLight.value.lerp(scratch.set(p.light.color), ease);
    u.fillLight.value.lerp(scratch.set(p.light.fill), ease);
    const azimuth = THREE.MathUtils.degToRad(sky.azimuth);
    const elevation = THREE.MathUtils.degToRad(sky.elevation);
    u.lightDirection.value.set(
      Math.cos(elevation) * Math.cos(azimuth),
      Math.sin(elevation),
      Math.cos(elevation) * Math.sin(azimuth),
    );
    u.ambient.value = sky.ambient;
    u.relief.value = p.light.relief;
    u.shadowSoftness.value = p.light.shadowSoftness;

    u.size.value = p.grains.size;
    u.elongation.value = p.grains.elongation;
    u.sizeVariance.value = p.grains.sizeVariance;

    u.sand.value.set(p.colors.sand);
    u.accent.value.set(p.colors.accent);
    u.accentAmount.value = p.colors.accentAmount;
    u.ground.value.set(p.colors.ground);
    u.surfaceBrightness.value = p.colors.surfaceBrightness;
    scene.background.set(p.colors.background);

    controls.autoRotate = !preview && p.camera.autoRotate;
    controls.autoRotateSpeed = p.camera.rotateSpeed;
  };

  const frame = () => {
    const p = liveRef.current;
    if (!layout(preview ? 1 : p.performance.dpr, p.frame)) return;
    // Long gaps (a hidden tab) would otherwise fling grains through the ground.
    realDt = Math.min(clock.getDelta(), 1 / 30);
    const dt = realDt * p.sand.speed;
    applyParams(p, dt);

    u.flatten.value = p.mode === "Emboss" ? 1 : 0;
    if (p.mode === "Emboss") {
      // Hold on one artwork, sweep the drift across, hold on the other.
      embossClock += dt;
      const { hold, sweep, animate } = p.emboss;
      const cycle = hold + sweep;
      const turn = animate ? Math.floor(embossClock / cycle) : 0;
      const into = animate ? embossClock - turn * cycle - hold : 0;
      u.time.value = embossClock;
      u.stampFlip.value = turn % 2;
      u.stampProgress.value = Math.min(1, Math.max(0, into / sweep));
      u.driftHeight.value = p.emboss.drift;
      u.bedDepth.value = p.dunes.depth;
      u.embossDepth.value = p.emboss.depth * (p.emboss.raised ? 1 : -1);
      u.floorBrightness.value = p.emboss.smoothBrightness;
      renderer.compute(composeEmboss);
      if (dt > 0) renderer.compute(updateGrains);
      renderer.compute(shade);
    } else if (dt > 0) {
      renderer.compute(updateGrains);
      renderer.compute(applyDeposit);
      // Always an even number of steps, so heightA holds the latest surface.
      for (let i = 0; i < Math.max(1, Math.round(p.sand.slumpSteps / 2)); i++) {
        renderer.compute([relaxAB, relaxBA]);
      }
      renderer.compute(shade);
    }
    controls.update();
    renderer.render(scene, camera);
  };
  renderer.setAnimationLoop(frame);

  return {
    // Captures come out at the sheet's full pixel size, whatever the window.
    capture: () =>
      captureFrame(() => {
        const { width, height } = liveRef.current.frame;
        renderer.setPixelRatio(1);
        renderer.setSize(width, height, false);
        renderer.render(scene, camera);
        size = [0, 0, 0];
      }, canvas),
    // Start again from a given surface: one height per cell, row by row from
    // the far edge, or a pair of emboss reliefs, with an optional
    // scoured areas. Every grain is laid back at rest on it.
    rebuild({ heights = null, scoured = null, stamps = null }) {
      renderer.compute(clearGrid);
      embossClock = 0;
      for (const [buffer, data] of [
        [heightA, heights],
        [heightB, heights],
        [base, heights],
        [scour, scoured],
        [stampA, stamps?.[0]],
        [stampB, stamps?.[1]],
      ]) {
        if (!data) continue;
        buffer.value.array.set(data);
        buffer.value.needsUpdate = true;
      }
      if (stamps) renderer.compute(composeEmboss);
      seed = (seed + 0x9e3779b1) >>> 0;
      u.seed.value = seed;
      renderer.compute(scatterGrains);
    },
    resetCamera: resetView,
    dispose() {
      renderer.setAnimationLoop(null);
      controls.dispose();
      for (const kernel of [
        updateGrains,
        applyDeposit,
        relaxAB,
        relaxBA,
        shade,
        composeEmboss,
        clearGrid,
        scatterGrains,
      ]) {
        kernel.dispose();
      }
      surfaceGeometry.dispose();
      surfaceMaterial.dispose();
      grainMaterial.dispose();
      // Destroying the device on purpose is not a lost device worth reporting.
      renderer.onDeviceLost = () => {};
      renderer.dispose();
      renderer.backend.device?.destroy();
      canvas.remove();
    },
  };
}
