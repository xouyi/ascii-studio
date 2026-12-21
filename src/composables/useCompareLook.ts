import { shallowRef } from 'vue'
import type { Settings } from '../ascii/settings'

/** The pinned look B for A/B compare. Not saved with the project; PreviewStage clears it when another source opens. */
export const lookB = shallowRef<Settings | null>(null)

/** Snapshots a look (JSON round trip: a reactive settings object cannot go through structuredClone). */
export function pinLookB(s: Settings) {
  lookB.value = JSON.parse(JSON.stringify(s)) as Settings
}
export function clearLookB() {
  lookB.value = null
}
