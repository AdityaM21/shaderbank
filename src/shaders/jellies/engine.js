// "Jellies" by Luis Bizarro (webgpu.toys/jellies).
// The WGSL in ./wgsl is unchanged; this is the driving class from the deployed
// bundle, rewritten with readable names and adapted to run inside a card.

import fieldShader from "./wgsl/field.compute.wgsl?raw";
import boundsShader from "./wgsl/bounds.compute.wgsl?raw";
import causticsShader from "./wgsl/caustics.compute.wgsl?raw";
import sceneShader from "./wgsl/scene.render.wgsl?raw";
import temporalShader from "./wgsl/temporal.render.wgsl?raw";
import finalShader from "./wgsl/final.render.wgsl?raw";

const MOTIONS = [
  "wobble",
  "twist",
  "ripple",
  "melt",
  "flow",
  "boil",
  "shatter",
  "swirl",
  "breathe",
  "spin",
];

// The shader's index for each form, and the order the forms are cycled in.
const FORM_KIND = { bloom: 2, coil: 3, crystal: 5, drop: 6, halo: 1, pebbles: 0, serpent: 4 };
export const FORMS = ["bloom", "halo", "coil", "pebbles", "serpent", "crystal", "drop"];

const PALETTES = {
  amber: { angle: 2.4, deep: "#ff6a00", iridescence: 0, pale: "#fff4ea" },
  amethyst: { angle: 0.9, deep: "#5b2bff", iridescence: 0.55, pale: "#ff9df0" },
  cherry: { angle: -0.8, deep: "#d0001f", iridescence: 0, pale: "#ff8a4c" },
  cobalt: { angle: 1.6, deep: "#1846ff", iridescence: 0.15, pale: "#a4ecff" },
  emerald: { angle: -2.2, deep: "#0a8a2c", iridescence: 0.1, pale: "#d2ff6e" },
  gold: { angle: 0.4, deep: "#ff8c00", iridescence: 0, pale: "#fff0a6" },
  honey: { angle: -1.4, deep: "#ffaa00", iridescence: 0, pale: "#fff7d8" },
  ice: { angle: 1.1, deep: "#7cb4ff", iridescence: 0.45, pale: "#ffffff" },
  lagoon: { angle: 2.9, deep: "#00b1a2", iridescence: 0.1, pale: "#dcfff5" },
  lilac: { angle: -0.3, deep: "#9f63ff", iridescence: 0.3, pale: "#ece2ff" },
  lime: { angle: 1.9, deep: "#86d300", iridescence: 0, pale: "#f5ffd6" },
  mint: { angle: -2.7, deep: "#00c47c", iridescence: 0.05, pale: "#e8fff4" },
  ocean: { angle: 0.2, deep: "#0033ff", iridescence: 0.1, pale: "#00e1ff" },
  opal: { angle: 2.2, deep: "#ff8fd2", iridescence: 1, pale: "#98e9ff" },
  peach: { angle: -1.9, deep: "#ff5f36", iridescence: 0, pale: "#ffe4cc" },
  plum: { angle: 1.3, deep: "#7d1470", iridescence: 0.2, pale: "#ff8fd2" },
  rose: { angle: -0.6, deep: "#ff2a6d", iridescence: 0.1, pale: "#ffd6e2" },
  ruby: { angle: 2.6, deep: "#9e002e", iridescence: 0, pale: "#ff5c7c" },
  smoke: { angle: -1.1, deep: "#4e4e5c", iridescence: 0.2, pale: "#eeeef4" },
  tangerine: { angle: 0.7, deep: "#ff7300", iridescence: 0, pale: "#ffd76a" },
};

