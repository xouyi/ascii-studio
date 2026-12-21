import { ref, shallowRef } from 'vue'
import { isPresetActive, presetSettings, type Preset, type Settings } from '../ascii/settings'
import { REGION_LOOK_KEYS } from '../ascii/regions'
import { editingLookRegion } from './useAudioTimeline'

/** The look under the pointer in the Presets tab: the preview shows it, nothing else reads it (settings and history stay untouched). */
export const hoverLook = shallowRef<Settings | null>(null)
/** The last preset applied from the Presets tab (the Look tab offers Revert while it is no longer active). */
export const lastPreset = ref<Preset | null>(null)
/** The Presets tab asks the app to open a demo so an applied look can be seen without a source. */
export const demoRequest = ref<'night' | null>(null)

/** In a look region only the keys it may change count. */
export function lookActive(p: Preset, s: Settings): boolean {
  if (!editingLookRegion.value) return isPresetActive(p, s)
  const want = presetSettings(p, s)
  return REGION_LOOK_KEYS.every((k) => want[k] === s[k])
}

/** A random look that is not active (null when there is none). */
export function pickOther(looks: Preset[], active: Set<string>, rand = Math.random): Preset | null {
  const rest = looks.filter((p) => !active.has(p.id))
  return rest[Math.floor(rand() * rest.length)] ?? null
}
