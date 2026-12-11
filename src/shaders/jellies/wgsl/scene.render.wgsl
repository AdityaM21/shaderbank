struct FullscreenVertex {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
}

@vertex
fn vertexMain(@builtin(vertex_index) index: u32) -> FullscreenVertex {
  let positions = array<vec2f, 3>(
    vec2f(-1.0, -1.0),
    vec2f(3.0, -1.0),
    vec2f(-1.0, 3.0),
  );
  let position = positions[index];
  var output: FullscreenVertex;
  output.position = vec4f(position, 0.0, 1.0);
  output.uv = vec2f(position.x * 0.5 + 0.5, 0.5 - position.y * 0.5);
  return output;
}

struct Frame {
  resolution: vec4f,
  eye: vec4f,
  right: vec4f,
  up: vec4f,
  forward: vec4f,
  light: vec4f,
  morph: vec4f,
  shape: vec4f,
  motionA: vec4f,
  motionB: vec4f,
  motionC: vec4f,
  squash: vec4f,
  orient: vec4f,
  poke: vec4f,
  deep: vec4f,
  pale: vec4f,
  look: vec4f,
  field: vec4f,
  studio: vec4f,
  formKind: vec4f,
  formSeed: vec4f,
  formWeight: vec4f,
}

const PI = 3.14159265;
const WALL = -0.13;
const BOX = vec3f(1.25, 1.25, 0.75);

fn lamp() -> vec3f {
  return normalize(vec3f(frame.light.xy, frame.light.z * 0.7));
}

