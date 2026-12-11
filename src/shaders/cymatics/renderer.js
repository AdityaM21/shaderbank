import quadVert from "./glsl/quad.vert?raw";
import simFrag from "./glsl/sim.frag?raw";
import downsampleFrag from "./glsl/downsample.frag?raw";
import blurFrag from "./glsl/blur.frag?raw";
import compositeFrag from "./glsl/composite.frag?raw";
import { LUT, LUT_W, LUT_ORDERS, LUT_MAX } from "./modes.js";

const MAX_MODES = 10;

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(shader) || "Shader failed to compile");
  }
  return shader;
}

function createProgram(gl, fragmentSource) {
  const program = gl.createProgram();
  const vertex = compile(gl, gl.VERTEX_SHADER, quadVert);
  const fragment = compile(gl, gl.FRAGMENT_SHADER, fragmentSource);
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.bindAttribLocation(program, 0, "aPos");
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(program) || "Program failed to link");
  }
  const locations = new Map();
  return {
    program,
    uniform(name) {
      if (!locations.has(name)) locations.set(name, gl.getUniformLocation(program, name));
      return locations.get(name);
    },
  };
}

// vec4(m, x, amp, phase) per mode, padded to the shader's array length.
function packModes(modes, out) {
  out.fill(0);
  const count = Math.min(modes.length, MAX_MODES);
  for (let i = 0; i < count; i++) {
    out[i * 4] = modes[i].m;
    out[i * 4 + 1] = modes[i].x;
    out[i * 4 + 2] = modes[i].amp;
    out[i * 4 + 3] = modes[i].phase;
  }
  return count;
}

