import { useEffect, useMemo, useRef, useState } from "react";
import { useDialKitController } from "dialkit";
import { captureFrame } from "../../lib/captureFrame.js";
import { HUES, pickModes, slopeNorm, wavenumber } from "./modes.js";
import { createRenderer } from "./renderer.js";

// The tabs under the original stage. A second frequency of 0 means one tone.
const presets = {
  "82 Hz": { frequency: 82, second: 0 },
  "66 Hz": { frequency: 66, second: 0 },
  "66 + 98 Hz": { frequency: 66, second: 98 },
  "82 + 132 Hz": { frequency: 82, second: 132 },
  "102 + 166 Hz": { frequency: 102, second: 166 },
};

const colours = Object.fromEntries(Object.values(HUES).map((h) => [titleCase(h.name), h.hue]));

function titleCase(word) {
  return word[0] + word.slice(1).toLowerCase();
}

const DEFAULT_DPR = Math.min(typeof window === "undefined" ? 1 : window.devicePixelRatio || 1, 2);

// Ranges, steps and defaults match the original controls.
export const config = {
  preset: { type: "select", options: Object.keys(presets), default: "82 Hz" },
  tone: {
    frequency: [82, 20, 200, 0.1],
    drive: [0.6, 0, 1, 0.01],
    secondTone: false,
    secondFrequency: [132, 20, 300, 0.1],
    mix: [0.45, 0, 1, 0.01],
  },
  dish: {
    radiusCm: [1.21, 0.5, 8, 0.01],
    depthMm: [5.4, 2, 20, 0.1],
    damping: [0.018, 0.008, 0.1, 0.001],
    contactLine: [0, 0, 1, 0.01],
    turbulence: [0.15, 0, 1, 0.01],
  },
  light: {
    colour: { type: "select", options: Object.keys(colours), default: "Blue" },
    rotate: [0.1, 0, 1, 0.01],
    exposure: [0.85, 0, 0.95, 0.01],
    strobe: [0.5, 0, 1.5, 0.01],
  },
  performance: {
    dpr: [DEFAULT_DPR, 0.5, 2, 0.25],
  },
};

// Which dish modes answer the current tones, and how to normalise them.
function solve({ tone, dish }) {
  const radius = dish.radiusCm / 100;
  const depth = dish.depthMm / 1000;
  const a = pickModes(tone.frequency, radius, depth, dish.damping, dish.contactLine, 1);
  const modesB = tone.secondTone
    ? pickModes(tone.secondFrequency, radius, depth, dish.damping, dish.contactLine, 2).modes
    : [];
  return {
    modesA: a.modes,
    modesB,
    ampA: slopeNorm(a.modes),
    ampB: slopeNorm(modesB),
    lead: a.lead,
    rival: a.rival,
  };
}

const solveKey = ({ tone, dish }) =>
  [
    tone.frequency,
    tone.secondTone,
    tone.secondFrequency,
    dish.radiusCm,
    dish.depthMm,
    dish.damping,
    dish.contactLine,
  ].join("|");

// "82.0 HZ · 6-FOLD (m 3, n 3) · λ 6.8 MM", as the original stage shows.
function describe(values) {
  const { tone, dish } = values;
  const { lead, rival } = solve(values);
  const tones =
    `${tone.frequency.toFixed(1)} HZ` +
    (tone.secondTone ? ` + ${tone.secondFrequency.toFixed(1)} HZ` : "");
  if (!lead) return `${tones}  ·  NO STABLE FIGURE`;
  const fold = (m) => (m === 0 ? "RINGS" : `${2 * m}-FOLD`);
  const wavelength =
    ((2 * Math.PI) / wavenumber((2 * Math.PI * tone.frequency) / 2, dish.depthMm / 1000)) * 1000;
  return (
    `${tones}  ·  ${fold(lead.m)} (m ${lead.m}, n ${lead.n})` +
    (rival ? `  ·  OR ${fold(rival.m)}` : "") +
    `  ·  λ ${wavelength.toFixed(1)} MM`
  );
}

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
    const now = () => (still ? 0 : (performance.now() - start) / 1000);

    // Four ripple slots: x, y (dish units), start time, strength.
    const ripples = [0, 1, 2, 3].map(() => [0, 0, -1, 0]);
    let nextRipple = 0;
    let solved = null;
    let solvedKey = "";

    const render = () => {
      const p = liveRef.current;
      const dpr = preview ? 1 : p.performance.dpr;
      const width = Math.max(1, Math.round(canvas.clientWidth * dpr));
      const height = Math.max(1, Math.round(canvas.clientHeight * dpr));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }

      const key = solveKey(p);
      if (key !== solvedKey) {
        solvedKey = key;
        solved = solve(p);
      }

      renderer.frame(now(), {
        ...solved,
        mixB: p.tone.secondTone ? p.tone.mix : 0,
        ratioB: p.tone.secondFrequency / p.tone.frequency,
        drive: p.tone.drive,
        strobe: p.light.strobe,
        chaos: p.dish.turbulence,
        spin: 0.15 * p.light.rotate,
        trails: p.light.exposure,
        hue: colours[p.light.colour] ?? colours.Blue,
        ripples,
      });
    };

    let frame = 0;
    const loop = () => {
      render();
      frame = requestAnimationFrame(loop);
    };
    loop();

    // A press on the dish drops a ripple.
    const onPointerDown = (event) => {
      const rect = canvas.getBoundingClientRect();
      const scale = canvas.width / rect.width;
      const radius = renderer.radius(canvas.width, canvas.height);
      const x = ((event.clientX - rect.left) * scale - canvas.width / 2) / radius;
      const y = -((event.clientY - rect.top) * scale - canvas.height / 2) / radius;
      if (x * x + y * y > 1) return;
      ripples[nextRipple] = [x, y, now(), 0.9];
      nextRipple = (nextRipple + 1) % ripples.length;
    };
    if (!preview) canvas.addEventListener("pointerdown", onPointerDown);

    if (viewRef) viewRef.current = { capture: () => captureFrame(render, canvas) };

    return () => {
      cancelAnimationFrame(frame);
      canvas.removeEventListener("pointerdown", onPointerDown);
      if (viewRef) viewRef.current = null;
      renderer.dispose();
    };
  }, []);

  return (
    <div style={{ position: "relative", width: "100%", height: "100%" }}>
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
  const dial = useDialKitController("Cymatics", config);
  const values = dial.values;

  // Choosing a preset sets the tones; the sliders stay free afterwards.
  const preset = values.preset;
  const lastPreset = useRef(preset);
  useEffect(() => {
    if (preset === lastPreset.current) return;
    lastPreset.current = preset;
    const chosen = presets[preset];
    if (!chosen) return;
    dial.setValues({
      tone: {
        frequency: chosen.frequency,
        secondTone: chosen.second > 0,
        ...(chosen.second > 0 ? { secondFrequency: chosen.second } : {}),
      },
    });
  }, [preset]);

  const readout = useMemo(() => describe(values), [solveKey(values)]);

  return (
    <>
      <Canvas params={values} viewRef={viewRef} />
      <p className="shader-readout">{readout}</p>
    </>
  );
}
