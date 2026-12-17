import { ref, watch } from 'vue'
import { toast } from '@xouyi/elfui'
import { generateCode, loadAiConfig, AI_STORAGE_KEY, type AiConfig } from '../ascii/codeGen'
import type { CodeSpec } from '../ascii/codePanel'
import { updateCode } from './useAudioTimeline'

// The key lives only here and in localStorage: never in audioSpec, a project, a share link, a preset, a log or a toast.
function read(): string | null {
  try { return localStorage.getItem(AI_STORAGE_KEY) } catch { return null }
}
export const aiConfig = ref<AiConfig>(loadAiConfig(read()))
watch(aiConfig, (c) => {
  try { localStorage.setItem(AI_STORAGE_KEY, JSON.stringify(c)) } catch { /* storage blocked: kept for this visit only */ }
}, { deep: true })

export const generating = ref(false)
let abort: AbortController | null = null

export const setCode = (patch: Partial<CodeSpec>): void => updateCode(patch)

export async function generate(frame: () => Promise<string>): Promise<void> {
  if (generating.value) return
  if (!aiConfig.value.key.trim()) { toast.error('Add an API key first.'); return }
  generating.value = true
  const mine = (abort = new AbortController())
  try {
    const out = await generateCode({ ...aiConfig.value, key: aiConfig.value.key.trim() }, await frame(), mine.signal)
    setCode({ file: out.file, code: out.code, on: true })
    toast.success('Code written.')
  } catch (e) {
    if ((e as Error)?.name !== 'AbortError') toast.error(e instanceof Error ? e.message : 'Could not write the code.')
  } finally {
    if (abort === mine) abort = null
    generating.value = false
  }
}

export function cancelGenerate(): void { abort?.abort() }
