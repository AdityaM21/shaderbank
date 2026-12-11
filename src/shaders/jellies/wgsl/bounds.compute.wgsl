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


// The screen box of the glass: every second voxel of the field inside the sculpture, projected with the resting
// camera (no pointer tilt or sway), in 1/10000ths of the half-screen (x, then y). The camera centres the piece on it.

@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var field: texture_3d<f32>;
@group(0) @binding(2) var<storage, read_write> bounds: array<atomic<i32>, 4>;
@group(0) @binding(3) var<uniform> rest: Rest;

struct Rest {
  eye: vec4f,
  right: vec4f,
  up: vec4f,
  forward: vec4f,
}

const EMPTY = 1000000000;

var<workgroup> box: array<atomic<i32>, 4>;

@compute @workgroup_size(4, 4, 4)
fn main(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) index: u32) {
  if (index == 0u) {
    atomicStore(&box[0], EMPTY);
    atomicStore(&box[1], -EMPTY);
    atomicStore(&box[2], EMPTY);
    atomicStore(&box[3], -EMPTY);
  }
  workgroupBarrier();

  let size = textureDimensions(field);
  let voxel = id * 2u;
  if (all(voxel < size)) {
    if (textureLoad(field, voxel, 0).x < 0.0) {
      let p = ((vec3f(voxel) + 0.5) / vec3f(size) * 2.0 - 1.0) * BOX;
      let v = p - rest.eye.xyz;
      let depth = max(dot(v, rest.forward.xyz), 0.01) * rest.eye.w;
      let screen = vec2f(dot(v, rest.right.xyz) / frame.resolution.z, dot(v, rest.up.xyz)) / depth;
      let q = vec2i(round(clamp(screen, vec2f(-50.0), vec2f(50.0)) * 10000.0));
      atomicMin(&box[0], q.x);
      atomicMax(&box[1], q.x);
      atomicMin(&box[2], q.y);
      atomicMax(&box[3], q.y);
    }
  }
  workgroupBarrier();

  if (index == 0u) {
    let left = atomicLoad(&box[0]);
    if (left < EMPTY) {
      atomicMin(&bounds[0], left);
      atomicMax(&bounds[1], atomicLoad(&box[1]));
      atomicMin(&bounds[2], atomicLoad(&box[2]));
      atomicMax(&bounds[3], atomicLoad(&box[3]));
    }
  }
}
