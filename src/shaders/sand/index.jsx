import { useEffect, useRef, useState } from "react";
import { useDialKitController } from "dialkit";
import { MAX_GRAINS, createSand } from "./simulation.js";
import { buildBlow, buildDunes, buildEmboss } from "./surface.js";

const DEFAULT_DPR = Math.min(typeof window === "undefined" ? 1 : window.devicePixelRatio || 1, 2);

const fonts = {
  Slab: 'Rockwell, "American Typewriter", Georgia, serif',
  Serif: 'Georgia, "Times New Roman", serif',
  Sans: '"Helvetica Neue", Helvetica, Arial, sans-serif',
  Mono: '"SF Mono", Menlo, monospace',
};

// Time of day is a lighting setup: where the sun or moon stands, its colour,
// and the colour of the fill light in its shade. The sand keeps its own
// colour throughout. Each is matched to a photograph of dunes at that hour.
const times = {
  // A dim, faintly violet moon; shade close to black.
  Night: {
    light: { azimuth: -120, elevation: 24, ambient: 0.1, color: "#695c6e", fill: "#15131c" },
  },
  // First light, low and orange; shade falling to a dark red-brown.
  Dawn: {
    light: { azimuth: -100, elevation: 11, ambient: 0.04, color: "#ffc791", fill: "#311306" },
  },
  // Morning sun, warm white; soft brown shade lit by the sky.
  Morning: {
    light: { azimuth: -120, elevation: 22, ambient: 0.12, color: "#fff4cf", fill: "#80615a" },
  },
};

// What each mode sets when it is chosen. The sliders stay free afterwards.
const modes = {
  Dunes: {
    wind: { enabled: true, strength: 2.5, erosion: 0.05, hop: 0.8 },
    sand: { reposeAngle: 33, grainVolume: 0.000001, slumpSteps: 8 },
    grains: { count: 700000, size: 0.005, elongation: 2.2 },
  },
  Emboss: {
    wind: { enabled: true, strength: 2.5, erosion: 0.12, hop: 0.6 },
    sand: { reposeAngle: 33, grainVolume: 0.000001, slumpSteps: 8 },
    grains: { count: 1000000, size: 0.005, elongation: 1.4 },
    artwork: { textSize: 1.25, font: "Serif" },
    light: { shadowSoftness: 0.03, relief: 1.6 },
  },
  Blow: {
    artwork: { textSize: 1.35 },
    wind: { enabled: true, strength: 3.5, erosion: 0.6, hop: 1 },
    sand: { reposeAngle: 33, grainVolume: 0.000006, slumpSteps: 8 },
    grains: { count: 1000000, size: 0.005, elongation: 2 },
  },
};

export const config = {
  mode: { type: "select", options: Object.keys(modes), default: "Emboss" },
  time: { type: "select", options: Object.keys(times), default: "Dawn" },
  rebuild: { type: "action" },
  artwork: {
    text: { type: "text", default: "SAND|DUNE", placeholder: "Use | for a new line" },
    secondText: { type: "text", default: "SHADER|BANK", placeholder: "Emboss alternates with this" },
    font: { type: "select", options: Object.keys(fonts), default: "Serif" },
    bold: true,
    textSize: [1, 0.2, 3, 0.02],
    lineHeight: [1.05, 0.7, 2, 0.01],
    droppedSize: [3.2, 0.5, 8, 0.05],
    clearDropped: { type: "action" },
  },
  dunes: {
    wavelength: [1.85, 0.4, 5, 0.05],
    height: [0.28, 0, 0.8, 0.01],
    irregularity: [1.28, 0, 2, 0.02],
    variation: [0.78, 0, 1, 0.01],
    rise: [0.6, 0, 1, 0.01],
    clearing: [1.95, 0, 5, 0.05],
    ripples: [0.005, 0, 0.04, 0.0005],
    rippleFrequency: [61, 10, 120, 1],
    rippleFlow: [0.93, 0, 2, 0.01],
    depth: [0.37, 0.05, 1, 0.01],
    seed: [1, 1, 50, 1],
  },
  emboss: {
    depth: [0.115, 0, 0.4, 0.005],
    raised: false,
    edge: [2, 0, 6, 0.1],
    smoothBrightness: [1.05, 0.6, 1.4, 0.01],
    animate: false,
    hold: [4, 0.5, 20, 0.5],
    sweep: [5, 1, 20, 0.5],
    drift: [0.14, 0, 0.5, 0.01],
  },
  blow: {
    roughness: [0.45, 0, 1.5, 0.01],
    dig: [0.195, 0.005, 0.2, 0.005],
  },
  sand: {
    reposeAngle: [33, 15, 70, 0.5],
    slumpRate: [0.05, 0.01, 0.058, 0.002],
    slumpSteps: [8, 2, 32, 2],
    rollSpeed: [1.4, 0.1, 5, 0.05],
    rollDistance: [3.2, 0, 8, 0.1],
    grainVolume: [0.000001, 0.0000002, 0.0001, 0.0000002],
    gravity: [9.8, 1, 25, 0.1],
    speed: [1, 0, 2, 0.05],
  },
  wind: {
    enabled: false,
    direction: [0, -180, 180, 1],
    strength: [2.5, 0, 12, 0.1],
    erosion: [0.12, 0, 3, 0.01],
    hop: [0.6, 0, 4, 0.05],
    shelterAngle: [15, 5, 30, 0.5],
    stickOnSand: [0.6, 0, 1, 0.01],
    stickOnBare: [0.4, 0, 1, 0.01],
  },
  grains: {
    count: [1000000, 50000, MAX_GRAINS, 10000],
    size: [0.005, 0.002, 0.1, 0.0005],
    elongation: [1.4, 1, 5, 0.05],
    sizeVariance: [0.3, 0, 0.9, 0.01],
  },
  light: {
    azimuth: [times.Night.light.azimuth + 20, -180, 180, 1],
    elevation: [times.Night.light.elevation - 13, 5, 90, 0.5],
    ambient: [times.Night.light.ambient - 0.06, 0, 0.6, 0.01],
    color: times.Night.light.color,
    fill: times.Night.light.fill,
    relief: [1.6, 0.5, 8, 0.1],
    shadowSoftness: [0.03, 0.005, 0.4, 0.005],
  },
  colors: {
    sand: "#d8b07a",
    accent: "#c08a50",
    accentAmount: [0.1, 0, 1, 0.01],
    surfaceBrightness: [0.6, 0, 1, 0.01],
    ground: "#141312",
    background: "#000000",
  },
  camera: {
    autoRotate: false,
    rotateSpeed: [0.6, -4, 4, 0.1],
    resetCamera: { type: "action" },
  },
  frame: {
    width: [2481, 400, 6000, 1],
    height: [3508, 400, 6000, 1],
  },
  performance: {
    dpr: [DEFAULT_DPR, 0.5, 2, 0.25],
  },
};

