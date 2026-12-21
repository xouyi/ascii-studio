<script setup lang="ts">
import { computed, useId } from 'vue'
import {
  ElfButton, ElfSelect, ElfSelectContent, ElfSelectGroup, ElfSelectItem, ElfSelectLabel, ElfSelectTrigger, ElfSelectValue, ElfSlider, ElfTooltip, ElfTooltipContent,
  ElfTooltipTrigger,
} from '@xouyi/elfui'
import { ArrowRight, X } from '@lucide/vue'
import { BAND_LABELS, EFFECT_TARGETS, LOOK_TARGETS, TARGET_LABELS } from '../../ascii/audio/reactive'
import { BANDS, type Band, type ReactiveRule, type ReactiveTarget } from '../../ascii/audio/types'
import { signed } from './logic'

const props = defineProps<{ rule: ReactiveRule }>()
const emit = defineEmits<{
  update: [patch: Partial<Omit<ReactiveRule, 'id'>>]
  remove: []
}>()

const name = computed(() => `${BAND_LABELS[props.rule.band]} to ${TARGET_LABELS[props.rule.target]}`)
const amountId = useId()
const targetGroups = [
  { label: 'Look', targets: LOOK_TARGETS },
  { label: 'Effects', targets: EFFECT_TARGETS },
]
const band = computed({ get: () => props.rule.band, set: (v: string) => emit('update', { band: v as Band }) })
const target = computed({ get: () => props.rule.target, set: (v: string) => emit('update', { target: v as ReactiveTarget }) })
const amount = computed({
  get: () => [props.rule.amount],
  set: (v: number[]) => {
    if (v[0] !== undefined) emit('update', { amount: v[0] })
  },
})
</script>

<template>
  <div class="grid gap-2 rounded-md border p-2" role="group" :aria-label="`Rule: ${name}`">
    <div class="flex items-center gap-1.5">
      <ElfSelect v-model="band">
        <ElfSelectTrigger class="h-8 min-w-0 flex-1 text-xs" aria-label="Sound band">
          <ElfSelectValue>{{ BAND_LABELS[rule.band] }}</ElfSelectValue>
        </ElfSelectTrigger>
        <ElfSelectContent>
          <ElfSelectItem v-for="b in BANDS" :key="b" :value="b">{{ BAND_LABELS[b] }}</ElfSelectItem>
        </ElfSelectContent>
      </ElfSelect>
      <ArrowRight class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <ElfSelect v-model="target">
        <ElfSelectTrigger class="h-8 min-w-0 flex-[1.4] text-xs" aria-label="Look setting">
          <ElfSelectValue>{{ TARGET_LABELS[rule.target] }}</ElfSelectValue>
        </ElfSelectTrigger>
        <ElfSelectContent>
          <ElfSelectGroup v-for="g in targetGroups" :key="g.label">
            <ElfSelectLabel>{{ g.label }}</ElfSelectLabel>
            <ElfSelectItem v-for="t in g.targets" :key="t" :value="t">
              {{ TARGET_LABELS[t] }}
              <span v-if="t === 'edgeStrength'" class="text-xs text-muted-foreground">(needs outlines)</span>
            </ElfSelectItem>
          </ElfSelectGroup>
        </ElfSelectContent>
      </ElfSelect>
      <ElfTooltip>
        <ElfTooltipTrigger as-child>
          <ElfButton variant="ghost" size="icon" class="size-7 shrink-0 max-lg:size-10" :aria-label="`Remove rule: ${name}`" @click="emit('remove')">
            <X class="size-3.5" aria-hidden="true" />
          </ElfButton>
        </ElfTooltipTrigger>
        <ElfTooltipContent>Remove rule</ElfTooltipContent>
      </ElfTooltip>
    </div>
    <div class="flex items-center gap-3">
      <ElfSlider v-model="amount" :min="-100" :max="100" :step="1" :aria-label="`Amount: ${name}`" :aria-describedby="amountId" />
      <!-- Columns: a percentage change of the base column count, not of a range -->
      <output :id="amountId" class="shrink-0 text-right text-xs text-muted-foreground tabular-nums" :class="rule.target === 'cols' ? 'w-12' : 'w-9'">{{ signed(rule.amount) }}{{ rule.target === 'cols' ? '%' : '' }}</output>
    </div>
  </div>
</template>
