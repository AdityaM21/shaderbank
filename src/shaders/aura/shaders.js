// Shader source from "Aura" (CodePen), unchanged.

export const fragmentShader = /* glsl */ `
  uniform vec2  uResolution;
  uniform float uTime;

  uniform float uFocalLength;
  uniform vec3  uCameraPosition;
  uniform mat3  uCameraRotation;

  uniform int   uRaySteps;
  uniform int   uWarpSteps;

  uniform float uStartDistance;
  uniform float uEpsilon;
  uniform float uLineWidth;
  uniform float uLineCore;
  uniform float uLineHeight;
  uniform float uWarpSmoothness;
  uniform float uWarpFrequency;
  uniform float uCenterWarpAmount;
  uniform float uCenterRadius;

  uniform vec3  uTint;
  uniform float uExposure;
  uniform float uBackgroundCutoff;

  uniform float uJitterStrength;
  uniform float uDitherStrength;
  uniform float uNoiseReferenceHeight;

  // Interleaved gradient noise, deterministic, range [0, 1)
  float gradientNoise(vec2 p) {
    return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
  }

  // Triangular distributed dither, range (-1, 1)
  float triangularDither(vec2 p) {
    return gradientNoise(p) + gradientNoise(p + vec2(47.3, 13.9)) - 1.0;
  }

  void main() {
    vec2 fragCoord = gl_FragCoord.xy;
    vec2 resolution = max(uResolution, vec2(1.0));

    // Centered coordinates with correct aspect ratio
    vec2 screenPosition = (2.0 * fragCoord - resolution) / resolution.y;

    // Deformation mask: weak at center, full at center radius and beyond
    float centerDistance = length(screenPosition);
    float warpMask = mix(
      uCenterWarpAmount,
      1.0,
      smoothstep(0.0, max(uCenterRadius, 0.001), centerDistance)
    );

    // Vertical stretch: taller lines, same horizontal width
    screenPosition.y /= max(uLineHeight, 0.05);

    vec3 rayDirection = uCameraRotation * normalize(vec3(screenPosition, max(uFocalLength, 0.001)));

    // Noise grain size in physical pixels, stays visible on high-DPI screens
    float pixelScale = max(1.0, floor(resolution.y / uNoiseReferenceHeight + 0.5));
    vec2 noiseCoord = floor(fragCoord / pixelScale);

    vec3 color = vec3(0.0);

    // Per-pixel start offset breaks up ray marching bands
    float rayDistance = uStartDistance + uJitterStrength * gradientNoise(noiseCoord);
    float stepDistance = 0.1;

    // Glow level at cutoff distance, subtracted to keep background black
    float backgroundGlow = 1.0 / (uBackgroundCutoff * uBackgroundCutoff + uLineCore);

    for (int stepIndex = 20; stepIndex < uRaySteps; ++stepIndex) {
      float iteration = float(stepIndex) + 2.0;

      vec3 position = uCameraPosition + rayDistance * rayDirection;

      // Phase is invariant for all warp octaves of this step
      float phase = uTime + iteration - rayDistance;

      for (int warpIndex = 1; warpIndex <= uWarpSteps; ++warpIndex) {
        float frequency = float(warpIndex);

        // High octaves damped stronger, center mask reduces deformation
        float amplitude = 0.52 * warpMask * pow(frequency, -uWarpSmoothness);

        position += amplitude * sin(position.yzx * (frequency * uWarpFrequency) + phase) - 0.12;
      }

      vec4 distanceVector = vec4(
        abs(position.y + position.z * 0.20),
        sin(position - rayDistance) / 3.99
      );

      stepDistance = length(distanceVector) / (4.73 + rayDistance * rayDistance * 0.14);
      stepDistance = max(stepDistance, uEpsilon);

      vec3 palette = 0.9 + sin(iteration * 1.3 - vec3(4.8, -0.4, 1.2));

      float safeRayDistance = max(rayDistance, uStartDistance);

      // Glow distance shrunk by line width: widens the bright core
      float glowDistance = max(stepDistance - uLineWidth, 0.0);
      float glowFalloff = glowDistance * glowDistance + uLineCore;

      // Glow tail beyond the cutoff is removed
      float glow = max(1.0 / glowFalloff - backgroundGlow, 0.0);

      color += palette * glow / safeRayDistance;

      rayDistance += stepDistance;
    }

    color *= uTint;

    // Stable approximation of tanh tone mapping
    color /= max(uExposure, 1.0);
    vec3 e = exp(2.0 * clamp(color, -10.0, 10.0));
    color = (e - 1.0) / (e + 1.0);
    color = clamp(color, 0.0, 1.0);

    // Output dithering, disabled on pure black
    vec3 ditherMask = clamp(color * 255.0, 0.0, 1.0);
    color += ditherMask * triangularDither(fragCoord) * uDitherStrength / 255.0;
    color = clamp(color, 0.0, 1.0);

    gl_FragColor = vec4(color, 1.0);
  }
`;
