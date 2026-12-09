// Video + audio muxing with ffmpeg.wasm (stream copy, no re-encode). Loaded only when needed.
// Core files are bundled inside the extension (public/ffmpeg/), nothing is fetched remotely.
import type { FFmpeg } from '@ffmpeg/ffmpeg'

let ffmpegPromise: Promise<FFmpeg> | null = null

async function getFFmpeg(): Promise<FFmpeg> {
  if (!ffmpegPromise) {
    ffmpegPromise = (async () => {
      const { FFmpeg } = await import('@ffmpeg/ffmpeg')
      const ff = new FFmpeg()
      ff.on('log', ({ message }) => console.debug('[ffmpeg]', message))
      await ff.load({
        coreURL: chrome.runtime.getURL('ffmpeg/ffmpeg-core.js'),
        wasmURL: chrome.runtime.getURL('ffmpeg/ffmpeg-core.wasm'),
      })
      return ff
    })().catch((e) => {
      ffmpegPromise = null
      throw e
    })
  }
  return ffmpegPromise
}

let chain: Promise<unknown> = Promise.resolve()

/** One mux at a time (a single ffmpeg instance can't run two jobs at once). */
export function muxVideoAudio(video: Uint8Array, audio: Uint8Array): Promise<Uint8Array> {
  const run = chain.then(() => muxNow(video, audio))
  chain = run.catch(() => {})
  return run
}

async function muxNow(video: Uint8Array, audio: Uint8Array): Promise<Uint8Array> {
  const ff = await getFFmpeg()
  const tag = Math.random().toString(36).slice(2, 8)
  const [v, a, out] = [`v_${tag}.mp4`, `a_${tag}.mp4`, `out_${tag}.mp4`]
  // writeFile transfers (empties) the buffer it gets, so give it copies: the caller
  // still needs the originals to save them separately if muxing fails.
  await ff.writeFile(v, video.slice())
  await ff.writeFile(a, audio.slice())
  try {
    const code = await ff.exec(['-i', v, '-i', a, '-map', '0:v:0', '-map', '1:a:0', '-c', 'copy', '-movflags', '+faststart', out])
    if (code !== 0) throw new Error(`ffmpeg exited with code ${code}`)
    const data = await ff.readFile(out)
    if (typeof data === 'string' || data.byteLength === 0) throw new Error('ffmpeg produced no output')
    return data
  } finally {
    for (const f of [v, a, out]) await ff.deleteFile(f).catch(() => {})
  }
}
