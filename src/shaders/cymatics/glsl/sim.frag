#version 300 es
precision highp float;
in vec2 vUv; out vec4 outColor;
uniform sampler2D uPrev; uniform sampler2D uLut; uniform float uLutMax; uniform float uLutW;
uniform vec2 uRes; uniform vec2 uCenter; uniform float uRadius; uniform float uTime;
uniform vec4 uModeA[10]; uniform vec4 uModeB[10]; uniform int uCountA; uniform int uCountB;
uniform float uAmpA; uniform float uAmpB; uniform float uMixB; uniform float uRatioB;
uniform float uSlope; uniform float uPhase; uniform float uJit; uniform float uKeep;
uniform float uLevel; uniform float uKx; uniform float uChaos; uniform float uSpin; uniform float uLead; uniform float uLeadPhase;
uniform vec4 uRipple[4];

float J(int m, float x){
  float sg = 1.0;
  if (m < 0) { m = -m; sg = -1.0; }
  float u = clamp(x / uLutMax, 0.0, 0.99999) * (uLutW - 1.0);
  float i0 = floor(u); float f = u - i0;
  float a = texelFetch(uLut, ivec2(int(i0), m), 0).r;
  float b = texelFetch(uLut, ivec2(int(i0) + 1, m), 0).r;
  return sg * mix(a, b, f);
}
float h1(float n){ return fract(sin(n) * 43758.5453); }

// The slope of one set of modes at a point, as the two quadratures of its
// oscillation: slope(φ) = P cos φ − Q sin φ. Each mode carries its own time
// phase, drifting slowly as the modes trade energy — the dish's breathing.
void slopes(vec4 md, int i, float r, float th, vec2 rh, vec2 tg, float t, inout vec2 P, inout vec2 Q, inout vec2 H, inout float E){
  float m = md.x; float x = md.y; float fi = float(i);
  float slow = 0.35 + 0.5 * h1(fi * 12.9898);
  // One drift for the whole figure, so its symmetry holds as it breathes;
  // turbulence alone sets the modes slipping against one another.
  float wob = uChaos * (0.25 * sin(t * 0.21) + 0.5 * sin(t * (0.23 + 0.07 * fi) + m));
  float ang = m * th + md.w + wob;
  float C = cos(ang), S = sin(ang);
  float z = x * r; int mi = int(m);
  float a = J(mi - 1, z), c = J(mi + 1, z);
  // ∂/∂r J_m(xr) = x (J_{m−1} − J_{m+1}) / 2 and (m/r) J_m(xr) = x (J_{m−1} + J_{m+1}) / 2
  vec2 g = x * 0.5 * ((a - c) * C * rh - (a + c) * S * tg);
  float amp = md.z * (i == 0 ? 1.0 : 1.0 + 0.35 * sin(0.17 * slow * t + md.w));
  float psi = md.w * 0.7 + (0.4 + uChaos) * sin(0.11 * slow * t + fi * 2.3);
  P += amp * cos(psi) * g; Q += amp * sin(psi) * g;
  float hgt = J(mi, z) * C;
  H += amp * hgt * vec2(cos(psi), sin(psi));
  E += amp * amp * x * x * 0.125 * ((a - c) * (a - c) + (a + c) * (a + c));
}

