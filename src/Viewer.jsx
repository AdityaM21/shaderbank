import { useEffect, useRef, useState } from "react";
import { DialRoot } from "dialkit";

export default function Viewer({ entry, bank }) {
  const viewRef = useRef(null);
  const [captureState, setCaptureState] = useState("idle");
  const captureTimer = useRef(0);

  useEffect(() => {
    document.title = `${entry.title} · ${bank.title}`;
    return () => {
      document.title = "ShaderBank";
      clearTimeout(captureTimer.current);
    };
  }, [entry, bank]);

  const capture = async () => {
    clearTimeout(captureTimer.current);
    try {
      if (!viewRef.current) throw new Error("Not ready");
      // Hand the clipboard a promise so the write stays inside the click gesture.
      await navigator.clipboard.write([
        new ClipboardItem({ "image/png": viewRef.current.capture() }),
      ]);
      setCaptureState("copied");
    } catch (error) {
      console.error("Capture failed:", error);
      setCaptureState("failed");
    }
    captureTimer.current = setTimeout(() => setCaptureState("idle"), 1600);
  };

  const { Scene } = entry;

  return (
    <div className="viewer">
      <Scene viewRef={viewRef} />
      <div className="viewer-bar">
        <a className="pill" href="#/" aria-label={`Back to ${bank.title}`}>
          <span aria-hidden="true">←</span> {bank.title}
        </a>
        {entry.capture !== false && (
          <button type="button" className="pill capture-button" onClick={capture}>
            {captureState === "copied"
              ? "Copied"
              : captureState === "failed"
                ? "Copy failed"
                : "Capture"}
          </button>
        )}
        <span className="visually-hidden" role="status">
          {captureState === "copied"
            ? "Frame copied to clipboard"
            : captureState === "failed"
              ? "Capture failed"
              : ""}
        </span>
      </div>
      <DialRoot position="top-right" theme="dark" />
    </div>
  );
}
