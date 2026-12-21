import { ref } from 'vue'

export type SettingsTab = 'presets' | 'look' | 'audiofx' | 'code' | 'export' | 'qr' | 'text'

/** The tab the settings panel shows. Shared so other parts of the app (the header's "More options") can switch it. */
export const settingsTab = ref<SettingsTab>('presets')

export function showSettingsTab(tab: SettingsTab): void {
  settingsTab.value = tab
}
