import type { LiveKind } from './camera'

/** The `live` URL parameter (streamer mode): 'camera' or 'screen', anything else is null. */
export function parseLive(search: string): LiveKind | null {
  const v = new URLSearchParams(search).get('live')
  return v === 'camera' || v === 'screen' ? v : null
}
