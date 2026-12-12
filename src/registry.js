import Dimension, * as dimension from "./shaders/dimension/index.jsx";
import Aura, * as aura from "./shaders/aura/index.jsx";
import Orb, * as orb from "./shaders/orb/index.jsx";
import Weave, * as weave from "./experiments/weave/index.jsx";
import Cymatics, * as cymatics from "./shaders/cymatics/index.jsx";
import Sand, * as sand from "./shaders/sand/index.jsx";
import Jellies, * as jellies from "./shaders/jellies/index.jsx";
import Interference, * as interference from "./shaders/interference/index.jsx";
import TunerSheets, * as tunerSheets from "./experiments/tunersheets/index.jsx";

// The home screen has two banks. ShaderBank holds shaders; CreativeBank holds
// every other creative experiment.
export const banks = [
  { id: "shader", title: "ShaderBank", noun: ["shader", "shaders"] },
  { id: "creative", title: "CreativeBank", noun: ["experiment", "experiments"] },
];

// To add an entry: create src/shaders/<id>/index.jsx (or src/experiments/<id>/
// for the creative bank) that exports `config` (its DialKit panel), `Canvas`
// (renders into its parent from plain params, used for card previews) and a
// default `Scene` (the full view, wired to a DialKit panel), then list it
// here. Set `capture: false` when the entry has no frame to copy.
export const entries = [
  {
    id: "dimension",
    bank: "shader",
    title: "Enter to Other Dimension",
    credit: "sabosugi",
    tech: "WebGL",
    Scene: Dimension,
    Canvas: dimension.Canvas,
    config: dimension.config,
  },
  {
    id: "aura",
    bank: "shader",
    title: "Aura",
    credit: "CodePen",
    tech: "WebGL",
    Scene: Aura,
    Canvas: aura.Canvas,
    config: aura.config,
  },
  {
    id: "orb",
    bank: "shader",
    title: "Orb",
    credit: "orb-weld.vercel.app",
    tech: "WebGPU",
    Scene: Orb,
    Canvas: orb.Canvas,
    config: orb.config,
  },
  {
    id: "weave",
    bank: "creative",
    title: "Weave",
    credit: "Band-switched cellular automaton",
    tech: "WebGL",
    Scene: Weave,
    Canvas: weave.Canvas,
    config: weave.config,
  },
  {
    id: "cymatics",
    bank: "shader",
    title: "Cymatics",
    credit: "futures-atlas.com",
    tech: "WebGL",
    Scene: Cymatics,
    Canvas: cymatics.Canvas,
    config: cymatics.config,
  },
  {
    id: "sand",
    bank: "shader",
    title: "Sand",
    credit: "Dunes, embossed and wind-carved artwork",
    tech: "WebGPU",
    Scene: Sand,
    Canvas: sand.Canvas,
    config: sand.config,
  },
  {
    id: "jellies",
    bank: "shader",
    title: "Jellies",
    credit: "Luis Bizarro · webgpu.toys",
    tech: "WebGPU",
    Scene: Jellies,
    Canvas: jellies.Canvas,
    config: jellies.config,
  },
  {
    id: "interference",
    bank: "shader",
    title: "Interference",
    credit: "hal · @HAL09999",
    tech: "WebGL",
    Scene: Interference,
    Canvas: interference.Canvas,
    config: interference.config,
  },
  {
    id: "tunersheets",
    bank: "creative",
    title: "TunerSheets",
    credit: "Audio transcribed into sheet music",
    tech: "VexFlow",
    capture: false,
    Scene: TunerSheets,
    Canvas: tunerSheets.Canvas,
    config: tunerSheets.config,
  },
];