// The starting surface for the current mode, and what it depends on.
function surfaceFor(p, image) {
  const artwork = { ...p.artwork, font: fonts[p.artwork.font] ?? fonts.Serif, image, imageSize: p.artwork.droppedSize };
  const dunes = { ...p.dunes, direction: p.wind.direction };
  if (p.mode === "Emboss") return { ...buildEmboss({ artwork, emboss: p.emboss, dunes }) };
  if (p.mode === "Blow") return { ...buildBlow({ artwork, blow: p.blow, dunes }) };
  return { ...buildDunes(dunes) };
}

function surfaceKey(p, image, generation) {
  const parts = [p.mode, generation, p.dunes, p.wind.direction];
  if (p.mode === "Emboss") {
    parts.push(p.emboss.edge);
  }
  if (p.mode === "Blow") parts.push(p.blow);
  if (p.mode !== "Dunes") parts.push(p.artwork, image?.src ?? "");
  return JSON.stringify(parts);
}

export function Canvas({ params, viewRef, preview = false, image = null, generation = 0 }) {
  const mountRef = useRef(null);
  const liveRef = useRef(params);
  const [sand, setSand] = useState(null);
  const [error, setError] = useState(null);
  liveRef.current = params;

  useEffect(() => {
    let disposed = false;
    let created = null;

    createSand({ mount: mountRef.current, liveRef, preview })
      .then((instance) => {
        if (disposed) {
          instance.dispose();
          return;
        }
        created = instance;
        if (viewRef) viewRef.current = instance;
        setSand(instance);
      })
      .catch((reason) => {
        if (!disposed) setError(reason instanceof Error ? reason.message : String(reason));
      });

    return () => {
      disposed = true;
      if (viewRef) viewRef.current = null;
      created?.dispose();
    };
  }, []);

  // Lay the sand out again whenever the mode or anything shaping it changes.
  const key = surfaceKey(params, image, generation);
  useEffect(() => {
    if (sand) sand.rebuild(surfaceFor(liveRef.current, image));
  }, [sand, key]);

  return (
    <div ref={mountRef} style={{ position: "relative", width: "100%", height: "100%" }}>
      {error && (
        <p className="shader-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("That file could not be read as an image."));
    image.src = URL.createObjectURL(file);
  });
}

export default function Scene({ viewRef }) {
  const [image, setImage] = useState(null);
  const [generation, setGeneration] = useState(0);

  const dial = useDialKitController("Sand", config, {
    onAction: (path) => {
      const action = path.split(".").pop();
      if (action === "rebuild") setGeneration((n) => n + 1);
      if (action === "clearDropped") setImage(null);
      if (action === "resetCamera") viewRef.current?.resetCamera();
    },
  });
  const values = dial.values;

  const lastMode = useRef(values.mode);
  useEffect(() => {
    if (values.mode === lastMode.current) return;
    lastMode.current = values.mode;
    if (modes[values.mode]) dial.setValues(modes[values.mode]);
  }, [values.mode]);

  // Choosing a time of day moves the light.
  const lastTime = useRef(values.time);
  useEffect(() => {
    if (values.time === lastTime.current) return;
    lastTime.current = values.time;
    if (times[values.time]) dial.setValues(times[values.time]);
  }, [values.time]);

  // An SVG or image dropped on the sand replaces the text as the artwork.
  const onDrop = async (event) => {
    event.preventDefault();
    const file = event.dataTransfer.files?.[0];
    if (!file) return;
    try {
      setImage(await loadImage(file));
    } catch (reason) {
      console.error(reason);
    }
  };

  return (
    <div
      style={{ width: "100%", height: "100%" }}
      onDragOver={(event) => event.preventDefault()}
      onDrop={onDrop}
    >
      <Canvas params={values} viewRef={viewRef} image={image} generation={generation} />
    </div>
  );
}