// Four passes per frame: simulate and accumulate (a trail), two bloom levels,
// then composite to the canvas.
export function createRenderer(canvas) {
  const gl = canvas.getContext("webgl2", {
    antialias: false,
    alpha: false,
    premultipliedAlpha: false,
  });
  if (!gl) throw new Error("WebGL2 is not available in this browser.");

  const hasFloat = !!gl.getExtension("EXT_color_buffer_float");
  const internalFormat = hasFloat ? gl.RGBA16F : gl.RGBA8;
  const type = hasFloat ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;

  const sim = createProgram(gl, simFrag);
  const down = createProgram(gl, downsampleFrag);
  const blur = createProgram(gl, blurFrag);
  const composite = createProgram(gl, compositeFrag);

  const quad = gl.createBuffer();
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  // Bessel table J_m(x); the shader interpolates it by hand.
  const lut = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, lut);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, LUT_W, LUT_ORDERS, 0, gl.RED, gl.FLOAT, LUT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  const createTarget = (width, height) => {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, width, height, 0, gl.RGBA, type, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    return { texture, framebuffer, width, height };
  };
  const destroyTarget = (target) => {
    gl.deleteTexture(target.texture);
    gl.deleteFramebuffer(target.framebuffer);
  };

  let acc = [];
  let glow = [];
  let size = [0, 0];

  const ensureTargets = (width, height) => {
    if (size[0] === width && size[1] === height) return;
    [...acc, ...glow].forEach(destroyTarget);
    size = [width, height];
    const quarter = [Math.max(1, width >> 2), Math.max(1, height >> 2)];
    const eighth = [Math.max(1, width >> 3), Math.max(1, height >> 3)];
    acc = [createTarget(width, height), createTarget(width, height)];
    glow = [
      createTarget(...quarter),
      createTarget(...quarter),
      createTarget(...eighth),
      createTarget(...eighth),
    ];
  };

  const draw = (target) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.framebuffer : null);
    gl.viewport(0, 0, target ? target.width : size[0], target ? target.height : size[1]);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };
  const bind = (unit, texture) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
  };

  const modesA = new Float32Array(MAX_MODES * 4);
  const modesB = new Float32Array(MAX_MODES * 4);
  const ripples = new Float32Array(16);
  let flip = 0;
  let jitter = 0;

  return {
    radius: (width, height) => 0.46 * Math.min(width, height),

    frame(time, p) {
      const width = canvas.width;
      const height = canvas.height;
      ensureTargets(width, height);
      gl.bindVertexArray(vao);
      gl.disable(gl.BLEND);

      const source = acc[flip];
      const target = acc[1 - flip];
      jitter = (jitter + 0.618034) % 1;

      // Pass 1: simulate and blend with the previous frame.
      const countA = packModes(p.modesA, modesA);
      const countB = packModes(p.modesB, modesB);
      let kx = 1;
      for (const mode of p.modesA) kx = Math.max(kx, mode.x);
      for (const mode of p.modesB) kx = Math.max(kx, mode.x);
      for (let i = 0; i < 4; i++) ripples.set(p.ripples[i], i * 4);

      gl.useProgram(sim.program);
      bind(0, lut);
      bind(1, source.texture);
      gl.uniform1i(sim.uniform("uLut"), 0);
      gl.uniform1i(sim.uniform("uPrev"), 1);
      gl.uniform1f(sim.uniform("uLutMax"), LUT_MAX);
      gl.uniform1f(sim.uniform("uLutW"), LUT_W);
      gl.uniform2f(sim.uniform("uRes"), width, height);
      gl.uniform2f(sim.uniform("uCenter"), width / 2, height / 2);
      gl.uniform1f(sim.uniform("uRadius"), this.radius(width, height));
      gl.uniform1f(sim.uniform("uTime"), time);
      gl.uniform4fv(sim.uniform("uModeA"), modesA);
      gl.uniform4fv(sim.uniform("uModeB"), modesB);
      gl.uniform1i(sim.uniform("uCountA"), countA);
      gl.uniform1i(sim.uniform("uCountB"), countB);
      gl.uniform1f(sim.uniform("uAmpA"), p.ampA);
      gl.uniform1f(sim.uniform("uAmpB"), p.ampB);
      gl.uniform1f(sim.uniform("uMixB"), countB ? p.mixB : 0);
      gl.uniform1f(sim.uniform("uRatioB"), p.ratioB);
      gl.uniform1f(sim.uniform("uSlope"), 0.55 / (0.3 + p.drive));
      gl.uniform1f(sim.uniform("uLevel"), 0.7);
      gl.uniform1f(sim.uniform("uKx"), kx);
      gl.uniform1f(sim.uniform("uPhase"), time * (0.25 + 1.4 * p.strobe));
      gl.uniform1f(sim.uniform("uJit"), jitter);
      // Without float targets long trails band, so persistence is capped.
      gl.uniform1f(sim.uniform("uKeep"), hasFloat ? p.trails : Math.min(p.trails, 0.6));
      gl.uniform1f(sim.uniform("uChaos"), p.chaos);
      gl.uniform1f(sim.uniform("uSpin"), p.spin);
      gl.uniform1f(sim.uniform("uLead"), countA ? p.modesA[0].m : 0);
      gl.uniform1f(sim.uniform("uLeadPhase"), countA ? p.modesA[0].phase : 0);
      gl.uniform4fv(sim.uniform("uRipple"), ripples);
      draw(target);

      // Pass 2: bloom at 1/4 and 1/8 resolution.
      gl.useProgram(down.program);
      gl.uniform1i(down.uniform("uSrc"), 0);
      bind(0, target.texture);
      gl.uniform2f(down.uniform("uTexel"), 1 / width, 1 / height);
      draw(glow[0]);
      bind(0, glow[0].texture);
      gl.uniform2f(down.uniform("uTexel"), 1 / glow[0].width, 1 / glow[0].height);
      draw(glow[2]);

      gl.useProgram(blur.program);
      gl.uniform1i(blur.uniform("uSrc"), 0);
      for (const [a, b] of [
        [glow[0], glow[1]],
        [glow[2], glow[3]],
      ]) {
        for (let i = 0; i < 2; i++) {
          bind(0, a.texture);
          gl.uniform2f(blur.uniform("uDir"), 1 / a.width, 0);
          draw(b);
          bind(0, b.texture);
          gl.uniform2f(blur.uniform("uDir"), 0, 1 / a.height);
          draw(a);
        }
      }

      // Pass 3: tint and tone-map to the canvas.
      gl.useProgram(composite.program);
      bind(0, target.texture);
      bind(1, glow[0].texture);
      bind(2, glow[2].texture);
      gl.uniform1i(composite.uniform("uAcc"), 0);
      gl.uniform1i(composite.uniform("uGlowA"), 1);
      gl.uniform1i(composite.uniform("uGlowB"), 2);
      gl.uniform3fv(composite.uniform("uHue"), p.hue);
      gl.uniform1f(composite.uniform("uGain"), 1.8);
      draw(null);

      flip = 1 - flip;
    },

    dispose() {
      [...acc, ...glow].forEach(destroyTarget);
      gl.deleteTexture(lut);
      gl.deleteBuffer(quad);
      gl.deleteVertexArray(vao);
      for (const p of [sim, down, blur, composite]) gl.deleteProgram(p.program);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}
