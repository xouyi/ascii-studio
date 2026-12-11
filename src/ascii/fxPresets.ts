// User-made Audio FX presets: validation and localStorage storage. Framework-free (storage access is guarded).

import { sanitizeFx, type FxSettings } from './regions'
import type { ReactiveRule } from './audio/types'

export interface FxPreset {
  id: string
  label: string
  intensity: number
  sensitivity: number
  smoothing: number
  rules: Omit<ReactiveRule, 'id'>[]
}

export const FX_PRESET_STORAGE_KEY = 'ascii-studio:fx-presets:v1'
export const MAX_FX_PRESETS = 40
export const MAX_FX_PRESET_NAME = 40

export function cleanFxName(raw: unknown): string {
  return typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, MAX_FX_PRESET_NAME) : ''
}

/** `base`, or `base 2`, `base 3` ... the first one not in `taken` (case-insensitive). */
export function uniqueFxName(base: string, taken: Iterable<string>): string {
  const used = new Set(Array.from(taken, (n) => n.toLowerCase()))
  const name = cleanFxName(base) || 'My FX'
  if (!used.has(name.toLowerCase())) return name
  const stem = name.slice(0, MAX_FX_PRESET_NAME - 4)
  for (let i = 2; ; i++) {
    const candidate = `${stem} ${i}`
    if (!used.has(candidate.toLowerCase())) return candidate
  }
}

export function newFxPresetId(): string {
  const bytes = new Uint8Array(6)
  crypto.getRandomValues(bytes)
  return `fx_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`
}

/** A preset made from Audio FX settings (rules lose their ids). */
export function toFxPreset(id: string, label: string, fx: FxSettings): FxPreset {
  const clean = sanitizeFx(fx)
  return {
    id,
    label,
    intensity: clean.intensity,
    sensitivity: clean.sensitivity,
    smoothing: clean.smoothing,
    rules: clean.rules.map((r) => ({ band: r.band, target: r.target, amount: r.amount })),
  }
}

/** Presets from untrusted data: junk dropped, names unique, ids unique, capped. */
export function sanitizeFxPresets(raw: unknown): FxPreset[] {
  if (!Array.isArray(raw)) return []
  const out: FxPreset[] = []
  const ids = new Set<string>()
  const names: string[] = []
  for (const x of raw) {
    if (out.length >= MAX_FX_PRESETS) break
    if (!x || typeof x !== 'object' || Array.isArray(x)) continue
    const rec = x as Record<string, unknown>
    const label = uniqueFxName(cleanFxName(rec.label) || 'My FX', names)
    names.push(label)
    let id = typeof rec.id === 'string' && /^fx_[0-9a-f]{12}$/.test(rec.id) && !ids.has(rec.id) ? rec.id : newFxPresetId()
    while (ids.has(id)) id = newFxPresetId()
    ids.add(id)
    out.push(toFxPreset(id, label, rec as unknown as FxSettings))
  }
  return out
}

export function loadFxPresets(): FxPreset[] {
  try {
    const raw = localStorage.getItem(FX_PRESET_STORAGE_KEY)
    if (!raw) return []
    const data = JSON.parse(raw) as { presets?: unknown } | null
    return sanitizeFxPresets(data?.presets)
  } catch {
    return []
  }
}

export function saveFxPresets(list: readonly FxPreset[]): void {
  try {
    localStorage.setItem(FX_PRESET_STORAGE_KEY, JSON.stringify({ version: 1, presets: list }))
  } catch {
    /* storage may be unavailable */
  }
}