fn hash3(p: vec3f) -> f32 {
  var q = fract(p * vec3f(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yxz + 33.33);
  return fract((q.x + q.y) * q.z);
}

fn noise3(p: vec3f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = hash3(i);
  let b = hash3(i + vec3f(1.0, 0.0, 0.0));
  let c = hash3(i + vec3f(0.0, 1.0, 0.0));
  let d = hash3(i + vec3f(1.0, 1.0, 0.0));
  let e = hash3(i + vec3f(0.0, 0.0, 1.0));
  let g = hash3(i + vec3f(1.0, 0.0, 1.0));
  let h = hash3(i + vec3f(0.0, 1.0, 1.0));
  let k = hash3(i + vec3f(1.0, 1.0, 1.0));
  return mix(mix(mix(a, b, u.x), mix(c, d, u.x), u.y), mix(mix(e, g, u.x), mix(h, k, u.x), u.y), u.z) * 2.0 - 1.0;
}

fn fbm(p: vec3f) -> f32 {
  return noise3(p) * 0.64 + noise3(p * 2.13 + vec3f(5.1, 1.7, 3.3)) * 0.36;
}

fn rotate2(v: vec2f, angle: f32) -> vec2f {
  let c = cos(angle);
  let s = sin(angle);
  return vec2f(c * v.x - s * v.y, s * v.x + c * v.y);
}

fn smax(a: f32, b: f32, k: f32) -> f32 {
  let h = clamp(0.5 - 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) + k * h * (1.0 - h);
}

fn boxDistance(p: vec3f, half: vec3f) -> f32 {
  let q = abs(p) - half;
  return length(max(q, vec3f(0.0))) + min(max(q.x, max(q.y, q.z)), 0.0);
}

fn boxHit(origin: vec3f, direction: vec3f, half: vec3f) -> vec2f {
  let inverse = 1.0 / direction;
  let a = (-half - origin) * inverse;
  let b = (half - origin) * inverse;
  let near = min(a, b);
  let far = max(a, b);
  return vec2f(max(max(near.x, near.y), near.z), min(min(far.x, far.y), far.z));
}

fn tint(p: vec3f) -> f32 {
  let axis = vec2f(cos(frame.pale.w), sin(frame.pale.w));
  let drift = noise3(p * 1.4 + vec3f(0.0, 0.0, frame.forward.w * 0.12)) * 0.35;
  return smoothstep(-0.75, 0.75, (dot(p.xy, axis) + drift) * frame.look.w);
}

fn absorption(p: vec3f) -> vec3f {
  let deep = -log(max(frame.deep.rgb, vec3f(0.002)));
  let pale = -log(max(frame.pale.rgb, vec3f(0.002)));
  return mix(deep, pale, tint(p)) * frame.deep.w;
}

fn smin(a: f32, b: f32, k: f32) -> f32 {
  let h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

fn ellipsoid(p: vec3f, r: vec3f) -> f32 {
  let k0 = length(p / r);
  let k1 = length(p / (r * r));
  return k0 * (k0 - 1.0) / max(k1, 0.0001);
}

fn pick(i: f32, seed: f32, channel: f32) -> f32 {
  return hash3(vec3f(i * 1.37 + 0.5, seed * 0.913 + 2.1, channel * 3.7 + 0.3));
}

fn pebbles(p: vec3f, seed: f32, t: f32, flow: f32) -> f32 {
  var d = 10.0;
  for (var i = 0; i < 6; i++) {
    let fi = f32(i);
    let h = vec3f(pick(fi, seed, 0.0), pick(fi, seed, 1.0), pick(fi, seed, 2.0));
    let ring = sqrt((fi + 0.2) / 6.0) * 0.72 * (1.0 + flow * 0.16 * sin(t * 0.47 + fi * 2.3 + seed));
    let angle = fi * 2.39996 + seed * 1.3 + flow * 0.35 * sin(t * 0.31 + fi * 1.7);
    let r = mix(0.19, 0.34, h.x) * (1.2 - 0.3 * ring);
    let c = vec2f(cos(angle), sin(angle)) * ring + (h.yz - 0.5) * 0.1;
    let radii = vec3f(r * mix(1.05, 1.35, h.y), r * mix(0.85, 1.0, h.z), r * mix(0.6, 0.78, h.x));
    let q = p - vec3f(c, WALL + radii.z * 0.68);
    d = smin(d, ellipsoid(vec3f(rotate2(q.xy, h.z * 6.28), q.z), radii), 0.1);
  }
  return d;
}

fn coil(p: vec3f, seed: f32, drift: f32) -> f32 {
  let q = rotate2(p.xy, seed * 2.0 + drift * 0.25);
  let a = atan2(q.y, q.x) + 3.14159265;
  let r = length(q);
  let pitch = 0.37 / 6.2831853;
  let turn = clamp(round((r / pitch - a) / 6.2831853), 0.0, 2.0);
  let s = a + 6.2831853 * turn;
  let along = clamp(s / 18.849556, 0.0, 1.0);
  let tube = 0.155 * pow(max(sin(3.14159265 * along), 0.0), 0.5);
  let wave = 1.0 + 0.1 * sin(s * 2.0 - drift * 1.4);
  let radial = r - pitch * s;
  let height = (p.z - WALL - tube * 0.62 * wave) / 0.78;
  return (length(vec2f(radial, height)) - tube * wave) * 0.75;
}

fn halo(p: vec3f, seed: f32, drift: f32) -> f32 {
  let a = atan2(p.y, p.x);
  let lobes = 3.0 + floor(pick(0.0, seed, 7.0) * 3.0);
  let radius = 0.6 + 0.1 * sin(a * lobes + seed + drift * 0.5);
  let tube = 0.2 + 0.05 * sin(a * 2.0 + seed * 2.0 - drift * 0.7);
  let q = vec2f(length(p.xy) - radius, (p.z - WALL - tube * 0.62) / 0.75);
  return (length(q) - tube) * 0.72;
}

fn bloom(p: vec3f, seed: f32, t: f32, flow: f32) -> f32 {
  let a = atan2(p.y, p.x);
  let petals = 5.0 + floor(pick(1.0, seed, 8.0) * 3.0);
  let wave = pow(max(0.5 + 0.5 * cos(a * petals + seed + flow * 0.4 * sin(t * 0.6)), 0.0), 1.6);
  let rim = 0.5 + 0.38 * wave;
  let height = 0.36 + 0.08 * wave;
  let local = vec3f(p.xy / rim, (p.z - WALL) / height);
  let dome = (length(local) - 1.0) * min(rim, height) * 0.85;
  let dimple = length(p - vec3f(0.0, 0.0, WALL + height + 0.12)) - 0.24;
  return smax(dome, -dimple, 0.08);
}

fn serpent(p: vec3f, seed: f32, drift: f32) -> f32 {
  let q0 = vec3f(rotate2(p.xy, seed * 0.7), p.z);
  let phase = seed + drift * 0.7;
  let x = clamp(q0.x, -0.95, 0.95);
  let amplitude = 0.3;
  let curve = amplitude * sin(3.1 * x + phase);
  let slope = amplitude * 3.1 * cos(3.1 * x + phase);
  let along = x / 0.95;
  let r = 0.23 * (1.0 - 0.4 * along * along) * (1.0 + 0.12 * sin(x * 7.0 - drift * 1.6));
  let q = vec3f(q0.x - x, (q0.y - curve) / sqrt(1.0 + slope * slope), (q0.z - WALL - r * 0.7) / 0.8);
  return (length(q) - r) * 0.8;
}

fn hexagon(v: vec2f) -> f32 {
  let a = abs(v);
  return max(a.x * 0.8660254 + a.y * 0.5, a.y);
}

fn prism(p: vec3f, base: vec3f, lean: vec2f, turn: f32, r: f32, h: f32) -> f32 {
  var q = p - base;
  q = vec3f(q.x, rotate2(q.yz, lean.x));
  q = vec3f(rotate2(q.xz, lean.y), q.y).xzy;
  q = vec3f(rotate2(q.xy, turn), q.z);
  let radial = hexagon(q.xy);
  let side = radial - r;
  let tip = (radial * 1.7 + q.z - h) / 1.9723;
  return max(max(side, tip), -q.z - 0.6);
}

fn crystal(p: vec3f, seed: f32, t: f32, flow: f32) -> f32 {
  let q0 = vec3f(rotate2(p.xy, seed * 1.3), p.z);
  var d = 10.0;
  for (var i = 0; i < 6; i++) {
    let fi = f32(i);
    let h = vec3f(pick(fi, seed, 10.0), pick(fi, seed, 11.0), pick(fi, seed, 12.0));
    let angle = fi * 2.39996 + h.x * 0.6;
    let small = i >= 4;
    let out = select(select(0.36 + 0.1 * h.y, 0.3 + 0.06 * h.y, small), 0.0, i == 0);
    let foot = vec2f(cos(angle), sin(angle)) * out;
    let tilt = select(select(0.5 + 0.2 * h.z, 0.7 + 0.1 * h.z, small), 0.08, i == 0);
    let lean = tilt + flow * 0.04 * sin(t * 0.5 + fi * 2.1 + seed);
    let r = select(select(0.2 - 0.025 * fi + 0.03 * h.y, 0.13 + 0.03 * h.y, small), 0.27, i == 0);
    let height = select(select(0.62 + 0.1 * h.x - 0.06 * fi, 0.5 + 0.08 * h.x, small), 0.72, i == 0);
    let turn = h.z * 1.05 + flow * 0.1 * sin(t * 0.3 + fi);
    d = min(d, prism(q0, vec3f(foot, WALL - 0.08), vec2f(sin(angle), cos(angle)) * lean, turn, r, height));
  }
  return d;
}

fn roundCone(p: vec3f, a: vec3f, b: vec3f, r1: f32, r2: f32) -> f32 {
  let ba = b - a;
  let l2 = dot(ba, ba);
  let rr = r1 - r2;
  let a2 = l2 - rr * rr;
  let il2 = 1.0 / l2;
  let pa = p - a;
  let y = dot(pa, ba);
  let z = y - l2;
  let xv = pa * l2 - ba * y;
  let x2 = dot(xv, xv);
  let y2 = y * y * l2;
  let z2 = z * z * l2;
  let k = sign(rr) * rr * rr * x2;
  if (sign(z) * a2 * z2 > k) {
    return sqrt(x2 + z2) * il2 - r2;
  }
  if (sign(y) * a2 * y2 < k) {
    return sqrt(x2 + y2) * il2 - r1;
  }
  return (sqrt(x2 * a2 * il2) + y * rr) * il2 - r1;
}

fn drop(p: vec3f, seed: f32, t: f32, flow: f32, drift: f32) -> f32 {
  let q = vec3f(rotate2(p.xy, seed * 1.1), p.z);
  let sway = 0.12 * flow * sin(t * 0.55 + seed);
  let body = vec3f(-0.3, 0.0, WALL + 0.28);
  let tip = vec3f(0.62, sway, WALL + 0.16 + 0.04 * flow * sin(t * 0.8 + seed));
  let swell = 1.0 + 0.04 * sin(drift * 1.1 + seed);
  return roundCone(q, body, tip, 0.4 * swell, 0.04);
}

fn form(kind: f32, p: vec3f, seed: f32, t: f32, flow: f32, drift: f32) -> f32 {
  switch (i32(kind + 0.5)) {
    case 0: {
      return pebbles(p, seed, t, flow);
    }
    case 1: {
      return halo(p, seed, drift);
    }
    case 2: {
      return bloom(p, seed, t, flow);
    }
    case 3: {
      return coil(p, seed, drift);
    }
    case 4: {
      return serpent(p, seed, drift);
    }
    case 5: {
      return crystal(p, seed, t, flow);
    }
    default: {
      return drop(p, seed, t, flow, drift);
    }
  }
}

fn sculpture(world: vec3f) -> f32 {
  let t = frame.motionC.z;
  var p = world;

  let top = frame.shape.x - WALL;
  let height = clamp((p.z - WALL) / top, 0.0, 1.0);
  let pokeFall = exp(-dot(p.xy - frame.poke.xy, p.xy - frame.poke.xy) / (frame.poke.w * frame.poke.w));
  p.z += frame.poke.z * 0.22 * pokeFall * height;

  p = vec3f(p.xy + frame.orient.xy * max(p.z - WALL, 0.0), p.z);
  p = vec3f(rotate2(p.xy, -frame.orient.z), p.z);

  p.x -= frame.squash.w * (p.z - WALL) * 2.0;
  p = vec3f(p.xy / frame.squash.xy, WALL + (p.z - WALL) / frame.squash.z);

  let spin = frame.motionC.x * 0.8 * sin(t * 0.5);
  p = vec3f(rotate2(p.xy, spin), p.z);

  let twist = frame.motionA.x * 1.4 * sin(t * 1.1 + 1.3) * max(p.z - WALL, 0.0);
  p = vec3f(rotate2(p.xy, twist), p.z);

  let radius = dot(p.xy, p.xy);
  let swirl = frame.motionB.z * 1.4 * sin(t * 0.8 + 2.1) * exp(-radius * 1.2);
  p = vec3f(rotate2(p.xy, swirl), p.z);

  let ripple = frame.motionA.y;
  p.z += ripple * 0.07 * sin(length(p.xy) * 9.0 - t * 3.2) * height;

  let slump = frame.motionA.z * (0.5 - 0.5 * cos(t * 0.7 + 0.6));
  p = vec3f(p.xy / (1.0 + slump * 0.16), WALL + (p.z - WALL) / (1.0 - 0.45 * slump));

  let flow = frame.motionA.w;
  let drift = frame.motionC.y;
  var d = 0.0;
  for (var i = 0; i < 3; i++) {
    let w = frame.formWeight[i];
    if (w > 0.001) {
      d += w * form(frame.formKind[i], p, frame.formSeed[i], t, flow, drift);
    }
  }

  let breathe = frame.motionB.w * 0.04 * (0.5 + 0.5 * sin(t * 1.7 + 2.7));
  d -= breathe + frame.motionC.w * 0.015 + slump * 0.03;

  let boil = frame.motionB.x + frame.motionC.w * 0.35 + 0.18;
  d += boil * 0.04 * fbm(p * vec3f(4.6, 4.6, 3.2) + vec3f(3.1, t * 0.45, t * 0.3));

  let shatter = frame.motionB.y;
  if (shatter > 0.001) {
    let cracks = noise3(p * vec3f(2.2, 2.2, 1.6) + vec3f(11.0, t * 0.12, -t * 0.08));
    let veins = noise3(p * vec3f(3.1, 3.1, 2.0) + vec3f(-5.0, 4.0, t * 0.1));
    let gap = shatter * (0.05 + 0.045 * sin(t * 0.6 + 1.9));
    let split = min(abs(cracks) * 0.55, abs(veins) * 0.5 + 0.02);
    d = smax(d, gap - split, 0.035);
  }

  return max(d * min(min(frame.squash.x, frame.squash.y), frame.squash.z), WALL - world.z);
}

fn volumeAt(p: vec3f) -> f32 {
  let uvw = p / BOX * 0.5 + 0.5;
  let inside = clamp(uvw, vec3f(0.0), vec3f(1.0));
  let d = textureSampleLevel(volume, linear, inside, 0.0).r;
  return d + boxDistance(p, BOX) * select(0.0, 1.0, any(uvw != inside));
}

fn volumeNormal(p: vec3f) -> vec3f {
  return volumeGradient(p, 0.012);
}

fn volumeGradient(p: vec3f, epsilon: f32) -> vec3f {
  let e = vec2f(1.0, -1.0) * epsilon;
  return normalize(
    e.xyy * volumeAt(p + e.xyy) + e.yyx * volumeAt(p + e.yyx) + e.yxy * volumeAt(p + e.yxy) + e.xxx * volumeAt(p + e.xxx),
  );
}

fn causticUv(p: vec2f) -> vec2f {
  let uv = p / (2.0 * CAUSTIC) + 0.5;
  return vec2f(uv.x, 1.0 - uv.y);
}

const CAUSTIC = 2.1;


@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(2) var linear: sampler;
@group(0) @binding(3) var volume: texture_3d<f32>;
@group(0) @binding(4) var caustics: texture_2d<f32>;

fn exactNormal(p: vec3f) -> vec3f {
  let e = vec2f(1.0, -1.0) * 0.0035;
  return normalize(e.xyy * sculpture(p + e.xyy) + e.yyx * sculpture(p + e.yyx) + e.yxy * sculpture(p + e.yxy) + e.xxx * sculpture(p + e.xxx));
}

fn softbox(direction: vec3f, axis: vec3f, size: vec2f, edge: f32) -> f32 {
  let facing = dot(direction, axis);
  if (facing <= 0.0) {
    return 0.0;
  }
  let u = normalize(cross(axis, vec3f(0.0, 0.0, 1.0) + vec3f(0.0001, 0.0, 0.0)));
  let v = cross(u, axis);
  let local = vec2f(dot(direction, u), dot(direction, v)) / facing;
  let mask = smoothstep(size + edge, size - edge, abs(local));
  return mask.x * mask.y;
}

fn sky(direction: vec3f) -> vec3f {
  let up = direction.z * 0.5 + 0.5;
  let horizon = smoothstep(-0.2, 0.6, direction.y) * 0.5 + smoothstep(0.3, 1.0, up) * 0.15;
  var color = mix(vec3f(0.035, 0.035, 0.04), vec3f(0.34, 0.34, 0.36), horizon) * frame.studio.y;
  color += vec3f(1.0, 0.98, 0.95) * softbox(direction, frame.light.xyz, vec2f(0.5, 0.34), 0.12) * frame.studio.x * 6.0;
  let strip = normalize(vec3f(-0.9, -0.15, 0.55));
  color += vec3f(0.92, 0.95, 1.0) * softbox(direction, strip, vec2f(0.1, 0.9), 0.05) * frame.studio.x * 3.0;
  let card = normalize(vec3f(0.35, -0.85, 0.45));
  color += vec3f(1.0, 0.96, 0.9) * softbox(direction, card, vec2f(0.8, 0.1), 0.08) * frame.studio.x * 1.2;
  return color;
}

fn floorLight(p: vec2f) -> vec3f {
  let uv = causticUv(p);
  if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0))) {
    return vec3f(1.0);
  }
  return textureSampleLevel(caustics, linear, uv, 0.0).rgb;
}

