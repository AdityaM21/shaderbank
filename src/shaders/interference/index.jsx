import { useEffect, useRef, useState } from "react";
import { useDialKitController } from "dialkit";
import { captureFrame } from "../../lib/captureFrame.js";
import { createRenderer } from "./renderer.js";

const DEFAULT_DPR = Math.min(typeof window === "undefined" ? 1 : window.devicePixelRatio || 1, 1.5);

export const config = {
  waves: {
    first: [9, 1, 20, 1],
    step: [1, 0, 3, 0.05],
    density: [5.5, 0.5, 8, 0.05],
    width: [0.25, 0.02, 2, 0.01],
  },
  motion: {
    speed: [1, 0, 4, 0.05],
    evolve: [0.004, 0, 0.05, 0.0005],
    offset: [0, 0, 6.3, 0.005],
    hueCycle: [0.08, 0, 0.5, 0.005],
  },
  color: {
    hue: [0.05, 0, 1, 0.005],
    spread: [-0.2, -0.5, 0.5, 0.005],
    radial: [0.7, -4, 4, 0.05],
    saturation: [1, 0, 1, 0.01],
    gain: [0.3, 0.02, 3, 0.01],
    contrast: [2.4, 0.5, 4, 0.05],
    glow: [0.6, 0, 2, 0.05],
    flatten: [1, 0, 1, 0.01],
  },
  box: {
    size: [0.84, 0.3, 1, 0.01],
  },
  performance: {
    dpr: [DEFAULT_DPR, 0.5, 2, 0.25],
  },
};

export function Canvas({ params, viewRef, preview = false }) {
  const canvasRef = useRef(null);
  const liveRef = useRef(params);
  const [error, setError] = useState(null);
  liveRef.current = params;

  useEffect(() => {
    const canvas = canvasRef.current;
    let renderer;
    try {
      renderer = createRenderer(canvas);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      return undefined;
    }

    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const start = performance.now();

    const render = () => {
      const p = liveRef.current;
      const dpr = preview ? 1 : p.performance.dpr;
      const width = Math.max(1, Math.round(canvas.clientWidth * dpr));
      const height = Math.max(1, Math.round(canvas.clientHeight * dpr));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      renderer.frame(still ? 0 : (performance.now() - start) / 1000, p);
    };

    let frame = 0;
    const loop = () => {
      render();
      frame = requestAnimationFrame(loop);
    };
    loop();

    if (viewRef) viewRef.current = { capture: () => captureFrame(render, canvas) };

    return () => {
      cancelAnimationFrame(frame);
      if (viewRef) viewRef.current = null;
      renderer.dispose();
    };
  }, []);

  return (
    <div style={{ position: "relative", width: "100%", height: "100%", background: "#000" }}>
      <canvas ref={canvasRef} style={{ display: "block", width: "100%", height: "100%" }} />
      {error && (
        <p className="shader-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export default function Scene({ viewRef }) {
  const dial = useDialKitController("Interference", config);
  return <Canvas params={dial.values} viewRef={viewRef} />;
}
