import { simulate, type SimInput, type SimOutput } from './gravity-sim'

/** Runs one gravity simulation per message; the main thread terminates us to cancel. */
self.onmessage = (e: MessageEvent<{ id: number; input: SimInput }>) => {
  const { id, input } = e.data
  const out: SimOutput = simulate(input)
  ;(self as unknown as Worker).postMessage({ id, out }, [out.frames.buffer, out.centroids.buffer])
}