fn wall(p: vec3f) -> vec3f {
  let l = frame.light.xyz;
  let pool = exp(-dot(p.xy - vec2f(0.45, 0.55), p.xy - vec2f(0.45, 0.55)) * 0.09);
  let key = l.z * frame.studio.x * mix(0.62, 1.0, pool);
  let near = clamp(volumeAt(p + vec3f(0.0, 0.0, 0.1)) / 0.1, 0.0, 1.0);
  let far = clamp(volumeAt(p + vec3f(0.0, 0.0, 0.32)) / 0.32, 0.0, 1.0);
  let occlusion = mix(0.5, 1.0, near * 0.45 + far * 0.55);
  let lit = floorLight(p.xy);
  let ambient = frame.studio.z * occlusion * mix(vec3f(1.0), lit, 0.8);
  return frame.studio.w * (key * lit * mix(0.8, 1.0, occlusion) + ambient);
}

fn wallAlong(origin: vec3f, direction: vec3f) -> vec3f {
  if (direction.z > -0.0005) {
    return sky(direction);
  }
  let t = (WALL - origin.z) / direction.z;
  return wall(origin + direction * t);
}

fn hitSculpture(origin: vec3f, direction: vec3f, limit: f32, steps: i32) -> f32 {
  let span = boxHit(origin, direction, BOX);
  if (span.y < max(span.x, 0.0)) {
    return -1.0;
  }
  var t = max(span.x, 0.0);
  let end = min(span.y, limit);
  for (var i = 0; i < steps; i++) {
    if (t > end) {
      return -1.0;
    }
    let d = volumeAt(origin + direction * t);
    if (d < 0.0015) {
      return t;
    }
    t += max(d * 0.8, 0.003);
  }
  return -1.0;
}

