import { useEffect, useRef, useState } from "react";
import { useDialKitController } from "dialkit";
import { captureFrame } from "../../lib/captureFrame.js";
import { DEFAULTS, FORMS, Jellies } from "./engine.js";

const DEFAULT_PIXEL_RATIO = Math.min(
  typeof window === "undefined" ? 1 : window.devicePixelRatio || 1,
  1.5
);

// Defaults are the original's; it shipped no panel, so the ranges are ours.
export const config = {
  form: { type: "select", options: FORMS, default: FORMS[0] },
  next: { type: "action", label: "Next piece" },
  autoAdvance: true,
  glass: {
    ior: [DEFAULTS.ior, 1, 2.2, 0.01],
    dispersion: [DEFAULTS.dispersion, 0, 0.15, 0.001],
    density: [DEFAULTS.density, 0, 8, 0.05],
    scatter: [DEFAULTS.scatter, 0, 1.5, 0.01],
  },
  light: {
    key: [DEFAULTS.key, 0, 3, 0.01],
    sky: [DEFAULTS.sky, 0, 3, 0.01],
    ambient: [DEFAULTS.ambient, 0, 1.5, 0.01],
    exposure: [DEFAULTS.exposure, 0.2, 3, 0.01],
    lens: [DEFAULTS.lens, 0, 2, 0.01],
  },
  motion: {
    speed: [DEFAULTS.speed, 0, 3, 0.01],
    morphDuration: [DEFAULTS.morphDuration, 0.2, 4, 0.05],
    jolt: { type: "action" },
  },
  camera: {
    fov: [DEFAULTS.fov, 15, 60, 0.5],
    distance: [DEFAULTS.distance, 3, 10, 0.05],
    pitch: [DEFAULTS.pitch, 0.2, 1.2, 0.01],
  },
  performance: {
    pixelRatio: [DEFAULT_PIXEL_RATIO, 0.5, 2, 0.25],
  },
};

// `controlRef` receives { next, jolt } and `onForm` hears every change of form,
// including the ones the piece makes by itself.
export function Canvas({ params, viewRef, preview = false, controlRef, onForm }) {
  const canvasRef = useRef(null);
  const engineRef = useRef(null);
  const paramsRef = useRef(params);
  const onFormRef = useRef(onForm);
  const appliedForm = useRef(FORMS[0]);
  const [error, setError] = useState(null);
  paramsRef.current = params;
  onFormRef.current = onForm;

  const apply = (engine) => {
    const p = paramsRef.current;
    engine.setTunables({ ...p.glass, ...p.light, ...p.camera, ...p.motion });
    engine.setPixelRatio(preview ? 1 : p.performance.pixelRatio);
    engine.autoAdvance = preview || p.autoAdvance;
    // Pour only when the panel's choice changed: the engine also moves on by
    // itself, and the panel hears of that a render later.
    if (p.form !== appliedForm.current) {
      appliedForm.current = p.form;
      if (p.form !== engine.form) engine.pour(p.form);
    }
  };

  useEffect(() => {
    if (engineRef.current) apply(engineRef.current);
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    let cancelled = false;
    let engine = null;
    let visible = false;

    // The piece is GPU-heavy, so it only runs while it can be seen.
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (visible) engine?.start();
      else engine?.stop();
    });
    observer.observe(canvas);

    Jellies.create(canvas, {
      pixelRatio: preview ? 1 : paramsRef.current.performance.pixelRatio,
      interactive: !preview,
      onPiece: (piece) => onFormRef.current?.(piece.form),
    })
      .then((created) => {
        if (cancelled) {
          created.dispose();
          return;
        }
        engine = created;
        engineRef.current = engine;
        engine.lost.then((info) => {
          if (info.reason !== "destroyed") {
            setError(
              `The GPU device was lost: ${info.message || "unknown reason"}. Reload to restart.`
            );
          }
        });
        apply(engine);
        if (visible) engine.start();
        if (controlRef) {
          controlRef.current = { next: () => engine.next(), jolt: () => engine.jolt() };
        }
        if (viewRef) {
          viewRef.current = { capture: () => captureFrame(() => engine.render(), canvas) };
        }
      })
      .catch((reason) => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : String(reason));
      });

    return () => {
      cancelled = true;
      observer.disconnect();
      engine?.dispose();
      engineRef.current = null;
      if (controlRef) controlRef.current = null;
      if (viewRef) viewRef.current = null;
    };
  }, []);

  return (
    <div style={{ position: "relative", width: "100%", height: "100%" }}>
      <canvas
        ref={canvasRef}
        style={{ display: "block", width: "100%", height: "100%", touchAction: "none" }}
        aria-label="Translucent glass sculpture morphing between forms"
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
  const controlRef = useRef(null);
  const dial = useDialKitController("Jellies", config, {
    onAction: (path) => controlRef.current?.[path.split(".").pop()]?.(),
  });

  // Keeps the form select showing whatever is on the table.
  const showForm = (form) => {
    if (dial.getValues().form !== form) dial.setValue("form", form);
  };

  return (
    <Canvas params={dial.values} viewRef={viewRef} controlRef={controlRef} onForm={showForm} />
  );
}
