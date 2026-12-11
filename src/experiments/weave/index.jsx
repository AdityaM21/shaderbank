import { useEffect, useRef } from "react";
import * as THREE from "three";
import { useDialKitController } from "dialkit";
import ShaderMount from "../../lib/ShaderMount.jsx";
import { createShaderView } from "../../lib/shaderView.js";
import {
  createRandom,
  createWeave,
  parseSeedRow,
  pickLivelyRule,
  randomSeedRow,
  references,
} from "./automaton.js";
import { fragmentShader } from "./shader.js";

// A reference loads the exact seed row and rules recovered from one of the
// two source images, plus its colours.
const sources = {
  "Red reference": {
    reference: references.Red,
    colors: { tileTop: "#833b3f", tileBottom: "#a24b3a", background: "#0a3048" },
  },
  "Blue reference": {
    reference: references.Blue,
    colors: { tileTop: "#6585bd", tileBottom: "#859abc", background: "#0a3048" },
  },
  Random: {},
};

const DEFAULT_DPR = Math.min(typeof window === "undefined" ? 1 : window.devicePixelRatio || 1, 2);

// Tile, texture and frame defaults are measured from the reference images.
export const config = {
  pattern: {
    source: { type: "select", options: Object.keys(sources), default: "Red reference" },
    seed: [1, 1, 9999, 1],
    newSeed: { type: "action" },
    columns: [100, 8, 240, 1],
    rows: [100, 8, 240, 1],
    bandHeight: [10, 1, 60, 1],
    density: [0.5, 0.02, 0.98, 0.01],
    mirrorSeed: false,
    clampEdges: true,
    rules: { type: "text", default: "", placeholder: "e.g. 122, 50, 75" },
    scrollSpeed: [0, 0, 20, 0.1],
  },
  tile: {
    scale: [1.04, 0.2, 1.6, 0.005],
    aspect: [1, 0.2, 3, 0.01],
    cornerRadius: [0.02, 0, 0.5, 0.005],
    cornerJitter: [0.09, 0, 0.3, 0.005],
    rotation: [0, -180, 180, 1],
    rotationJitter: [0, 0, 45, 0.5],
    sizeVariance: [0, 0, 0.5, 0.01],
    edgeSoftness: [0.17, 0, 0.6, 0.01],
  },
  colors: {
    tileTop: "#833b3f",
    tileBottom: "#a24b3a",
    background: "#0a3048",
  },
  texture: {
    fibreStrength: [0.16, 0, 0.6, 0.005],
    fibreScale: [0.3, 0.05, 3, 0.01],
    fibreStretch: [9, 1, 20, 0.1],
    fibreSharpness: [26, 2, 64, 0.5],
    fibreWarp: [0.35, 0, 1.5, 0.01],
    grain: [0.035, 0, 0.15, 0.005],
  },
  frame: {
    fit: { type: "select", options: ["Contain", "Cover"], default: "Contain" },
    edgeDarkenWidth: [0.024, 0, 0.2, 0.002],
    edgeDarkenAmount: [0.16, 0, 0.6, 0.01],
  },
  performance: {
    dpr: [DEFAULT_DPR, 0.5, 3, 0.25],
  },
};

// "49, 122 51" -> [49, 122, 51]; anything that is not 0-255 is dropped.
function parseRules(text) {
  return (text || "")
    .split(/[^0-9]+/)
    .filter(Boolean)
    .map(Number)
    .filter((n) => n >= 0 && n <= 255);
}

function buildWeave(pattern) {
  const source = sources[pattern.source] ?? sources.Random;
  const reference = source.reference;
  const seed = Math.round(pattern.seed);
  const bandHeight = Math.max(1, Math.round(pattern.bandHeight));
  const typedRules = parseRules(pattern.rules);

  const seedRow = reference
    ? parseSeedRow(reference.seed)
    : randomSeedRow(
        Math.max(2, Math.round(pattern.columns)),
        createRandom(seed),
        pattern.density,
        pattern.mirrorSeed
      );

  // Typed rules repeat in order. Otherwise a reference plays its own rules
  // first, and everything after that (or everything, for Random) is picked per
  // band from the seed.
  const ruleForBand = (band, firstRow) => {
    if (typedRules.length) return typedRules[band % typedRules.length];
    if (reference && band < reference.rules.length) return reference.rules[band];
    return pickLivelyRule(
      firstRow,
      bandHeight,
      pattern.clampEdges,
      createRandom(seed * 7919 + band * 104729 + 13)
    );
  };

  return createWeave({
    seedRow,
    // One extra row, so a partly scrolled-in row has something to show.
    rows: Math.max(2, Math.round(pattern.rows)) + 1,
    bandHeight,
    ruleForBand,
    clampEdges: pattern.clampEdges,
  });
}

function gridTexture(weave) {
  const texture = new THREE.DataTexture(
    weave.grid,
    weave.columns,
    weave.rows,
    THREE.RedFormat,
    THREE.UnsignedByteType
  );
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}

// Colours go to the shader as the sRGB values written in the panel.
function setColor(target, style) {
  try {
    target.setStyle(style, THREE.LinearSRGBColorSpace);
  } catch {
    // Keep the previous colour if the string can't be parsed.
  }
}

