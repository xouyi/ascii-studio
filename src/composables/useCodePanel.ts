import { ref, watch } from 'vue'
import { toast } from '@xouyi/elfui'
import { generateCode, loadAiConfig, AI_STORAGE_KEY, type AiConfig } from '../ascii/codeGen'
import type { CodeSpec } from '../ascii/codePanel'
import { audioSpec, resetCount, updateCode } from './useAudioTimeline'

// The key lives only here and in localStorage: never in audioSpec, a project, a share link, a preset, a log or a toast.
function read(): string | null {
  try { return localStorage.getItem(AI_STORAGE_KEY) } catch { return null }
}
export const aiConfig = ref<AiConfig>(loadAiConfig(read()))
watch(aiConfig, (c) => {
  try { localStorage.setItem(AI_STORAGE_KEY, JSON.stringify(c)) } catch { /* storage blocked: kept for this visit only */ }
}, { deep: true })

export const generating = ref(false)
export type GenStatus = 'idle' | 'sending' | 'writing' | 'done' | 'error'
export const status = ref<GenStatus>('idle')
/** Seconds since the request started. */
export const elapsed = ref(0)
export const lastError = ref('')
export const lastResult = ref<{ lines: number; parts: number; model: string; noParts: boolean } | null>(null)
let abort: AbortController | null = null
let ticker = 0
const stopTicker = () => { clearInterval(ticker); ticker = 0 }

/** The part (and its box) being edited on the preview. */
export const selectedPart = ref<number | null>(null)
export const selectedBox = ref(0)
export function clearSelection(): void { selectedPart.value = null; selectedBox.value = 0 }
watch(() => audioSpec.code?.sections.length, clearSelection)
watch(() => audioSpec.code?.on, (v) => { if (!v) clearSelection() })
watch(() => audioSpec.code?.buildMode, (m) => { if (m !== 'parts') clearSelection() })

/** Forgets the last request's outcome (the section went away or another source opened). */
export function forgetStatus(): void {
  if (generating.value) return
  status.value = 'idle'; lastError.value = ''; lastResult.value = null
}

export const setCode = (patch: Partial<CodeSpec>): void => updateCode(patch)

/** Returns false (after pointing at the key) when there is no key; otherwise the request ran or was cancelled. */
export async function generate(frame: () => Promise<string>): Promise<boolean> {
  if (generating.value) return true
  const { provider } = aiConfig.value
  // Build decides what is asked for: with Parts the model also maps the code to places in the picture
  const parts = audioSpec.code?.buildMode === 'parts'
  const key = aiConfig.value.keys[provider].trim()
  if (!key) { toast.error('Add an API key first.'); return false }
  const model = aiConfig.value.models[provider]
  generating.value = true
  status.value = 'sending'; elapsed.value = 0; lastError.value = ''
  const started = Date.now()
  ticker = window.setInterval(() => { elapsed.value = Math.round((Date.now() - started) / 1000); status.value = 'writing' }, 1000)
  const epoch = resetCount()
  const mine = (abort = new AbortController())
  try {
    const out = await generateCode({ provider, key, model }, await frame(), { parts }, mine.signal)
    if (epoch !== resetCount()) { status.value = 'idle'; toast.info('The reply arrived after another file was opened and was not used.'); return true } // another project was opened meanwhile
    const ai = { file: out.file, code: out.code, sections: out.sections, model, at: Date.now() }
    const got = out.sections.some((s) => s.on && s.boxes.length > 0)
    setCode({ file: out.file, code: out.code, sections: out.sections, on: true, ai })
    lastResult.value = { lines: out.code.split('\n').length, parts: out.sections.length, model, noParts: parts && !got }
    status.value = 'done'
    toast.success('Code written.')
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') status.value = 'idle'
    else {
      lastError.value = e instanceof Error ? e.message : 'Could not write the code.'
      status.value = 'error'
      toast.error(lastError.value)
    }
  } finally {
    stopTicker()
    if (abort === mine) abort = null
    generating.value = false
  }
  return true
}

export function cancelGenerate(): void { abort?.abort() }
