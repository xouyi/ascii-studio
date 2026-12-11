<script setup lang="ts">
import { computed, useId } from 'vue'
import { ElfSlider } from '@xouyi/elfui'
import HintButton from './HintButton.vue'

const model = defineModel<number>({ required: true })
const props = defineProps<{
  label: string
  min: number
  max: number
  step?: number
  suffix?: string
  decimals?: number
  /** Double-clicking the label or value puts this back. */
  defaultValue?: number
  /** Settings key: adds the "!" card with its demo clip. */
  hint?: string
}>()

const labelId = useId()
const arr = computed({
  get: () => [model.value],
  set: (v: number[]) => {
    if (v[0] !== undefined) model.value = v[0]
  },
})
function reset() {
  if (props.defaultValue !== undefined) model.value = props.defaultValue
}
const shown = computed(() => `${model.value.toFixed(props.decimals ?? 0)}${props.suffix ?? ''}`)
</script>

<template>
  <div class="grid gap-2">
    <div
      class="flex items-baseline justify-between gap-3"
      :title="defaultValue !== undefined ? `Double-click to reset (${defaultValue.toFixed(decimals ?? 0)}${suffix ?? ''})` : undefined"
      @dblclick="reset"
    >
      <span class="flex min-w-0 items-center gap-1.5">
        <span :id="labelId" class="min-w-0 truncate text-sm font-medium">{{ label }}</span>
        <HintButton v-if="hint" :hint="hint" :label="label" />
      </span>
      <output class="min-w-10 text-right text-xs text-muted-foreground tabular-nums">{{ shown }}</output>
    </div>
    <div class="flex items-center max-lg:min-h-8">
      <ElfSlider v-model="arr" :min="min" :max="max" :step="step ?? 1" :aria-labelledby="labelId" />
    </div>
  </div>
</template>
