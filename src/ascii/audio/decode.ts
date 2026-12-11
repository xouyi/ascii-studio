// The one place that touches Web Audio: decoding a file into Pcm. Nothing runs at module load.
import { ENGINE_RATE, MAX_AUDIO_FILE_BYTES, MAX_AUDIO_SECONDS, type Pcm } from './types'

export class AudioDecodeError extends Error {}

const AUDIO_EXT = /\.(mp3|wav|wave|ogg|oga|opus|m4a|aac|flac|webm|weba|mp4|mka|aif|aiff)$/i

/** Cheap pre-check of a picked file (type/extension and size). Returns an error message or null. */
export function checkAudioFile(file: { name: string; type: string; size: number }): string | null {
  if (file.size === 0) return 'The file is empty.'
  if (file.size > MAX_AUDIO_FILE_BYTES) return `The audio file is too large (limit ${Math.round(MAX_AUDIO_FILE_BYTES / 1048576)} MB).`
  const ok = file.type.startsWith('audio/') || file.type.startsWith('video/') || AUDIO_EXT.test(file.name)
  return ok ? null : 'That is not an audio file.'
}

/**
 * Decodes any audio (or a video's soundtrack) the browser supports to Pcm at the engine rate, first two channels
 * only. Browser-only (OfflineAudioContext). Throws AudioDecodeError with a user-facing message.
 */
export async function decodeAudioFile(file: Blob & { name?: string }): Promise<Pcm> {
  const problem = checkAudioFile({ name: file.name ?? '', type: file.type, size: file.size })
  if (problem) throw new AudioDecodeError(problem)
  const Ctx: typeof OfflineAudioContext | undefined = globalThis.OfflineAudioContext ?? (globalThis as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext
  if (!Ctx) throw new AudioDecodeError('Audio decoding is not supported in this browser.')
  let buf: AudioBuffer
  try {
    buf = await new Ctx(2, 1, ENGINE_RATE).decodeAudioData(await file.arrayBuffer())
  } catch {
    throw new AudioDecodeError('This file has no audio the browser can decode.')
  }
  if (buf.length === 0 || buf.numberOfChannels === 0) throw new AudioDecodeError('This file has no audio.')
  if (buf.duration > MAX_AUDIO_SECONDS) throw new AudioDecodeError(`The audio is too long (limit ${Math.round(MAX_AUDIO_SECONDS / 60)} minutes).`)
  const channels: Float32Array[] = []
  for (let i = 0; i < Math.min(2, buf.numberOfChannels); i++) channels.push(buf.getChannelData(i).slice())
  return { sampleRate: buf.sampleRate, channels }
}
