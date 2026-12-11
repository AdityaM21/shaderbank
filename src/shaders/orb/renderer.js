// Glass orb renderer (WebGPU), lifted from the deployed build at
// https://orb-weld.vercel.app/. Shader source is unchanged; the JavaScript
// around it was recovered from the minified bundle, so local names are short.

var R0 = `
struct VSOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
};

@vertex
fn vs(@builtin(vertex_index) i: u32) -> VSOut {
  var o: VSOut;
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  o.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0);
  o.uv = vec2f(p.x, 1.0 - p.y);
  return o;
}
`,
  z0 = `
fn pcg(v: u32) -> u32 {
  let s = v * 747796405u + 2891336453u;
  let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}

fn rand(seed: ptr<function, u32>) -> f32 {
  *seed = pcg(*seed);
  return f32(*seed >> 8u) * (1.0 / 16777216.0);
}

fn lobe(x: f32, mu: f32, s1: f32, s2: f32) -> f32 {
  let t = (x - mu) / select(s2, s1, x < mu);
  return exp(-0.5 * t * t);
}

// CIE 1931 colour matching functions (Wyman et al. 2013 fit) to linear sRGB,
// scaled so a flat spectrum over 380-720nm averages to white.
fn spectrum(l: f32) -> vec3f {
  let x = 1.056 * lobe(l, 599.8, 37.9, 31.0) + 0.362 * lobe(l, 442.0, 16.0, 26.7)
        - 0.065 * lobe(l, 501.1, 20.4, 26.2);
  let y = 0.821 * lobe(l, 568.8, 46.9, 40.5) + 0.286 * lobe(l, 530.9, 16.3, 31.1);
  let z = 1.217 * lobe(l, 437.0, 11.8, 36.0) + 0.681 * lobe(l, 459.0, 26.0, 13.8);
  let rgb = vec3f(
    3.2406 * x - 1.5372 * y - 0.4986 * z,
    -0.9689 * x + 1.8758 * y + 0.0415 * z,
    0.0557 * x - 0.2040 * y + 1.0570 * z,
  );
  return rgb * vec3f(2.6492, 3.3490, 3.5038);
}

// Cauchy-style dispersion around 550nm.
fn indexAt(lam: f32, ior: f32, dispersion: f32) -> f32 {
  return ior + dispersion * (pow(550.0 / lam, 2.0) - 1.0);
}

fn fresnel(cosI: f32, n: f32) -> f32 {
  let sinT2 = (1.0 - cosI * cosI) / (n * n);
  let cosT = sqrt(max(0.0, 1.0 - sinT2));
  let rs = (cosI - n * cosT) / (cosI + n * cosT);
  let rp = (n * cosI - cosT) / (n * cosI + cosT);
  return 0.5 * (rs * rs + rp * rp);
}
`,
  B0 = `
${z0}

struct Caustic {
  ior: f32, dispersion: f32, segments: f32, internal: f32,
  distance: f32, lightSize: f32, rays: f32, wavelengths: f32,
  res: f32, beam: f32, focus: f32, pad0: f32,
};
@group(0) @binding(0) var<uniform> u: Caustic;

struct Splat {
  @builtin(position) pos: vec4f,
  @location(0) x: f32,
  @location(1) @interpolate(flat) energy: vec3f,
};

@vertex
fn vs(@builtin(vertex_index) vi: u32) -> Splat {
  let segments = u32(u.segments);
  let rays = u32(u.rays);
  let index = vi >> 1u;
  let segment = index % segments;
  let ray = (index / segments) % rays;
  let band = index / (segments * rays);

  var seed = pcg(ray + pcg(band + 17u));
  let lam = 380.0 + 340.0 * (f32(band) + rand(&seed)) / u.wavelengths;
  let n = indexAt(lam, u.ior, u.dispersion);

  // Spread entry points over the cap of the sphere the light can reach.
  let d = u.distance;
  let phiMax = acos(1.0 / d) * 0.999;
  let phi = ((f32(ray) + rand(&seed)) / u.rays * 2.0 - 1.0) * phiMax;
  var p = vec2f(sin(phi), cos(phi));

  // Flux carried by this ray: solid angle at the light, scaled by d^2 so
  // brightness stays put as the light moves closer or further away.
  let alpha = atan2(p.x, d - p.y);
  let dAlpha = (d * cos(phi) - 1.0) / (d * d - 2.0 * d * cos(phi) + 1.0);
  var flux = abs(sin(alpha)) * dAlpha * d * d * (2.0 * phiMax / u.rays);

  // A larger light is a spread of arrival angles.
  let wobble = (rand(&seed) + rand(&seed) + rand(&seed) - 1.5) * u.lightSize;
  let toSurface = normalize(p - vec2f(0.0, d));
  let c = cos(wobble);
  let s = sin(wobble);
  let incoming = vec2f(c * toSurface.x - s * toSurface.y, s * toSurface.x + c * toSurface.y);

  let cosI = clamp(-dot(incoming, p), 0.001, 1.0);
  let f = fresnel(cosI, n);
  flux *= (1.0 - f) * select(1.0, u.beam, segment == 0u);

  var dir = refract(incoming, p, 1.0 / n);
  let reflectance = clamp(f + u.internal, 0.0, 0.95);
  for (var k = 0u; k < segment; k++) {
    p = p + dir * (-2.0 * dot(p, dir));
    dir = reflect(dir, p);
    flux *= reflectance;
  }
  let q = p + dir * (-2.0 * dot(p, dir));
  let pos = select(p, q, (vi & 1u) == 1u);

  // A rasterised line leaves one fragment per step along its major axis, so
  // scale by the slope to deposit energy in proportion to its true length.
  let slope = 1.0 / max(abs(dir.x), abs(dir.y));

  var o: Splat;
  o.pos = vec4f(pos, 0.0, 1.0);
  o.x = pos.x;
  o.energy = spectrum(lam) * (flux * slope * u.res * 0.5 / u.wavelengths);
  return o;
}

@fragment
fn fs(in: Splat) -> @location(0) vec4f {
  // Every ray crosses the axis, so density climbs as 1/radius towards it.
  // "focus" is the radius at which that pile-up levels off.
  return vec4f(in.energy / sqrt(in.x * in.x + u.focus * u.focus), 1.0);
}
`,
  V0 = `
${z0}

struct Pattern {
  ior: f32, dispersion: f32, segments: f32, internal: f32,
  distance: f32, lightSize: f32, rays: f32, rows: f32,
  width: f32, beam: f32, pad0: f32, pad1: f32,
};
@group(0) @binding(0) var<uniform> u: Pattern;

const PI = 3.14159265359;
const TAU = 6.28318530718;

struct Deposit {
  @builtin(position) pos: vec4f,
  @location(0) @interpolate(flat) density: f32,
};

// Angle between the light axis and the ray from the light to the entry point.
fn arrival(phi: f32) -> f32 {
  return atan2(sin(phi), u.distance - cos(phi));
}

// Angle from the light axis at which a ray entering at phi meets the surface
// for the (order + 1)th time. Each chord spans the same central angle.
fn landing(phi: f32, n: f32, order: f32) -> f32 {
  let incidence = phi + arrival(phi);
  let refracted = asin(clamp(sin(incidence) / n, -1.0, 1.0));
  return phi + (order + 1.0) * (PI - 2.0 * refracted);
}

@vertex
fn vs(@builtin(vertex_index) vi: u32) -> Deposit {
  let segments = u32(u.segments);
  let rays = u32(u.rays);
  let corner = vi % 6u;
  let copy = (vi / 6u) % 2u;
  let index = vi / 12u;
  let order = index % segments;
  let ray = (index / segments) % rays;
  let row = index / (segments * rays);

  let lam = 380.0 + 340.0 * (f32(row) + 0.5) / u.rows;
  let n = indexAt(lam, u.ior, u.dispersion);

  let d = u.distance;
  let phiMax = acos(1.0 / d) * 0.999;
  let phi0 = f32(ray) / u.rays * phiMax;
  let phi1 = f32(ray + 1u) / u.rays * phiMax;
  let phi = 0.5 * (phi0 + phi1);

  // Flux between the two rays: solid angle at the light, scaled by d^2 so
  // brightness stays put as the light moves closer or further away.
  let dAlpha = (d * cos(phi) - 1.0) / (d * d - 2.0 * d * cos(phi) + 1.0);
  var flux = sin(arrival(phi)) * dAlpha * d * d * (phi1 - phi0);
  let f = fresnel(cos(phi + arrival(phi)), n);
  flux *= (1.0 - f) * pow(clamp(f + u.internal, 0.0, 0.95), f32(order));
  flux *= select(1.0, u.beam, order == 0u);

  // Spread the flux over the stretch of surface between the two landings. A
  // larger light smears it further, and one texel is the floor so that
  // tightly focused intervals are never dropped by the rasteriser.
  let a0 = landing(phi0, n, f32(order));
  let a1 = landing(phi1, n, f32(order));
  let halfWidth = 0.5 * max(abs(a1 - a0), max(u.lightSize, TAU / u.width));
  var centre = 0.5 * (a0 + a1);
  centre -= floor(centre / TAU) * TAU;
  // A second copy a full turn away covers intervals that straddle the seam.
  if (copy == 1u) {
    centre += select(TAU, -TAU, centre > PI);
  }

  let right = corner == 1u || corner == 2u || corner == 4u;
  let bottom = corner == 2u || corner == 4u || corner == 5u;
  let angle = centre + select(-halfWidth, halfWidth, right);
  let v = (f32(row) + select(0.0, 1.0, bottom)) / u.rows;

  var o: Deposit;
  o.pos = vec4f(angle / PI - 1.0, 1.0 - 2.0 * v, 0.0, 1.0);
  o.density = flux / (2.0 * halfWidth);
  return o;
}

@fragment
fn fs(in: Deposit) -> @location(0) vec4f {
  return vec4f(in.density, 0.0, 0.0, 1.0);
}
`,
  H0 = `
${R0}
${z0}

struct Scene {
  resX: f32, resY: f32, frame: f32, orbRadius: f32,
  ior: f32, dispersion: f32, bounces: f32, bands: f32,
  axisX: f32, axisY: f32, axisZ: f32, internal: f32,
  haze: f32, frost: f32, focus: f32, contrast: f32,
  steps: f32, camDist: f32, pad0: f32, pad1: f32,
};
@group(0) @binding(0) var<uniform> u: Scene;
@group(0) @binding(1) var caustics: texture_2d<f32>;
@group(0) @binding(2) var smp: sampler;
@group(0) @binding(3) var pattern: texture_2d<f32>;
@group(0) @binding(4) var wrapSmp: sampler;

const TAU = 6.28318530718;
const MAX_RADIANCE = 256.0;
// Fluence that the contrast curve leaves untouched, so changing contrast
// re-balances the caustics without shifting overall exposure much.
const CONTRAST_PIVOT = 4.0;

fn lightAxis() -> vec3f {
  return vec3f(u.axisX, u.axisY, u.axisZ);
}

// Light reaching a point inside the glass. Raising it to a power favours the
// places where rays pile up, so cusps read as flares rather than fog.
fn fluence(x: vec3f) -> vec3f {
  let along = dot(x, lightAxis());
  let radial = sqrt(max(dot(x, x) - along * along, 0.0));
  let uv = vec2f(0.5 + 0.5 * radial, 0.5 - 0.5 * along);
  let light = textureSampleLevel(caustics, smp, uv, 0.0).rgb;
  // A plain average rather than luminance, so blue caustics are boosted as
  // much as yellow ones.
  let level = max((light.r + light.g + light.b) / 3.0, 0.0001);
  return light * pow(level / CONTRAST_PIVOT, u.contrast - 1.0);
}

// Light arriving at a point on the sphere's surface, for one wavelength.
fn irradiance(p: vec3f, lam: f32) -> f32 {
  let c = clamp(dot(p, lightAxis()), -1.0, 1.0);
  let turn = acos(c) / TAU;
  let v = (lam - 380.0) / 340.0;
  // Rays arrive from both sides of the axis, which the unwrapped profile
  // stores as mirror images.
  let flux = textureSampleLevel(pattern, wrapSmp, vec2f(turn, v), 0.0).r
           + textureSampleLevel(pattern, wrapSmp, vec2f(1.0 - turn, v), 0.0).r;
  return flux / max(sqrt(1.0 - c * c), u.focus);
}

struct Band {
  hit: bool,
  // Scattered inside the glass. Already RGB, as the caustic map is.
  volume: vec3f,
  // Scattered at the surface, for this band's wavelength only.
  surface: f32,
};

fn shade(ro: vec3f, rd: vec3f, lam: f32, stepJitter: f32) -> Band {
  var band: Band;
  band.hit = false;
  band.volume = vec3f(0.0);
  band.surface = 0.0;

  let b = dot(ro, rd);
  let disc = b * b - (dot(ro, ro) - 1.0);
  if (disc < 0.0) {
    return band;
  }
  band.hit = true;

  let n = indexAt(lam, u.ior, u.dispersion);
  var p = ro + rd * (-b - sqrt(disc));
  let f = fresnel(clamp(-dot(rd, p), 0.0, 1.0), n);
  var glow = irradiance(p, lam);

  var d = refract(rd, p, 1.0 / n);
  let chord = -2.0 * dot(p, d);

  let steps = max(i32(u.steps), 1);
  var gathered = vec3f(0.0);
  for (var j = 0; j < steps; j++) {
    let t = chord * (f32(j) + stepJitter) / f32(steps);
    gathered += fluence(p + d * t);
  }
  band.volume = gathered * (chord / f32(steps)) * (1.0 - f) * u.haze;

  // Follow the view ray round the inside of the sphere. Every interior hit
  // meets the surface at the same angle, so one Fresnel term covers them all.
  let reflectance = clamp(f + u.internal, 0.0, 0.95);
  var weight = 1.0 - f;
  let bounces = i32(u.bounces);
  for (var k = 0; k <= bounces; k++) {
    p = p + d * (-2.0 * dot(p, d));
    glow += weight * irradiance(p, lam);
    weight *= reflectance;
    d = reflect(d, p);
  }
  band.surface = glow * u.frost;

  return band;
}

@fragment
fn fs(in: VSOut) -> @location(0) vec4f {
  let res = vec2f(u.resX, u.resY);
  let radiusPx = u.orbRadius * min(res.x, res.y);
  let centred = (in.pos.xy - 0.5 * res) / radiusPx;
  let pc = vec2f(centred.x, -centred.y);

  let guard = 1.0 + 2.0 / radiusPx;
  if (dot(pc, pc) > guard * guard) {
    return vec4f(0.0, 0.0, 0.0, 1.0);
  }

  var seed = pcg(u32(in.pos.x) + pcg(u32(in.pos.y) + pcg(u32(u.frame))));
  let lamJitter = rand(&seed);
  let stepJitter = rand(&seed);
  let rot = vec2f(rand(&seed), rand(&seed));

  let ro = vec3f(0.0, 0.0, u.camDist);
  let k = 1.0 / sqrt(u.camDist * u.camDist - 1.0);
  let count = max(i32(u.bands), 3);

  var col = vec3f(0.0);
  var norm = vec3f(0.0);
  for (var i = 0; i < count; i++) {
    let lam = 380.0 + 340.0 * (f32(i) + lamJitter) / f32(count);
    let jitter = fract(vec2f(0.7548776662, 0.5698402904) * f32(i) + rot) - 0.5;
    let rd = normalize(vec3f((pc + jitter / radiusPx) * k, -1.0));

    // Clamping the weights to the sRGB gamut and normalising per pixel keeps
    // white light white however few bands are used.
    let w = max(spectrum(lam), vec3f(0.0));
    norm += w;

    let band = shade(ro, rd, lam, fract(stepJitter + 0.61803399 * f32(i)));
    if (band.hit) {
      col += (band.volume + vec3f(band.surface)) * w;
    }
  }

  return vec4f(min(col / norm, vec3f(MAX_RADIANCE)), 1.0);
}
`,
  U0 = `
${R0}

@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var smp: sampler;

fn tap(uv: vec2f, o: vec2f, ts: vec2f) -> vec3f {
  return textureSampleLevel(src, smp, uv + o * ts, 0.0).rgb;
}

@fragment
fn fs(in: VSOut) -> @location(0) vec4f {
  let ts = 1.0 / vec2f(textureDimensions(src));
  let uv = in.uv;

  let centre = tap(uv, vec2f(0.0, 0.0), ts);
  let inner = tap(uv, vec2f(-1.0, -1.0), ts) + tap(uv, vec2f(1.0, -1.0), ts)
            + tap(uv, vec2f(-1.0, 1.0), ts) + tap(uv, vec2f(1.0, 1.0), ts);
  let corners = tap(uv, vec2f(-2.0, -2.0), ts) + tap(uv, vec2f(2.0, -2.0), ts)
              + tap(uv, vec2f(-2.0, 2.0), ts) + tap(uv, vec2f(2.0, 2.0), ts);
  let edges = tap(uv, vec2f(0.0, -2.0), ts) + tap(uv, vec2f(-2.0, 0.0), ts)
            + tap(uv, vec2f(2.0, 0.0), ts) + tap(uv, vec2f(0.0, 2.0), ts);

  return vec4f(centre * 0.125 + inner * 0.125 + corners * 0.03125 + edges * 0.0625, 1.0);
}
`,
  W0 = `
${R0}

@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var smp: sampler;
@group(0) @binding(2) var<uniform> gain: vec4f;

fn tap(uv: vec2f, o: vec2f, ts: vec2f) -> vec3f {
  return textureSampleLevel(src, smp, uv + o * ts, 0.0).rgb;
}

@fragment
fn fs(in: VSOut) -> @location(0) vec4f {
  let ts = 1.0 / vec2f(textureDimensions(src));
  let uv = in.uv;

  let centre = tap(uv, vec2f(0.0, 0.0), ts);
  let edges = tap(uv, vec2f(0.0, -1.0), ts) + tap(uv, vec2f(-1.0, 0.0), ts)
            + tap(uv, vec2f(1.0, 0.0), ts) + tap(uv, vec2f(0.0, 1.0), ts);
  let corners = tap(uv, vec2f(-1.0, -1.0), ts) + tap(uv, vec2f(1.0, -1.0), ts)
              + tap(uv, vec2f(-1.0, 1.0), ts) + tap(uv, vec2f(1.0, 1.0), ts);

  let blurred = (centre * 4.0 + edges * 2.0 + corners) / 16.0;
  return vec4f(blurred * gain.rgb, 1.0);
}
`,
  G0 = `
${R0}

struct Lens {
  resX: f32, resY: f32, frame: f32, exposure: f32,
  bloom: f32, aberration: f32, softness: f32, grain: f32,
  saturation: f32, taps: f32, pad0: f32, pad1: f32,
};

@group(0) @binding(0) var sceneTex: texture_2d<f32>;
@group(0) @binding(1) var bloomTex: texture_2d<f32>;
@group(0) @binding(2) var smp: sampler;
@group(0) @binding(3) var<uniform> u: Lens;

const TAU = 6.28318530718;
// Exposed luminance at which a colour has lost a quarter of its saturation.
const WHITE_HOT = 3.0;

fn pcg(v: u32) -> u32 {
  let s = v * 747796405u + 2891336453u;
  let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}

fn toSrgb(c: vec3f) -> vec3f {
  let lo = c * 12.92;
  let hi = 1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055;
  return select(hi, lo, c <= vec3f(0.0031308));
}

@fragment
fn fs(in: VSOut) -> @location(0) vec4f {
  let res = vec2f(u.resX, u.resY);
  let centre = vec2f(0.5);
  let dir = in.uv - centre;
  let count = max(i32(u.taps), 3);

  // Each tap is one slice of the spectrum, red sampled from nearer the
  // centre and blue from further out, so red fringes land on the outside.
  var acc = vec3f(0.0);
  var norm = vec3f(0.0);
  for (var j = 0; j < count; j++) {
    let t = (f32(j) + 0.5) / f32(count);
    let w = vec3f(
      1.0 - smoothstep(0.0, 0.6, t),
      smoothstep(0.0, 0.5, t) * (1.0 - smoothstep(0.5, 1.0, t)),
      smoothstep(0.4, 1.0, t),
    );

    let r2 = fract(vec2f(0.7548776662, 0.5698402904) * f32(j) + 0.5);
    let disc = vec2f(cos(r2.x * TAU), sin(r2.x * TAU)) * sqrt(r2.y) * u.softness / res;
    let uv = centre + dir * (1.0 + u.aberration * (t * 2.0 - 1.0)) + disc;

    let scene = textureSampleLevel(sceneTex, smp, uv, 0.0).rgb;
    let bloom = textureSampleLevel(bloomTex, smp, uv, 0.0).rgb;
    acc += (scene + bloom * u.bloom) * w;
    norm += w;
  }

  var col = max(acc / norm, vec3f(0.0)) * u.exposure;
  let luma = dot(col, vec3f(0.2126, 0.7152, 0.0722));
  col = max(mix(vec3f(luma), col, u.saturation), vec3f(0.0));
  // Very bright areas burn out to white instead of clipping to a pure hue.
  let burn = luma / (luma + WHITE_HOT);
  col = mix(col, vec3f(luma), burn * burn);
  col = toSrgb(1.0 - exp(-col));

  let seed = pcg(u32(in.pos.x) + pcg(u32(in.pos.y) + pcg(u32(u.frame))));
  let noise = f32(seed >> 8u) * (1.0 / 16777216.0) - 0.5;
  col += noise * (u.grain + 1.0 / 255.0);

  return vec4f(col, 1.0);
}
`,
  K0 = `rgba16float`,
  q0 = 7,
  J0 = 8,
  Y0 = 16,
  X0 = 20,
  Z0 = 12,
  Q0 = 12,
  $0 = 1024,
  ev = 3072,
  tv = 48,
  nv = 2048,
  rv = 48,
  iv = 2048,
  av = 6;