fn throughSculpture(origin: vec3f, direction: vec3f) -> f32 {
  var t = 0.01;
  for (var i = 0; i < 40; i++) {
    let d = volumeAt(origin + direction * t);
    if (d > 0.0) {
      return t;
    }
    t += max(-d * 0.9, 0.012);
  }
  return t;
}

fn behind(origin: vec3f, direction: vec3f, spread: f32, back: vec3f) -> vec3f {
  let limit = select(8.0, (WALL - origin.z) / direction.z, direction.z < -0.0005);
  let t = hitSculpture(origin, direction, limit, 48);
  if (t < 0.0) {
    let r = wallAlong(origin, normalize(direction - back * spread));
    let g = wallAlong(origin, direction);
    let b = wallAlong(origin, normalize(direction + back * spread));
    return vec3f(r.r, g.g, b.b);
  }
  let p = origin + direction * t;
  let n = volumeNormal(p);
  let span = throughSculpture(p, direction);
  let transmit = exp(-absorption(p) * span);
  let fresnel = 0.04 + 0.96 * pow(1.0 - clamp(dot(-direction, n), 0.0, 1.0), 5.0);
  let exit = p + direction * (span + 0.01);
  return mix(transmit * wallAlong(exit, direction), sky(reflect(direction, n)), fresnel);
}

