import { CELL, GRID, HALF } from "./simulation.js";

// Starting surfaces for the sand: one height per grid cell, row by row from
// the far edge (the top of the screen in the top-down view).

const CELLS = GRID * GRID;
const PIXELS_PER_UNIT = GRID / (2 * HALF);

function lattice(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function noise(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const a = lattice(ix, iy);
  const b = lattice(ix + 1, iy);
  const c = lattice(ix, iy + 1);
  const d = lattice(ix + 1, iy + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function fbm(x, y, octaves = 4) {
  let sum = 0;
  let amplitude = 0.5;
  let total = 0;
  for (let i = 0; i < octaves; i++) {
    sum += noise(x, y) * amplitude;
    total += amplitude;
    x = x * 2.03 + 17.1;
    y = y * 2.03 + 9.7;
    amplitude *= 0.5;
  }
  return sum / total;
}

const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// Height of a field of transverse dunes at a ground position: ridges across
// the wind with a long windward slope and a short lee face. No two are alike:
// spacing, height and how sharply each crests all drift across the field,
// crests wander and die out, and fine ripples sit on top.
function duneHeight(x, z, params) {
  const { wavelength, height, irregularity, variation, ripples, direction, seed } = params;
  const { rise: lift, clearing, rippleFrequency, rippleFlow: flow = 1 } = params;
  const heading = (direction * Math.PI) / 180;
  const along = x * Math.cos(heading) + z * Math.sin(heading);
  const across = -x * Math.sin(heading) + z * Math.cos(heading);
  const offset = seed * 13.7;

  // Stretching the wind axis unevenly makes some dunes wide and some narrow.
  const stretch = (fbm(x * 0.16 + offset + 71, z * 0.16 + 23, 3) - 0.5) * 2.4 * variation;
  const wander = (fbm(across * 0.35 + offset, along * 0.2 + 4.2) - 0.5) * 2 * irregularity;

  const t = (along / wavelength + wander + stretch) % 1;
  // The dunes lie low around the centre, where artwork sits, and grow
  // towards the edges.
  const distance = Math.hypot(x, z);
  const rise = 1 + lift * (2.2 * smoothstep(clearing * 0.6, HALF * 0.95, distance) - 1);
  const phase = t < 0 ? t + 1 : t;

  const windward = 0.74 + (fbm(x * 0.22 + offset + 5, z * 0.22 + 47, 2) - 0.5) * 0.3 * variation;
  const profile = phase < windward ? phase / windward : 1 - (phase - windward) / (1 - windward);

  // Broad patches of tall and low dunes, with smaller breaks along each crest.
  const patch = fbm(x * 0.2 + offset + 31, z * 0.2 + 11, 3);
  const breaks = fbm(across * 0.9 + offset + 3, along * 0.3 + 8, 2);
  const even = 1 - variation;
  const strength =
    (even + variation * 2.4 * Math.pow(patch, 1.6)) * (even + variation * (0.3 + 1.4 * breaks));
  const body = height * Math.pow(profile, 1.25) * strength * rise;

  // Wind ripples. Their lines sweep in long smooth arcs and wrap round the
  // dunes like contours; nothing here varies faster than a few ripples, so
  // the lines never jitter.
  const sweep = (fbm(x * 0.13 + offset + 17, z * 0.13 + 63, 2) - 0.5) * 9 * flow;
  const phase1 = (along + sweep + body * 0.7 * flow) * rippleFrequency;
  // A second, slightly tighter set takes over in soft patches. Where the two
  // meet, lines fork and merge.
  const phase2 = phase1 * 1.13 + 1.7;
  const share = smoothstep(0.42, 0.58, fbm(x * 0.35 + offset + 91, z * 0.35 + 37, 2));
  // Soft rounded ripples that fade in and out in patches, so they read as a
  // faint texture on the sand, not as drawn lines.
  const patches = 0.35 + 1.3 * fbm(x * 0.6 + offset + 51, z * 0.6 + 9, 2);
  const ripple =
    (Math.sin(phase1) * (1 - share) + Math.sin(phase2) * share) * ripples * patches;

  return body + ripple;
}

export function buildDunes(params) {
  const heights = new Float32Array(CELLS);
  for (let row = 0; row < GRID; row++) {
    const z = (row + 0.5) * CELL - HALF;
    for (let col = 0; col < GRID; col++) {
      const x = (col + 0.5) * CELL - HALF;
      heights[row * GRID + col] = params.depth + duneHeight(x, z, params);
    }
  }
  return { heights };
}

// Rasterise the artwork (lines of text, or a dropped SVG or image) and an
// optional panel behind it at grid resolution. Returns two masks, 0 to 1.
function drawStamp({ text, font, bold, textSize, lineHeight, image, imageSize, panel, bevel }) {
  const canvas = document.createElement("canvas");
  canvas.width = GRID;
  canvas.height = GRID;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, GRID, GRID);
  ctx.globalCompositeOperation = "lighter";
  // The blur turns hard mask edges into sloped walls.
  ctx.filter = bevel > 0 ? `blur(${bevel}px)` : "none";
  const centre = GRID / 2;

  if (panel) {
    const width = panel.width * PIXELS_PER_UNIT;
    const height = panel.height * PIXELS_PER_UNIT;
    ctx.fillStyle = "#f00";
    ctx.beginPath();
    ctx.roundRect(centre - width / 2, centre - height / 2, width, height, panel.radius * PIXELS_PER_UNIT);
    ctx.fill();
  }

  if (image) {
    const scale = (imageSize * PIXELS_PER_UNIT) / Math.max(image.width, image.height);
    const width = image.width * scale;
    const height = image.height * scale;
    // Keep only the artwork's shape: its opaque pixels become the mask.
    const shape = document.createElement("canvas");
    shape.width = GRID;
    shape.height = GRID;
    const sctx = shape.getContext("2d");
    sctx.drawImage(image, centre - width / 2, centre - height / 2, width, height);
    sctx.globalCompositeOperation = "source-in";
    sctx.fillStyle = "#0f0";
    sctx.fillRect(0, 0, GRID, GRID);
    ctx.drawImage(shape, 0, 0);
  } else {
    const size = textSize * PIXELS_PER_UNIT;
    const lines = text.split("|");
    ctx.font = `${bold ? 700 : 400} ${size}px ${font}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#0f0";
    const step = size * lineHeight;
    lines.forEach((line, i) => {
      ctx.fillText(line.trim(), centre, centre + (i - (lines.length - 1) / 2) * step);
    });
  }

  const pixels = ctx.getImageData(0, 0, GRID, GRID).data;
  const panelMask = new Float32Array(CELLS);
  const artMask = new Float32Array(CELLS);
  for (let i = 0; i < CELLS; i++) {
    panelMask[i] = pixels[i * 4] / 255;
    artMask[i] = pixels[i * 4 + 1] / 255;
  }
  return { panelMask, artMask };
}

// Where one piece of artwork presses the sand flat: 1 inside it, 0 outside,
// with a narrow ramp for the wall. How deep it goes is set live.
function pressMask(artwork, emboss) {
  return drawStamp({ ...artwork, panel: null, bevel: emboss.edge }).artMask;
}

// Emboss mode alternates between two artworks. A dropped image stands in for
// both; an empty second text repeats the first.
export function buildEmboss({ artwork, emboss, dunes }) {
  const first = pressMask(artwork, emboss);
  const hasSecond = !artwork.image && artwork.secondText.trim() !== "";
  const second = hasSecond ? pressMask({ ...artwork, text: artwork.secondText }, emboss) : first;
  return { ...buildDunes(dunes), stamps: [first, second] };
}

// The landscape with the artwork marked out for the wind to dig away. The
// mark's edge is broken up with noise so the hollows come out ragged.
export function buildBlow({ artwork, blow, dunes }) {
  const { artMask } = drawStamp({ ...artwork, panel: null, bevel: 2 });
  const { heights } = buildDunes(dunes);
  const scoured = new Float32Array(CELLS);

  for (let row = 0; row < GRID; row++) {
    const z = (row + 0.5) * CELL - HALF;
    for (let col = 0; col < GRID; col++) {
      const x = (col + 0.5) * CELL - HALF;
      const i = row * GRID + col;
      const ragged = (fbm(x * 7 + 2.3, z * 7 + 5.1, 3) - 0.5) * 2 * blow.roughness;
      scoured[i] = smoothstep(0.4, 0.6, artMask[i] + ragged);
    }
  }
  return { heights, scoured };
}
