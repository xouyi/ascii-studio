<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { ElfButton, ElfCollapsible, ElfCollapsibleContent, ElfCollapsibleTrigger, ElfDropdownMenu, ElfDropdownMenuContent, ElfDropdownMenuItem, ElfDropdownMenuTrigger, ElfSpinner } from '@xouyi/elfui'
import { ChevronDown, ChevronRight } from '@lucide/vue'
import { defaultCode, primaryAction } from '../ascii/codePanel'
import { CODE_SAMPLES } from '../ascii/codeSamples'
import type { FrameSource } from '../ascii/source'
import { audioSpec } from '../composables/useAudioTimeline'
import { cancelGenerate, elapsed, forgetStatus, generate, generating, lastError, lastResult, setCode, status } from '../composables/useCodePanel'
import { codeFrameJpeg } from './codeFrame'
import CodeAiSettings from './CodeAiSettings.vue'

// Where the code comes from: write it with AI, take the kept AI result back (no request), or a sample. Regenerate asks first, so it never runs by accident.
const props = defineProps<{ source: FrameSource }>()
const spec = computed(() => audioSpec.code ?? defaultCode())
const action = computed(() => primaryAction(spec.value))
const label = computed(() => (action.value === 'generate' ? 'Generate with AI' : action.value === 'use-ai' ? 'Use AI code' : 'Regenerate'))

// Regenerate opens a confirm row; the request goes out only from its own button
const confirming = ref(false)
let startedAt = 0
onBeforeUnmount(forgetStatus)
watch([action, generating], () => (confirming.value = false))
watch(generating, (v) => { if (v) startedAt = performance.now() })

const aiOpen = ref(false)
const settings = ref<InstanceType<typeof CodeAiSettings>>()
async function request() {
  confirming.value = false
  // Build = Parts asks for parts too, on a frame with the percent grid
  const parts = spec.value.buildMode === 'parts'
  if (await generate(() => Promise.resolve(codeFrameJpeg(props.source, parts)))) return
  aiOpen.value = true
  await nextTick()
  requestAnimationFrame(() => settings.value?.focusKey())
}
// A double-click on Generate must not cancel the request it just started
function stop(e: MouseEvent) {
  if (e.detail > 1 || performance.now() - startedAt < 500) return
  cancelGenerate()
}
function primary() {
  const ai = spec.value.ai
  if (action.value === 'regenerate') confirming.value = true
  else if (action.value === 'use-ai' && ai) setCode({ file: ai.file, code: ai.code, sections: ai.sections, on: true })
  else void request()
}
const sample = (s: (typeof CODE_SAMPLES)[number]) => setCode({ file: s.file, code: s.code, sections: [], on: true })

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
      <ElfButton v-if="action === 'use-ai'" variant="outline" class="min-w-0 max-lg:h-10" @click="confirming = true">Regenerate</ElfButton>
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
  <div v-if="confirming && !generating" class="flex flex-wrap items-center gap-2 rounded-md border border-border p-2" role="group" aria-label="Regenerate the code">
    <span class="min-w-0 flex-1 text-xs text-muted-foreground">Replace this code with a new one?</span>
    <ElfButton size="sm" class="max-lg:h-10" @click="request">Regenerate</ElfButton>
    <ElfButton size="sm" variant="outline" class="max-lg:h-10" @click="confirming = false">Keep</ElfButton>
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
