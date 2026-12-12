// Standing waves in a square box. Each ψ_i is a shell of the box's own modes,
// cos(mπx)·cos(nπy), whose wave number √(m² + n²) lies near i. Every mode
// turns at its own energy, so a shell beats against itself and the figure
// evolves. Four shells are summed, each lighting the screen in its own hue:
//   colour = Σ hue_i · |ψ_i(r, t)|²

const VERTEX = `#version 300 es
in vec2 aPosition;
void main() {
  gl_Position = vec4(aPosition, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;

uniform vec2 uResolution;
uniform float uTime;
uniform float uSize;
uniform float uFirst;
uniform float uStep;
uniform float uDensity;
uniform float uWidth;
uniform float uHue;
uniform float uSpread;
uniform float uSaturation;
uniform float uGain;
uniform float uContrast;
uniform float uGlow;
uniform float uFlatten;
uniform float uRadial;

out vec4 outColor;

const float PI = 3.141592653589793;
const int SHELLS = 4;
const int MAX_MODE = 96;

vec3 hueColor(float h) {
  vec3 c = 0.5 + 0.5 * cos(2.0 * PI * (h - vec3(0.0, 0.33, 0.67)));
  return mix(vec3(dot(c, vec3(0.299, 0.587, 0.114))), c, uSaturation);
}

void main() {
  // The box spans -0.5 to 0.5 on both axes.
  vec2 p = (gl_FragCoord.xy - 0.5 * uResolution) / (min(uResolution.x, uResolution.y) * uSize);
  float outside = max(abs(p.x), abs(p.y)) - 0.5;
  vec2 q = clamp(p, -0.5, 0.5) * PI;

  // A shell's intensity falls away from the centre roughly as 1/r; this
  // lifts the outer rings back up so the whole box is evenly lit.
  float r = length(clamp(p, -0.5, 0.5));
  float level = mix(1.0, (r + 0.02) / 0.25, uFlatten);

  vec3 color = vec3(0.0);
  vec3 tint = vec3(0.0);
  for (int i = 0; i < SHELLS; i++) {
    float radius = (uFirst + float(i) * uStep) * uDensity;
    vec2 psi = vec2(0.0);
    float total = 0.0;
    // Walk the shell's lattice points in one octant; the mirrored point
    // (n, m) is added alongside (m, n) so the figure keeps the box's symmetry.
    for (int mi = 0; mi < MAX_MODE; mi++) {
      float m = float(mi);
      if (m > radius * 0.7072 + 1.0) break;
      float centre = floor(sqrt(max(radius * radius - m * m, 0.0)) + 0.5);
      for (int dn = -1; dn <= 1; dn++) {
        float n = centre + float(dn);
        if (n < m) continue;
        float energy = m * m + n * n;
        float miss = (sqrt(energy) - radius) / uWidth;
        float weight = exp(-miss * miss);
        if (weight < 0.02) continue;
        float shape = cos(m * q.x) * cos(n * q.y) + cos(n * q.x) * cos(m * q.y);
        float phase = (energy - radius * radius) * uTime;
        psi += weight * shape * vec2(cos(phase), sin(phase));
        total += weight * weight;
      }
    }
    vec3 hue = hueColor(uHue + float(i) * uSpread + r * uRadial);
    // Each shell saturates on its own, so where all four are bright the
    // screen goes white instead of one shell drowning the rest.
    color += hue * (1.0 - exp(-uGain * level * dot(psi, psi) / max(total, 1e-4)));
    tint += hue;
  }

  color = pow(min(color, 1.0), vec3(uContrast));

  // Outside the box only its glow remains.
  float edge = smoothstep(0.0, 0.004, outside);
  vec3 halo = (tint / float(SHELLS)) * uGlow * exp(-max(outside, 0.0) * 14.0) * 0.35;
  color = mix(color, halo, edge);

  outColor = vec4(color, 1.0);
}`;

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(shader) || "Shader failed to compile");
  }
  return shader;
}

export function createRenderer(canvas) {
  const gl = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: false });
  if (!gl) throw new Error("WebGL 2 is not available in this browser");

  const program = gl.createProgram();
  gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX));
  gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(program) || "Shader failed to link");
  }
  gl.useProgram(program);

  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program, "aPosition");
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

  const locations = Object.fromEntries(
    [
      "uResolution", "uTime", "uSize", "uFirst", "uStep", "uDensity", "uWidth",
      "uHue", "uSpread", "uSaturation", "uGain", "uContrast", "uGlow", "uFlatten", "uRadial",
    ].map((name) => [name, gl.getUniformLocation(program, name)])
  );

  return {
    frame(time, p) {
      const t = time * p.motion.speed;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(locations.uResolution, canvas.width, canvas.height);
      gl.uniform1f(locations.uTime, p.motion.offset + t * p.motion.evolve);
      gl.uniform1f(locations.uSize, p.box.size);
      gl.uniform1f(locations.uFirst, p.waves.first);
      gl.uniform1f(locations.uStep, p.waves.step);
      gl.uniform1f(locations.uDensity, p.waves.density);
      gl.uniform1f(locations.uWidth, p.waves.width);
      gl.uniform1f(locations.uHue, p.color.hue + t * p.motion.hueCycle);
      gl.uniform1f(locations.uSpread, p.color.spread);
      gl.uniform1f(locations.uSaturation, p.color.saturation);
      gl.uniform1f(locations.uGain, p.color.gain);
      gl.uniform1f(locations.uContrast, p.color.contrast);
      gl.uniform1f(locations.uGlow, p.color.glow);
      gl.uniform1f(locations.uFlatten, p.color.flatten);
      gl.uniform1f(locations.uRadial, p.color.radial);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    dispose() {
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
    },
  };
}
