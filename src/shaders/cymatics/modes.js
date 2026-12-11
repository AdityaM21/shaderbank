// Mode selection for standing (Faraday) waves on a circular dish of water,
// recovered from the Cymatics Simulator at
// https://futures-atlas.com/cymatics-simulator. Every number and formula is as
// in the original; names were chosen when reading the minified build.

const TAU = 2 * Math.PI;
const G = 9.81;            // gravity, m/s^2
const SIGMA_RHO = 0.072 / 1e3; // surface tension / density of water, m^3/s^2

// ---------------------------------------------------------------------------
// 1. Water dispersion: solve  w^2 = (g k + (sigma/rho) k^3) tanh(k h)  for k
//    (Newton, 40 iterations max). omega in rad/s, depth in metres -> k in rad/m.
// ---------------------------------------------------------------------------
function wavenumber(omega, depth) {
  let k = Math.max(10, (omega * omega) / G);
  for (let it = 0; it < 40; it++) {
    const th = Math.tanh(k * depth);
    const f = (G * k + SIGMA_RHO * k * k * k) * th - omega * omega;
    const df = (G + SIGMA_RHO * 3 * k * k) * th + (G * k + SIGMA_RHO * k * k * k) * depth * (1 - th * th);
    const next = k - f / df;
    if (!Number.isFinite(next) || next <= 0) break;
    if (Math.abs(next - k) < 1e-6 * k) { k = next; break; }
    k = next;
  }
  return k;
}

// ---------------------------------------------------------------------------
// 2. Bessel lookup table: J_m(x) for m = 0..33, x = 0..220 in 8192 samples.
//    Miller backward recurrence, normalised with J0 + 2*sum(J_2k) = 1.
//    Layout: LUT[8192 * m + i], uploaded as an R32F texture 8192 x 34.
// ---------------------------------------------------------------------------
const LUT_W = 8192, LUT_ORDERS = 34, LUT_MAX = 220;
const LUT = new Float32Array(LUT_W * LUT_ORDERS); // 278528
(function buildLut() {
  for (let i = 0; i < LUT_W; i++) {
    const x = (i / (LUT_W - 1)) * LUT_MAX;
    if (x < 1e-6) { LUT[i] = 1; continue; }          // J0(0)=1, others 0
    const start = 2 * (Math.ceil(x) + 34 + 20);
    let prev = 0, cur = 1e-30, evenSum = 0;
    const row = new Float64Array(LUT_ORDERS);
    for (let n = start; n >= 1; n--) {
      const next = ((2 * n) / x) * cur - prev;
      prev = cur; cur = next;
      if (Math.abs(cur) > 1e250) {
        cur *= 1e-250; prev *= 1e-250; evenSum *= 1e-250;
        for (let j = 0; j < LUT_ORDERS; j++) row[j] *= 1e-250;
      }
      const order = n - 1;
      if (order < LUT_ORDERS) row[order] = cur;
      if (order % 2 === 0 && order > 0) evenSum += 2 * cur;
    }
    const norm = 1 / (row[0] + evenSum);
    for (let m = 0; m < LUT_ORDERS; m++) LUT[LUT_W * m + i] = row[m] * norm;
  }
})();
// J_{-1} = -J_1
const besselAt = (m, i) => (m < 0 ? -LUT[LUT_W + i] : LUT[LUT_W * m + i]);

// zero crossings of fn(sampleIndex), linearly interpolated, returned in x units
function zeros(fn) {
  const out = [];
  let a = fn(4);
  for (let i = 5; i < LUT_W; i++) {
    const b = fn(i);
    if ((a < 0 && b >= 0) || (a > 0 && b <= 0)) {
      const x = ((i - 1 + a / (a - b)) / (LUT_W - 1)) * LUT_MAX;
      if (x > 0.5) out.push(x);
    }
    a = b;
  }
  return out;
}

// For m = 0..31:
//   FREE[m]   = zeros of J_m'(x) = (J_{m-1} - J_{m+1})/2   (free contact line, Neumann wall)
//   PINNED[m] = zeros of J_m(x)                            (pinned contact line, Dirichlet wall)
const FREE = [], PINNED = [];
for (let m = 0; m < 32; m++) {
  FREE.push(zeros(i => 0.5 * (besselAt(m - 1, i) - besselAt(m + 1, i))));
  PINNED.push(zeros(i => besselAt(m, i)));
}

// Candidate dish modes for a given "pin" (0 free .. 1 pinned), cached per 0.01.
// Each mode {m, x}: x is k*R at the wall, slid from the free root towards the next
// pinned root by  pin * (1 - min(0.7, 1.8 / max(m,1))).
const modeCache = new Map();
const modesForPin = (pin) => {
  const key = Math.round(100 * pin) / 100;
  if (!modeCache.has(key)) {
    const list = [];
    for (let m = 0; m < 32; m++) {
      for (const xf of FREE[m]) {
        let x = xf;
        if (key > 0) {
          const xp = PINNED[m].find(v => v > xf);
          if (xp === undefined) continue;
          x = xf + key * (1 - Math.min(0.7, 1.8 / Math.max(m, 1))) * (xp - xf);
        }
        list.push({ m, x });
      }
    }
    modeCache.set(key, list);
  }
  return modeCache.get(key);
};