void main(){
  vec2 p = (vUv * uRes - uCenter) / uRadius;
  float r = length(p);
  float prev = texture(uPrev, vUv).r;
  if (r > 1.0) { outColor = vec4(prev * uKeep, 0.0, 0.0, 1.0); return; }
  float t = uTime;
  float th = atan(p.y, p.x) - uSpin * t;
  vec2 rh = vec2(cos(th), sin(th)); vec2 tg = vec2(-rh.y, rh.x);
  vec2 PA = vec2(0.0), QA = vec2(0.0), PB = vec2(0.0), QB = vec2(0.0);
  float EA = 0.0, EB = 0.0; vec2 HA = vec2(0.0), HB = vec2(0.0);
  for (int i = 0; i < 10; i++) { if (i >= uCountA) break; slopes(uModeA[i], i, r, th, rh, tg, t, PA, QA, HA, EA); }
  for (int i = 0; i < 10; i++) { if (i >= uCountB) break; slopes(uModeB[i], i + 3, r, th, rh, tg, t, PB, QB, HB, EB); }
  // Rotate back into the screen frame: the basis above turned with the spin.
  float cs = cos(uSpin * t), sn = sin(uSpin * t);
  mat2 back = mat2(cs, sn, -sn, cs);
  PA = back * PA * uAmpA * (1.0 - uMixB); QA = back * QA * uAmpA * (1.0 - uMixB);
  PB = back * PB * uAmpB * uMixB; QB = back * QB * uAmpB * uMixB;
  HA *= uAmpA * (1.0 - uMixB); HB *= uAmpB * uMixB;
  // The camera's exposure is set for the figure, not the dish: where the
  // modes run quiet (the hub of a many-petalled figure) it reads the small
  // slopes up, so the centre shows detail as it does in the photographs.
  float loc = EA * uAmpA * uAmpA * (1.0 - uMixB) * (1.0 - uMixB) + EB * uAmpB * uAmpB * uMixB * uMixB;
  float agc = pow(1.0 / (sqrt(loc) + 0.12), uLevel);
  PA *= agc; QA *= agc; PB *= agc; QB *= agc; HA *= agc; HB *= agc;
  // The figure ends well inside the wall, along its own lobed outline. The
  // camera blends both halves of the swing, so a mode of order m shows 2m
  // petals (Sheldrake & Sheldrake 2017): everything drawn here is 2m-fold.
  float lobe = cos(2.0 * (uLead * th + uLeadPhase));
  float edge = 0.82 + 0.035 * lobe;
  float env = smoothstep(edge + 0.06, edge - 0.16, r);
  // Touch ripples: an expanding ring that fades, as a slope pushed outward.
  vec2 rip = vec2(0.0);
  for (int i = 0; i < 4; i++) {
    vec4 rp = uRipple[i];
    if (rp.z < 0.0) continue;
    float age = t - rp.z;
    if (age < 0.0 || age > 4.0) continue;
    vec2 d = p - rp.xy; float dl = length(d) + 1e-4;
    float front = age * 0.28;
    float e = exp(-age * 0.9) * exp(-pow((dl - front) / 0.09, 2.0));
    rip += (d / dl) * rp.w * e * 40.0 * cos((dl - front) * 60.0);
  }
  float s0 = uSlope, w = uSlope * 0.05;
  // Never thinner than about a pixel and a half: the slope changes by about
  // s0 · k per dish radius, so a fine figure stays drawn.
  float wk = max(w, 1.2 * s0 * uKx / uRadius);
  // Glow: over the whole swing the reflection sweeps across every part of the
  // surface steep enough to catch it, lighting it as a translucent sheet, and
  // leaves dark only the flat crowns of the bumps — the lenses.
  float glow = 0.0;
  const int K = 10;
  for (int k = 0; k < K; k++) {
    float ph = uPhase + (float(k) + uJit) / float(K) * 3.14159265;
    vec2 g = (PA * cos(ph) - QA * sin(ph) + PB * cos(ph * uRatioB + 1.3) - QB * sin(ph * uRatioB + 1.3)) * env + rip;
    glow += exp(-pow((length(g) - s0) / (0.55 * s0), 2.0));
  }
  glow /= float(K);
  // The web: the lines where the standing wave never moves — its nodes, the
  // spokes and rings of the figure. Light gathers there (the surface is
  // still, the reflection steady) and the camera keeps it as a fine bright
  // thread. Drawn at a fixed width on screen: the distance to the line is the
  // height over its slope. Where spoke meets ring the slope vanishes too and
  // the thread swells into a bead.
  float web = 0.0;
  for (int k = 0; k < 4; k++) {
    float ph = uPhase * 0.25 + float(k) * 0.7854;
    float h = (HA.x * cos(ph) - HA.y * sin(ph) + HB.x * cos(ph * uRatioB + 1.3) - HB.y * sin(ph * uRatioB + 1.3)) * env;
    vec2 g = (PA * cos(ph) - QA * sin(ph) + PB * cos(ph * uRatioB + 1.3) - QB * sin(ph * uRatioB + 1.3)) * env;
    float px = 1.0 / uRadius;
    float d = abs(h) / (length(g) + 0.05);
    web += (k == 0 ? 1.0 : 0.4 / float(k)) * (exp(-pow(d / (0.8 * px), 2.0)) + 0.05 * exp(-d / (3.0 * px)));
  }
  // Lace: the strobe catches the surface at a few instants, and each leaves
  // the ring light's reflection as a sharp line; overlaid, they cross.
  float lace = 0.0;
  for (int k = 0; k < 3; k++) {
    float ph = uPhase * (1.0 + 0.13 * float(k)) + float(k) * 1.0472;
    vec2 g = (PA * cos(ph) - QA * sin(ph) + PB * cos(ph * uRatioB + 1.3) - QB * sin(ph * uRatioB + 1.3)) * env + rip;
    lace += (w / wk) * exp(-pow((length(g) - s0) / wk, 2.0));
  }
  lace /= 3.0;
  // The star: the lead mode's spokes run on into the centre, where its
  // amplitude has died but the light still threads along the nodes.
  float ang = uLead * th + uLeadPhase;
  float dth = abs(mod(ang + 1.5708, 3.14159265) - 1.5708) / max(uLead, 1.0);
  float spoke = exp(-pow(r * dth * uRadius / 1.1, 2.0)) * exp(-r / 0.16) * step(0.5, uLead);
  float I = 0.08 * glow * env + 1.0 * web * env + 0.35 * lace + 0.6 * spoke;
  // The rim of the figure, where the standing wave meets still water, catches
  // a little more light, beaded by the petals.
  float petal = 0.5 + 0.5 * cos(2.0 * ang);
  I += exp(-pow((r - edge) / 0.02, 2.0)) * (0.06 + 0.14 * petal);
  // The hub: every spoke meets at the centre, a white point.
  I += exp(-pow(r / 0.022, 2.0)) * 1.6 + exp(-r / 0.06) * 0.15;
  I += 0.012 * env;
  I *= smoothstep(1.0, 0.985, r);
  outColor = vec4(mix(I, prev, uKeep), 0.0, 0.0, 1.0);
}
