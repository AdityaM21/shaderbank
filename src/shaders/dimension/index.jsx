import { useEffect, useRef } from "react";
import * as THREE from "three";
import { useDialKitController } from "dialkit";
import ShaderMount from "../../lib/ShaderMount.jsx";
import { createShaderView } from "../../lib/shaderView.js";
import { fragmentShader } from "./shaders.js";

const presets = {
  "Preset 1": {
    animation: { fieldTimeRate: 0.1, forwardTravelRate: 0.23 },
    camera: { focalLength: 0.22, initialDepth: 1.46 },
    domain: { strength: 1.69, scale: 3.84, attenuation: 3.86 },
    field: {
      slope: -0.1,
      detailScale: 4.6,
      distanceBase: 2.6,
      depthFactor: 0.45,
      safeMinimum: 0.0001,
    },
    postProcessing: { exposureScale: 2000 },
    performance: { dpr: 1 },
  },
  "Preset 2": {
    animation: { fieldTimeRate: 0.1, forwardTravelRate: 0.351 },
    camera: { focalLength: 0.321, initialDepth: 3.044 },
    domain: { strength: 2.652, scale: 3.362, attenuation: 3.194 },
    field: {
      slope: -0.459,
      detailScale: 2.276,
      distanceBase: 2.322,
      depthFactor: 0.515,
      safeMinimum: 0.000001,
    },
    postProcessing: { exposureScale: 1673 },
    performance: { dpr: 2 },
  },
};

// Slider ranges and steps match the original lil-gui panel.
export const config = {
  preset: { type: "select", options: Object.keys(presets), default: "Preset 1" },
  animation: {
    fieldTimeRate: [0.1, 0, 1, 0.001],
    forwardTravelRate: [0.23, -1, 1, 0.001],
  },
  camera: {
    focalLength: [0.22, 0.03, 1, 0.001],
    initialDepth: [1.46, 0.05, 8, 0.001],
  },
  domain: {
    strength: [1.69, 0, 5, 0.001],
    scale: [3.84, 0.1, 12, 0.001],
    attenuation: [3.86, 0.01, 12, 0.001],
  },
  field: {
    slope: [-0.1, -2, 2, 0.001],
    detailScale: [4.6, 0.1, 15, 0.001],
    distanceBase: [2.6, 0.01, 10, 0.001],
    depthFactor: [0.45, 0, 3, 0.001],
    safeMinimum: [0.0001, 0.000001, 0.01, 0.000001],
  },
  postProcessing: {
    exposureScale: [2000, 50, 10000, 1],
  },
  performance: {
    dpr: [1, 0.5, 2, 0.1],
  },
  reset: { type: "action" },
};

function setup(mount, live, preview) {
  const uniforms = {
    uResolution: { value: new THREE.Vector2(1, 1) },
    uTime: { value: 0 },
    uInitialDepth: { value: 0 },
    uSafeMinimum: { value: 0 },
    uFieldTimeRate: { value: 0 },
    uForwardTravelRate: { value: 0 },
    uDomainStrength: { value: 0 },
    uDomainScale: { value: 0 },
    uDomainAttenuation: { value: 0 },
    uCameraFocalLength: { value: 0 },
    uFieldSlope: { value: 0 },
    uFieldDetailScale: { value: 0 },
    uDistanceBase: { value: 0 },
    uDistanceDepthFactor: { value: 0 },
    uExposureScale: { value: 0 },
  };

  return createShaderView({
    mount,
    fragmentShader,
    uniforms,
    getDpr: () => (preview ? 1 : live.current.performance.dpr),
    frame(delta) {
      const v = live.current;
      uniforms.uTime.value += delta;
      uniforms.uFieldTimeRate.value = v.animation.fieldTimeRate;
      uniforms.uForwardTravelRate.value = v.animation.forwardTravelRate;
      uniforms.uCameraFocalLength.value = v.camera.focalLength;
      uniforms.uInitialDepth.value = v.camera.initialDepth;
      uniforms.uDomainStrength.value = v.domain.strength;
      uniforms.uDomainScale.value = v.domain.scale;
      uniforms.uDomainAttenuation.value = v.domain.attenuation;
      uniforms.uFieldSlope.value = v.field.slope;
      uniforms.uFieldDetailScale.value = v.field.detailScale;
      uniforms.uDistanceBase.value = v.field.distanceBase;
      uniforms.uDistanceDepthFactor.value = v.field.depthFactor;
      uniforms.uSafeMinimum.value = v.field.safeMinimum;
      uniforms.uExposureScale.value = v.postProcessing.exposureScale;
    },
  });
}

export function Canvas({ params, viewRef, preview = false }) {
  return (
    <ShaderMount
      params={params}
      viewRef={viewRef}
      setup={(mount, live) => setup(mount, live, preview)}
    />
  );
}

export default function Scene({ viewRef }) {
  const dial = useDialKitController("Enter to Other Dimension", config, {
    onAction: (path) => {
      if (path === "reset") {
        dial.setValues({ preset: "Preset 1", ...presets["Preset 1"] });
      }
    },
  });
  const values = dial.values;

  // Choosing a preset loads its values; later slider tweaks are kept.
  const preset = values.preset;
  const lastPreset = useRef(preset);
  useEffect(() => {
    if (preset === lastPreset.current) return;
    lastPreset.current = preset;
    if (presets[preset]) dial.setValues(presets[preset]);
  }, [preset]);

  return <Canvas params={values} viewRef={viewRef} />;
}
