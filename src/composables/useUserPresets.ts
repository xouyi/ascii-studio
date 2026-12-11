import { shallowRef } from 'vue'
import {
  captureLook, cleanName, loadUserPresets, MAX_USER_PRESETS, newId, parsePresetFile, saveUserPresets, serializePresets, uniqueName,
  type UserPreset,
} from '../ascii/userPresets'
import type { Settings } from '../ascii/settings'

// One list for the whole page; it is replaced (never mutated) so consumers can watch the ref.
const list = shallowRef<UserPreset[]>(loadUserPresets())

function commit(next: UserPreset[]) {
  list.value = next
  saveUserPresets(next)
}

const namesExcept = (id?: string) => list.value.filter((p) => p.id !== id).map((p) => p.label)

export function useUserPresets() {
  return {
    presets: list,
    isFull: () => list.value.length >= MAX_USER_PRESETS,
    suggestName: () => uniqueName('My preset', namesExcept()),
    /** Saves the current look. Returns the stored preset (its name made unique). */
    add(name: string, settings: Settings): UserPreset | null {
      if (list.value.length >= MAX_USER_PRESETS) return null
      const preset = { id: newId(), label: uniqueName(name, namesExcept()), look: captureLook(settings) }
      commit([preset, ...list.value])
      return preset
    },
    rename(id: string, name: string): UserPreset | null {
      const cur = list.value.find((p) => p.id === id)
      if (!cur) return null
      const next = { ...cur, label: uniqueName(cleanName(name) || cur.label, namesExcept(id)) }
      commit(list.value.map((p) => (p.id === id ? next : p)))
      return next
    },
    update(id: string, settings: Settings) {
      commit(list.value.map((p) => (p.id === id ? { ...p, look: captureLook(settings) } : p)))
    },
    duplicate(id: string): UserPreset | null {
      const i = list.value.findIndex((p) => p.id === id)
      if (i < 0 || list.value.length >= MAX_USER_PRESETS) return null
      const src = list.value[i]!
      const copy = { id: newId(), label: uniqueName(`${src.label} copy`, namesExcept()), look: { ...src.look } }
      commit([...list.value.slice(0, i + 1), copy, ...list.value.slice(i + 1)])
      return copy
    },
    remove(id: string): { preset: UserPreset; index: number } | null {
      const index = list.value.findIndex((p) => p.id === id)
      if (index < 0) return null
      const preset = list.value[index]!
      commit(list.value.filter((p) => p.id !== id))
      return { preset, index }
    },
    /** Puts a removed preset back where it was (if its name is free). */
    restore(preset: UserPreset, index: number) {
      if (list.value.some((p) => p.id === preset.id) || list.value.length >= MAX_USER_PRESETS) return
      const at = Math.min(index, list.value.length)
      const label = uniqueName(preset.label, namesExcept())
      commit([...list.value.slice(0, at), { ...preset, label }, ...list.value.slice(at)])
    },
    exportText: () => serializePresets(list.value),
    /** Merges a preset file. Throws PresetFileError when the file is not usable. */
    importText(text: string): { added: number; skipped: number } {
      const { presets, skipped } = parsePresetFile(text, namesExcept())
      commit([...presets, ...list.value])
      return { added: presets.length, skipped }
    },
  }
}
