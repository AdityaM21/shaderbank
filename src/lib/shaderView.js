import * as THREE from "three";
import { captureFrame } from "./captureFrame.js";

const vertexShader = /* glsl */ `
  void main() {
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// Runs a fullscreen fragment shader in a canvas that fills `mount`.
//
// `frame(delta)` is called before every draw; use it to push parameters into
// `uniforms`. `getDpr()` is read every frame, so a pixel-ratio control just
// works. `uniforms.uResolution` is kept at the drawing-buffer size.
export function createShaderView({ mount, fragmentShader, uniforms, frame, getDpr }) {
  const renderer = new THREE.WebGLRenderer({
    antialias: false,
    alpha: false,
    powerPreference: "high-performance",
  });
  renderer.setClearColor(0x000000, 1);
  renderer.toneMapping = THREE.NoToneMapping;
  const canvas = renderer.domElement;
  canvas.style.display = "block";
  mount.appendChild(canvas);

  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  // Fullscreen triangle
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3)
  );
  const material = new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms,
    depthTest: false,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  scene.add(mesh);

  let width = 0;
  let height = 0;
  let dpr = 0;

  const layout = () => {
    const nextWidth = Math.max(mount.clientWidth, 1);
    const nextHeight = Math.max(mount.clientHeight, 1);
    const nextDpr = getDpr();
    if (nextWidth === width && nextHeight === height && nextDpr === dpr) return;
    width = nextWidth;
    height = nextHeight;
    dpr = nextDpr;
    renderer.setPixelRatio(dpr);
    renderer.setSize(width, height);
    renderer.getDrawingBufferSize(uniforms.uResolution.value);
  };

  const draw = () => {
    layout();
    renderer.render(scene, camera);
  };

  const clock = new THREE.Clock();
  renderer.setAnimationLoop(() => {
    frame(clock.getDelta());
    draw();
  });

  // Drop the time spent hidden so the animation does not jump on return.
  const onVisibility = () => {
    if (!document.hidden) clock.getDelta();
  };
  document.addEventListener("visibilitychange", onVisibility);

  return {
    capture: () => captureFrame(draw, canvas),
    dispose() {
      renderer.setAnimationLoop(null);
      document.removeEventListener("visibilitychange", onVisibility);
      geometry.dispose();
      material.dispose();
      renderer.dispose();
      canvas.remove();
    },
  };
}
