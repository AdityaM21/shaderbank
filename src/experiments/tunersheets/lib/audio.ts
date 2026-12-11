export const MODEL_SAMPLE_RATE = 22050

export interface DecodedAudio {
  name: string
  samples: Float32Array // mono, 22050 Hz
  duration: number
  sampleRate: number
}

/** Decode any browser-supported audio file to mono 22050 Hz samples. */
export async function decodeAudioFile(file: File): Promise<DecodedAudio> {
  const bytes = await file.arrayBuffer()
  const probe = new AudioContext()
  const decoded = await probe.decodeAudioData(bytes.slice(0))
  await probe.close()

  const length = Math.ceil(decoded.duration * MODEL_SAMPLE_RATE)
  const offline = new OfflineAudioContext(1, length, MODEL_SAMPLE_RATE)
  const src = offline.createBufferSource()
  src.buffer = decoded
  src.connect(offline.destination)
  src.start(0)
  const rendered = await offline.startRendering()
  return {
    name: file.name,
    samples: rendered.getChannelData(0),
    duration: decoded.duration,
    sampleRate: MODEL_SAMPLE_RATE,
  }
}