fn film(cosine: f32, shift: f32) -> vec3f {
  let phase = (1.0 - cosine) * 2.6 + shift;
  return 0.5 + 0.5 * cos(6.28318 * (vec3f(0.0, 0.33, 0.67) + phase));
}

fn glass(p: vec3f, direction: vec3f) -> vec3f {
  let ior = frame.morph.y;
  let n = exactNormal(p);
  let cosine = clamp(dot(-direction, n), 0.0, 1.0);
  let f0 = pow((ior - 1.0) / (ior + 1.0), 2.0);
  let fresnel = f0 + (1.0 - f0) * pow(1.0 - cosine, 5.0);

  var reflection = wallAlong(p + n * 0.01, reflect(direction, n));
  let irid = frame.morph.w;
  reflection *= mix(vec3f(1.0), film(cosine, tint(p) * 0.6) * 1.6, irid);
  let shine = fresnel * (1.0 + irid * 1.5);

  var ray = refract(direction, n, 1.0 / ior);
  var at = p - n * 0.004;
  var travel = 0.0;
  var exitNormal = n;
  var leaving = ray;
  var escaped = false;
  var resting = false;

  for (var bounce = 0; bounce < 3; bounce++) {
    var s = 0.006;
    var previous = 0.0;
    for (var i = 0; i < 48; i++) {
      let d = volumeAt(at + ray * s);
      if (d > 0.0) {
        break;
      }
      previous = s;
      s += max(-d * 0.9, 0.006);
    }
    var lo = previous;
    var hi = s;
    for (var k = 0; k < 5; k++) {
      let mid = 0.5 * (lo + hi);
      if (sculpture(at + ray * mid) > 0.0) {
        hi = mid;
      } else {
        lo = mid;
      }
    }
    let exit = at + ray * hi;
    travel += hi;
    if (exit.z < WALL + 0.006) {
      at = exit;
      leaving = ray;
      escaped = true;
      resting = true;
      break;
    }
    exitNormal = exactNormal(exit);
    let bent = refract(ray, -exitNormal, ior);
    at = exit;
    if (dot(bent, bent) > 0.5) {
      leaving = bent;
      escaped = true;
      break;
    }
    ray = reflect(ray, -exitNormal);
    at = exit - exitNormal * 0.004;
    leaving = ray;
  }

  let sigma = absorption(p + (at - p) * 0.5);
  let transmit = exp(-sigma * travel);
  let spread = frame.morph.z;
  let back = normalize(leaving - exitNormal * dot(leaving, exitNormal) + vec3f(0.00001));
  var seen = behind(at + exitNormal * 0.006, leaving, spread, back);
  if (resting) {
    seen = wall(vec3f(at.xy, WALL));
  }
  if (!escaped) {
    seen *= 0.55;
  }

  let hue = exp(-sigma * 0.22);
  let l = frame.light.xyz;
  let lit = 0.35 + 0.65 * max(dot(-n, -l) * 0.5 + 0.5, 0.0);
  let glow = hue * (1.0 - exp(-travel * 3.0)) * frame.look.x * lit * frame.studio.x;

  return mix(transmit * seen + glow, reflection, clamp(shine, 0.0, 1.0));
}

@fragment
fn fragmentMain(input: FullscreenVertex) -> @location(0) vec4f {
  let pixel = (input.uv * 2.0 - 1.0) * vec2f(1.0, -1.0);
  let jitter = vec2f(frame.right.w, frame.up.w) * 2.0 / frame.resolution.xy;
  let screen = (pixel + jitter) * vec2f(frame.resolution.z, 1.0) * frame.eye.w;
  let origin = frame.eye.xyz;
  let direction = normalize(frame.forward.xyz + frame.right.xyz * screen.x + frame.up.xyz * screen.y);

  let wallT = (WALL - origin.z) / direction.z;
  if (frame.look.y > 0.5) {
    return vec4f(floorLight((origin + direction * wallT).xy) * 0.8, 1.0);
  }

  var t = hitSculpture(origin, direction, wallT, 110);
  var color: vec3f;

  if (t > 0.0) {
    for (var k = 0; k < 3; k++) {
      t += sculpture(origin + direction * t) * 0.9;
    }
    color = glass(origin + direction * t, direction);
  } else {
    color = wall(origin + direction * wallT);
  }

  return vec4f(color, 1.0);
}
