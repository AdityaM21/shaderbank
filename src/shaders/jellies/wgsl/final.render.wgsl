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


@group(0) @binding(0) var resolvedTex: texture_2d<f32>;
@group(0) @binding(1) var linearSampler: sampler;


fn pbrNeutralToneMapping(colorIn: vec3f) -> vec3f {
  let startCompression = 0.8 - 0.04;
  let desaturation = 0.15;

  let x = min(colorIn.r, min(colorIn.g, colorIn.b));
  let offset = select(0.04, x - 6.25 * x * x, x < 0.08);
  var color = colorIn - vec3f(offset);

  let peak = max(color.r, max(color.g, color.b));
  if (peak < startCompression) {
    return max(color, vec3f(0.0));
  }

  let d = 1.0 - startCompression;
  let newPeak = 1.0 - d * d / (peak + d - startCompression);
  color *= newPeak / peak;

  let g = 1.0 - 1.0 / (desaturation * (peak - newPeak) + 1.0);
  return mix(color, vec3f(newPeak), g);
}

fn linearToSrgb(c: vec3f) -> vec3f {
  let lo = c * 12.92;
  let hi = 1.055 * pow(max(c, vec3f(0.0)), vec3f(1.0 / 2.4)) - 0.055;
  return select(hi, lo, c <= vec3f(0.0031308));
}

@fragment
fn fragmentMain(input: FullscreenVertex) -> @location(0) vec4f {
  let hdr = textureSampleLevel(resolvedTex, linearSampler, input.uv, 0.0).rgb;
  let mapped = pbrNeutralToneMapping(max(hdr, vec3f(0.0)));
  let srgb = linearToSrgb(mapped);

  // Subtle 1/255 triangular dither to eliminate studio cyclorama gradient banding
  let noise = fract(sin(dot(input.position.xy, vec2f(12.9898, 78.233))) * 43758.5453) - 0.5;
  return vec4f(clamp(srgb + noise / 255.0, vec3f(0.0), vec3f(1.0)), 1.0);
}