function setup(mount, live, preview) {
  const uniforms = {
    uResolution: { value: new THREE.Vector2(1, 1) },
    uGrid: { value: null },
    uCells: { value: new THREE.Vector2(1, 1) },
    uGridRows: { value: 1 },
    uScroll: { value: 0 },
    uRowOffset: { value: 0 },
    uCover: { value: 0 },
    uTileScale: { value: 1 },
    uTileAspect: { value: 1 },
    uCornerRadius: { value: 0 },
    uCornerJitter: { value: 0 },
    uRotation: { value: 0 },
    uRotationJitter: { value: 0 },
    uSizeVariance: { value: 0 },
    uEdgeSoftness: { value: 0 },
    uTileTop: { value: new THREE.Color() },
    uTileBottom: { value: new THREE.Color() },
    uBackground: { value: new THREE.Color() },
    uFibreStrength: { value: 0 },
    uFibreScale: { value: 1 },
    uFibreStretch: { value: 1 },
    uFibreSharpness: { value: 1 },
    uFibreWarp: { value: 0 },
    uGrain: { value: 0 },
    uEdgeDarkenWidth: { value: 0 },
    uEdgeDarkenAmount: { value: 0 },
  };

  let weave = null;
  let texture = null;
  let patternKey = "";
  let scroll = 0;

  const view = createShaderView({
    mount,
    fragmentShader,
    uniforms,
    getDpr: () => (preview ? 1 : live.current.performance.dpr),
    frame(delta) {
      const { pattern, tile, colors, texture: paper, frame } = live.current;

      // Rebuild the grid only when something that shapes it changes.
      const key = [
        pattern.source,
        pattern.seed,
        pattern.columns,
        pattern.rows,
        pattern.bandHeight,
        pattern.density,
        pattern.mirrorSeed,
        pattern.clampEdges,
        pattern.rules,
      ].join("|");
      if (key !== patternKey) {
        patternKey = key;
        weave = buildWeave(pattern);
        texture?.dispose();
        texture = gridTexture(weave);
        uniforms.uGrid.value = texture;
        uniforms.uCells.value.set(weave.columns, weave.rows - 1);
        uniforms.uGridRows.value = weave.rows;
        scroll = 0;
      }

      // Scrolling drops rows off the top and grows new ones at the bottom.
      scroll += Math.min(delta, 0.1) * pattern.scrollSpeed;
      if (scroll >= 1) {
        const steps = Math.min(Math.floor(scroll), weave.rows);
        for (let i = 0; i < steps; i++) weave.advance();
        scroll -= Math.floor(scroll);
        texture.needsUpdate = true;
      }
      uniforms.uScroll.value = scroll;
      uniforms.uRowOffset.value = weave.top % 4096;

      uniforms.uCover.value = preview || frame.fit === "Cover" ? 1 : 0;

      uniforms.uTileScale.value = tile.scale;
      uniforms.uTileAspect.value = tile.aspect;
      uniforms.uCornerRadius.value = tile.cornerRadius;
      uniforms.uCornerJitter.value = tile.cornerJitter;
      uniforms.uRotation.value = THREE.MathUtils.degToRad(tile.rotation);
      uniforms.uRotationJitter.value = THREE.MathUtils.degToRad(tile.rotationJitter);
      uniforms.uSizeVariance.value = tile.sizeVariance;
      uniforms.uEdgeSoftness.value = tile.edgeSoftness;

      setColor(uniforms.uTileTop.value, colors.tileTop);
      setColor(uniforms.uTileBottom.value, colors.tileBottom);
      setColor(uniforms.uBackground.value, colors.background);

      uniforms.uFibreStrength.value = paper.fibreStrength;
      uniforms.uFibreScale.value = paper.fibreScale;
      uniforms.uFibreStretch.value = paper.fibreStretch;
      uniforms.uFibreSharpness.value = paper.fibreSharpness;
      uniforms.uFibreWarp.value = paper.fibreWarp;
      uniforms.uGrain.value = paper.grain;

      uniforms.uEdgeDarkenWidth.value = frame.edgeDarkenWidth;
      uniforms.uEdgeDarkenAmount.value = frame.edgeDarkenAmount;
    },
  });

  return {
    ...view,
    dispose() {
      view.dispose();
      texture?.dispose();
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
  const dial = useDialKitController("Weave", config, {
    onAction: (path) => {
      if (path.split(".").pop() === "newSeed") {
        dial.setValues({
          pattern: { source: "Random", seed: 1 + Math.floor(Math.random() * 9999) },
        });
      }
    },
  });
  const values = dial.values;

  // Choosing a reference loads its colours and the grid it was made on.
  const source = values.pattern.source;
  const lastSource = useRef(source);
  useEffect(() => {
    if (source === lastSource.current) return;
    lastSource.current = source;
    const colors = sources[source]?.colors;
    if (colors) {
      dial.setValues({
        pattern: { columns: 100, rows: 100, bandHeight: 10, clampEdges: true, rules: "" },
        colors,
      });
    }
  }, [source]);

  return <Canvas params={values} viewRef={viewRef} />;
}