async function ov() {
  if (!navigator.gpu) throw Error(`WebGPU is not available in this browser.`);
  let e = await navigator.gpu.requestAdapter({
    powerPreference: `high-performance`,
  });
  if (!e) throw Error(`No WebGPU adapter found.`);
  return e.requestDevice();
}
var sv = class {
  device;
  context;
  canvas;
  causticPipeline;
  patternPipeline;
  scenePipeline;
  downPipeline;
  upPipeline;
  compositePipeline;
  sampler;
  causticUniforms;
  causticTexture;
  causticView;
  causticGroup;
  patternUniforms;
  patternTexture;
  patternView;
  patternGroup;
  sceneUniforms;
  lensUniforms;
  gainUniforms;
  sceneGroup;
  lightData = new Float32Array(Q0);
  sceneData = new Float32Array(X0);
  lensData = new Float32Array(Z0);
  gainData = new Float32Array(4);
  targets = null;
  params;
  lightKey = ``;
  turns = 0;
  frame = 0;
  raf = 0;
  lastTime = 0;
  destroyed = !1;
  constructor(e, t, n) {
    let r = e.getContext(`webgpu`);
    if (!r) throw Error(`Could not create a WebGPU canvas context.`);
    ((this.canvas = e),
      (this.context = r),
      (this.device = t),
      (this.params = n));
    let i = navigator.gpu.getPreferredCanvasFormat();
    r.configure({ device: t, format: i, alphaMode: `opaque` });
    let a = (e, n, r, i = `triangle-list`) => {
        let a = t.createShaderModule({ code: e });
        return t.createRenderPipeline({
          layout: `auto`,
          vertex: { module: a, entryPoint: `vs` },
          fragment: {
            module: a,
            entryPoint: `fs`,
            targets: [{ format: n, blend: r }],
          },
          primitive: { topology: i },
        });
      },
      o = { srcFactor: `one`, dstFactor: `one`, operation: `add` };
    ((this.causticPipeline = a(B0, K0, { color: o, alpha: o }, `line-list`)),
      (this.patternPipeline = a(V0, K0, { color: o, alpha: o })),
      (this.scenePipeline = a(H0, K0)),
      (this.downPipeline = a(U0, K0)),
      (this.upPipeline = a(W0, K0, {
        color: { srcFactor: `one`, dstFactor: `constant`, operation: `add` },
        alpha: { srcFactor: `one`, dstFactor: `zero`, operation: `add` },
      })),
      (this.compositePipeline = a(G0, i)),
      (this.sampler = t.createSampler({
        magFilter: `linear`,
        minFilter: `linear`,
        addressModeU: `clamp-to-edge`,
        addressModeV: `clamp-to-edge`,
      })));
    let s = (e) =>
      t.createBuffer({
        size: e * 4,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
    ((this.causticUniforms = s(Q0)),
      (this.patternUniforms = s(Q0)),
      (this.sceneUniforms = s(X0)),
      (this.lensUniforms = s(Z0)),
      (this.gainUniforms = Array.from({ length: J0 }, () => s(4))),
      (this.causticTexture = t.createTexture({
        size: [$0, $0],
        format: K0,
        usage:
          GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      })),
      (this.causticView = this.causticTexture.createView()),
      (this.causticGroup = t.createBindGroup({
        layout: this.causticPipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: { buffer: this.causticUniforms } }],
      })),
      (this.patternTexture = t.createTexture({
        size: [nv, rv],
        format: K0,
        usage:
          GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      })),
      (this.patternView = this.patternTexture.createView()),
      (this.patternGroup = t.createBindGroup({
        layout: this.patternPipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: { buffer: this.patternUniforms } }],
      })));
    let c = t.createSampler({
      magFilter: `linear`,
      minFilter: `linear`,
      addressModeU: `repeat`,
      addressModeV: `clamp-to-edge`,
    });
    this.sceneGroup = t.createBindGroup({
      layout: this.scenePipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.sceneUniforms } },
        { binding: 1, resource: this.causticView },
        { binding: 2, resource: this.sampler },
        { binding: 3, resource: this.patternView },
        { binding: 4, resource: c },
      ],
    });
  }
  setParams(e) {
    this.params = e;
  }
  resize(e, t) {
    let n = Math.max(
        1,
        Math.min(Math.floor(e), this.device.limits.maxTextureDimension2D),
      ),
      r = Math.max(
        1,
        Math.min(Math.floor(t), this.device.limits.maxTextureDimension2D),
      );
    (this.targets && this.canvas.width === n && this.canvas.height === r) ||
      ((this.canvas.width = n),
      (this.canvas.height = r),
      this.disposeTargets(),
      (this.targets = this.createTargets(n, r)));
  }
  start() {
    let e = (t) => {
      if (this.destroyed) return;
      let n = this.lastTime ? Math.min((t - this.lastTime) / 1e3, 0.1) : 0;
      ((this.lastTime = t),
        this.params.paused ||
          (this.turns = (this.turns + n / Math.max(this.params.loop, 0.1)) % 1),
        this.render(this.turns),
        (this.raf = requestAnimationFrame(e)));
    };
    this.raf = requestAnimationFrame(e);
  }
  render(e) {
    let t = this.targets;
    if (!t || this.destroyed) return;
    let { device: n, params: r } = this,
      { width: i, height: a } = this.canvas;
    this.frame = (this.frame + 1) % 4096;
    let o = Math.min(Math.max(Math.round(r.bounces), 0), av),
      s = Math.max(r.distance, 1.05),
      c = Math.max(r.focus, 0.002),
      l = Math.PI / 180,
      u = (r.swingCentre + r.swingRange * Math.sin(e * Math.PI * 2)) * l,
      d = r.roll * l,
      f = [-Math.sin(u) * Math.sin(d), Math.sin(u) * Math.cos(d), -Math.cos(u)];
    (this.sceneData.set([
      i,
      a,
      this.frame,
      r.size,
      r.ior,
      r.dispersion,
      o,
      Math.round(r.bands),
      f[0],
      f[1],
      f[2],
      r.internal,
      r.haze,
      r.frost,
      c,
      r.contrast,
      Math.round(r.steps),
      q0,
      0,
      0,
    ]),
      n.queue.writeBuffer(this.sceneUniforms, 0, this.sceneData),
      this.lensData.set([
        i,
        a,
        this.frame,
        r.exposure,
        r.bloom,
        r.aberration,
        r.softness,
        r.grain,
        r.saturation,
        Y0,
        0,
        0,
      ]),
      n.queue.writeBuffer(this.lensUniforms, 0, this.lensData));
    let p = cv(t.levels.length, r.spread, r.warmth),
      m = t.levels.length - 1;
    for (let e = 0; e < m; e++) {
      let t = e === m - 1 ? p[m] : [1, 1, 1];
      (this.gainData.set([t[0], t[1], t[2], 1]),
        n.queue.writeBuffer(this.gainUniforms[e], 0, this.gainData));
    }
    let h = n.createCommandEncoder(),
      g = (e, t, n, r, i, a = 3) => {
        let o = h.beginRenderPass({
          colorAttachments: [
            { view: e, loadOp: r, storeOp: `store`, clearValue: [0, 0, 0, 1] },
          ],
        });
        (o.setPipeline(t),
          o.setBindGroup(0, n),
          i && o.setBlendConstant([i[0], i[1], i[2], 1]),
          o.draw(a),
          o.end());
      },
      _ = o + 1,
      v = [r.ior, r.dispersion, _, r.internal, s, r.lightSize],
      y = [...v, r.beam, c].join();
    (y !== this.lightKey &&
      ((this.lightKey = y),
      this.lightData.set([...v, ev, tv, $0, r.beam, c, 0]),
      n.queue.writeBuffer(this.causticUniforms, 0, this.lightData),
      g(
        this.causticView,
        this.causticPipeline,
        this.causticGroup,
        `clear`,
        void 0,
        2 * _ * ev * tv,
      ),
      this.lightData.set([...v, iv, rv, nv, r.beam, c, 0]),
      n.queue.writeBuffer(this.patternUniforms, 0, this.lightData),
      g(
        this.patternView,
        this.patternPipeline,
        this.patternGroup,
        `clear`,
        void 0,
        12 * _ * iv * rv,
      )),
      g(t.scene.createView(), this.scenePipeline, this.sceneGroup, `clear`));
    for (let e = 0; e <= m; e++)
      g(t.levels[e], this.downPipeline, t.downGroups[e], `clear`);
    for (let e = m - 1; e >= 0; e--)
      g(t.levels[e], this.upPipeline, t.upGroups[e], `load`, p[e]);
    (g(
      this.context.getCurrentTexture().createView(),
      this.compositePipeline,
      t.compositeGroup,
      `clear`,
    ),
      n.queue.submit([h.finish()]));
  }
  destroy() {
    ((this.destroyed = !0),
      cancelAnimationFrame(this.raf),
      this.disposeTargets(),
      this.causticTexture.destroy(),
      this.causticUniforms.destroy(),
      this.patternTexture.destroy(),
      this.patternUniforms.destroy(),
      this.sceneUniforms.destroy(),
      this.lensUniforms.destroy());
    for (let e of this.gainUniforms) e.destroy();
    (this.context.unconfigure(), this.device.destroy());
  }
  createTargets(e, t) {
    let { device: n } = this,
      r = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      i = n.createTexture({ size: [e, t], format: K0, usage: r }),
      a = Math.max(1, e >> 1),
      o = Math.max(1, t >> 1),
      s = Math.max(2, Math.min(J0, Math.floor(Math.log2(Math.min(a, o))) - 2)),
      c = n.createTexture({
        size: [a, o],
        format: K0,
        mipLevelCount: s,
        usage: r,
      }),
      l = Array.from({ length: s }, (e, t) =>
        c.createView({ baseMipLevel: t, mipLevelCount: 1 }),
      ),
      u = i.createView();
    return {
      scene: i,
      bloom: c,
      levels: l,
      downGroups: l.map((e, t) =>
        n.createBindGroup({
          layout: this.downPipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: t === 0 ? u : l[t - 1] },
            { binding: 1, resource: this.sampler },
          ],
        }),
      ),
      upGroups: l.slice(0, -1).map((e, t) =>
        n.createBindGroup({
          layout: this.upPipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: l[t + 1] },
            { binding: 1, resource: this.sampler },
            { binding: 2, resource: { buffer: this.gainUniforms[t] } },
          ],
        }),
      ),
      compositeGroup: n.createBindGroup({
        layout: this.compositePipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: u },
          { binding: 1, resource: l[0] },
          { binding: 2, resource: this.sampler },
          { binding: 3, resource: { buffer: this.lensUniforms } },
        ],
      }),
    };
  }
  disposeTargets() {
    (this.targets?.scene.destroy(),
      this.targets?.bloom.destroy(),
      (this.targets = null));
  }
};
function cv(e, t, n) {
  let r = 0.35 + 0.65 * Math.min(Math.max(t, 0), 1),
    i = [1 + n, 1, 1 - n * 0.5],
    a = [],
    o = [0, 0, 0];
  for (let t = 0; t < e; t++) {
    let e = i.map((e) => (r * e) ** +t);
    (a.push(e), e.forEach((e, t) => (o[t] += e)));
  }
  return a.map((e) => e.map((e, t) => e / o[t]));
}

export { ov as requestDevice, sv as OrbRenderer };
