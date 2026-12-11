#version 300 es
precision highp float;
in vec2 vUv; out vec4 outColor;
uniform sampler2D uAcc; uniform sampler2D uGlowA; uniform sampler2D uGlowB; uniform vec3 uHue; uniform float uGain;
void main(){
  float I = texture(uAcc, vUv).r + 0.55 * texture(uGlowA, vUv).r + 0.45 * texture(uGlowB, vUv).r;
  vec3 c = 1.0 - exp(-I * uGain * uHue * (1.0 + 1.2 * I));
  outColor = vec4(pow(c, vec3(1.25)), 1.0);
}
