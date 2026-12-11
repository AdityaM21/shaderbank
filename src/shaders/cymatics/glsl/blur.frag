#version 300 es
precision highp float;
in vec2 vUv; out vec4 outColor;
uniform sampler2D uSrc; uniform vec2 uDir;
void main(){
  float s = texture(uSrc, vUv).r * 0.2270;
  s += (texture(uSrc, vUv + uDir * 1.3846).r + texture(uSrc, vUv - uDir * 1.3846).r) * 0.3162;
  s += (texture(uSrc, vUv + uDir * 3.2308).r + texture(uSrc, vUv - uDir * 3.2308).r) * 0.0703;
  outColor = vec4(s, 0.0, 0.0, 1.0);
}
