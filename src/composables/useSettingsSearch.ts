import { ref } from 'vue'
import type { SectionId } from '../ascii/lookSections'
import { settingsTab } from './useSettingsTab'

export const searchOpen = ref(false)
/** A picked setting waiting for the Look tab: it opens the section, then calls revealSetting. Cleared when handled. */
export const revealRequest = ref<{ key: string; section: SectionId } | null>(null)

export function goToSetting(key: string, section: SectionId) {
  settingsTab.value = 'look'
  revealRequest.value = { key, section }
}

const HIGHLIGHT = ['ring-2', 'ring-ring', 'ring-offset-2', 'ring-offset-background', 'rounded-md']
// The control itself first: a label row may hold the "!" hint button before it.
const FOCUS = ['[role=slider]', '[role=combobox]', '[role=switch]', '[role=radio]', 'input:not([type=hidden])', 'button']

/** Scrolls the control with this key into view, focuses it and rings it for a second (the ring is static, so it suits reduced motion). */
export function revealSetting(key: string) {
  const box = document.querySelector<HTMLElement>(`[data-setting="${key}"]`)
  if (!box) return
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  box.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' })
  for (const sel of FOCUS) {
    const f = box.querySelector<HTMLElement>(sel)
    if (f) {
      f.focus({ preventScroll: true })
      break
    }
  }
  box.classList.add(...HIGHLIGHT)
  setTimeout(() => box.classList.remove(...HIGHLIGHT), 1000)
}
