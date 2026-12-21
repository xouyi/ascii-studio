<script setup lang="ts">
defineProps<{ label: string; active: boolean; cardKey: string; tabindex: number }>()
const emit = defineEmits<{ select: [] }>()
</script>

<template>
  <button
    type="button"
    data-card
    :data-key="cardKey"
    :tabindex="tabindex"
    class="group grid w-full cursor-pointer gap-1.5 rounded-lg border bg-card p-1.5 text-left outline-none transition-colors hover:border-ring focus-visible:ring-2 focus-visible:ring-ring"
    :class="active ? 'border-primary bg-accent ring-1 ring-primary' : 'border-border'"
    :aria-pressed="active"
    :aria-label="label"
    @click="emit('select')"
  >
    <slot />
    <span class="flex min-h-5 items-center justify-between gap-1.5 px-1 text-xs font-medium">
      <span class="truncate">{{ label }}</span>
      <span v-if="active" class="size-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" />
    </span>
  </button>
</template>
