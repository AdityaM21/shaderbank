import { useEffect, useRef } from "react";

// Mounts whatever `setup(element, liveRef)` creates into a div that fills its
// parent. `liveRef.current` always holds the latest `params`, so the render
// loop reads current values without re-creating the renderer. `setup` returns
// `{ capture, dispose, ...controls }`; the whole object is published on
// `viewRef` for capture and for panel actions.
export default function ShaderMount({ setup, params, viewRef }) {
  const mountRef = useRef(null);
  const liveRef = useRef(params);
  liveRef.current = params;

  useEffect(() => {
    const view = setup(mountRef.current, liveRef);
    if (viewRef) viewRef.current = view;
    return () => {
      if (viewRef) viewRef.current = null;
      view.dispose();
    };
  }, []);

  return <div ref={mountRef} style={{ width: "100%", height: "100%" }} />;
}
