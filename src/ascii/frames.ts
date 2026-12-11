// Ready-made output sizes: the exact pixel sizes of the places people post to. A crop to a preset has the preset's ratio and
// the export comes out at exactly its pixels. Framework-free.

export interface SizePreset {
  id: string
  group: string
  label: string
  width: number
  height: number
  /** A vertical looping video (Spotify Canvas): its length is checked by `videoLengthProblem`. */
  video?: boolean
  note?: string
}

const PRESETS = [
  { id: 'profile-photo', group: 'Profile', label: 'Profile photo', width: 1080, height: 1080 },
  { id: 'discord-avatar', group: 'Profile', label: 'Discord avatar', width: 512, height: 512 },
  { id: 'spotify-cover', group: 'Spotify', label: 'Album cover', width: 3000, height: 3000 },
  { id: 'spotify-canvas', group: 'Spotify', label: 'Canvas', width: 1080, height: 1920, video: true, note: 'Vertical looping video, 3 to 8 s' },
  { id: 'discord-banner', group: 'Discord', label: 'Profile banner', width: 680, height: 240 },
  { id: 'discord-server', group: 'Discord', label: 'Server banner', width: 960, height: 540 },
  { id: 'youtube-banner', group: 'YouTube', label: 'Channel banner', width: 2560, height: 1440 },
  { id: 'youtube-thumbnail', group: 'YouTube', label: 'Thumbnail', width: 1280, height: 720 },
  { id: 'youtube-video', group: 'YouTube', label: 'Video', width: 1920, height: 1080 },
  { id: 'youtube-shorts', group: 'YouTube', label: 'Shorts', width: 1080, height: 1920 },
  { id: 'instagram-post', group: 'Instagram', label: 'Post', width: 1080, height: 1350 },
  { id: 'instagram-square', group: 'Instagram', label: 'Square post', width: 1080, height: 1080 },
  { id: 'instagram-story', group: 'Instagram', label: 'Story / Reel', width: 1080, height: 1920 },
  { id: 'tiktok-video', group: 'TikTok', label: 'Video', width: 1080, height: 1920 },
  { id: 'x-header', group: 'X', label: 'Header', width: 1500, height: 500 },
  { id: 'x-post', group: 'X', label: 'Post', width: 1600, height: 900 },
  { id: 'twitch-banner', group: 'Twitch', label: 'Banner', width: 1200, height: 480 },
] as const satisfies readonly SizePreset[]

export const SIZE_PRESETS: readonly SizePreset[] = PRESETS
export type SizePresetId = (typeof PRESETS)[number]['id']

export function presetOf(id: unknown): SizePreset | null {
  return typeof id === 'string' ? (SIZE_PRESETS.find((p) => p.id === id) ?? null) : null
}

/** The groups in list order, each with its presets. */
export function presetGroups(): { group: string; presets: SizePreset[] }[] {
  const out: { group: string; presets: SizePreset[] }[] = []
  for (const p of SIZE_PRESETS) {
    let g = out.find((x) => x.group === p.group)
    if (!g) out.push((g = { group: p.group, presets: [] }))
    g.presets.push(p)
  }
  return out
}

/** Crop ratios saved before presets existed, and the preset each one becomes. */
export const LEGACY_RATIOS: Readonly<Record<string, string>> = {
  '1:1': 'profile-photo',
  '4:5': 'instagram-post',
  '9:16': 'instagram-story',
  '16:9': 'youtube-thumbnail',
}

/** Preset id for a stored ratio value: a known id stays, an old ratio maps to its preset, anything else is null. */
export function migrateRatio(r: unknown): string | null {
  if (presetOf(r)) return r as string
  if (typeof r === 'string' && Object.prototype.hasOwnProperty.call(LEGACY_RATIOS, r)) return LEGACY_RATIOS[r]!
  return null
}

/** "Album cover · 3000 x 3000" */
export const presetText = (p: SizePreset) => `${p.label} · ${p.width} x ${p.height}`
/** "Spotify Album cover" (the profile presets are named by themselves). */
export const presetName = (p: SizePreset) => (p.group === 'Profile' ? p.label : `${p.group} ${p.label}`)

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2)

/** `size` shrunk in proportion until its long side is at most `maxSide` and its area at most `maxPixels`; sides stay even. */
export function limitSize(size: { width: number; height: number }, maxSide: number, maxPixels: number): { width: number; height: number } {
  let k = Math.min(1, maxSide / Math.max(size.width, size.height), Math.sqrt(maxPixels / (size.width * size.height)))
  if (k >= 1) return { width: even(size.width), height: even(size.height) }
  let out = { width: even(size.width * k), height: even(size.height * k) }
  // Rounding to even can overshoot by a pixel or two.
  for (let i = 0; i < 8 && (Math.max(out.width, out.height) > maxSide || out.width * out.height > maxPixels); i++) {
    k *= 0.998
    out = { width: even(size.width * k), height: even(size.height * k) }
  }
  return out
}

/** Spotify Canvas clips run 3 to 8 s. Returns the warning for a kept range of `seconds`, or null. */
export function videoLengthProblem(p: SizePreset | null, seconds: number): string | null {
  if (!p?.video || !(seconds > 0)) return null
  return seconds < 3 - 0.05 || seconds > 8 + 0.05 ? 'Spotify Canvas must be 3 to 8 s' : null
}

/** Exact pixel size of a PNG / copied image / HTML / SVG at this preset. */
export const presetImageSize = (p: SizePreset) => ({ width: p.width, height: p.height })
/** Video size: the preset's ratio, even sides, long side at most `maxSide`, area at most `maxPixels`. */
export const presetVideoSize = (p: SizePreset, maxSide: number, maxPixels: number) => limitSize(p, maxSide, maxPixels)
/** GIF size: the preset's pixels, or the same ratio at `maxWidth` wide when it is wider. */
export function presetGifSize(p: SizePreset, maxWidth: number): { width: number; height: number } {
  if (p.width <= maxWidth) return presetImageSize(p)
  return { width: maxWidth, height: Math.max(1, Math.round((p.height * maxWidth) / p.width)) }
}
