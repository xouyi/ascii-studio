import { shallowRef } from 'vue'
import {
  loadFxPresets, MAX_FX_PRESETS, newFxPresetId, saveFxPresets, toFxPreset, uniqueFxName, type FxPreset,
} from '../ascii/fxPresets'
import { cleanName } from '../ascii/userPresets'
import type { FxSettings } from '../ascii/regions'

// One list for the whole page; it is replaced (never mutated) so consumers can watch the ref. Newest first.
const list = shallowRef<FxPreset[]>(loadFxPresets())

function commit(next: FxPreset[]) {
  list.value = next
  saveFxPresets(next)
}

const namesExcept = (id?: string) => list.value.filter((p) => p.id !== id).map((p) => p.label)

export function useFxPresets() {
  return {
    presets: list,
    isFull: () => list.value.length >= MAX_FX_PRESETS,
    suggestName: () => uniqueFxName('My FX', namesExcept()),
    /** Saves Audio FX settings under a (cleaned, made unique) name. Null when full. */
    add(name: string, fx: FxSettings): FxPreset | null {
      if (list.value.length >= MAX_FX_PRESETS) return null
      const preset = toFxPreset(newFxPresetId(), uniqueFxName(name, namesExcept()), fx)
      commit([preset, ...list.value])
      return preset
    },
    rename(id: string, name: string): FxPreset | null {
      const cur = list.value.find((p) => p.id === id)
      if (!cur) return null
      const next = { ...cur, label: uniqueFxName(cleanName(name) || cur.label, namesExcept(id)) }
      commit(list.value.map((p) => (p.id === id ? next : p)))
      return next
    },
    remove(id: string): void {
      if (list.value.some((p) => p.id === id)) commit(list.value.filter((p) => p.id !== id))
    },
  }
}
