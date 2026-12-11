import * as THREE from "three";
import { useDialKitController } from "dialkit";
import ShaderMount from "../../lib/ShaderMount.jsx";
import { createShaderView } from "../../lib/shaderView.js";
import { fragmentShader } from "./shaders.js";

const MAX_DPR = 3.0;
const MAX_DELTA = 0.1;

const cameraDefaults = {
  focalLength: 0.09,
  positionX: 0,
  positionY: 0,
  positionZ: 0,
  yaw: 0,
  pitch: 0,
  roll: 0,
};

// Slider ranges and steps match the original lil-gui panel.
export const config = {
  camera: {
    focalLength: [0.09, 0.01, 1, 0.001],
    positionX: [0, -3, 3, 0.01],
    positionY: [0, -3, 3, 0.01],
    positionZ: [0, -3, 3, 0.01],
    yaw: [0, -180, 180, 0.5],
    pitch: [0, -90, 90, 0.5],
    roll: [0, -180, 180, 0.5],
    resetCamera: { type: "action" },
  },
  animation: {
    speed: [0.65, 0, 5, 0.01],
    paused: false,
    resetTime: { type: "action" },
  },
  geometry: {
    startDistance: [0.45, 0.05, 2, 0.01],
    epsilon: [0.0097, 0.001, 0.05, 0.0001],
    lineWidth: [0.0086, 0, 0.05, 0.0001],
    lineCore: [0.0001, 0.00001, 0.005, 0.00001],
    lineHeight: [1.84, 0.1, 5, 0.01],
    warpSmoothness: [2.32, 0, 5, 0.01],
    warpFrequency: [2.42, 0.1, 6, 0.01],
    centerWarp: [0.18, 0, 1, 0.01],
    centerRadius: [0.57, 0.001, 2, 0.01],
    warpSteps: [7, 1, 12, 1],
  },
  colors: {
    tint: "#ffffff",
    exposureDivisor: [2000, 200, 8000, 10],
    backgroundCutoff: [0.093, 0.005, 0.5, 0.001],
  },
  postProcessing: {
    jitterStrength: [0, 0, 0.1, 0.001],
    ditherStrength: [1.6, 0, 5, 0.05],
    noiseRefHeight: [1080, 360, 4320, 1],
  },
  performance: {
    dpr: [1, 0.5, MAX_DPR, 0.25],
    raySteps: [50, 21, 150, 1],
  },
  resetAll: { type: "action" },
};

function setup(mount, live, preview) {
  const uniforms = {
    uResolution: { value: new THREE.Vector2(1, 1) },
    uTime: { value: 0 },
    uFocalLength: { value: 0 },
    uCameraPosition: { value: new THREE.Vector3() },
    uCameraRotation: { value: new THREE.Matrix3() },
    uRaySteps: { value: 0 },
    uWarpSteps: { value: 0 },
    uStartDistance: { value: 0 },
    uEpsilon: { value: 0 },
    uLineWidth: { value: 0 },
    uLineCore: { value: 0 },
    uLineHeight: { value: 0 },
    uWarpSmoothness: { value: 0 },
    uWarpFrequency: { value: 0 },
    uCenterWarpAmount: { value: 0 },
    uCenterRadius: { value: 0 },
    uTint: { value: new THREE.Color(1, 1, 1) },
    uExposure: { value: 0 },
    uBackgroundCutoff: { value: 0 },
    uJitterStrength: { value: 0 },
    uDitherStrength: { value: 0 },
    uNoiseReferenceHeight: { value: 0 },
  };

  const euler = new THREE.Euler();
  const matrix4 = new THREE.Matrix4();
  let animationTime = 0;
  let lastTint = null;

  const view = createShaderView({
    mount,
    fragmentShader,
    uniforms,
    getDpr: () => (preview ? 1 : Math.min(live.current.performance.dpr, MAX_DPR)),
    frame(delta) {
      const { camera, animation, geometry, colors, postProcessing, performance } = live.current;

      if (!animation.paused) animationTime += Math.min(delta, MAX_DELTA) * animation.speed;
      uniforms.uTime.value = animationTime;

      uniforms.uFocalLength.value = camera.focalLength;
      uniforms.uCameraPosition.value.set(camera.positionX, camera.positionY, camera.positionZ);
      euler.set(
        THREE.MathUtils.degToRad(camera.pitch),
        THREE.MathUtils.degToRad(camera.yaw),
        THREE.MathUtils.degToRad(camera.roll),
        "YXZ"
      );
      uniforms.uCameraRotation.value.setFromMatrix4(matrix4.makeRotationFromEuler(euler));

      uniforms.uStartDistance.value = geometry.startDistance;
      uniforms.uEpsilon.value = geometry.epsilon;
      uniforms.uLineWidth.value = geometry.lineWidth;
      uniforms.uLineCore.value = geometry.lineCore;
      uniforms.uLineHeight.value = geometry.lineHeight;
      uniforms.uWarpSmoothness.value = geometry.warpSmoothness;
      uniforms.uWarpFrequency.value = geometry.warpFrequency;
      uniforms.uCenterWarpAmount.value = geometry.centerWarp;
      uniforms.uCenterRadius.value = geometry.centerRadius;
      uniforms.uWarpSteps.value = Math.round(geometry.warpSteps);

      // Tint is passed raw (no sRGB -> linear conversion), like the original,
      // which ran with THREE.ColorManagement disabled.
      if (colors.tint !== lastTint) {
        lastTint = colors.tint;
        try {
          uniforms.uTint.value.setStyle(colors.tint, THREE.LinearSRGBColorSpace);
        } catch {
          // Keep the previous tint if the color string can't be parsed.
        }
      }
      uniforms.uExposure.value = colors.exposureDivisor;
      uniforms.uBackgroundCutoff.value = colors.backgroundCutoff;

      uniforms.uJitterStrength.value = postProcessing.jitterStrength;
      uniforms.uDitherStrength.value = postProcessing.ditherStrength;
      uniforms.uNoiseReferenceHeight.value = postProcessing.noiseRefHeight;

      uniforms.uRaySteps.value = Math.round(performance.raySteps);
    },
  });

  return {
    ...view,
    resetTime() {
      animationTime = 0;
    },
  };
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
  const dial = useDialKitController("Aura", config, {
    onAction: (path) => {
      const action = path.split(".").pop();
      if (action === "resetCamera") dial.setValues({ camera: cameraDefaults });
      if (action === "resetTime") viewRef?.current?.resetTime();
      if (action === "resetAll") dial.resetValues();
    },
  });

  return <Canvas params={dial.values} viewRef={viewRef} />;
}
