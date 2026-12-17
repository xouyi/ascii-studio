<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { ElfButton, ElfCollapsible, ElfCollapsibleContent, ElfCollapsibleTrigger, ElfDropdownMenu, ElfDropdownMenuContent, ElfDropdownMenuItem, ElfDropdownMenuTrigger, ElfSpinner } from '@xouyi/elfui'
import { ChevronDown, ChevronRight } from '@lucide/vue'
import { defaultCode, primaryAction } from '../ascii/codePanel'
import { CODE_SAMPLES } from '../ascii/codeSamples'
import type { FrameSource } from '../ascii/source'
import { audioSpec } from '../composables/useAudioTimeline'
import { aiConfig, cancelGenerate, elapsed, forgetStatus, generate, generating, lastError, lastResult, setCode, status } from '../composables/useCodePanel'
import { codeFrameJpeg } from './codeFrame'
import CodeAiSettings from './CodeAiSettings.vue'

// Where the code comes from: write it with AI, take the kept AI result back (no request), or a sample. Regenerate needs a second click within 4 s.
const props = defineProps<{ source: FrameSource }>()
const spec = computed(() => audioSpec.code ?? defaultCode())
const action = computed(() => primaryAction(spec.value))
const regenLabel = computed(() => (armed.value ? 'Click again to regenerate' : 'Regenerate'))
const label = computed(() => (action.value === 'generate' ? 'Generate with AI' : action.value === 'use-ai' ? 'Use AI code' : regenLabel.value))

const armed = ref(false)
let armTimer = 0, armedAt = 0, startedAt = 0
function disarm() { clearTimeout(armTimer); armed.value = false }
onBeforeUnmount(() => { disarm(); forgetStatus() })
watch([action, generating, () => props.source], disarm)
watch(generating, (v) => { if (v) startedAt = performance.now() })
watch(() => props.source, forgetStatus)

const aiOpen = ref(false)
const settings = ref<InstanceType<typeof CodeAiSettings>>()
async function request() {
  disarm()
  if (await generate(() => Promise.resolve(codeFrameJpeg(props.source, aiConfig.value.parts)))) return
  aiOpen.value = true
  await nextTick()
  requestAnimationFrame(() => settings.value?.focusKey())
}
// A double-click must neither confirm the arming nor cancel the request it just started
function arm(e: MouseEvent) {
  if (e.detail > 1) return
  if (armed.value) { if (performance.now() - armedAt > 400) void request(); return }
  armed.value = true
  armedAt = performance.now()
  armTimer = window.setTimeout(() => (armed.value = false), 4000)
}
function stop(e: MouseEvent) {
  if (e.detail > 1 || performance.now() - startedAt < 500) return
  cancelGenerate()
}
function primary(e: MouseEvent) {
  const ai = spec.value.ai
  if (action.value === 'regenerate') arm(e)
  else if (action.value === 'use-ai' && ai) setCode({ file: ai.file, code: ai.code, sections: ai.sections, on: true, ...(ai.sections.some((s) => s.on && s.boxes.length > 0) ? { buildMode: 'parts' as const } : {}) })
  else void request()
}
const sample = (s: (typeof CODE_SAMPLES)[number]) => setCode({ file: s.file, code: s.code, sections: [], on: true, ...(spec.value.buildMode === 'parts' ? { buildMode: 'flow' as const } : {}) })

// The status line keeps its height once a request has been made
const touched = ref(status.value !== 'idle')
watch(status, (v) => { if (v !== 'idle') touched.value = true })
const text = computed(() => {
  if (status.value === 'sending') return 'Sending the frame…'
  if (status.value === 'writing') return `Writing code… ${elapsed.value} s`
  if (status.value === 'error') return lastError.value
  const r = lastResult.value
  return status.value === 'done' && r ? `${r.lines} lines${r.parts ? ` · ${r.parts} parts` : ''}${r.noParts ? ' · no parts found' : ''} · ${r.model}` : ''
})
</script>

<template>
  <div class="flex flex-wrap gap-2">
    <ElfButton v-if="generating" variant="outline" class="min-w-0 flex-1 max-lg:h-10" @click="stop"><ElfSpinner size="sm" label="Writing code" />Cancel</ElfButton>
    <template v-else>
      <ElfButton :variant="action === 'regenerate' ? 'outline' : 'default'" class="min-w-0 flex-1 max-lg:h-10" @click="primary">{{ label }}</ElfButton>
      <ElfButton v-if="action === 'use-ai'" variant="outline" class="min-w-0 max-lg:h-10" @click="arm">{{ regenLabel }}</ElfButton>
    </template>
    <ElfDropdownMenu>
      <ElfDropdownMenuTrigger as-child>
        <ElfButton variant="outline" class="min-w-0 max-lg:h-10">
          Use a sample
          <ChevronDown class="size-3.5" aria-hidden="true" />
        </ElfButton>
      </ElfDropdownMenuTrigger>
      <ElfDropdownMenuContent align="end">
        <ElfDropdownMenuItem v-for="s in CODE_SAMPLES" :key="s.file" @select="sample(s)">{{ s.label }}</ElfDropdownMenuItem>
      </ElfDropdownMenuContent>
    </ElfDropdownMenu>
  </div>
  <p v-if="touched" class="min-h-4 text-xs tabular-nums" :class="status === 'error' ? 'text-destructive' : 'text-muted-foreground'" aria-live="polite">{{ text }}</p>
  <ElfCollapsible v-model:open="aiOpen">
    <ElfCollapsibleTrigger class="flex min-h-9 max-lg:min-h-10 w-full cursor-pointer items-center gap-1.5 rounded-md text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <ChevronRight class="size-4 shrink-0 text-muted-foreground transition-transform" :class="aiOpen ? 'rotate-90' : ''" aria-hidden="true" />
      AI settings
    </ElfCollapsibleTrigger>
    <ElfCollapsibleContent>
      <CodeAiSettings ref="settings" :source="source" :open="aiOpen" />
    </ElfCollapsibleContent>
  </ElfCollapsible>
</template>
