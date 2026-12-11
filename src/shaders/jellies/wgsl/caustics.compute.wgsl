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
@group(0) @binding(4) var sourceTexture: texture_2d<f32>;
@group(0) @binding(5) var outputTexture: texture_storage_2d<rgba16float, write>;

fn wallPoint(id: vec2u, size: vec2u) -> vec2f {
  let uv = (vec2f(id) + 0.5) / vec2f(size);
  return (vec2f(uv.x, 1.0 - uv.y) - 0.5) * 2.0 * CAUSTIC;
}

@compute @workgroup_size(8, 8)
fn trace(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(outputTexture);
  if (any(id.xy >= size)) {
    return;
  }
  let w = vec3f(wallPoint(id.xy, size), WALL);
  let l = lamp();
  let span = boxHit(w, l, BOX);

  if (span.y < max(span.x, 0.0)) {
    textureStore(outputTexture, id.xy, vec4f(0.0));
    return;
  }

  var t = max(span.x, 0.0) + 0.002;
  var found = false;
  var inside = false;
  var bottom = vec3f(0.0);
  var top = vec3f(0.0);
  var thickness = 0.0;
  let stride = 0.016;

  for (var i = 0; i < 120; i++) {
    if (t > span.y) {
      break;
    }
    let p = w + l * t;
    let d = volumeAt(p);
    if (d < 0.0) {
      if (!found) {
        found = true;
        bottom = p;
      }
      inside = true;
      top = p;
      thickness += stride;
      t += stride;
    } else {
      inside = false;
      t += max(d * 0.85, 0.008);
    }
  }

  if (!found) {
    textureStore(outputTexture, id.xy, vec4f(0.0));
    return;
  }

  let ior = frame.morph.y;
  let incoming = -l;
  let upper = volumeGradient(top, 0.03);
  let bent = refract(incoming, upper, 1.0 / ior);
  var landing = top + bent * ((WALL - top.z) / min(bent.z, -0.05));
  var straight = top + incoming * ((WALL - top.z) / incoming.z);

  if (bottom.z > WALL + 0.02) {
    let lower = volumeGradient(bottom, 0.03);
    let leaving = refract(bent, -lower, ior);
    if (dot(leaving, leaving) < 0.5 || leaving.z > -0.08) {
      textureStore(outputTexture, id.xy, vec4f(0.0, 0.0, thickness * 2.5, 1.0));
      return;
    }
    landing = bottom + leaving * ((WALL - bottom.z) / leaving.z);
    straight = bottom + incoming * ((WALL - bottom.z) / incoming.z);
  }

  var offset = (landing.xy - straight.xy) * frame.light.w;
  let reach = length(offset);
  if (reach > 0.3) {
    offset *= 0.3 / reach;
  }
  textureStore(outputTexture, id.xy, vec4f(offset, thickness, 1.0));
}

fn landed(uv: vec2f, p: vec2f) -> vec2f {
  return p + textureSampleLevel(sourceTexture, linear, uv, 0.0).xy;
}

@compute @workgroup_size(8, 8)
fn gather(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(outputTexture);
  if (any(id.xy >= size)) {
    return;
  }
  let texel = 2.0 * CAUSTIC / f32(size.x) * 3.0;
  let w = wallPoint(id.xy, size);
  let first = textureSampleLevel(sourceTexture, linear, causticUv(w), 0.0);
  let s = w - first.xy;
  let here = textureSampleLevel(sourceTexture, linear, causticUv(s), 0.0);
  let coverage = clamp(here.w, 0.0, 1.0);

  if (coverage < 0.002) {
    textureStore(outputTexture, id.xy, vec4f(1.0, 1.0, 1.0, 0.0));
    return;
  }

  let ex = vec2f(texel, 0.0);
  let ey = vec2f(0.0, texel);
  let dx = (landed(causticUv(s + ex), s + ex) - landed(causticUv(s - ex), s - ex)) / (2.0 * texel);
  let dy = (landed(causticUv(s + ey), s + ey) - landed(causticUv(s - ey), s - ey)) / (2.0 * texel);
  let area = abs(dx.x * dy.y - dx.y * dy.x);
  let focus = clamp(1.0 / max(area, 0.1), 0.0, 7.0);

  let l = lamp();
  let middle = vec3f(s, WALL) + l * ((0.0 - WALL) / l.z);
  let thickness = here.z / max(coverage, 0.05);
  let through = exp(-absorption(middle) * thickness * 0.7) * focus * 0.72;
  let light = mix(vec3f(1.0), through, coverage);
  textureStore(outputTexture, id.xy, vec4f(light, coverage));
}

fn blur(id: vec2u, axis: vec2f) {
  let size = textureDimensions(outputTexture);
  if (any(id >= size)) {
    return;
  }
  let uv = (vec2f(id) + 0.5) / vec2f(size);
  let step = axis * 1.2 / vec2f(size);
  let weights = array<f32, 5>(0.2270, 0.1945, 0.1216, 0.0540, 0.0162);
  var sum = textureSampleLevel(sourceTexture, linear, uv, 0.0) * weights[0];
  for (var i = 1; i < 5; i++) {
    let offset = step * f32(i);
    sum += (textureSampleLevel(sourceTexture, linear, uv + offset, 0.0) + textureSampleLevel(sourceTexture, linear, uv - offset, 0.0)) * weights[i];
  }
  textureStore(outputTexture, id, sum);
}

@compute @workgroup_size(8, 8)
fn blurX(@builtin(global_invocation_id) id: vec3u) {
  blur(id.xy, vec2f(1.0, 0.0));
}

@compute @workgroup_size(8, 8)
fn blurY(@builtin(global_invocation_id) id: vec3u) {
  blur(id.xy, vec2f(0.0, 1.0));
}