const PIECES = [
  { form: "bloom", motion: { swirl: 0.6, wobble: 0.6 }, palette: "opal", seed: 3, speed: 1 },
  { form: "halo", motion: { flow: 0.8, ripple: 0.3 }, palette: "cherry", seed: 5, speed: 1 },
  { form: "coil", motion: { flow: 1, wobble: 0.4 }, palette: "cobalt", seed: 4, speed: 1 },
  { form: "pebbles", motion: { boil: 0.2, flow: 1 }, palette: "amber", seed: 1, speed: 1 },
  { form: "serpent", motion: { boil: 0.2, flow: 1 }, palette: "honey", seed: 6, speed: 1 },
  { form: "pebbles", motion: { boil: 0.4, shatter: 0.8 }, palette: "smoke", seed: 7, speed: 1 },
  { form: "bloom", motion: { melt: 1 }, palette: "lime", seed: 9, speed: 1 },
  { form: "coil", motion: { flow: 0.8, ripple: 0.3 }, palette: "rose", seed: 11, speed: 1 },
  { form: "halo", motion: { boil: 0.9 }, palette: "tangerine", seed: 10, speed: 1 },
  { form: "serpent", motion: { flow: 0.8, swirl: 0.4 }, palette: "lagoon", seed: 12, speed: 1 },
  { form: "pebbles", motion: { breathe: 0.8, flow: 0.6 }, palette: "ice", seed: 13, speed: 1 },
  { form: "bloom", motion: { ripple: 0.9 }, palette: "ocean", seed: 15, speed: 1 },
  { form: "halo", motion: { spin: 0.8, twist: 0.4 }, palette: "gold", seed: 16, speed: 1 },
  { form: "crystal", motion: { flow: 0.6, spin: 0.4 }, palette: "amethyst", seed: 17, speed: 1 },
  { form: "drop", motion: { flow: 0.8, wobble: 0.6 }, palette: "cherry", seed: 18, speed: 1 },
  { form: "crystal", motion: { flow: 0.5, shatter: 0.6 }, palette: "ice", seed: 20, speed: 1 },
  { form: "drop", motion: { flow: 0.6, melt: 0.8 }, palette: "lilac", seed: 21, speed: 1 },
];

// What the panel can change. `speed` scales each piece's own speed.
export const DEFAULTS = {
  ambient: 0.36,
  density: 2.6,
  dispersion: 0.03,
  distance: 4.6,
  exposure: 1,
  fov: 30,
  ior: 1.47,
  key: 1,
  lens: 0.7,
  morphDuration: 1.1,
  pitch: 0.72,
  scatter: 0.32,
  sky: 1,
  speed: 1,
};

const FIELD_SIZE = [160, 160, 96];
const CAUSTIC_SIZE = 512;
const SCULPTURE_HEIGHT = 0.6;
const GRADIENT = 1;
const TAA_BLEND = 0.2;
const TAA_CLAMP = 1.4;
const LIGHT_DIRECTION = normalize([0.42, 0.55, 1]);
const HDR_FORMAT = "rgba16float";

// Sub-pixel jitter for the temporal pass: Halton (2, 3).
const HALTON = [
  [0.5, 0.333333],
  [0.25, 0.666667],
  [0.75, 0.111111],
  [0.125, 0.444444],
  [0.625, 0.777778],
  [0.375, 0.222222],
  [0.875, 0.555556],
  [0.0625, 0.888889],
  [0.5625, 0.037037],
  [0.3125, 0.37037],
  [0.8125, 0.703704],
  [0.1875, 0.148148],
  [0.6875, 0.481481],
  [0.4375, 0.814815],
  [0.9375, 0.259259],
  [0.03125, 0.592593],
];

// Seconds without input before the piece changes by itself, and the least time
// each piece is then shown for.
const IDLE_BEFORE_ADVANCE = 7;
const DWELL = 4.2;
// How far the measured centre must move before the camera follows it.
const AIM_DEADBAND = 0.025;

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function damp(value, target, rate, dt) {
  return value + (target - value) * (1 - Math.exp(-rate * dt));
}

