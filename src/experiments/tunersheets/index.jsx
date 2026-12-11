import { lazy, Suspense } from "react";
import "./styles.css";

// TunerSheets, embedded from its own repo (a Vite + React + TypeScript app). App.tsx, components/, lib/ and
// styles.css are copies kept close to the originals; this file and Preview.tsx exist only for the gallery.
// Both halves are lazy so the gallery's home page does not load VexFlow, and only the opened app loads
// TensorFlow.js / Basic Pitch.
const App = lazy(() => import("./App.tsx").then((m) => ({ default: m.App })));
const Preview = lazy(() => import("./Preview.tsx"));

// The app declares five DialKit panels inline (Wave, Transcription, Score, Page, Gravity, Export), wired to
// its own state, so there is no single config to hand the gallery.
export const config = {};

// Card thumbnail: a short hard-coded phrase drawn by the app's own VexFlow page renderer. No model, no audio.
export function Canvas() {
  return (
    <div className="tunersheets" style={{ position: "relative", width: "100%", height: "100%", overflow: "hidden" }}>
      <Suspense fallback={null}>
        <Preview />
      </Suspense>
    </div>
  );
}

// The whole app. The Viewer supplies the DialRoot and dialkit styles; the app fills the Viewer's container.
export default function Scene() {
  return (
    <div className="tunersheets" style={{ position: "absolute", inset: 0 }}>
      <Suspense fallback={null}>
        <App />
      </Suspense>
    </div>
  );
}
