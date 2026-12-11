// Shader source from "Enter to Other Dimension" by sabosugi (CodePen), unchanged.
// The vertex shader is the shared fullscreen pass in lib/shaderView.js.

export const fragmentShader = /* glsl */ `
  precision highp float;
  precision highp int;

  uniform vec2 uResolution;
  uniform float uTime;

  uniform float uInitialDepth;
  uniform float uSafeMinimum;

  uniform float uFieldTimeRate;
  uniform float uForwardTravelRate;

  uniform float uDomainStrength;
  uniform float uDomainScale;
  uniform float uDomainAttenuation;

  uniform float uCameraFocalLength;

  uniform float uFieldSlope;
  uniform float uFieldDetailScale;

  uniform float uDistanceBase;
  uniform float uDistanceDepthFactor;

  uniform float uExposureScale;

  const int TRACE_STEP_COUNT = 50;
  const int TRACE_START_INDEX = 30;
  const int DOMAIN_LAYER_COUNT = 3;

  vec2 getScreenCoordinates(vec2 fragCoord) {
    vec2 viewport = max(uResolution, vec2(1.0));
    return (2.0 * fragCoord - viewport) / viewport.y;
  }

  vec3 getViewRay(vec2 screenPosition) {
    return normalize(
      vec3(screenPosition, uCameraFocalLength)
    );
  }

  vec3 deformDomain(
    vec3 samplePosition,
    float depth,
    float timeValue,
    float tracePhase
  ) {
    vec3 warpedPosition = samplePosition;

    for (int layerIndex = 0; layerIndex < DOMAIN_LAYER_COUNT; ++layerIndex) {
      float octave = float(layerIndex + 2);
      float frequency = octave * uDomainScale;
      float attenuation = octave + uDomainAttenuation;

      vec3 phase =
        warpedPosition.yzx * frequency
        - depth
        + timeValue
        + tracePhase;

      warpedPosition +=
        sin(phase) *
        (uDomainStrength / attenuation);
    }

    return warpedPosition;
  }

  float evaluateFieldDistance(
    vec3 warpedPosition,
    float localDepth,
    float rayDepth
  ) {
    float primaryShape = abs(
      warpedPosition.y +
      localDepth * uFieldSlope
    );

    vec3 secondaryShape =
      sin(warpedPosition - rayDepth) /
      uFieldDetailScale;

    vec4 fieldVector = vec4(
      primaryShape,
      secondaryShape
    );

    float depthNormalization =
      uDistanceBase +
      rayDepth * rayDepth * uDistanceDepthFactor;

    return max(
      length(fieldVector) / depthNormalization,
      uSafeMinimum
    );
  }

  vec3 getTracePalette(float tracePhase) {
    // Original Shadertoy palette is preserved exactly.
    return 0.9 +
      sin(
        tracePhase * 1.3 -
        vec3(4.8, -0.4, 1.2)
      );
  }

  vec3 accumulateLight(
    vec3 palette,
    float fieldDistance,
    float rayDepth
  ) {
    float safeDepth = max(
      rayDepth,
      uInitialDepth
    );

    float densityDenominator = max(
      fieldDistance *
      fieldDistance *
      safeDepth,
      uSafeMinimum
    );

    vec3 concentratedLight =
      palette / densityDenominator;

    // Original RGB channel balance is preserved exactly.
    vec3 depthGlow =
      fieldDistance *
      rayDepth /
      vec3(1.000, 0.812, 0.600);

    return concentratedLight + depthGlow;
  }

  vec3 applyToneMapping(vec3 hdrColor) {
    vec3 value = clamp(
      hdrColor / uExposureScale,
      vec3(-10.0),
      vec3(10.0)
    );

    vec3 exponentialValue = exp(
      2.0 * value
    );

    vec3 mappedColor =
      (exponentialValue - 1.0) /
      max(
        exponentialValue + 1.0,
        vec3(uSafeMinimum)
      );

    return clamp(
      mappedColor,
      0.0,
      1.0
    );
  }

  void mainImage(out vec4 fragColor, in vec2 fragCoord) {
    vec2 screenPosition =
      getScreenCoordinates(fragCoord);

    vec3 rayDirection =
      getViewRay(screenPosition);

    float fieldTime =
      uTime * uFieldTimeRate;

    float cameraTravel =
      uTime * uForwardTravelRate;

    float rayDepth = uInitialDepth;
    vec3 accumulatedColor = vec3(0.0);

    for (
      int traceIndex = TRACE_START_INDEX;
      traceIndex < TRACE_STEP_COUNT;
      ++traceIndex
    ) {
      float tracePhase =
        float(traceIndex) + 13.0;

      vec3 rayPosition =
        rayDirection * rayDepth;

      vec3 travelingPosition = rayPosition;
      travelingPosition.z += cameraTravel;

      vec3 warpedPosition = deformDomain(
        travelingPosition,
        rayDepth,
        fieldTime,
        tracePhase
      );

      float localDepth =
        warpedPosition.z -
        cameraTravel;

      float fieldDistance =
        evaluateFieldDistance(
          warpedPosition,
          localDepth,
          rayDepth
        );

      vec3 palette =
        getTracePalette(tracePhase);

      accumulatedColor += accumulateLight(
        palette,
        fieldDistance,
        rayDepth
      );

      rayDepth += fieldDistance;
    }

    vec3 finalColor =
      applyToneMapping(accumulatedColor);

    fragColor = vec4(finalColor, 1.0);
  }

  void main() {
    mainImage(gl_FragColor, gl_FragCoord.xy);
  }
`;
