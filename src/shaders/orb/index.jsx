import { useEffect, useRef, useState } from "react";
import { useDialKit } from "dialkit";
import { captureFrame } from "../../lib/captureFrame.js";
import { OrbRenderer, requestDevice } from "./renderer.js";

// Longest canvas edge is capped so very large windows stay fast.
const MAX_EDGE = 1800;

// Ranges and defaults match the original panel.
export const config = {
  glass: {
    size: [0.243, 0.1, 0.45, 0.001],
    ior: [1.5, 1.1, 2.4, 0.01],
    dispersion: [0.35, 0, 0.8, 0.005],
    bounces: [3, 0, 6, 1],
    internal: [0.7, 0, 0.95, 0.01],
  },
  caustics: {
    haze: [0.3, 0, 1.5, 0.01],
    contrast: [3, 1, 4, 0.05],
    beam: [0.15, 0, 1, 0.01],
    focus: [0.05, 0.005, 0.3, 0.005],
    frost: [0.25, 0, 3, 0.01],
  },
  light: {
    loop: [4, 1, 20, 0.1],
    swingCentre: [70, 0, 360, 1],
    swingRange: [45, 0, 180, 1],
    roll: [0, -180, 180, 1],
    distance: [6, 1.2, 20, 0.1],
    size: [0.03, 0.005, 0.3, 0.005],
    paused: false,
  },
  lens: {
    aberration: [0.03, 0, 0.1, 0.001],
    softness: [1.5, 0, 6, 0.1],
    bloom: [0.45, 0, 2, 0.01],
    spread: [0.7, 0, 1, 0.01],
    warmth: [0.3, 0, 0.8, 0.01],
    exposure: [0.13, 0.01, 1, 0.005],
    saturation: [1.15, 0, 2, 0.01],
    grain: [0.008, 0, 0.08, 0.001],
  },
  quality: {
    _collapsed: true,
    bands: [8, 3, 24, 1],
    steps: [16, 4, 48, 1],
  },
};

// The renderer takes one flat object; the light's `size` is its `lightSize`.
function flatten(values) {
  const { size: lightSize, ...light } = values.light;
  return {
    ...values.glass,
    ...values.caustics,
    ...light,
    lightSize,
    ...values.lens,
    bands: values.quality.bands,
    steps: values.quality.steps,
  };
}

export function Canvas({ params, viewRef, preview = false }) {
  const canvasRef = useRef(null);
  const rendererRef = useRef(null);
  const flat = flatten(params);
  const flatRef = useRef(flat);
  const [error, setError] = useState(null);

  flatRef.current = flat;
  useEffect(() => {
    rendererRef.current?.setParams(flatRef.current);
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    let cancelled = false;
    let renderer = null;

    const resize = () => {
      const { width, height } = canvas.getBoundingClientRect();
      const edge = Math.max(Math.min(width, height), 1);
      const dpr = preview ? 1 : Math.min(window.devicePixelRatio || 1, MAX_EDGE / edge);
      renderer?.resize(width * dpr, height * dpr);
    };
    const observer = new ResizeObserver(resize);

    requestDevice()
      .then((device) => {
        if (cancelled) {
          device.destroy();
          return;
        }
        device.lost.then((info) => {
          if (info.reason !== "destroyed") {
            setError(
              `The GPU device was lost: ${info.message || "unknown reason"}. Reload to restart.`
            );
          }
        });
        renderer = new OrbRenderer(canvas, device, flatRef.current);
        rendererRef.current = renderer;
        resize();
        observer.observe(canvas);
        renderer.start();
        if (viewRef) {
          viewRef.current = {
            capture: () => captureFrame(() => renderer.render(renderer.turns), canvas),
          };
        }
      })
      .catch((reason) => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : String(reason));
      });

    return () => {
      cancelled = true;
      observer.disconnect();
      renderer?.destroy();
      rendererRef.current = null;
      if (viewRef) viewRef.current = null;
    };
  }, []);

  return (
    <div style={{ position: "relative", width: "100%", height: "100%" }}>
      <canvas
        ref={canvasRef}
        style={{ display: "block", width: "100%", height: "100%" }}
        aria-label="Animated glass orb"
        role="img"
      />
      {error && (
        <p className="shader-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export default function Scene({ viewRef }) {
  const values = useDialKit("Orb", config);
  return <Canvas params={values} viewRef={viewRef} />;
}
