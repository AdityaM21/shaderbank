// Draws a grid of on/off cells (from uGrid) as hand-cut tiles: each tile is a
// four-sided shape whose corners are nudged independently, with optional
// rounding, laid on a flat ground and finished with paper fibres.
export const fragmentShader = /* glsl */ `
  precision highp float;

  uniform vec2 uResolution;
  uniform sampler2D uGrid;
  uniform vec2 uCells;        // columns, visible rows
  uniform float uGridRows;    // rows stored in uGrid (visible rows + 1)
  uniform float uScroll;      // 0..1 fraction of a row scrolled
  uniform float uRowOffset;   // rows scrolled away, keeps tile shapes stable
  uniform float uCover;       // 0 = fit whole grid, 1 = fill the view

  uniform float uTileScale;
  uniform float uTileAspect;
  uniform float uCornerRadius;
  uniform float uCornerJitter;
  uniform float uRotation;        // radians, every tile
  uniform float uRotationJitter;  // radians, random per tile
  uniform float uSizeVariance;
  uniform float uEdgeSoftness;

  uniform vec3 uTileTop;
  uniform vec3 uTileBottom;
  uniform vec3 uBackground;

  uniform float uFibreStrength;
  uniform float uFibreScale;
  uniform float uFibreStretch;
  uniform float uFibreSharpness;
  uniform float uFibreWarp;
  uniform float uGrain;

  uniform float uEdgeDarkenWidth;
  uniform float uEdgeDarkenAmount;

  float hash1(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  vec2 hash2(vec2 p, float k) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973) + k * 0.1373);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.xx + p3.yz) * p3.zy);
  }

  float valueNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash1(i), hash1(i + vec2(1.0, 0.0)), u.x),
      mix(hash1(i + vec2(0.0, 1.0)), hash1(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  mat2 rotate(float a) {
    float c = cos(a);
    float s = sin(a);
    return mat2(c, -s, s, c);
  }

  void quadEdge(vec2 p, vec2 a, vec2 b, inout float d, inout float s) {
    vec2 e = a - b;
    vec2 w = p - b;
    vec2 q = w - e * clamp(dot(w, e) / dot(e, e), 0.0, 1.0);
    d = min(d, dot(q, q));
    bvec3 c = bvec3(p.y >= b.y, p.y < a.y, e.x * w.y > e.y * w.x);
    if (all(c) || all(not(c))) s = -s;
  }

  // Signed distance to a four-sided polygon (after Inigo Quilez's sdPolygon).
  float sdQuad(vec2 p, vec2 v0, vec2 v1, vec2 v2, vec2 v3) {
    float d = dot(p - v0, p - v0);
    float s = 1.0;
    quadEdge(p, v3, v0, d, s);
    quadEdge(p, v0, v1, d, s);
    quadEdge(p, v1, v2, d, s);
    quadEdge(p, v2, v3, d, s);
    return s * sqrt(d);
  }

  bool cellOn(vec2 cell) {
    if (cell.x < 0.0 || cell.y < 0.0 || cell.x >= uCells.x || cell.y >= uGridRows) return false;
    return texture2D(uGrid, (cell + 0.5) / vec2(uCells.x, uGridRows)).r > 0.001;
  }

  // Signed distance from p (in cell units) to the tile of one cell.
  float tileDistance(vec2 p, vec2 cell) {
    vec2 id = cell + vec2(0.0, uRowOffset);
    vec2 r0 = hash2(id, 1.0);

    float size = uTileScale * (1.0 + uSizeVariance * (r0.x * 2.0 - 1.0));
    vec2 halfSize = 0.5 * size * vec2(uTileAspect, 1.0);
    float radius = min(uCornerRadius, min(halfSize.x, halfSize.y));
    vec2 inner = max(halfSize - radius, vec2(0.0005));

    float angle = uRotation + uRotationJitter * (r0.y * 2.0 - 1.0);
    vec2 q = rotate(-angle) * (p - (cell + 0.5));

    vec2 j0 = (hash2(id, 2.0) * 2.0 - 1.0) * uCornerJitter;
    vec2 j1 = (hash2(id, 3.0) * 2.0 - 1.0) * uCornerJitter;
    vec2 j2 = (hash2(id, 4.0) * 2.0 - 1.0) * uCornerJitter;
    vec2 j3 = (hash2(id, 5.0) * 2.0 - 1.0) * uCornerJitter;

    return sdQuad(
      q,
      vec2(-inner.x, -inner.y) + j0,
      vec2(inner.x, -inner.y) + j1,
      vec2(inner.x, inner.y) + j2,
      vec2(-inner.x, inner.y) + j3
    ) - radius;
  }

  // Light fibres: thin ridges of stretched noise in several directions,
  // leaning towards horizontal, each bent a little by low-frequency noise and
  // broken up by a patchy mask so strands start and stop.
  float fibres(vec2 p) {
    float acc = 0.0;
    for (int i = 0; i < 6; i++) {
      float fi = float(i);
      float angle = radians(-42.0 + fi * 17.0 + 9.0 * sin(fi * 2.4));
      vec2 warp = vec2(
        valueNoise(p * 0.3 + fi * 17.3),
        valueNoise(p * 0.3 + fi * 31.7 + 5.0)
      ) - 0.5;
      vec2 q = rotate(angle) * p + warp * 2.0 * uFibreWarp;
      vec2 s = q / vec2(uFibreScale * uFibreStretch, uFibreScale);
      float n = valueNoise(s + fi * 13.7);
      float ridge = pow(1.0 - abs(2.0 * n - 1.0), uFibreSharpness);
      float strand = smoothstep(0.42, 0.7, valueNoise(s * vec2(0.9, 0.22) + fi * 7.1 + 3.0));
      float weight = 0.55 + 0.45 * hash1(vec2(fi, 4.0));
      acc += ridge * strand * weight;
    }
    return min(acc, 1.0);
  }

  void main() {
    // Pixel -> cell units, row 0 at the top, grid centred in the view.
    vec2 frag = vec2(gl_FragCoord.x, uResolution.y - gl_FragCoord.y);
    vec2 fit = uResolution / uCells;
    float cellPx = mix(min(fit.x, fit.y), max(fit.x, fit.y), uCover);
    vec2 view = (frag - 0.5 * uResolution) / cellPx + 0.5 * uCells;

    vec2 p = view + vec2(0.0, uScroll);
    vec2 base = floor(p);

    float d = 1e3;
    for (int y = -1; y <= 1; y++) {
      for (int x = -1; x <= 1; x++) {
        vec2 cell = base + vec2(float(x), float(y));
        if (cellOn(cell)) d = min(d, tileDistance(p, cell));
      }
    }

    // Never sharper than one pixel, so edges stay antialiased.
    float soft = max(uEdgeSoftness, 1.5 / cellPx);
    float coverage = 1.0 - smoothstep(-0.5 * soft, 0.5 * soft, d);

    vec2 uv = view / uCells;
    bool inside = uv.x >= 0.0 && uv.x <= 1.0 && uv.y >= 0.0 && uv.y <= 1.0;
    if (!inside) coverage = 0.0;

    vec3 tile = mix(uTileTop, uTileBottom, clamp(uv.y, 0.0, 1.0));
    vec3 col = mix(uBackground, tile, coverage);

    // Narrow darkening along the edges of the piece.
    float edge = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
    float darken = 1.0 - clamp(edge / max(uEdgeDarkenWidth, 1e-4), 0.0, 1.0);
    col *= 1.0 - uEdgeDarkenAmount * darken;

    // Fibres and grain sit on top of everything and do not scroll.
    float strands = fibres(view) + 0.55 * fibres(view * 2.3 + 17.0);
    col += uFibreStrength * min(strands, 1.0) * vec3(0.9, 1.0, 1.0);
    col += uGrain * (hash1(gl_FragCoord.xy) * 2.0 - 1.0);

    gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
  }
`;
