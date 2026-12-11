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


struct TemporalUniforms {
  params: vec4f, // x: blend (1.0 = reset), y: clampScale, z: width, w: height
}

@group(0) @binding(0) var<uniform> temporal: TemporalUniforms;
@group(0) @binding(1) var currentTex: texture_2d<f32>;
@group(0) @binding(2) var historyTex: texture_2d<f32>;
@group(0) @binding(3) var linearSampler: sampler;

fn rgbToYCoCg(c: vec3f) -> vec3f {
  let y = 0.25 * c.r + 0.5 * c.g + 0.25 * c.b;
  let co = 0.5 * c.r - 0.5 * c.b;
  let cg = -0.25 * c.r + 0.5 * c.g - 0.25 * c.b;
  return vec3f(y, co, cg);
}

fn yCoCgToRgb(c: vec3f) -> vec3f {
  let tmp = c.x - c.z;
  return vec3f(tmp + c.y, c.x + c.z, tmp - c.y);
}

@fragment
fn fragmentMain(input: FullscreenVertex) -> @location(0) vec4f {
  let size = vec2i(i32(temporal.params.z), i32(temporal.params.w));
  let coord = clamp(vec2i(input.position.xy), vec2i(0), size - vec2i(1));
  let current = textureLoad(currentTex, coord, 0).rgb;

  if (temporal.params.x >= 0.999) {
    return vec4f(current, 1.0);
  }

  let history = textureSampleLevel(historyTex, linearSampler, input.uv, 0.0).rgb;

  // 3x3 YCoCg variance clamping prevents ghosting during fast spins while keeping floor blur silky
  var m1 = vec3f(0.0);
  var m2 = vec3f(0.0);
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      let c = clamp(coord + vec2i(dx, dy), vec2i(0), size - vec2i(1));
      let s = rgbToYCoCg(textureLoad(currentTex, c, 0).rgb);
      m1 += s;
      m2 += s * s;
    }
  }
  let mean = m1 / 9.0;
  let sigma = sqrt(max(m2 / 9.0 - mean * mean, vec3f(0.0)));
  let gamma = temporal.params.y;
  let clampedHistory = yCoCgToRgb(clamp(rgbToYCoCg(history), mean - sigma * gamma, mean + sigma * gamma));

  let resolved = mix(clampedHistory, current, temporal.params.x);
  return vec4f(resolved, 1.0);
}
