import { ref, shallowRef } from 'vue'
import type { QrMade, QrParams } from '../ascii/qr'
import type { Settings } from '../ascii/settings'

// QR mode: a code made in this session is open. App.vue owns the state and keeps these refs in sync; the settings panel,
// the Export tab, the preview and the shortcuts list read them to hide what would break a code. Module-level, like the other composables.

/** A QR code made in this session is open. */
export const qrActive = ref(false)
/** The scan check's result for the open code. */
export const qrScan = ref<'checking' | 'ok' | 'bad'>('checking')
/** What the open code was made from (the QR tab starts from it). */
export const qrParams = shallowRef<QrParams | null>(null)
/** The QR tab's fields while they are edited (kept when the tab is left; reset to `qrParams` whenever a code opens). */
export const qrForm = shallowRef<QrParams | null>(null)
/** The look the code started with: "Reset all settings" in QR mode goes back to it. */
export const qrStartLook = shallowRef<Settings | null>(null)
/** Set by App.vue: puts a freshly made code on screen (the create dialog and the QR tab both call it). */
export const qrHandlers: { created?: (made: QrMade, params: QrParams) => Promise<void> | void } = {}

/**
 * The Look settings a code may change: ink and paper colour, and the Finish overlays. Everything else (columns, characters,
 * font, tone, dither, outlines, glow, effects, colour mode, invert, transparent background) changes the shape or the
 * contrast structure of the modules and is hidden. Which of these keep a code readable was tested with the scan check (light overlays pass; the badge says when one does not).
 */
export const QR_FREE_KEYS = ['monoColor', 'bgColor', 'grain', 'vignette', 'scanlines', 'paper', 'dust', 'age', 'lightLeak'] as const satisfies readonly (keyof Settings)[]
