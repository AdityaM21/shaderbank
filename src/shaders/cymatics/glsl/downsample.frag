#version 300 es
precision highp float;
in vec2 vUv; out vec4 outColor;
uniform sampler2D uSrc; uniform vec2 uTexel;
void main(){
  vec2 o = uTexel * 0.75;
  float s = texture(uSrc, vUv + vec2(-o.x, -o.y)).r + texture(uSrc, vUv + vec2(o.x, -o.y)).r
          + texture(uSrc, vUv + vec2(-o.x, o.y)).r + texture(uSrc, vUv + vec2(o.x, o.y)).r;
  outColor = vec4(s * 0.25, 0.0, 0.0, 1.0);
}