function smootherstep(value) {
  const t = clamp(value, 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

// Critically damped spring towards `target`, per component.
function follow(value, velocity, target, frequency, dt) {
  for (let i = 0; i < value.length; i++) {
    const force = frequency * frequency * (target[i] - value[i]) - 2 * frequency * velocity[i];
    velocity[i] += force * dt;
    value[i] += velocity[i] * dt;
  }
}

function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function normalize(v) {
  const length = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / length, v[1] / length, v[2] / length];
}

function hexToLinear(hex) {
  const rgb = Number.parseInt(hex.slice(1), 16);
  const linear = (channel) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return [linear((rgb >> 16) & 255), linear((rgb >> 8) & 255), linear(rgb & 255)];
}

class Spring {
  value = 0;
  velocity = 0;

  constructor(stiffness, damping) {
    this.stiffness = stiffness;
    this.damping = damping;
  }

  step(target, dt) {
    const substeps = Math.max(1, Math.ceil(dt / (1 / 240)));
    const h = dt / substeps;
    for (let i = 0; i < substeps; i++) {
      const force = (target - this.value) * this.stiffness - this.velocity * this.damping;
      this.velocity += force * h;
      this.value += this.velocity * h;
    }
    return this.value;
  }
}

export class Jellies {
  // Resolves to a running-ready engine, or rejects with a message for the user.
  static async create(canvas, options) {
    if (!navigator.gpu) throw new Error("WebGPU is not available in this browser.");
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) throw new Error("No WebGPU adapter found.");
    const device = await adapter.requestDevice();
    const context = canvas.getContext("webgpu");
    if (!context) {
      device.destroy();
      throw new Error("This canvas cannot be used with WebGPU.");
    }
    return new Jellies(canvas, device, context, options);
  }

  tunables = { ...DEFAULTS };
  autoAdvance = true;

  frameData = new Float32Array(88);
  temporalData = new Float32Array(4);
  restData = new Float32Array(16);
  boundsReset = new Int32Array([1e9, -1e9, 1e9, -1e9]);

  width = 0;
  height = 0;
  frameIndex = 0;
  historySlot = 0;
  resetHistory = true;
  running = false;
  disposed = false;
  raf = 0;
  lastTimestamp = 0;

  time = 0;
  phase = 0;
  flowPhase = 0;
  lastInput = -Infinity;
  dwell = 0;

  // Up to three forms are blended at once: the newest one grows by `morph`
  // while the others keep the share they had when it was poured.
  piece = -1;
  shown = {};
  kinds = [0, 0, 0];
  seeds = [0, 0, 0];
  startWeights = [1, 0, 0];
  newest = 0;
  morph = 1;
  goo = 0;

  // The camera aims at the sculpture's measured centre.
  aim = [0, 0, 0];
  aimTarget = [0, 0, 0];
  aimVelocity = [0, 0, 0];
  envelopes = [];
  snapAim = 3;
  measuring = false;

  randomState = 0x9e3779b9;

  motion = Object.fromEntries(MOTIONS.map((name) => [name, 0]));
  motionTarget = { ...this.motion };
  speed = 1;
  speedTarget = 1;
  deep = [1, 0.3, 0];
  pale = [1, 1, 1];
  deepTarget = [1, 0.3, 0];
  paleTarget = [1, 1, 1];
  angle = 0;
  angleTarget = 0;
  iridescence = 0;
  iridescenceTarget = 0;

  wobbleClock = 0;
  squash = new Spring(160, 7);
  shear = new Spring(120, 6);
  press = new Spring(90, 5.5);

  pressing = false;
  pointer = [0, 0];
  pointerTarget = [0, 0];
  pokeAt = [0, 0];
  hovering = false;
  hover = 0;
  tilt = [0, 0];
  tiltVelocity = [0, 0];
  lastPointer = [0, 0];
  lastPointerTime = 0;
  downAt = [0, 0, 0];

  constructor(canvas, device, context, { pixelRatio = 1, interactive = true, onPiece } = {}) {
    this.canvas = canvas;
    this.device = device;
    this.context = context;
    this.format = navigator.gpu.getPreferredCanvasFormat();
    this.pixelRatio = pixelRatio;
    this.onPiece = onPiece;
    this.lost = device.lost;

    this.createResources();
    this.resize();
    if (interactive) this.bindEvents();
    this.setPiece(0, true);
  }

  get form() {
    return PIECES[this.piece].form;
  }

  createResources() {
    const device = this.device;

    this.frameBuffer = device.createBuffer({
      size: this.frameData.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.temporalBuffer = device.createBuffer({
      size: this.temporalData.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.boundsBuffer = device.createBuffer({
      size: 16,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
    });
    this.boundsReadback = device.createBuffer({
      size: 16,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    });
    this.restBuffer = device.createBuffer({
      size: this.restData.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.sampler = device.createSampler({
      addressModeU: "clamp-to-edge",
      addressModeV: "clamp-to-edge",
      addressModeW: "clamp-to-edge",
      magFilter: "linear",
      minFilter: "linear",
    });
    this.fieldTexture = device.createTexture({
      dimension: "3d",
      format: HDR_FORMAT,
      size: FIELD_SIZE,
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.causticTextures = [0, 1, 2].map(() =>
      device.createTexture({
        format: HDR_FORMAT,
        size: [CAUSTIC_SIZE, CAUSTIC_SIZE],
        usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
      })
    );

    const computePipeline = (code, entryPoint) =>
      device.createComputePipeline({
        compute: { entryPoint, module: device.createShaderModule({ code }) },
        layout: "auto",
      });
    const renderPipeline = (code, format) => {
      const module = device.createShaderModule({ code });
      return device.createRenderPipeline({
        fragment: { entryPoint: "fragmentMain", module, targets: [{ format }] },
        layout: "auto",
        primitive: { topology: "triangle-list" },
        vertex: { entryPoint: "vertexMain", module },
      });
    };

    this.fieldPipeline = computePipeline(fieldShader, "main");
    this.boundsPipeline = computePipeline(boundsShader, "main");
    this.causticPipelines = ["trace", "gather", "blurX", "blurY"].map((entryPoint) =>
      computePipeline(causticsShader, entryPoint)
    );
    this.scenePipeline = renderPipeline(sceneShader, HDR_FORMAT);
    this.temporalPipeline = renderPipeline(temporalShader, HDR_FORMAT);
    this.finalPipeline = renderPipeline(finalShader, this.format);

    // The layouts are derived from the shaders, so each group lists exactly the
    // bindings its entry point uses.
    const bindGroup = (pipeline, entries) =>
      device.createBindGroup({
        entries: Object.entries(entries).map(([binding, resource]) => ({
          binding: Number(binding),
          resource,
        })),
        layout: pipeline.getBindGroupLayout(0),
      });
    const frame = { buffer: this.frameBuffer };
    const field = this.fieldTexture.createView();
    const [traced, gathered, blurred] = this.causticTextures.map((texture) =>
      texture.createView()
    );
    const [trace, gather, blurX, blurY] = this.causticPipelines;

    this.fieldBindGroup = bindGroup(this.fieldPipeline, { 0: frame, 3: field });
    this.boundsBindGroup = bindGroup(this.boundsPipeline, {
      0: frame,
      1: field,
      2: { buffer: this.boundsBuffer },
      3: { buffer: this.restBuffer },
    });
    // trace -> gather -> blurX -> blurY, the last landing back in `gathered`.
    this.causticBindGroups = [
      bindGroup(trace, { 0: frame, 2: this.sampler, 3: field, 5: traced }),
      bindGroup(gather, { 0: frame, 2: this.sampler, 4: traced, 5: gathered }),
      bindGroup(blurX, { 2: this.sampler, 4: gathered, 5: blurred }),
      bindGroup(blurY, { 2: this.sampler, 4: blurred, 5: gathered }),
    ];
    this.sceneBindGroup = bindGroup(this.scenePipeline, {
      0: frame,
      2: this.sampler,
      3: field,
      4: gathered,
    });
  }

  // Matches the drawing buffer to the canvas's CSS size. Cheap when unchanged.
  resize() {
    const device = this.device;
    const limit = device.limits.maxTextureDimension2D;
    const width = clamp(Math.round(this.canvas.clientWidth * this.pixelRatio), 1, limit);
    const height = clamp(Math.round(this.canvas.clientHeight * this.pixelRatio), 1, limit);
    if (width === this.width && height === this.height) return;

    this.width = width;
    this.height = height;
    this.canvas.width = width;
    this.canvas.height = height;
    this.context.configure({ alphaMode: "opaque", device, format: this.format });
    // The framing depends on the aspect ratio, so old measurements are stale.
    this.envelopes = [];

    this.destroyTargets();
    const target = {
      format: HDR_FORMAT,
      size: [width, height],
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    };
    this.sceneTexture = device.createTexture(target);
    this.historyTextures = [device.createTexture(target), device.createTexture(target)];
    this.sceneView = this.sceneTexture.createView();
    this.historyViews = this.historyTextures.map((texture) => texture.createView());

    this.temporalBindGroups = this.historyViews.map((history) =>
      device.createBindGroup({
        entries: [
          { binding: 0, resource: { buffer: this.temporalBuffer } },
          { binding: 1, resource: this.sceneView },
          { binding: 2, resource: history },
          { binding: 3, resource: this.sampler },
        ],
        layout: this.temporalPipeline.getBindGroupLayout(0),
      })
    );
    this.finalBindGroups = this.historyViews.map((history) =>
      device.createBindGroup({
        entries: [
          { binding: 0, resource: history },
          { binding: 1, resource: this.sampler },
        ],
        layout: this.finalPipeline.getBindGroupLayout(0),
      })
    );
    this.resetHistory = true;
  }

  destroyTargets() {
    this.sceneTexture?.destroy();
    this.historyTextures?.forEach((texture) => texture.destroy());
  }

  setPixelRatio(pixelRatio) {
    this.pixelRatio = pixelRatio;
  }

  setTunables(values) {
    const before = this.tunables;
    this.tunables = { ...before, ...values };
    const moved = ["fov", "distance", "pitch"].some((key) => before[key] !== this.tunables[key]);
    if (moved) {
      this.envelopes = [];
      this.resetHistory = true;
    }
  }

  weights() {
    const t = smootherstep(this.morph);
    return this.startWeights.map((weight, slot) => weight * (1 - t) + (slot === this.newest ? t : 0));
  }

  setPiece(index, immediate = false) {
    const next = ((index % PIECES.length) + PIECES.length) % PIECES.length;
    const piece = PIECES[next];
    if (next === this.piece && !immediate) {
      this.kick(0.9);
      return;
    }

    const kind = FORM_KIND[piece.form];
    if (immediate || this.piece < 0) {
      this.snapAim = 3;
      this.kinds = [kind, kind, kind];
      this.seeds = [piece.seed, piece.seed, piece.seed];
      this.startWeights = [1, 0, 0];
      this.newest = 0;
      this.morph = 1;
    } else {
      // The new form takes over the slot that currently counts for least.
      const weights = this.weights();
      let slot = 0;
      for (let i = 1; i < 3; i++) if (weights[i] < weights[slot]) slot = i;
      weights[slot] = 0;
      const total = weights[0] + weights[1] + weights[2] || 1;
      this.startWeights = weights.map((weight) => weight / total);
      this.kinds[slot] = kind;
      this.seeds[slot] = piece.seed;
      this.newest = slot;
      this.morph = 0;
      this.kick(1.4);
    }

    this.piece = next;
    this.shown[piece.form] = next;
    const rest = this.rest(next);
    if (rest && !immediate) this.aimTarget = [...rest];
    this.dwell = 0;

    const palette = PALETTES[piece.palette];
    for (const name of MOTIONS) this.motionTarget[name] = piece.motion[name] ?? 0;
    this.speedTarget = piece.speed;
    this.deepTarget = hexToLinear(palette.deep);
    this.paleTarget = hexToLinear(palette.pale);
    this.angleTarget = palette.angle;
    this.iridescenceTarget = palette.iridescence;
    if (immediate) {
      this.motion = { ...this.motionTarget };
      this.speed = this.speedTarget * this.tunables.speed;
      this.deep = [...this.deepTarget];
      this.pale = [...this.paleTarget];
      this.angle = this.angleTarget;
      this.iridescence = this.iridescenceTarget;
    }
    this.onPiece?.(piece);
  }

  // Moves on to the next form in the cycle.
  next() {
    this.lastInput = this.time;
    this.advance();
  }

  advance() {
    const form = FORMS[(FORMS.indexOf(this.form) + 1) % FORMS.length];
    this.setPiece(this.pieceAfter(form));
  }

  // Each form has several pieces; take the one after the last shown.
  pieceAfter(form) {
    const last = this.shown[form] ?? -1;
    for (let offset = 1; offset <= PIECES.length; offset++) {
      const index = (last + offset) % PIECES.length;
      if (PIECES[index].form === form) return index;
    }
    return this.piece;
  }

  pour(form) {
    this.lastInput = this.time;
    this.setPiece(this.pieceAfter(form));
  }

  jolt() {
    this.kick(1.2);
  }

  kick(strength) {
    this.squash.velocity -= strength * 2.1;
    this.shear.velocity += (this.random() - 0.5) * strength * 2;
  }

  random() {
    this.randomState = (this.randomState + 0x6d2b79f5) | 0;
    let x = Math.imul(this.randomState ^ (this.randomState >>> 15), 1 | this.randomState);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  }

  // Pointer position in the canvas, as -1..1 with y up.
  pointerPosition(event) {
    const rect = this.canvas.getBoundingClientRect();
    return [
      ((event.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
      1 - ((event.clientY - rect.top) / Math.max(1, rect.height)) * 2,
    ];
  }

  bindEvents() {
    const onMove = (event) => {
      const now = performance.now();
      const [x, y] = this.pointerPosition(event);
      const dt = Math.max((now - this.lastPointerTime) / 1000, 1 / 240);
      if (this.pressing) {
        this.shear.velocity += clamp(((x - this.lastPointer[0]) / dt) * 0.25, -3, 3);
      }
      this.pointerTarget = [x, y];
      this.lastPointer = [x, y];
      this.lastPointerTime = now;
      this.hovering = event.pointerType === "mouse";
    };
    const onDown = (event) => {
      const position = this.pointerPosition(event);
      this.pointerTarget = position;
      this.pointer = [...position];
      this.pressing = true;
      this.downAt = [event.clientX, event.clientY, performance.now()];
      this.lastInput = this.time;
      // Keeps the release coming to the canvas if the pointer drags off it.
      this.canvas.setPointerCapture(event.pointerId);
    };
    const onRelease = (event) => {
      if (!this.pressing) return;
      this.pressing = false;
      const [x, y, at] = this.downAt;
      const tapped =
        Math.hypot(event.clientX - x, event.clientY - y) < 8 && performance.now() - at < 500;
      if (event.type === "pointerup" && tapped) this.next();
    };
    const onLeave = () => {
      this.hovering = false;
    };

    const listeners = {
      pointermove: onMove,
      pointerdown: onDown,
      pointerup: onRelease,
      pointercancel: onRelease,
      pointerleave: onLeave,
    };
    for (const [type, listener] of Object.entries(listeners)) {
      this.canvas.addEventListener(type, listener);
    }
    this.unbindEvents = () => {
      for (const [type, listener] of Object.entries(listeners)) {
        this.canvas.removeEventListener(type, listener);
      }
    };
  }

  camera() {
    const yaw = this.tilt[0] * 0.08 + Math.sin(this.time * 0.13) * 0.04;
    const pitch =
      -this.tunables.pitch + this.tilt[1] * 0.06 + Math.sin(this.time * 0.11 + 1) * 0.03;
    return this.view(this.aim, yaw, pitch);
  }

  // The table is the xy plane and z points up out of it.
  view(target, yaw, pitch) {
    const aspect = this.width / this.height;
    const tanHalf = Math.tan((this.tunables.fov * Math.PI) / 360);
    // Never closer than the distance at which the sculpture fits the frame.
    const fit = Math.max(1.08 / tanHalf, 1.32 / (tanHalf * aspect));
    const distance = Math.max(this.tunables.distance, fit);
    const offset = [
      Math.sin(yaw) * Math.cos(pitch) * distance,
      Math.sin(pitch) * distance,
      Math.cos(yaw) * Math.cos(pitch) * distance,
    ];
    const eye = [target[0] + offset[0], target[1] + offset[1], target[2] + offset[2]];
    const forward = normalize([-offset[0], -offset[1], -offset[2]]);
    const right = normalize(cross(forward, [0, 1, 0]));
    return { aspect, distance, eye, forward, right, tanHalf, up: cross(right, forward) };
  }

  // The undisturbed camera, which the bounds pass measures the sculpture from.
  restView() {
    const view = this.view([0, 0, 0], 0, -this.tunables.pitch);
    return {
      ...view,
      across: view.distance * view.tanHalf * view.aspect,
      down: view.distance * view.tanHalf,
    };
  }

  // Takes one bounds measurement: [minX, maxX, minY, maxY] on screen, in
  // ten-thousandths of the half frame, as seen from the rest view.
  centre(bounds, measuredAt) {
    const [minX, maxX, minY, maxY] = bounds;
    if (minX >= 1e9 || measuredAt.piece !== this.piece || measuredAt.morph < 1) return;

    const envelope = this.envelopes[measuredAt.piece];
    this.envelopes[measuredAt.piece] = envelope
      ? [
          Math.min(envelope[0], minX),
          Math.max(envelope[1], maxX),
          Math.min(envelope[2], minY),
          Math.max(envelope[3], maxY),
        ]
      : [minX, maxX, minY, maxY];

    const rest = this.rest(measuredAt.piece);
    if (this.snapAim > 0) {
      this.aimTarget = rest;
      this.aim = [...rest];
      this.aimVelocity = [0, 0, 0];
      this.snapAim--;
    } else if (Math.hypot(...rest.map((value, i) => value - this.aimTarget[i])) > AIM_DEADBAND) {
      this.aimTarget = rest;
    }
  }

  // Where the camera should aim so the piece's envelope sits mid-frame.
  rest(piece) {
    const envelope = this.envelopes[piece];
    if (!envelope) return undefined;
    const { across, down, right, up } = this.restView();
    const x = ((envelope[0] + envelope[1]) / 2e4) * across;
    const y = ((envelope[2] + envelope[3]) / 2e4) * down;
    return [right[0] * x + up[0] * y, right[1] * x + up[1] * y, right[2] * x + up[2] * y];
  }

  // Where the pointer's ray meets the plane half-way up the sculpture.
  pointerOnSculpture() {
    const { aspect, eye, forward, right, tanHalf, up } = this.camera();
    const x = this.pointer[0] * aspect * tanHalf;
    const y = this.pointer[1] * tanHalf;
    const ray = normalize([
      forward[0] + right[0] * x + up[0] * y,
      forward[1] + right[1] * x + up[1] * y,
      forward[2] + right[2] * x + up[2] * y,
    ]);
    const t = (SCULPTURE_HEIGHT * 0.5 - eye[2]) / ray[2];
    return [eye[0] + ray[0] * t, eye[1] + ray[1] * t];
  }

  step(dt) {
    this.time += dt;
    this.dwell += dt;
    if (this.morph < 1) this.morph = Math.min(1, this.morph + dt / this.tunables.morphDuration);
    if (
      this.autoAdvance &&
      this.time - this.lastInput > IDLE_BEFORE_ADVANCE &&
      this.dwell > DWELL
    ) {
      this.advance();
    }
    follow(this.aim, this.aimVelocity, this.aimTarget, 3, dt);

    for (const name of MOTIONS) {
      this.motion[name] = damp(this.motion[name], this.motionTarget[name], 3.2, dt);
    }
    this.speed = damp(this.speed, this.speedTarget * this.tunables.speed, 3.2, dt);
    this.phase += dt * this.speed;
    this.flowPhase += dt * this.speed * this.motion.flow;

    for (let i = 0; i < 3; i++) {
      this.deep[i] = damp(this.deep[i], this.deepTarget[i], 4, dt);
      this.pale[i] = damp(this.pale[i], this.paleTarget[i], 4, dt);
    }
    this.angle = damp(this.angle, this.angleTarget, 3, dt);
    this.iridescence = damp(this.iridescence, this.iridescenceTarget, 3, dt);
    const morphing = this.morph < 1;
    this.goo = damp(this.goo, morphing ? 1 : 0, morphing ? 6 : 2.2, dt);

    if (this.motion.wobble > 0.05) {
      this.wobbleClock += dt;
      if (this.wobbleClock > 1.9) {
        this.wobbleClock = 0;
        this.kick(this.motion.wobble * 0.9);
      }
    }
    this.squash.step(0, dt);
    this.shear.step(0, dt);
    this.press.step(this.pressing ? 1 : 0, dt);

    this.pointer[0] = damp(this.pointer[0], this.pointerTarget[0], 10, dt);
    this.pointer[1] = damp(this.pointer[1], this.pointerTarget[1], 10, dt);
    follow(this.tilt, this.tiltVelocity, this.pointerTarget, 2.6, dt);
    this.hover = damp(this.hover, this.hovering ? 1 : 0, 4, dt);
    const poke = this.pointerOnSculpture();
    this.pokeAt[0] = damp(this.pokeAt[0], poke[0], 14, dt);
    this.pokeAt[1] = damp(this.pokeAt[1], poke[1], 14, dt);
  }

  render() {
    if (this.disposed) return;
    this.resize();
    const device = this.device;
    const t = this.tunables;

    const { aspect, eye, forward, right, tanHalf, up } = this.camera();
    const jitter = HALTON[this.frameIndex % HALTON.length];
    const stretch = clamp(1 + this.squash.value, 0.55, 1.6);
    const bulge = 1 / Math.sqrt(stretch);
    const dent = this.press.value + this.hover * 0.12;

    // One vec4f per row, in the order of the shaders' Frame struct.
    const rows = [
      [this.width, this.height, aspect, this.frameIndex], // resolution
      [...eye, tanHalf], // eye
      [...right, jitter[0] - 0.5], // right
      [...up, jitter[1] - 0.5], // up
      [...forward, this.time], // forward
      [...LIGHT_DIRECTION, t.lens], // light
      [0, t.ior, t.dispersion, this.iridescence], // morph
      [SCULPTURE_HEIGHT, 0, 0, 0], // shape
      [this.motion.twist, this.motion.ripple, this.motion.melt, this.motion.flow], // motionA
      [this.motion.boil, this.motion.shatter, this.motion.swirl, this.motion.breathe], // motionB
      [this.motion.spin, this.flowPhase, this.phase, this.goo], // motionC
      [bulge, stretch, bulge, clamp(this.shear.value, -0.5, 0.5) * 0.3], // squash
      [this.tilt[0] * 0.18, -this.tilt[1] * 0.14, 0, 0], // orient
      [this.pokeAt[0], this.pokeAt[1], dent, 0.32], // poke
      [...this.deep, t.density], // deep
      [...this.pale, this.angle], // pale
      [t.scatter, 0, t.exposure, GRADIENT], // look
      [...FIELD_SIZE, 0], // field
      [t.key, t.sky, t.ambient, t.exposure], // studio
      [...this.kinds, 0], // formKind
      [...this.seeds, 0], // formSeed
      [...this.weights(), 0], // formWeight
    ];
    rows.forEach((row, index) => this.frameData.set(row, index * 4));
    device.queue.writeBuffer(this.frameBuffer, 0, this.frameData);

    // Lean on the new frame more while the shape is changing quickly.
    const activity = Math.abs(this.squash.velocity) + Math.abs(this.press.velocity) + this.goo;
    this.temporalData[0] = this.resetHistory
      ? 1
      : clamp(TAA_BLEND + activity * 0.05, TAA_BLEND, 0.6);
    this.temporalData[1] = TAA_CLAMP;
    this.temporalData[2] = this.width;
    this.temporalData[3] = this.height;
    device.queue.writeBuffer(this.temporalBuffer, 0, this.temporalData);

    const encoder = device.createCommandEncoder();
    const compute = encoder.beginComputePass();
    const [fieldX, fieldY, fieldZ] = FIELD_SIZE;
    compute.setPipeline(this.fieldPipeline);
    compute.setBindGroup(0, this.fieldBindGroup);
    compute.dispatchWorkgroups(
      Math.ceil(fieldX / 4),
      Math.ceil(fieldY / 4),
      Math.ceil(fieldZ / 4)
    );

    // The readback buffer is busy until the previous measurement has arrived.
    const measure = !this.measuring;
    if (measure) {
      const rest = this.restView();
      device.queue.writeBuffer(this.boundsBuffer, 0, this.boundsReset);
      this.restData.set([
        ...rest.eye,
        rest.tanHalf,
        ...rest.right,
        0,
        ...rest.up,
        0,
        ...rest.forward,
        0,
      ]);
      device.queue.writeBuffer(this.restBuffer, 0, this.restData);
      compute.setPipeline(this.boundsPipeline);
      compute.setBindGroup(0, this.boundsBindGroup);
      compute.dispatchWorkgroups(
        Math.ceil(fieldX / 8),
        Math.ceil(fieldY / 8),
        Math.ceil(fieldZ / 8)
      );
    }

    const causticGroups = Math.ceil(CAUSTIC_SIZE / 8);
    this.causticPipelines.forEach((pipeline, index) => {
      compute.setPipeline(pipeline);
      compute.setBindGroup(0, this.causticBindGroups[index]);
      compute.dispatchWorkgroups(causticGroups, causticGroups);
    });
    compute.end();

    const previous = this.historySlot;
    const current = 1 - previous;
    const draw = (view, pipeline, group) => {
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ clearValue: [0, 0, 0, 1], loadOp: "clear", storeOp: "store", view }],
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.draw(3);
      pass.end();
    };
    draw(this.sceneView, this.scenePipeline, this.sceneBindGroup);
    draw(this.historyViews[current], this.temporalPipeline, this.temporalBindGroups[previous]);
    draw(
      this.context.getCurrentTexture().createView(),
      this.finalPipeline,
      this.finalBindGroups[current]
    );

    if (measure) encoder.copyBufferToBuffer(this.boundsBuffer, 0, this.boundsReadback, 0, 16);
    device.queue.submit([encoder.finish()]);

    if (measure) {
      const measuredAt = { morph: this.morph, piece: this.piece };
      const readback = this.boundsReadback;
      this.measuring = true;
      readback
        .mapAsync(GPUMapMode.READ)
        .then(() => {
          const bounds = new Int32Array(readback.getMappedRange().slice(0));
          readback.unmap();
          this.centre(bounds, measuredAt);
        })
        // Rejects when the engine is disposed mid-read; nothing to do then.
        .catch(() => {})
        .finally(() => {
          this.measuring = false;
        });
    }

    this.historySlot = current;
    this.resetHistory = false;
    this.frameIndex++;
  }

  frame(dt) {
    this.step(dt);
    this.render();
  }

  start() {
    if (this.running || this.disposed) return;
    this.running = true;
    this.lastTimestamp = performance.now();
    const tick = (now) => {
      const dt = clamp((now - this.lastTimestamp) / 1000, 0, 0.05);
      this.lastTimestamp = now;
      this.frame(dt);
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  dispose() {
    if (this.disposed) return;
    this.stop();
    this.disposed = true;
    this.unbindEvents?.();
    this.context.unconfigure();
    this.destroyTargets();
    this.fieldTexture.destroy();
    this.causticTextures.forEach((texture) => texture.destroy());
    for (const buffer of [
      this.frameBuffer,
      this.temporalBuffer,
      this.boundsBuffer,
      this.boundsReadback,
      this.restBuffer,
    ]) {
      buffer.destroy();
    }
    this.device.destroy();
  }
}