// ---------------------------------------------------------------------------
// 3. Mode selection: which dish mode answers a drive tone.
//    hz: drive frequency. R: dish radius (m). depth (m). damping, pin, seed.
// ---------------------------------------------------------------------------
function pickModes(hz, R, depth, damping, pin, seed) {
  const target = hz / 2; // Faraday waves: the water answers at half the drive frequency
  const scored = modesForPin(pin)
    .map(md => {
      const k = md.x / R;                                         // rad/m
      const fn = Math.sqrt((G * k + SIGMA_RHO * k * k * k) * Math.tanh(k * depth)) / TAU; // natural freq, Hz
      // Lorentzian resonance weight; linewidth = viscous term + damping * target
      const width = (2e-6 * k * k) / TAU + damping * target;
      return { ...md, fn, w: 1 / (1 + Math.pow((fn - target) / width, 2)) };
    })
    .sort((a, b) => b.w - a.w);

  const lead = scored[0];
  if (!lead || lead.w < 0.02) return { modes: [], lead: null, rival: null };

  // up to 2 neighbours with the SAME azimuthal order m (different radial number)
  const sameM = scored.filter(s => s !== lead && s.m === lead.m && s.w > 0.05).slice(0, 2);

  // deterministic angular phase per (seed, m)
  const hash = (v) => { const s = 43758.5453 * Math.sin(127.1 * v + 311.7); return s - Math.floor(s); };
  const phase = hash(seed + 7.1 * lead.m) * TAU;

  const modes = [{ m: lead.m, x: lead.x, amp: 1, phase }];
  for (const s of sameM) modes.push({ m: s.m, x: s.x, amp: 0.35 * Math.sqrt(s.w / lead.w), phase });
  // plus an axisymmetric (m = 0) ring wave at the FULL drive frequency's wavenumber
  modes.push({ m: 0, x: Math.min(209, wavenumber(TAU * hz, depth) * R), amp: 0.15, phase: 0 });

  const total = modes.reduce((s, md) => s + md.amp, 0);
  for (const md of modes) md.amp /= total;

  const rival = scored.find(s => s.m !== lead.m);
  // radial index n = 1 + number of same-m roots below the lead's x
  const n = FREE[lead.m].length ? 1 + modesForPin(pin).filter(s => s.m === lead.m && s.x < lead.x).length : 1;

  return {
    modes,
    lead: { m: lead.m, n, hz: 2 * lead.fn },
    rival: rival && rival.w > 0.5 * lead.w ? { m: rival.m, weight: rival.w / lead.w } : null,
  };
}

// Normalisation: 1 / RMS slope of the mode set over the disc (600 radial samples,
// area-weighted via r = sqrt(u)). Sent to the shader as uAmpA / uAmpB.
function slopeNorm(modes) {
  if (!modes.length) return 1;
  let sum = 0;
  for (const md of modes) {
    let acc = 0;
    for (let j = 0; j < 600; j++) {
      const r = Math.sqrt((j + 0.5) / 600);
      const i = Math.min(LUT_W - 1, Math.round(((md.x * r) / LUT_MAX) * (LUT_W - 1)));
      const a = besselAt(md.m - 1, i), c = besselAt(md.m + 1, i);
      const angAvg = md.m === 0 ? 1 : 0.5;
      acc += md.x * md.x * 0.25 * ((a - c) * (a - c) + (md.m === 0 ? 0 : (a + c) * (a + c))) * angAvg;
    }
    sum += md.amp * md.amp * (acc / 600);
  }
  return 1 / (Math.sqrt(sum) || 0.001);
}

// ---------------------------------------------------------------------------
// 4. Light colours (uHue)
// ---------------------------------------------------------------------------
const HUES = {
  blue:   { name: 'BLUE',   hue: [0.26, 0.48, 1] },
  cyan:   { name: 'CYAN',   hue: [0.16, 0.78, 1] },
  gold:   { name: 'GOLD',   hue: [1, 0.66, 0.2] },
  lime:   { name: 'LIME',   hue: [0.6, 1, 0.16] },
  violet: { name: 'VIOLET', hue: [0.58, 0.4, 1] },
  ember:  { name: 'EMBER',  hue: [1, 0.36, 0.12] },
  white:  { name: 'WHITE',  hue: [0.9, 0.92, 1] },
};

export { LUT, LUT_W, LUT_ORDERS, LUT_MAX, HUES, wavenumber, pickModes, slopeNorm };
