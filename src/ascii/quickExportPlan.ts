// What the header's Export button does for the current project. Framework-free.

export type QuickExportKind = 'hidden' | 'png' | 'video' | 'gif'

export interface QuickExportFacts {
  live: boolean
  animated: boolean
  /** The project has a timeline (a clip, or a still with sound). */
  timeline: boolean
  canVideo: boolean
}

/** Live feed: nothing (the camera has its own capture). Clip: MP4 (GIF when this browser cannot encode video). Otherwise a PNG. */
export function quickExportKind(f: QuickExportFacts): QuickExportKind {
  if (f.live) return 'hidden'
  if (f.animated || f.timeline) return f.canVideo ? 'video' : f.animated ? 'gif' : 'png'
  return 'png'
}
